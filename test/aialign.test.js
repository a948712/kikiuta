// AI 對時：解析 Gemini 回的時間（src/ai）與整理成新歌詞（src/core/aialign-core.ts）
const test = require('node:test');
const assert = require('node:assert/strict');
const { alignParse, alignTime } = require('../src/ai/parse.ts');
const { alignPrompt } = require('../src/ai/prompts.ts');
const A = require('../src/core/aialign-core.ts');

test('alignTime 看得懂秒數和 mm:ss', () => {
  assert.equal(alignTime(83.4), 83.4);
  assert.equal(alignTime('83.4'), 83.4);
  assert.equal(alignTime('1:23.4'), 83.4);
  assert.equal(alignTime('01:23'), 83);
  assert.equal(alignTime('00:01:23.5'), 83.5);
  assert.equal(alignTime('１:２３'), 83);
  assert.equal(alignTime(null), null);
  assert.equal(alignTime('null'), null);
  assert.equal(alignTime('abc'), null);
  assert.equal(alignTime(-1), null);
});

test('alignParse 照編號放、超過影片長度或重複的丟掉', () => {
  const text = '```json\n{"lines":[{"n":1,"start":"0:12.5","sure":0.9},{"n":2,"start":20,"sure":2},{"n":2,"start":25},{"n":3,"start":999},{"n":9,"start":5}]}\n```';
  const r = alignParse(text, 4, 200);
  assert.deepEqual(r.times, [12.5, 20, null, null]);
  assert.deepEqual(r.sure, [0.9, 1, null, null]);
  assert.equal(r.hit, 2);
  assert.equal(alignParse('看不懂', 3).hit, 0);
});

test('alignPrompt 每一行都有編號（空白行也算）', () => {
  const p = alignPrompt(['あ', '', 'い'], { title: 't', duration: 100 });
  assert.match(p, /1\|あ\n2\|\n3\|い/);
  assert.match(p, /100 秒/);
});

test('rows：順序錯亂的行不採用', () => {
  const lines = [{ time: null, text: 'a' }, { time: null, text: 'b' }, { time: null, text: 'c' }, { time: null, text: 'd' }, { time: null, text: '' }];
  const rs = A.rows(lines, { times: [10, 50, 20, 30, null], sure: [1, 1, 1, 1, null] });
  assert.deepEqual(rs.map(r => r.ok), [true, false, true, true, false]);
  assert.equal(rs[1].why, 'order');
  assert.equal(rs[4].why, 'blank');
});

test('build：沒對到的行用原本的時間或前後平均，結果不會往回走', () => {
  const lines = [
    { time: 1, text: 'a' }, { time: 5, text: 'b', words: [{ text: 'b', t: 0, e: 1 }] }, { time: 9, text: 'c' }, { time: null, text: 'd' }, { time: null, text: 'e' },
  ];
  const rs = A.rows(lines, { times: [2, null, 10, null, 20], sure: [] }, 0.5);
  const keep = A.build(lines, rs, { keepOld: true });
  assert.deepEqual(keep.lines.map(l => l.time), [2, 5.5, 10, 15, 20]);
  assert.deepEqual(keep.how, ['ai', 'old', 'ai', 'guess', 'ai']);
  assert.ok(keep.lines[1].words, '保留原本的逐字時間');
  const noKeep = A.build(lines, rs, { keepOld: false, shift: 1 });
  assert.deepEqual(noKeep.lines.map(l => l.time), [3, 7, 11, 16, 21]);
  assert.equal(noKeep.lines[1].words, undefined);
});

test('build：原本的時間跟順序衝突就不用，改用估計', () => {
  const lines = [{ time: null, text: 'a' }, { time: 50, text: 'b' }, { time: null, text: 'c' }];
  const rs = A.rows(lines, { times: [10, null, 20] });
  const b = A.build(lines, rs);
  assert.deepEqual(b.lines.map(l => l.time), [10, 15, 20]);
  assert.equal(b.how[1], 'guess');
});

test('compare：AI 和原本時間的整體差距', () => {
  const lines = [1, 2, 3, 4].map(t => ({ time: t * 10, text: 'x' + t }));
  const c = A.compare(A.rows(lines, { times: [12, 22, 32, 43] }));
  assert.equal(c.diff, 2);
  assert.equal(c.n, 4);
});

