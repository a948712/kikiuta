// 查過的字典、Google 翻譯存在硬碟（src/desktop/netcache.ts）：再查不用連網路；空的、錯誤的、過期的不能用
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const https = require('https');
const { createNetCache } = require('../src/desktop/netcache.ts');
const { proxyJisho, proxyZh } = require('../src/desktop/web.ts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kk-net-'));
const DAY = 24 * 3600 * 1000;

test('存了可以拿回一樣的內容；過期、壞掉的拿不到；太多時留最新的', async () => {
  const dir = tmp();
  let t = Date.now();
  const c = createNetCache({ getUserDataDir: () => dir, max: 2, now: () => t });
  assert.strictEqual(await c.get('u1'), null);
  assert.strictEqual(await c.put('u1', Buffer.from('{"a":"字"}')), true);
  assert.strictEqual((await c.get('u1')).toString(), '{"a":"字"}');
  assert.strictEqual(await c.put('u2', Buffer.from('<html>')), false, '不是 JSON 不存');
  assert.strictEqual(await c.put('u2', Buffer.from('{"data":[]}'), j => j.data.length > 0), false, '空的不存');
  assert.strictEqual(await c.get('u2'), null);
  t += 31 * DAY;
  assert.strictEqual(await c.get('u1'), null, '過期');
  t -= 31 * DAY;
  const d = path.join(dir, 'netcache');
  await c.put('u3', Buffer.from('3')); await c.put('u4', Buffer.from('4'));
  const at = (u, s) => { const f = path.join(d, require('crypto').createHash('sha1').update(u).digest('hex') + '.json'); fs.utimesSync(f, s, s); return f; };
  at('u1', t / 1000 - 300); at('u3', t / 1000 - 200); fs.writeFileSync(at('u4', t / 1000 - 100), '{壞掉');
  assert.strictEqual(await c.get('u4'), null, '壞掉的檔案');
  fs.writeFileSync(path.join(d, 'x.json.1.1.tmp'), '');
  await c.prune();
  assert.strictEqual(fs.readdirSync(d).length, 2);
  assert.strictEqual(await c.get('u1'), null, '最舊的刪掉了');
  assert.strictEqual((await c.get('u3')).toString(), '3');
});

// 假的 https.get：依序回 replies 裡的 [狀態, 內容]
function fakeHttps(t, replies) {
  const asked = [], real = https.get;
  https.get = (url, o, cb) => {
    asked.push(url);
    const [status, body] = replies.shift(), req = new EventEmitter();
    req.destroy = () => {};
    setImmediate(() => { const up = new PassThrough(); up.statusCode = status; up.complete = true; cb(up); up.end(body); setImmediate(() => req.emit('close')); });
    return req;
  };
  t.after(() => { https.get = real; });
  return asked;
}
const ask = (fn, query, cache) => new Promise((resolve) => {
  const res = new PassThrough(), out = [];
  res.writeHead = (s) => { res.status = s; };
  res.on('data', d => out.push(d)); res.on('end', () => setTimeout(() => resolve([res.status, Buffer.concat(out).toString()]), 30));
  fn(query, res, cache);
});

test('字典、翻譯：同一個字第二次不連網路；錯誤和空的結果下次會再問', async (t) => {
  const dir = tmp(), cache = createNetCache({ getUserDataDir: () => dir });
  const good = '{"data":[{"slug":"猫"}]}', zh = '[[["貓","猫"]]]';
  const asked = fakeHttps(t, [[200, good], [500, '{}'], [200, '{"data":[]}'], [200, good], [200, zh], [429, '']]);
  assert.deepStrictEqual(await ask(proxyJisho, 'keyword=a', cache), [200, good]);
  assert.deepStrictEqual(await ask(proxyJisho, 'keyword=a', cache), [200, good]);
  assert.strictEqual(asked.length, 1);
  assert.strictEqual((await ask(proxyJisho, 'keyword=b', cache))[0], 500);
  assert.strictEqual((await ask(proxyJisho, 'keyword=b', cache))[1], '{"data":[]}');
  assert.strictEqual((await ask(proxyJisho, 'keyword=b', cache))[1], good);
  assert.strictEqual(asked.length, 4);
  assert.deepStrictEqual(await ask(proxyZh, 'sl=ja&q=%E7%8C%AB', cache), [200, zh]);
  assert.deepStrictEqual(await ask(proxyZh, 'sl=ja&q=%E7%8C%AB', cache), [200, zh]);
  assert.strictEqual((await ask(proxyZh, 'sl=en&q=cat', cache))[0], 429, '日翻中、英翻中分開；被限流的狀態照樣傳回去');
  assert.strictEqual(asked.length, 6);
});
