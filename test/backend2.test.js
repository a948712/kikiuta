const test = require('node:test');
const assert = require('node:assert/strict');
const { pickJson } = require('../lib/ai');
const { unent } = require('../lib/web');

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
  const { createAiService } = require('../lib/ai');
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