test('/ai/align：把 YouTube 網址交給 Gemini、舊模型不支援 fps 時拿掉再送', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { createAiService } = require('../src/desktop/ai.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-align-'));
  const svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
  svc.aiSave({ provider: 'gemini', geminiKey: 'AIza-test', geminiModel: 'gemini-3.8-flash' });
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opt) => {
    const b = JSON.parse(opt.body); sent.push({ url, b });
    if (sent.length === 1) return new Response(JSON.stringify({ error: { message: 'Request contains an invalid argument.' } }), { status: 400 });
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"lines":[{"n":1,"start":4.2,"sure":0.8},{"n":2,"start":"0:09.5","sure":0.6}]}' }] } }],
      usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 100 },
    }), { status: 200 });
  };
  try {
    const { Readable } = require('stream');
    const req = Readable.from([Buffer.from(JSON.stringify({ videoId: 'abcdefghijk', lines: ['あ', 'い'], duration: 200 }))]);
    req.method = 'POST';
    const out = await new Promise((resolve) => {
      const res = { writeHead() {}, setHeader() {}, on() {}, writableEnded: false, end(d) { this.writableEnded = true; resolve(JSON.parse(d)); } };
      svc.aiRoute('/ai/align', req, res);
    });
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.times, [4.2, 9.5]);
    assert.equal(out.model, 'gemini-3.8-flash');
    assert.equal(sent.length, 2);
    assert.match(sent[0].url, /gemini-3\.8-flash:generateContent/);
    const part0 = sent[0].b.contents[0].parts[0];
    assert.equal(part0.fileData.fileUri, 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.equal(part0.videoMetadata.fps, 0.2);
    assert.equal(sent[1].b.contents[0].parts[0].videoMetadata, undefined);
    assert.equal(sent[1].b.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_LOW');   // 第一次重送保留低解析度（省 token）
    assert.equal(sent[1].b.generationConfig.temperature, undefined);
    assert.match(sent[1].b.contents[0].parts[1].text, /1\|あ\n2\|い/);
  } finally { global.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('estimate：依影片長度估 tokens，有上次實際用量就照比例校正', () => {
  const price = { in: 1, out: 2 };
  const e = A.estimate({ sec: 240, n: 40, chars: 600, model: 'm', price });
  assert.equal(e.inTok, Math.round(240 * (32 + 66 * 0.2) + 500 + 600 * 1.2 + 160));
  assert.equal(e.outTok, 40 * 22 + 1500);
  assert.ok(Math.abs(e.usd - (e.inTok + e.outTok * 2) / 1e6) < 1e-12);
  assert.equal(e.tuned, false);
  const t = A.estimate({ sec: 120, n: 20, model: 'm', price, last: { model: 'm', sec: 240, lines: 40, inTok: 10000, outTok: 3000 } });
  assert.deepEqual([t.inTok, t.outTok, t.tuned], [5000, 1500, true]);
  const other = A.estimate({ sec: 120, n: 20, model: 'x', price: null, last: { model: 'm', sec: 240, lines: 40, inTok: 10000, outTok: 3000 } });
  assert.equal(other.tuned, false); assert.equal(other.usd, null);
});

// 共用：在暫存資料夾開一個 AI 服務，送一個請求到 aiRoute
function aiHarness(cfg) {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { createAiService } = require('../src/desktop/ai.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ai-'));
  const svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
  svc.aiSave(cfg);
  const call = (route, body) => new Promise((resolve) => {
    const { Readable } = require('stream');
    const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.method = 'POST';
    const res = { writeHead() {}, setHeader() {}, on() {}, writableEnded: false, end(d) { this.writableEnded = true; resolve(JSON.parse(d)); } };
    svc.aiRoute(route, req, res);
  });
  return { svc, call, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('Gemini 回「no longer available」：記住停用的模型、設定改回自動、清單不再列出', async () => {
  const h = aiHarness({ provider: 'gemini', geminiKey: 'AIza-test', geminiModel: 'gemini-3.6-flash' });
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    if (/\/models\?/.test(url)) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-3.5-flash-lite']
      .map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }), { status: 200 });
    return new Response(JSON.stringify({ error: { message: 'This model models/gemini-3.6-flash is no longer available to new users.' } }), { status: 404 });
  };
  try {
    const r = await h.call('/ai/translate', { lines: ['夜空'], test: true });
    assert.match(r.error, /已經停用 gemini-3\.6-flash/);
    const c = h.svc.aiLoad();
    assert.deepEqual(c.geminiGone, ['gemini-3.6-flash']);
    assert.equal(c.geminiModel, 'auto');
    const pub = await h.call('/ai/config', {});
    assert.deepEqual(pub.models.gemini, ['gemini-3.8-flash', 'gemini-4-carbon', 'gemini-3.5-flash-lite']);
    assert.equal(pub.auto.gemini, 'gemini-3.8-flash');
    assert.equal(pub.gemini.model, 'auto');
  } finally { global.fetch = realFetch; h.done(); }
});

