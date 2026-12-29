// 網頁版的雲端小幫手（src/worker）：AI、影片字幕、取消
const test = require('node:test');
const assert = require('node:assert/strict');
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
const load = () => import('../src/worker/index.ts').then(m => m.default);
const post = (body, signal) => new Request('https://k.test/ai/align', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://k.test' }, body: JSON.stringify(body), signal });
const BODY = { videoId: 'aaaaaaaaaaa', lines: ['夢', '', '声'], duration: 100, title: 't', _cfg: { geminiKey: 'k', geminiModel: 'gemini-3.8-flash' } };
const ok = (rows) => J({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lines: rows }) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 } });
async function withFetch(fn, run) { const old = global.fetch; global.fetch = fn; try { return await run(); } finally { global.fetch = old; } }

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
test('網頁版的快取：即時資料（小幫手轉送的網址）不存進手機，畫面檔案要能離線用', async () => {
  const { isApi } = await import('../src/worker/routes.ts');
  for (const p of ['/ytcc', '/zh', '/ai/align', '/lrclib/get']) assert.ok(isApi(p), p);
  for (const p of ['/', '/zhtw.js', '/main.js', '/zh/x', '/ai/unknown']) assert.ok(!isApi(p), p + ' 要能離線用');
});
test('/tts：只回聲音；被限流（回網頁）就說失敗；別的網站不能用', async () => {
  const w = await load(), sent = [], get = (h = {}) => new Request('https://k.test/tts?q=' + encodeURIComponent('夢'), { headers: { 'Sec-Fetch-Site': 'same-origin', ...h } });
  await withFetch(async (u) => { sent.push(new URL(String(u))); return new Response('mp3', { headers: { 'Content-Type': 'audio/mpeg' } }); }, async () => {
    const r = await w.fetch(get(), {});
    assert.deepEqual([r.status, r.headers.get('content-type'), await r.text()], [200, 'audio/mpeg', 'mp3']);
  });
  assert.deepEqual([sent[0].hostname, sent[0].searchParams.get('tl'), sent[0].searchParams.get('q')], ['translate.googleapis.com', 'ja', '夢']);
  await withFetch(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }), async () => assert.equal((await w.fetch(get(), {})).status, 502));
  assert.equal((await w.fetch(get({ 'Sec-Fetch-Site': 'cross-site' }), {})).status, 403);
});
test('轉送功能有次數限制：每個網路、每個功能分開算，/raw 另外算；超過就不轉送', async () => {
  const w = await load(), H = { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://k.test' };
  const lim = (max) => { const n = {}; return { n, limit: async ({ key }) => ({ success: (n[key] = (n[key] || 0) + 1) <= max }) }; };
  const env = { API_LIMIT: lim(2), RAW_LIMIT: lim(1) }; let sent = 0;
  const go = async (p, ip = '1.1.1.1', body) => (await w.fetch(new Request('https://k.test' + p, { method: body ? 'POST' : 'GET', headers: { ...H, 'cf-connecting-ip': ip }, body: body && JSON.stringify(body) }), env)).status;
  await withFetch(async () => { sent++; return new Response('{}', { headers: { 'Content-Type': 'text/html' } }); }, async () => {
    const three = async (p, body) => [await go(p, undefined, body), await go(p, undefined, body), await go(p, undefined, body)];
    for (const p of ['/lrclib/search?q=a', '/jisho?keyword=a', '/zh?q=a&sl=ja', '/ytcc?url=' + encodeURIComponent('https://www.youtube.com/api/timedtext?v=1')]) { sent = 0; assert.deepEqual(await three(p), [200, 200, 429], p); assert.equal(sent, 2, p); }
    assert.deepEqual((await three('/tts?q=a')).map(s => s === 429), [false, false, true]);
    assert.deepEqual(await three('/ytm', { ep: 'search', payload: {} }), [200, 200, 429]);
    assert.deepEqual(await three('/ai/config', {}), [200, 200, 429]);
    assert.deepEqual([await go('/raw?url=https://a.example/'), await go('/raw?url=https://b.example/')], [200, 429]);
    assert.equal(await go('/jisho?keyword=a', '2.2.2.2'), 200);   // 別的網路不受影響
  });
  assert.ok(!Object.keys(env.API_LIMIT.n).some(k => k.startsWith('/raw')));
});
test('次數限制：IPv6 同一段算同一個人', async () => {
  const { netOf } = await import('../src/worker/limit.ts'), n = (ip) => netOf(new Request('https://k.test', { headers: ip ? { 'cf-connecting-ip': ip } : {} }));
  assert.equal(n('2001:db8:1:2:3:4:5:6'), n('2001:0DB8:1:2::9')); assert.notEqual(n('2001:db8:1:2::1'), n('2001:db8:1:3::1'));
  assert.equal(n('2001:db8::1'), '2001:db8:0:0'); assert.equal(n('1.2.3.4'), '1.2.3.4'); assert.equal(n(''), 'x');
});
test('wrangler.toml：程式用到的次數限制都有設定，編號不重複', () => {
  const toml = require('fs').readFileSync(require('path').join(__dirname, '../web/wrangler.toml'), 'utf8');
  for (const name of ['SYNC_LIMIT', 'API_LIMIT', 'RAW_LIMIT']) assert.ok(toml.includes(`name = "${name}"`), name);
  const ids = [...toml.matchAll(/namespace_id = "(\d+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length);
});
