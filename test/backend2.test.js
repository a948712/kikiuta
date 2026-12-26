const test = require('node:test');
const assert = require('node:assert/strict');
const { pickJson } = require('../src/ai/parse.ts');
const { unent } = require('../src/shared/webpage.ts');

test('pickJson：一堆沒關的「{」也很快結束', () => {
  const t0 = Date.now();
  assert.equal(pickJson('{'.repeat(100000)), null);
  assert.ok(Date.now() - t0 < 200, `花了 ${Date.now() - t0}ms`);
  const t1 = Date.now();
  assert.deepEqual(pickJson('{'.repeat(100000) + '{"a":1}'), { a: 1 });
  assert.ok(Date.now() - t1 < 200, `花了 ${Date.now() - t1}ms`);
});

test('pickJson：整段是 JSON、前面有沒關的括號或引號、超過長度上限', () => {
  assert.deepEqual(pickJson('  {"a":[1,{"b":"}"}]}  '), { a: [1, { b: '}' }] });
  assert.deepEqual(pickJson('說明 { 還沒寫完\n{"ok":true}'), { ok: true });
  assert.deepEqual(pickJson('他說"{嗨 {"ok":2}'), { ok: 2 });
  assert.equal(pickJson('[1,2]'), null);
  assert.equal(pickJson('x'.repeat(200000) + '{"late":1}'), null);
});

test('unent：不合法的數字字元參照原樣保留', () => {
  assert.equal(unent('&#x41;&#66;&amp;'), 'AB&');
  for (const bad of ['&#0;', '&#x110000;', '&#xD800;', '&#57343;', '&#99999999999;'])
    assert.equal(unent(bad), bad);
  assert.equal(unent('&#x1F600;'), '😀');
});

test('AI 金鑰：檔案只有自己能讀、解密過的設定會快取、Linux basic_text 當成沒加密', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { createAiService } = require('../src/desktop/ai.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ai2-'));
  try {
    let n = 0, backend = 'gnome_libsecret';
    const ss = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from('X' + s),
      decryptString: (b) => { n++; return b.toString().slice(1); },
      getSelectedStorageBackend: () => backend,
    };
    const svc = createAiService({ getUserDataDir: () => dir, safeStorage: ss });
    svc.aiSave({ geminiKey: 'AIzaSECRET' });
    const file = path.join(dir, 'ai.json');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const a = svc.aiLoad(); a.geminiKey = 'changed';
    assert.equal(svc.aiLoad().geminiKey, 'AIzaSECRET');   // 改回傳的物件不會改到快取
    assert.equal(n, 1);
    svc.aiSave(svc.aiLoad());
    svc.aiLoad();
    assert.equal(n, 2);                                    // 存檔後重新讀一次
    if (process.platform === 'linux') {
      backend = 'basic_text';
      assert.equal(svc.aiLoad().geminiKey, 'AIzaSECRET');  // 以前加密的還解得開
      svc.aiSave({ deepseekKey: 'sk-plain' });   // 用 DeepSeek：Gemini 金鑰會讓 /ai/config 去抓模型清單
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).deepseekKey, 'sk-plain');
      const { EventEmitter } = require('events');
      const req = new EventEmitter(); req.method = 'POST';
      const res = new EventEmitter(); let out = '';
      Object.assign(res, { writableEnded: false, destroyed: false, writeHead() {}, end(s) { out = s; this.writableEnded = true; } });
      const p = svc.aiRoute('/ai/config', req, res);
      req.emit('data', Buffer.from('{}')); req.emit('end');
      await p;
      assert.equal(JSON.parse(out).encrypted, false);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('網頁轉文字：script 裡的 <script 字串、有屬性的 <br>、註解', () => {
  const { htmlToLines } = require('../src/shared/webpage.ts');
  // 以前後面的歌詞整段不見
  assert.deepEqual(htmlToLines(`<p>前</p><script>window.jQuery||document.write('<script src="a.js"><\\/script>')</script><p>夢を見ていた</p><p>君の声</p>`).lines,
    ['前', '夢を見ていた', '君の声']);
  // 以前兩行黏成一行
  assert.deepEqual(htmlToLines('<p>夢を見ていた<br class="sp">君の声<br clear="all" />明日</p>').lines, ['夢を見ていた', '君の声', '明日']);
  assert.deepEqual(htmlToLines('<!--[if !IE]><!--><p>一</p><!--<![endif]--><!-- <span>舊的</span> <script> --><p>二&hellip;</p><!-->三').lines, ['一', '二…', '三']);
  const t0 = Date.now();
  htmlToLines('<!--'.repeat(500000)); htmlToLines('<script>'.repeat(250000)); htmlToLines('<script></script '.repeat(100000));
  assert.ok(Date.now() - t0 < 3000, `花了 ${Date.now() - t0} 毫秒`);
});