test('Gemini 3 以後用 thinkingLevel；回 400 invalid argument 就拿掉思考設定再送', async () => {
  const h = aiHarness({ provider: 'gemini', geminiKey: 'AIza-test', geminiModel: 'gemini-3.5-flash-lite' });
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opt) => {
    const b = JSON.parse(opt.body); sent.push(b);
    if (b.generationConfig.thinkingConfig) return new Response(JSON.stringify({ error: { message: 'Request contains an invalid argument.' } }), { status: 400 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '1|夜空' }] } }], usageMetadata: {} }), { status: 200 });
  };
  try {
    const r = await h.call('/ai/translate', { lines: ['夜空'], test: true });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(r.lines, ['夜空']);
    assert.deepEqual(sent[0].generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });
    assert.equal(sent[1].generationConfig.thinkingConfig, undefined);
  } finally { global.fetch = realFetch; h.done(); }
});

test('alignParse：截斷的 JSON、程式碼框裡的陣列、sure 是 null', () => {
  const { alignParse } = require('../src/ai/parse.ts');
  if (!alignParse) return;   // 沒匯出就略過
  let r = alignParse('{"lines":[{"n":1,"start":4.2,"sure":0.8},{"n":2,"start":"0:09.5","sure":null},{"n":3,"sta', 3, 200);
  assert.deepEqual(r.times, [4.2, 9.5, null]);
  assert.equal(r.sure[1], null);
  r = alignParse('```json\n[{"n":1,"start":"12,5 秒"}]\n```', 1, 200);
  assert.deepEqual(r.times, [12.5]);
});

// 使用者 2026-12-29 回報「有時會跳一整段」：Gemini 把 1:06.3 寫成 106.3，1 分鐘以後每行晚 40 秒、2 分鐘以後晚 80 秒
test('alignParse：Gemini 把分和秒黏在一起（106.3＝1:06.3）就整首換回秒數', () => {
  const real = [];
  for (let t = 12.4; t < 250; t += 4.7) real.push(Math.round(t * 10) / 10);
  const glued = real.map(t => Math.round((Math.floor(t / 60) * 100 + (t % 60)) * 10) / 10);   // 75.2 → 115.2
  const reply = (ts) => JSON.stringify({ lines: ts.map((t, i) => ({ n: i + 1, start: t, sure: 0.95 })) });
  let r = alignParse(reply(glued), real.length, 260);
  assert.deepEqual(r.times, real);
  assert.equal(r.fixedMinSec, true);
  // 截圖裡的數字：56.6 之後是 1:01.4，不是 1:41.4
  r = alignParse(reply([47.8, 50.7, 52.7, 54.3, 56.6, 101.4, 106.3, 114.7, 119, 123.7]), 10, 245);
  assert.deepEqual(r.times.slice(4), [56.6, 61.4, 66.3, 74.7, 79, 83.7]);
  // 字串的數字、截斷的回覆也一樣
  r = alignParse('{"lines":[{"n":1,"start":"40.5"},{"n":2,"start":"52.0"},{"n":3,"start":"103.5"},{"n":4,"start":"110.0"},{"n":5,"sta', 5, 200);
  assert.deepEqual(r.times, [40.5, 52, 63.5, 70, null]);
  // 已經是「分:秒」的字串不用換；數字的部分照樣判斷
  r = alignParse(reply(['0:40.5', '0:52.0', '1:03.5', '1:10.0', '2:15.0']), 5, 200);
  assert.deepEqual(r.times, [40.5, 52, 63.5, 70, 135]);
  assert.equal(r.fixedMinSec, undefined);
});

