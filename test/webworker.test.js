// 網頁版的雲端小幫手（web/worker.js）：AI 對時，和跟桌面版 lib/ai.js 共用的那一段有沒有一致
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
const load = () => import('../web/worker.js').then(m => m.default);
const post = (body, signal) => new Request('https://k.test/ai/align', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://k.test' }, body: JSON.stringify(body), signal });
const BODY = { videoId: 'aaaaaaaaaaa', lines: ['夢', '', '声'], duration: 100, title: 't', _cfg: { geminiKey: 'k', geminiModel: 'gemini-3.8-flash' } };
const ok = (rows) => J({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lines: rows }) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 } });
async function withFetch(fn, run) { const old = global.fetch; global.fetch = fn; try { return await run(); } finally { global.fetch = old; } }

test('AI 對時的提示詞、解析跟桌面版一樣', () => {
  const cut = (s, end) => s.slice(s.indexOf('const ALIGN_SYSTEM = ['), s.indexOf(end)).trim();
  assert.equal(cut(read('web/worker.js'), 'async function aiAlign('), cut(read('lib/ai.js'), 'function createAiService('));
});
test('AI 認歌名的提示詞、整理方式跟桌面版一樣', () => {
  const cut = (s, end) => s.slice(s.indexOf('const TITLE_SYSTEM = ['), s.indexOf(end)).trim();
  assert.equal(cut(read('web/worker.js'), 'async function aiTitle('), cut(read('lib/ai.js'), '// ---- AI 對時（Gemini'));
});
test('/ai/title：回傳跟桌面版一樣的格式', async () => {
  const w = await load(), sent = [];
  const req = (b) => new Request('https://k.test/ai/title', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://k.test' }, body: JSON.stringify({ ...b, _cfg: BODY._cfg }) });
  await withFetch(async (u, o) => { sent.push(JSON.stringify(JSON.parse(o.body))); return J({ candidates: [{ content: { parts: [{ text: '{"track":"「果てのない旅」","artist":"X","trackAlt":["Hate no Nai Tabi"],"tie":"動畫","sure":0.9}' }] } }] }); }, async () => {
    const j = await (await w.fetch(req({ title: '動畫 OP『果てのない旅』', author: 'ch', duration: 90 }), {})).json();
    assert.deepEqual([j.t.track, j.t.artist, j.t.trackAlt, j.t.tie, j.t.cover], ['果てのない旅', 'X', ['Hate no Nai Tabi'], '動畫', false]);
    assert.match((await (await w.fetch(req({ title: '' }), {})).json()).error, /沒有影片標題/);
  });
  assert.equal(sent.length, 1); assert.match(sent[0], /影片長度：90 秒/);
});
test('網頁版的搜尋結果解析跟桌面版一樣', () => {
  const cut = (s, end) => { const i = s.indexOf('const attr = '); return s.slice(i, s.indexOf(end, i)).replace(/^\s+/gm, '').replace(/\/\/.*$/gm, '').trim(); };
  const desk = cut(read('lib/web.js'), 'async function webSearch(').replace(/Buffer\.from\((.*), 'base64'\)\.toString\('utf8'\)/, 'b64utf8($1)').split('\n');
  const web = cut(read('web/static/web.js'), 'async function webSearch(').split('\n');
  const end = desk.lastIndexOf('return out;') + 2;   // 只比到 parseDdg 結束
  assert.deepEqual(web.slice(0, end), desk.slice(0, end));
});
test('/ai/align：先回應、再送結果；影片網址直接給 Gemini', async () => {
  const w = await load(), sent = [];
  await withFetch(async (u, o) => { sent.push({ u: String(u), b: JSON.parse(o.body) }); return ok([{ n: 1, start: 3, sure: 0.9 }, { n: 3, start: '0:09.5', sure: 0.5 }]); }, async () => {
    const r = await w.fetch(post(BODY), {});
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.match(text, /^\s/);           // 開頭的空白：讓手機瀏覽器知道連線還活著
    const j = JSON.parse(text);
    assert.deepEqual(j.times, [3, null, 9.5]);
    assert.equal(j.model, 'gemini-3.8-flash');
  });
  assert.equal(sent[0].b.contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
});
test('/ai/align：400 就拿掉一些設定再送；影片不能看就直接說', async () => {
  const w = await load(); let n = 0;
  await withFetch(async () => (++n < 3 ? J({ error: { message: 'Request contains an invalid argument.' } }, 400) : ok([{ n: 1, start: 3 }])), async () => {
    assert.equal((await (await w.fetch(post(BODY), {})).json()).times[0], 3); assert.equal(n, 3);
  });
  n = 0;
  await withFetch(async () => { n++; return J({ error: { message: 'The video is private.' } }, 400); }, async () => {
    assert.match((await (await w.fetch(post(BODY), {})).json()).error, /讀不到這部影片/); assert.equal(n, 1);
  });
});
test('/ai/align：手機按取消（斷線）時，對 Gemini 的請求也停掉、不換模型重送', async () => {
  const w = await load(); let n = 0, aborted = false;
  await withFetch((u, o) => { if (!o.body) return J({ models: [] }); n++; return new Promise((_, no) => o.signal.addEventListener('abort', () => { aborted = true; no(new Error('aborted')); })); }, async () => {
    const r = await w.fetch(post(BODY), {});
    const rd = r.body.getReader(); await rd.read(); await new Promise(x => setTimeout(x, 20));
    await rd.cancel(); await new Promise(x => setTimeout(x, 20));
  });
  assert.equal(aborted, true); assert.equal(n, 1);
});
test('/ai/align：沒有金鑰、影片 ID 不對、沒有歌詞', async () => {
  const w = await load();
  for (const [b, re] of [[{ ...BODY, _cfg: {} }, /Gemini 金鑰/], [{ ...BODY, videoId: 'x' }, /影片 ID/], [{ ...BODY, lines: [''] }, /沒有歌詞/]])
    assert.match((await (await w.fetch(post(b), {})).json()).error, re);
});

test('影片字幕：player 送到 www.youtube.com（不帶 YouTube Music 的來源），字幕只准從 timedtext 下載', async () => {
  const w = await load(), sent = [], H = { 'Content-Type': 'application/json', Origin: 'https://k.test' };
  const get = (u) => w.fetch(new Request('https://k.test/ytcc?url=' + encodeURIComponent(u), { headers: { Origin: 'https://k.test' } }), {});
  await withFetch(async (u, o) => { sent.push([String(u), o.headers]); return J({ events: [] }); }, async () => {
    const r = await w.fetch(new Request('https://k.test/ytm', { method: 'POST', headers: H, body: JSON.stringify({ ep: 'player', payload: { videoId: 'aaaaaaaaaaa' } }) }), {});
    assert.equal(r.status, 200);
    assert.match(sent[0][0], /^https:\/\/www\.youtube\.com\/youtubei\/v1\/player\?/); assert.equal(sent[0][1].Origin, undefined);
    assert.equal((await get('https://www.youtube.com/api/timedtext?v=a&fmt=json3')).status, 200);
    for (const bad of ['https://www.youtube.com/watch?v=a', 'https://evil.test/api/timedtext', 'http://www.youtube.com/api/timedtext', 'https://a:b@www.youtube.com/api/timedtext', 'x']) assert.equal((await get(bad)).status, 400, bad);
    assert.equal(sent.length, 2);
  });
});
test('手機取消查字典、翻譯：對 AI 的請求也停掉，不會換模型再送', async () => {
  const w = await load();
  for (const [path, body] of [['dict', { word: { surface: '夢' }, line: '夢' }], ['translate', { lines: ['夢'] }]]) {
    for (const cfg of [{ claudeKey: 'k' }, { deepseekKey: 'k' }, { geminiKey: 'k', geminiModel: 'gemini-3.8-flash' }]) {
      let n = 0, stopped = 0;
      await withFetch((u, o) => { if (!o.body) return J({ models: [] }); n++; return new Promise((_, no) => o.signal.addEventListener('abort', () => { stopped++; no(o.signal.reason); })); }, async () => {
        const ac = new AbortController();
        const r = await w.fetch(new Request('https://k.test/ai/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://k.test' }, body: JSON.stringify({ ...body, _cfg: cfg }), signal: ac.signal }), {});
        const done = r.text(); for (let i = 0; i < 50 && !n; i++) await new Promise(q => setTimeout(q, 5));
        ac.abort(); assert.match(await done, /已取消/);
      });
      assert.deepEqual([n, stopped], [1, 1], path + JSON.stringify(cfg));
    }
  }
});
test('網頁版的快取：即時資料（worker.js 轉送的網址）都不能存進手機快取', () => {
  const API = Function('return ' + read('web/static/sw.js').match(/const API = (.*);/)[1])();
  const api = read('web/worker.js').match(/const api = \/\^\\\/\((.*)\)\$\/\.test/)[1];
  const paths = api.replace(/\\\//g, '/').replace(/(\w+\/)\(([^)]*)\)/g, (_, a, b) => b.split('|').map(x => a + x).join('|')).split('|');
  assert.ok(paths.includes('ytcc') && paths.includes('ai/align') && paths.includes('lrclib/get'), paths.join());
  for (const p of paths) assert.ok(API.test('/' + p), p);
  for (const p of ['/', '/zhtw.js', '/app.js', '/jlpt.js']) assert.ok(!API.test(p), p + ' 要能離線用');
});