test('網頁編碼：Content-Type 的 charset 有引號', () => {
  const { decodeHtml } = require('../src/shared/webpage.ts');
  assert.equal(decodeHtml({ type: 'text/html; charset="Shift_JIS"', body: Buffer.from([0x96, 0xb2]) }), '夢');
});

test('搜尋結果：排除的網站只比對主機名稱（marumaru-x.com 不是 x.com）', () => {
  const { NOT_LYRICS } = require('../src/shared/webpage.ts');
  for (const u of ['https://x.com/a/status/1', 'https://www.youtube.com/watch?v=1', 'https://open.spotify.com/track/1', 'https://music.apple.com/tw/album/1',
    'https://youtu.be/1', 'https://www.bing.com/ck/a?x=1', 'https://www.kkbox.com/tw/tc/song/abc', 'https://www.facebook.com'])
    assert.equal(NOT_LYRICS.test(u), true, u);
  for (const u of ['https://www.marumaru-x.com/japanese-song/play-1', 'https://example.com/?ref=x.com/', 'https://blog.example.tw/spotify-hot-lyrics'])
    assert.equal(NOT_LYRICS.test(u), false, u);
});

test('fetchBuf：網址的帳號部分不合法時只回報錯誤，期限到了不會丟出沒接住的例外', async () => {
  const { fetchBuf } = require('../src/desktop/ssrf.ts');
  const got = [];
  const on = (e) => got.push(e);
  process.prependListener('uncaughtException', on);
  try {
    await assert.rejects(fetchBuf('http://%ff@example.com/', { lookupFn: async () => [{ address: '93.184.216.34', family: 4 }], deadline: Date.now() + 60 }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(got.length, 0);
  } finally { process.off('uncaughtException', on); }
});

test('fetchBuf：轉到別的網站不帶 cookie 和授權標頭，同一個網站照樣帶', async () => {
  const http = require('http'), { EventEmitter } = require('events');
  const { fetchBuf } = require('../src/desktop/ssrf.ts');
  const real = http.get, seen = [];
  // 假的網路：a.example/1 → a.example/2 → b.example/3 → a.example/4
  const next = { '/1': '/2', '/2': 'http://b.example/3', '/3': 'http://a.example/4' };
  http.get = (u, opt, cb) => {
    seen.push([u.host + u.pathname, opt.headers]);
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => {
      const up = new EventEmitter(); up.resume = () => {};
      up.headers = next[u.pathname] ? { location: next[u.pathname] } : {}; up.statusCode = next[u.pathname] ? 302 : 200;
      cb(up); setImmediate(() => { up.emit('data', Buffer.from('ok')); up.emit('end'); });
    });
    return req;
  };
  try {
    const r = await fetchBuf('http://a.example/1', { headers: { Cookie: 'a=1', authorization: 'x', 'X-Other': 'y' }, lookupFn: async () => [{ address: '93.184.216.34', family: 4 }] });
    assert.equal(r.body.toString(), 'ok');
    assert.deepEqual(seen.map(([u, h]) => [u, h.Cookie, h.authorization, h['X-Other']]), [
      ['a.example/1', 'a=1', 'x', 'y'], ['a.example/2', 'a=1', 'x', 'y'], ['b.example/3', undefined, undefined, 'y'], ['a.example/4', undefined, undefined, 'y']]);
  } finally { http.get = real; }
});