test('alignParse：真的秒數不會被當成黏在一起（有 60～99、後兩位超過 59、短歌、換完比影片長）', () => {
  const reply = (ts) => JSON.stringify({ lines: ts.map((t, i) => ({ n: i + 1, start: t })) });
  const real = [];
  for (let t = 10; t < 280; t += 5) real.push(t);
  assert.deepEqual(alignParse(reply(real), real.length, 300).times, real);
  // 60～99 剛好沒有唱（長間奏），但後面有 160 以上：一定是真的秒數
  const gap = [20, 30, 40, 50, 105, 120, 140, 165, 190];
  assert.deepEqual(alignParse(reply(gap), gap.length, 200).times, gap);
  // 只有 1 個 100 以上、全部 4 行以下：資料太少不猜
  assert.deepEqual(alignParse(reply([20, 40, 55, 101]), 4, 200).times, [20, 40, 55, 101]);
  // 沒給影片長度也會換；給了長度、換完還是比影片長就不換（超過長度的照舊丟掉）
  assert.deepEqual(alignParse(reply([10, 20, 30, 50, 100, 110]), 6, 0).times, [10, 20, 30, 50, 60, 70]);
  assert.deepEqual(alignParse(reply([10, 20, 30, 50, 100, 110]), 6, 65).times, [10, 20, 30, 50, null, null]);
});

test('ALIGN_SYSTEM：要 Gemini 用「分:秒」寫時間，不要寫成 106 這種數字', () => {
  const { ALIGN_SYSTEM } = require('../src/ai/prompts.ts');
  assert.match(ALIGN_SYSTEM, /"1:23\.4" 是 1 分 23\.4 秒/);
  assert.match(ALIGN_SYSTEM, /不是 106/);
  assert.match(ALIGN_SYSTEM, /"start":"0:12\.3"/);
});

// 假的 Gemini／DeepSeek：gen(url) 回答產生內容的請求，回傳送出去的模型順序
async function withFakeAi(cfg, gen, fn) {
  require('../src/ai/gemini.ts').forgetGemini();
  const h = aiHarness(cfg), asked = [];
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    asked.push(/\/models\?/.test(u) ? 'list' : (u.match(/models\/([^:]+):/) || [])[1] || 'deepseek');
    if (/\/models\?/.test(u)) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-3.6-flash'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }), { status: 200 });
    return gen(u);
  };
  try { await fn(h, asked); } finally { global.fetch = realFetch; h.done(); }
}
const timeoutErr = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
const gemOk = (text) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: {} }), { status: 200 });

test('AI 太久沒回應：不重送、不換模型再付一次錢', async () => {
  const align = { videoId: 'abcdefghijk', lines: ['あ'], duration: 100 };
  await withFakeAi({ provider: 'gemini', geminiKey: 'AIza-test' }, () => { throw timeoutErr(); }, async (h, asked) => {
    assert.match((await h.call('/ai/align', align)).error, /太久沒有回應/);
    assert.deepEqual(asked, ['list', 'gemini-3.8-flash']);
  });
  // Node 自己等回應標頭的上限（5 分鐘）
  await withFakeAi({ provider: 'gemini', geminiKey: 'AIza-test' }, () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }); }, async (h, asked) => {
    assert.match((await h.call('/ai/align', align)).error, /太久沒有回應/);
    assert.equal(asked.length, 2);
  });
  // DeepSeek 先回標頭、內容一直沒來
  await withFakeAi({ provider: 'deepseek', deepseekKey: 'sk-test' }, () => ({ ok: true, status: 200, json: async () => { throw timeoutErr(); } }), async (h, asked) => {
    assert.match((await h.call('/ai/translate', { lines: ['夜空'], test: true })).error, /太久沒有回應/);
    assert.deepEqual(asked, ['deepseek']);
  });
});

