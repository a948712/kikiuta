// 資料檔的內容壞掉時：用自動備份補回來，不會被當成「沒有資料」而蓋掉
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDataStore } = require('../lib/datastore');

const hex = (k) => Buffer.from(k).toString('hex') + '.json';
// files ＝ { 'data/library': 內容, 'backups/2026-12-20/library': 內容 }
function setup(files, now = new Date(2026, 11, 23)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-dmg-'));
  for (const [k, v] of Object.entries(files)) {
    const f = path.join(dir, path.dirname(k), path.basename(k).startsWith('x') ? path.basename(k) : hex(path.basename(k)));
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v);
  }
  const make = () => createDataStore({ getUserDataDir: () => dir, now: () => now });
  return { dir, make, read: (p) => fs.readFileSync(path.join(dir, path.dirname(p), hex(path.basename(p))), 'utf8'), ls: (p) => fs.readdirSync(path.join(dir, p)) };
}
const quiet = (fn) => { const e = console.error; console.error = () => {}; try { return fn(); } finally { console.error = e; } };
const get = async (s, url) => { let body = ''; await s.dataRoute(url, { method: 'GET' }, { writeHead() {}, setHeader() {}, end(b) { body = String(b || ''); } }); return JSON.parse(body); };

test('歌曲清單的檔案變成空白或寫到一半：換成最近一份好的自動備份，壞檔留著', async () => {
  for (const bad of ['', '\0'.repeat(500), '{"a":{"title":"夜に']) {
    const s = setup({ 'data/library': bad, 'data/vocab': '{"夢":{}}', 'backups/2026-12-22/library': '\0\0', 'backups/2026-12-21/library': '{"a":1,"b":2}', 'backups/2026-12-20/library': '{"a":1}' });
    const a = s.make(), day = quiet(() => a.dailyBackup());
    assert.equal(a.load().get('library'), '{"a":1,"b":2}');
    assert.equal(a.load().get('vocab'), '{"夢":{}}');
    assert.equal(s.read('data/library'), '{"a":1,"b":2}');
    assert.ok(s.ls('data').includes(hex('library') + '.corrupt'));
    const j = await get(a, '/data/all');
    assert.deepEqual([j.repaired, j.broken], [[{ name: '歌曲清單', from: '2026-12-21' }], []]);
    assert.deepEqual((await get(a, '/data/all')).repaired, []);   // 只說一次：還原備份後重新整理畫面，不要再說「資料檔壞了」
    // 今天的自動備份是補好之後的內容，不含壞檔
    assert.equal(day, '2026-12-23');
    assert.equal(s.read('backups/2026-12-23/library'), '{"a":1,"b":2}');
    assert.ok(!s.ls('backups/2026-12-23').some(n => n.endsWith('.corrupt')));
    // 再開一次：已經好了，不再提
    assert.deepEqual((await get(s.make(), '/data/all')).repaired, []);
  }
});

test('連續很多天都壞掉（舊版留下的）：沒有好的備份就從空的開始，並說明；快取壞掉不用說', async () => {
  const s = setup({ 'data/vocab': '', 'data/aiDict': '{', 'backups/2026-12-22/vocab': '' });
  const a = s.make(); quiet(() => a.load());
  assert.deepEqual([...a.load().keys()], []);
  assert.deepEqual((await get(a, '/data/all')).repaired, [{ name: '單字本', from: null }]);
  assert.deepEqual(s.ls('data').sort(), [hex('aiDict') + '.corrupt', hex('vocab') + '.corrupt'].sort());
  await a.apply({ set: { vocab: '{"新":{}}' } });   // 之後照常存
  assert.equal(s.make().load().get('vocab'), '{"新":{}}');
});

test('名稱很長的資料（檔名是雜湊）壞掉也能從備份補', () => {
  const key = 'zh:' + 'あ'.repeat(60), name = 'x' + require('node:crypto').createHash('sha256').update(key).digest('hex') + '.json';
  const s = setup({ [`data/${name}`]: '{"key":', [`backups/2026-12-22/${name}`]: JSON.stringify({ key, raw: '{"1":"夢"}' }) });
  const a = s.make(); quiet(() => a.load());
  assert.equal(a.load().get(key), '{"1":"夢"}');
});

test('還原的那份備份：重要的檔案壞了就不還原；只有快取壞掉照樣還原，快取留目前的', async () => {
  const s = setup({ 'data/library': '{"now":1}', 'data/aiDict': '{"now":1}', 'data/extra': '1',
    'backups/2026-12-20/library': '{', 'backups/2026-12-21/library': '{"old":1}', 'backups/2026-12-21/aiDict': '{' });
  const a = s.make();
  await assert.rejects(a.restoreBackup('2026-12-20'), /歌曲清單.*壞了/);
  assert.equal(a.load().get('library'), '{"now":1}');
  await a.restoreBackup('2026-12-21');
  assert.deepEqual(Object.fromEntries(s.make().load()), { library: '{"old":1}', aiDict: '{"now":1}' });
});

test('全新安裝一啟動就標記「已搬移」，之後連接埠才可以換', () => {
  const s = setup({});
  assert.equal(s.make().isMigrated(), false);
  s.make().markMigrated();
  assert.equal(s.make().isMigrated(), true);
});
