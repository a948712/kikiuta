// AI 花費：斷線、逾時、忙碌時到底送出幾次請求（送到之後才斷線的話，對方可能已經算完、照樣收錢）。
// 桌面版（lib/ai.js）和手機網頁版（web/worker.js）各跑一次；網路都是假的
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { Readable } = require('stream');
const { createAiService } = require('../lib/ai.js');
const NO_WEB = fs.existsSync(path.join(__dirname, '../web/worker.js')) ? false : '這個資料夾沒有手機網頁版（web/）';

const KEYS = { geminiKey: 'k', deepseekKey: 'k', claudeKey: 'k' };
const GEM = ['gemini-3.8-flash', 'gemini-3.6-flash'];
const LINES = { lines: ['夜空を見た', '夢を見た'] };
const ALIGN = { videoId: 'aaaaaaaaaaa', lines: ['夜空を見た'], duration: 100 };
const DICT = { word: { surface: '夢', basic: '夢' }, line: '夢を見た' };

// 桌面版：直接呼叫 /ai/…；網頁版：金鑰跟著請求一起送
async function desktop(p, body, cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-spend-'));
  try {
    fs.writeFileSync(path.join(dir, 'ai.json'), JSON.stringify({ ...KEYS, ...cfg }));
    const svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
    const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.method = 'POST';
    return JSON.parse(await new Promise(done => svc.aiRoute(p, req, { writeHead() {}, on() {}, end: (b) => done(String(b)) })));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function web(p, body, cfg) {
  const w = (await import('../web/worker.js')).default;
  const r = await w.fetch(new Request('https://k.test' + p, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://k.test' }, body: JSON.stringify({ ...body, _cfg: { ...KEYS, ...cfg } }),
  }), {});
  return JSON.parse(await r.text());
}

// 假的網路：act(model, o) 回答每一次產生內容的請求。list＝模型清單怎麼回；short＝要縮短成 1 毫秒的等待
// （再試一次前的 2.5 秒）。tick(秒) 讓時鐘往前跳，代表已經等了那麼久
let skew = 0;
const tick = (s) => { skew += s * 1000; };
async function run(call, [p, body, cfg], act, { list, short = 2500 } = {}) {
  const asked = [], old = { fetch: global.fetch, st: global.setTimeout, now: Date.now };
  Date.now = () => old.now() + skew;
  global.setTimeout = (f, ms, ...a) => old.st(f, ms === short ? 1 : ms, ...a);
  global.fetch = async (url, o = {}) => {
    if (/\/models\?/.test(String(url))) return list ? list() : new Response(JSON.stringify({ models: GEM.map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }));
    const model = (String(url).match(/models\/([^:]+):/) || [])[1] || JSON.parse(o.body).model;
    asked.push(model);
    return act(model, o);
  };
  try { return { asked, r: await call(p, body, cfg) }; } finally { global.fetch = old.fetch; global.setTimeout = old.st; Date.now = old.now; }
}

// 回應讀到一半斷線
const half = (sse) => () => new Response(new ReadableStream({
  start(c) {
    c.enqueue(new TextEncoder().encode(sse
      ? 'event: message_start\ndata: {"type":"message_start","message":{"id":"m","type":"message","role":"assistant","model":"x","content":[],"usage":{"input_tokens":10,"output_tokens":1}}}\n\n'
      : '{"candidates":[{"content":'));
    setTimeout(() => c.error(Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } })), 5);
  },
}), { headers: { 'content-type': sse ? 'text/event-stream' : 'application/json' } });
const fail = (code, sec = 0) => () => { tick(sec); throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); };
const status = (n, message = 'x') => () => new Response(JSON.stringify({ type: 'error', error: { type: 'e', message } }), { status: n, headers: { 'content-type': 'application/json' } });