test('Gemini 有回應但沒有內容（RECITATION）：換下一個模型，下次直接用成功的那個', async () => {
  await withFakeAi({ provider: 'gemini', geminiKey: 'AIza-test' },
    (u) => (/3\.8/.test(u) ? new Response(JSON.stringify({ candidates: [{ finishReason: 'RECITATION' }] }), { status: 200 }) : gemOk('1|夜空中')), async (h, asked) => {
      assert.deepEqual((await h.call('/ai/translate', { lines: ['夜空'], test: true })).lines, ['夜空中']);
      await h.call('/ai/translate', { lines: ['夜空'], test: true });
      assert.deepEqual(asked, ['list', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.6-flash']);
    });
  await withFakeAi({ provider: 'gemini', geminiKey: 'AIza-test', geminiModel: 'gemini-3.8-flash' },
    () => new Response(JSON.stringify({ candidates: [{ finishReason: 'RECITATION' }] }), { status: 200 }), async (h) => {
      assert.match((await h.call('/ai/translate', { lines: ['夜空'], test: true })).error, /沒有回傳內容（RECITATION）/);
    });
});

test('AI 對時：錯誤訊息裡的 image 不要當成「年齡限制」，換下一個模型', async () => {
  const run = (msg, check) => withFakeAi({ provider: 'gemini', geminiKey: 'AIza-test' },
    (u) => (/3\.8/.test(u) ? new Response(JSON.stringify({ error: { message: msg } }), { status: 400 }) : gemOk('{"lines":[{"n":1,"start":4}]}')),
    async (h) => check(await h.call('/ai/align', { videoId: 'abcdefghijk', lines: ['あ'], duration: 100 })));
  await run('Unable to process input image.', (r) => assert.deepEqual(r.times, [4]));
  await run('This video is age-restricted.', (r) => assert.match(r.error, /讀不到這部影片/));
});

test('用 DeepSeek 時不會每次先去連 Google 抓模型清單', async () => {
  await withFakeAi({ provider: 'deepseek', deepseekKey: 'sk-test', geminiKey: 'AIza-test' },
    () => new Response(JSON.stringify({ choices: [{ message: { content: '1|夜空中' } }] }), { status: 200 }), async (h, asked) => {
      assert.deepEqual((await h.call('/ai/translate', { lines: ['夜空'], test: true })).lines, ['夜空中']);
      assert.deepEqual(asked, ['deepseek']);
    });
});

test('AI 逐字對時：wordsParse 字數對不上的行不用、分秒黏在一起的換回秒數', () => {
  const { wordsParse } = require('../src/ai/parse.ts');
  const want = new Map([[1, 3], [2, 2], [3, 2]]);
  const r = wordsParse('{"lines":[{"n":1,"t":["0:06.30","0:06.82",null]},{"n":2,"t":["0:09.1"]},{"n":3,"t":[null,"0:12.0"]},{"n":1,"t":["0:01","0:02","0:03"]}]}', want, 200);
  assert.deepEqual(r.lines, [{ n: 1, t: [6.3, 6.82, null] }]);   // 2 字數不對；3 只聽到一個；第二次的 1 不要
  // 回應被截斷：撈出完整的行
  assert.deepEqual(wordsParse('{"lines":[{"n":2,"t":["0:09.1","0:09.6"]},{"n":3,"t":["0:1', want).lines, [{ n: 2, t: [9.1, 9.6] }]);
  // 106.3 是 1:06.3
  const glued = wordsParse('{"lines":[{"n":1,"t":[50.1,55.2,58.3]},{"n":2,"t":[106.3,107.1]},{"n":3,"t":[112.5,113.0]}]}', want, 200);
  assert.ok(glued.fixedMinSec);
  assert.deepEqual(glued.lines[1].t, [66.3, 67.1]);
});

test('/ai/words：把影片網址和切好的字交給 Gemini，回每個字的時間', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { createAiService } = require('../src/desktop/ai.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-words-'));
  const svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
  svc.aiSave({ provider: 'gemini', geminiKey: 'AIza-test', geminiModel: 'gemini-3.8-flash' });
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opt) => {
    sent.push({ url, b: JSON.parse(opt.body) });
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"lines":[{"n":2,"t":["0:06.30","0:06.80","0:07.20"]}]}' }] } }],
      usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 100 },
    }), { status: 200 });
  };
  try {
    const { Readable } = require('stream');
    const req = Readable.from([Buffer.from(JSON.stringify({ videoId: 'abcdefghijk', duration: 200, lines: [{ n: 2, start: 6.2, units: ['君', 'の', '声'] }] }))]);
    req.method = 'POST';
    const out = await new Promise((resolve) => {
      const res = { writeHead() {}, setHeader() {}, on() {}, writableEnded: false, end(d) { this.writableEnded = true; resolve(JSON.parse(d)); } };
      svc.aiRoute('/ai/words', req, res);
    });
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.lines, [{ n: 2, t: [6.3, 6.8, 7.2] }]);
    assert.equal(out.model, 'gemini-3.8-flash');
    assert.equal(sent[0].b.contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.match(sent[0].b.contents[0].parts[1].text, /2 \[0:06\.2\] 君\|の\|声/);
  } finally { global.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); }
});
