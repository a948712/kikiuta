// 資料檔的內容壞掉時：用自動備份補回來，不會被當成「沒有資料」而蓋掉
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDataStore } = require('../src/desktop/datastore.ts');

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
    const a = s.make(), day = await quiet(() => a.dailyBackup());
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

// ---------- 開程式先讀設定、歌曲清單，每首歌一份的翻譯和聽寫成績之後再讀 ----------
const ask = async (s, url, headers = {}) => { let body = ''; await s.dataRoute(url.split('?')[0], { method: 'GET', url, headers }, { writeHead() {}, setHeader() {}, end(b) { body = String(b || ''); } }); return JSON.parse(body); };
const FIRST = { 'x-part': 'first' };
const SONGS = { 'data/library': '{"a":1}', 'data/vocab': '{}', 'data/zh:a': '["甲"]', 'data/zhai:a': '["AI甲"]', 'data/dict:a': '{"1":"ok"}', 'data/zh:b': '["乙"]' };
const migrate = (s) => fs.writeFileSync(path.join(s.dir, 'data', '.migrated'), '');

test('分兩次讀：先給的沒有每首歌的翻譯，之後給的補齊；合起來跟一次全部讀一樣', async () => {
  const s = setup(SONGS); migrate(s);
  const a = s.make(); a.prepareFirst();
  const one = await ask(a, '/data/all', FIRST), again = await ask(a, '/data/all', FIRST);
  assert.deepEqual(one, again, '先準備好的跟當場做的一樣');
  assert.deepEqual(Object.keys(one.data).sort(), ['library', 'vocab']);
  assert.ok(['zh:', 'zhai:', 'dict:'].every(p => one.later.includes(p)) && one.edit === true);
  const b = await ask(a, '/data/later?id=a');
  assert.deepEqual(b.data, { 'zh:a': '["甲"]', 'zhai:a': '["AI甲"]', 'dict:a': '{"1":"ok"}' });
  const two = await ask(a, '/data/later');
  assert.deepEqual({ ...one.data, ...two.data }, (await ask(s.make(), '/data/all')).data);
  assert.equal(Object.keys({ ...one.data, ...two.data }).length, 6);
  assert.equal((await ask(s.make(), '/data/all')).later, undefined, '沒說要分兩次的（舊的畫面、備份）一次全部給');
});

test('還沒搬完舊資料時：全部一起給（畫面要知道哪些已經有了）', async () => {
  const j = await ask(setup(SONGS).make(), '/data/all', FIRST);
  assert.equal(j.migrated, false); assert.equal(j.later, undefined); assert.equal(Object.keys(j.data).length, 6);
});

test('還沒讀到的那些也能改、能刪：之後讀進來不會蓋掉新的；今天的自動備份是改之前的內容', async () => {
  const s = setup(SONGS); migrate(s);
  const a = s.make(); a.first();
  await a.apply({ set: { 'zh:a': '["新"]' }, del: ['zh:b'] });
  const later = await ask(a, '/data/later');
  assert.equal(later.data['zh:a'], '["新"]'); assert.ok(!('zh:b' in later.data));
  assert.equal(s.read('data/zh:a'), '["新"]'); assert.ok(!s.ls('data').includes(hex('zh:b')));
  const day = await a.dailyBackup();
  assert.equal(s.read(`backups/${day}/zh:a`), '["甲"]'); assert.equal(s.read(`backups/${day}/zh:b`), '["乙"]');
  assert.ok(s.ls(`backups/${day}`).includes('.migrated'));
  assert.ok(!s.ls('backups').some(n => n.endsWith('.partial')));
});

test('自動備份做到一半時存檔：備份不會混進新的內容，關程式前會等它做完', async () => {
  const s = setup(SONGS); migrate(s);
  const a = s.make(); a.first();
  const job = a.dailyBackup();
  await a.apply({ set: { library: '{"a":2}', 'dict:a': '{}' } });
  await a.idle();
  assert.equal(s.read('backups/2026-12-23/library'), '{"a":1}');
  assert.equal(s.read('backups/2026-12-23/dict:a'), '{"1":"ok"}');
  assert.equal(s.read('data/library'), '{"a":2}');
  assert.equal(await job, '2026-12-23');
  assert.equal(await a.dailyBackup(), null, '一天一次');
});

test('只送改的那一小段：檔案跟送整份一樣；跟手上的對不起來就不寫，說 STALE 讓畫面重送整份', async () => {
  const raw = '{"a":{"t":"夜"},"b":{"t":"😀"}}', s = setup({ 'data/library': raw }); migrate(s);
  const a = s.make();
  let r = await a.apply({ edit: { library: { len: raw.length, at: 1, was: '"a":{"t":"夜"}', now: '"a":{"t":"夜に駆ける"}' } } });
  assert.deepEqual([r.n, r.failed], [1, []]);
  const now = '{"a":{"t":"夜に駆ける"},"b":{"t":"😀"}}';
  assert.equal(s.read('data/library'), now);
  for (const e of [{ len: raw.length, at: 1, was: '"a"', now: 'x' }, { len: now.length, at: 2, was: '"a"', now: 'x' }, { len: now.length, at: 1.5, was: '', now: 'x' }, { len: now.length, at: 1, now: 'x' }, null]) {
    r = await a.apply({ edit: { library: e } });
    assert.deepEqual([r.n, r.failed, r.errors.library], [0, ['library'], 'STALE']);
  }
  assert.deepEqual((await a.apply({ edit: { nothing: { len: 0, at: 0, was: '', now: 'x' } } })).failed, ['nothing']);
  assert.equal(s.read('data/library'), now); assert.equal(a.load().get('library'), now);
});

test('從自動備份還原：同步進行到哪裡用現在的，還原回來的內容才不會又被別台蓋掉', async () => {
  const s = setup({ 'data/library': '{"now":1}', 'data/syncState': '{"seq":9}', 'data/syncBase': '{"base":{"n":1}}',
    'backups/2026-12-21/library': '{"old":1}', 'backups/2026-12-21/syncState': '{"seq":2}', 'backups/2026-12-20/library': '{"old":0}', 'backups/2026-12-20/syncState': '{"seq":1}' });
  const a = s.make();
  await a.restoreBackup('2026-12-21');
  assert.deepEqual(['library', 'syncState', 'syncBase'].map(k => a.load().get(k)), ['{"old":1}', '{"seq":9}', '{"base":{"n":1}}']);
  // 現在沒在同步：不要因為還原又開始
  await a.apply({ set: {}, del: ['syncState', 'syncBase'] });
  await a.restoreBackup('2026-12-20');
  assert.deepEqual([a.load().get('library'), a.load().has('syncState')], ['{"old":0}', false]);
});