for (const [name, call, sse, skip] of [['桌面版', desktop, true, false], ['網頁版', web, false, NO_WEB]]) {
  const tr = (provider) => ['/ai/translate', LINES, { provider }];
  const jobs = [['Gemini', tr('gemini'), half()], ['DeepSeek', tr('deepseek'), half()], ['Claude', tr('claude'), half(sse)], ['AI 對時', ['/ai/align', ALIGN, {}], half()]];

  test(`${name}：回應讀到一半斷線，只送一次，不重送、不換模型`, { skip }, async () => {
    for (const [who, job, act] of jobs) {
      const { asked, r } = await run(call, job, act);
      assert.equal(asked.length, 1, `${who} 送了 ${asked.join('、')}`);
      assert.match(r.error, /連線中斷了，請再試一次/, who);
    }
  });

  test(`${name}：等了一陣子才斷線（對方可能已經在算）也不重送`, { skip }, async () => {
    for (const [who, job] of jobs) {
      const { asked, r } = await run(call, job, fail('ECONNRESET', 20));
      assert.equal(asked.length, 1, `${who} 送了 ${asked.join('、')}`);
      assert.match(r.error, /連線中斷了/, who);
    }
  });

  test(`${name}：根本沒連上才自動再試一次，不換模型`, { skip }, async () => {
    for (const [who, job] of jobs) {
      const { asked, r } = await run(call, job, fail('ENOTFOUND'));
      assert.equal(asked.length, 2, `${who} 送了 ${asked.join('、')}`);
      assert.equal(new Set(asked).size, 1, who);
      assert.match(r.error, /連不到/, who);
    }
  });

  test(`${name}：Claude 自動模式不會用到 Opus；太忙時每個模型最多兩次`, { skip }, async () => {
    const S = 'claude-sonnet-5-5', H = 'claude-haiku-5-5';
    let x = await run(call, tr('claude'), status(529));
    assert.deepEqual(x.asked, [S, S, H, H]);
    x = await run(call, tr('claude'), status(429));
    assert.deepEqual(x.asked, [S, H]);
    x = await run(call, ['/ai/dict', DICT, { provider: 'claude' }], status(429));
    assert.deepEqual(x.asked, [H, S]);
    // 自己選 Opus 還是可以用
    x = await run(call, ['/ai/translate', LINES, { provider: 'claude', claudeModel: 'claude-opus-5-5' }], status(429));
    assert.deepEqual(x.asked, ['claude-opus-5-5']);
    // 設定畫面的花費預估要用自動模式真正會用的模型
    x = await run(call, ['/ai/config', {}, { provider: 'claude' }], status(500));
    assert.equal(x.r.auto.claude, S);
    assert.ok(x.r.models.claude.includes('claude-opus-5-5'));
  });

  test(`${name}：Gemini 模型清單抓到一半斷線（不用錢），照樣用內建清單翻譯`, { skip }, async () => {
    const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '1|夜空\n2|夢' }] } }] }));
    const { r } = await run(call, tr('gemini'), ok, { list: half() });
    assert.deepEqual(r.lines, ['夜空', '夢']);
  });
}

test('桌面版：連線逾時（沒連上）等很久也算沒送到，可以再試一次', async () => {
  const { asked, r } = await run(desktop, ['/ai/translate', LINES, { provider: 'gemini' }], fail('UND_ERR_CONNECT_TIMEOUT', 10));
  assert.deepEqual(asked, [GEM[0], GEM[0]]);
  assert.match(r.error, /連不到 Gemini/);
});
test('桌面版：Claude 太久沒回應，只送一次', async () => {
  const hang = (m, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))));
  const { asked, r } = await run(desktop, ['/ai/translate', LINES, { provider: 'claude' }], hang, { short: 5 * 60 * 1000 });
  assert.equal(asked.length, 1);
  assert.match(r.error, /Claude 太久沒有回應/);
});
test('網頁版：Claude、DeepSeek 太久沒回應，只送一次', { skip: NO_WEB }, async () => {
  const slow = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
  for (const provider of ['claude', 'deepseek']) {
    const { asked, r } = await run(web, ['/ai/translate', LINES, { provider }], slow);
    assert.equal(asked.length, 1);
    assert.match(r.error, /太久沒有回應/);
  }
});
test('自動模式的模型順序，網頁版跟桌面版一樣', { skip: NO_WEB }, () => {
  const cut = (f) => { const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'), i = s.indexOf('const AUTO_ORDER = {'); return s.slice(i, s.indexOf('\n};', i)); };
  assert.ok(cut('lib/ai.js').includes('claude-sonnet'));
  assert.equal(cut('web/worker.js'), cut('lib/ai.js'));
});
