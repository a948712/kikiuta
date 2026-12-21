// AI 對時：解析 Gemini 回的時間（lib/ai.js）與整理成新歌詞（src/aialign-core.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { alignParse, alignTime, alignPrompt } = require('../lib/ai.js');
const A = require('../src/aialign-core.js');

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
  const { createAiService } = require('../lib/ai.js');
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
  const { createAiService } = require('../lib/ai.js');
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
  const { alignParse } = require('../lib/ai.js');
  if (!alignParse) return;   // 沒匯出就略過
  let r = alignParse('{"lines":[{"n":1,"start":4.2,"sure":0.8},{"n":2,"start":"0:09.5","sure":null},{"n":3,"sta', 3, 200);
  assert.deepEqual(r.times, [4.2, 9.5, null]);
  assert.equal(r.sure[1], null);
  r = alignParse('```json\n[{"n":1,"start":"12,5 秒"}]\n```', 1, 200);
  assert.deepEqual(r.times, [12.5]);
});
