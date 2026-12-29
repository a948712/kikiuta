// 電腦和手機同步：同步碼、合併、雲端存放處，和「兩台裝置來回」的整個流程
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core/synccode.ts');
const M = require('../src/core/syncmerge.ts');
const { syncRoute } = require('../src/worker/sync.ts');
const { fakeEnv } = require('./fixtures/sync-env.js');

const ROOM = 'r'.repeat(43);
const ask = async (env, body, room = ROOM) => { const u = new URL(`https://k.test/sync?room=${room}`); const r = await syncRoute(new Request(u, { method: 'POST', body: JSON.stringify(body) }), u, env); return { status: r.status, ...await r.json() }; };
const row = (n, data = 'x') => ({ id: String(n).padStart(24, '0'), data });

test('同步碼：打錯一個字、對調看得出來；容易看錯的字自動改；連結裡找得到', () => {
  for (let k = 0; k < 50; k++) {
    const c = C.newCode();
    assert.deepEqual(C.parseCode(C.showCode(c).toLowerCase()), { host: '', code: c });
    assert.deepEqual(C.parseCode(`打開 ${C.syncLink('https://a.example', c)} 就可以`), { host: 'https://a.example', code: c });
    const i = k % 19, swap = c.slice(0, i) + c[i + 1] + c[i] + c.slice(i + 2);
    if (swap !== c) assert.equal(C.parseCode(swap), null, swap);
    const wrong = c.slice(0, i) + (c[i] === '2' ? '3' : '2') + c.slice(i + 1);
    assert.equal(C.parseCode(wrong), null, wrong);
  }
  for (const bad of ['', 'https://a.example/', 'ABC', 'https://a.example/#sync=ABC']) assert.equal(C.parseCode(bad), null);
});

test('加密：同一組碼打得開，別組碼打不開；雲端看到的不含原文', async () => {
  const code = C.newCode(), a = await C.sealer(code), b = await C.sealer(code), x = await C.sealer(C.newCode());
  const d = await a.seal('vocab\x1f夜', '{"w":"夜"}');
  assert.deepEqual(await b.open(d), { name: 'vocab\x1f夜', value: '{"w":"夜"}' });
  assert.equal(await a.id('q'), await b.id('q'));
  assert.equal(a.room, b.room); assert.notEqual(a.room, x.room); assert.match(a.room, /^[\w-]{43}$/);
  await assert.rejects(x.open(d));
  assert.equal((await b.open(await a.seal('n', null))).value, null);
});

test('雲端：沒建立過的碼說找不到；只給後面的；別台先送了回 409；送過的標記記得', async () => {
  const env = fakeEnv();
  assert.equal((await ask(env, { op: 'pull', since: 0 })).status, 404);
  assert.equal((await ask(env, { op: 'create' })).seq, 0);
  assert.equal((await ask(env, { op: 'push', base: 0, tag: 'tag-00001', rows: [row(1), row(2)] })).seq, 2);
  assert.equal((await ask(env, { op: 'push', base: 0, tag: 'tag-00002', rows: [row(3)] })).status, 409);
  assert.equal((await ask(env, { op: 'push', base: 2, tag: 'tag-00003', rows: [row(1, 'new')] })).seq, 3);
  const p = await ask(env, { op: 'pull', since: 2, tag: 'tag-00001' });
  assert.deepEqual([p.rows, p.seq, p.more, p.landed], [[row(1, 'new')], 3, false, true]);
  assert.equal((await ask(env, { op: 'pull', since: 3, tag: 'tag-00002' })).landed, false);
  assert.equal((await ask(env, { op: 'create' })).seq, 3);   // 再建立一次不會清掉
  for (const rows of [[], [{ id: 'x', data: 'y' }], [{ id: row(1).id }]]) assert.equal((await ask(env, { op: 'push', base: 3, tag: 'tag-00004', rows })).status, 400);
  await ask(env, { op: 'delete' });
  assert.equal((await ask(env, { op: 'pull', since: 0 })).status, 404);
});
test('雲端：兩台同時送，只有一台成功，另一台要先拿新的', async () => {
  const env = fakeEnv(); await ask(env, { op: 'create' });
  const r = await Promise.all(['tag-aaaaa', 'tag-bbbbb'].map((tag, i) => ask(env, { op: 'push', base: 0, tag, rows: [row(i)] })));
  assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
  assert.equal((await ask(env, { op: 'pull', since: 0 })).rows.length, 1);
});
test('雲端：很多筆分頁給，不會漏也不會重複；太大、沒開啟、太頻繁都有說明', async () => {
  const env = fakeEnv(); await ask(env, { op: 'create' });
  let seq = 0;
  for (let k = 0; k < 3; k++) seq = (await ask(env, { op: 'push', base: seq, tag: 'tag-page' + k, rows: Array.from({ length: 300 }, (_, i) => row(k * 300 + i, 'z'.repeat(1500))) })).seq;
  const got = []; let since = 0, more = true, pages = 0;
  while (more) { const j = await ask(env, { op: 'pull', since }); got.push(...j.rows.map(r => r.id)); since = j.seq; more = j.more; pages++; }
  assert.equal(got.length, 900); assert.equal(new Set(got).size, 900); assert.ok(pages > 1); assert.equal(since, 900);
  const u = new URL(`https://k.test/sync?room=${ROOM}`), post = () => new Request(u, { method: 'POST', body: '{}' });
  assert.equal((await syncRoute(post(), u, {})).status, 501);
  assert.equal((await syncRoute(post(), u, { ...env, SYNC_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal((await syncRoute(new Request(u, { method: 'POST', body: 'x'.repeat(2 * 1024 * 1024 + 1) }), u, env)).status, 413);
  assert.equal((await ask(env, { op: 'pull' }, 'short')).status, 400);
});
test('/sync：電腦的主程式（沒有瀏覽器標頭）可以，別的網站不行，其他網址不變', async () => {
  const w = (await import('../src/worker/index.ts')).default, env = fakeEnv();
  const go = (h, p = `/sync?room=${ROOM}`) => w.fetch(new Request('https://k.test' + p, { method: 'POST', headers: h, body: '{"op":"create"}' }), env).then(r => r.status);
  assert.equal(await go({}), 200);
  assert.equal(await go({ Origin: 'https://k.test', 'Sec-Fetch-Site': 'same-origin' }), 200);
  assert.equal(await go({ Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal(await go({ Origin: 'https://evil.test' }), 403);
  assert.equal(await go({}, '/ai/config'), 403);
});
test('電腦轉送：只准連 https 的一般網域', () => {
  const { syncTarget } = require('../src/desktop/sync.ts');
  const t = (host, room = ROOM) => syncTarget(new URLSearchParams({ host, room }).toString());
  assert.equal(t('https://k.example').href, `https://k.example/sync?room=${ROOM}`);
  assert.equal(t('https://k.example/x?y=1').href, `https://k.example/sync?room=${ROOM}`);
  for (const bad of ['http://k.example', 'https://localhost', 'https://k.example:8443', 'https://a:b@k.example', 'file:///x', '']) assert.equal(t(bad), null, bad);
  assert.equal(t('https://k.example', 'x'), null);
});

test('電腦轉送：內容和狀態碼原樣傳回；對方不是同步網址、連不到都有說明', async (t) => {
  const http = require('node:http'), https = require('node:https'), dns = require('node:dns'), { Readable } = require('node:stream');
  const { syncProxy } = require('../src/desktop/sync.ts');
  let reply = [200, '{"seq":3}']; const got = [];
  const srv = http.createServer(async (req, res) => { let b = ''; for await (const d of req) b += d; got.push([req.method, req.url, b, req.headers.origin]); res.writeHead(reply[0]); res.end(reply[1]); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); t.after(() => srv.close());
  t.mock.method(https, 'request', (u, o, cb) => http.request({ host: '127.0.0.1', port: srv.address().port, path: u.pathname + u.search, method: o.method, headers: o.headers }, cb));
  let ip = '93.184.216.34'; t.mock.method(dns.promises, 'lookup', async () => [{ address: ip, family: 4 }]);
  const go = async (host = 'https://k.example') => {
    const req = Object.assign(Readable.from([Buffer.from('{"op":'), Buffer.from('"pull"}')]), { method: 'POST', url: '/sync?' + new URLSearchParams({ host, room: ROOM }) });
    const out = {}; await syncProxy(req, { writeHead: (c) => { out.code = c; }, end: (b) => { out.body = JSON.parse(b); } }); return out;
  };
  assert.deepEqual(await go(), { code: 200, body: { seq: 3 } });
  assert.deepEqual(got[0], ['POST', `/sync?room=${ROOM}`, '{"op":"pull"}', undefined]);
  reply = [409, '{"error":"x"}']; assert.equal((await go()).code, 409);
  reply = [404, '<html>']; assert.match((await go()).body.error, /沒有同步功能/);
  ip = '192.168.1.5'; assert.match((await go()).body.error, /連不到/);   // 指到家裡網路的不連
  assert.equal((await go('http://k.example')).code, 400); assert.equal(got.length, 3);
});

// ---- 合併 ----
const recs = (o) => { const m = new Map(); for (const [k, v] of Object.entries(o)) if (M.synced(k)) M.split(k, JSON.stringify(v), m); return m; };
/** 三份：上次的、這台的、雲端的 → 合併後的樣子 */
function three(b, l, r, first = !Object.keys(b).length) {
  const B = recs(b), L = recs(l), R = recs(r), base = {}, remote = new Map();
  M.settle(base, M.marks([...B]));
  for (const n of new Set([...B.keys(), ...R.keys()])) if (B.get(n) !== R.get(n)) remote.set(n, R.get(n) ?? null);
  const p = M.plan(L, base, remote, first), out = { ...l };
  for (const [k, v] of M.join((k) => (k in l ? JSON.stringify(l[k]) : null), p.apply)) { if (v === null) delete out[k]; else out[k] = JSON.parse(v); }
  // 送上去之後雲端要跟這台一樣
  const cloud = new Map(R); for (const [n, v] of p.push) { if (v === null) cloud.delete(n); else cloud.set(n, v); }
  assert.deepEqual(Object.fromEntries([...cloud].sort()), Object.fromEntries([...recs(out)].sort()));
  return out;
}
const day = (x) => ({ stats: { days: { '2026-12-28': x }, songs: {} } });

test('合併：次數相加，剛配對時取大的不重複算', () => {
  assert.deepEqual(three(day({ listen: 100, words: 1 }), day({ listen: 130, words: 1 }), day({ listen: 150, words: 2 })).stats.days['2026-12-28'], { listen: 180, words: 2 });
  assert.deepEqual(three({}, day({ listen: 130 }), day({ listen: 150 })).stats.days['2026-12-28'], { listen: 150 });
  // 已經在同步了，今天的紀錄兩台都是新的：相加
  assert.deepEqual(three({}, day({ listen: 130, words: 1 }), day({ listen: 150 }), false).stats.days['2026-12-28'], { listen: 280, words: 1 });
  const s = (x) => ({ stats: { days: {}, songs: { a: x } } });
  assert.deepEqual(three(s({ listen: 10, plays: 1, last: 1, lines: 30 }), s({ listen: 15, plays: 2, last: 5, lines: 30, title: '舊' }), s({ listen: 12, plays: 2, last: 9, lines: 30, title: '新' })).stats.songs.a,
    { listen: 17, plays: 3, last: 9, lines: 30, title: '新' });
});
test('合併：單字和歌取新的；一邊刪一邊改留改過的；兩邊各加各刪都算', () => {
  const v = (o) => ({ vocab: Object.fromEntries(Object.entries(o).map(([w, upd]) => [w, { w, upd, due: 0 }])) });
  assert.deepEqual(Object.entries(three(v({ a: 1, b: 1, c: 1, d: 1 }), v({ a: 5, c: 1, d: 1, e: 2 }), v({ a: 3, b: 7, c: 1, f: 2 })).vocab).map(([k, x]) => k + x.upd).sort(), ['a5', 'b7', 'c1', 'e2', 'f2']);
});
test('合併：歌單兩邊加的都留、刪的都刪；現在開著哪個歌單各台分開', () => {
  const p = (l, cur) => ({ playlists: { lists: l, cur } });
  assert.deepEqual(three(p({ x: ['a', 'b', 'c'] }), p({ x: ['c', 'a', 'd'] }, 'x'), p({ x: ['a', 'b', 'e'], y: [] }, 'y')).playlists, { lists: { x: ['a', 'd', 'e'], y: [] }, cur: 'x' });
});
test('合併：聽寫取好的、最高分取高的；外觀和練習設定不同步', () => {
  const r = three({}, { 'dict:a': { 1: 'ok', 2: 'shown' }, dictBest: { a: 5 }, theme: 'dark', trans: true }, { 'dict:a': { 1: 'retry', 2: 'retry', 3: 'ok' }, dictBest: { a: 8 }, theme: 'light' });
  assert.deepEqual([r['dict:a'], r.dictBest, r.theme], [{ 1: 'ok', 2: 'retry', 3: 'ok' }, { a: 8 }, 'dark']);
  for (const k of ['theme', 'webAiCfg', 'syncState', 'syncBase', 'lastBackup', 'zhlrc:a', 'bkLater']) assert.equal(M.synced(k), false, k);
});
test('以後加進 BK_KEYS 的資料自動會同步', () => {
  const { BK_KEYS } = require('../src/core/backupmerge.ts');
  assert.equal(M.synced('newGoal'), false);
  BK_KEYS.add('newGoal');
  try { assert.deepEqual(three({ newGoal: 5 }, { newGoal: 5 }, { newGoal: 9 }), { newGoal: 9 }); } finally { BK_KEYS.delete('newGoal'); }
});
test('雲端來的東西先檢查：不認得的、格式不對的、奇怪的名字都不收', () => {
  const S = '\x1f', ok = (n, v) => M.valid(n, v, Date.now());
  assert.ok(ok(`vocab${S}夜`, '{"w":"夜","due":0}')); assert.ok(ok(`vocab${S}夜`, null)); assert.ok(ok(`stats${S}days${S}2026-01-01`, '{"listen":1}'));
  for (const [n, v] of [[`vocab${S}夜`, '5'], ['vocab', '{}'], [`webAiCfg`, '{}'], [`vocab${S}__proto__`, '{}'], [`library${S}a`, '{"title":"x"}'], [`library${S}a`, '{'], ['theme', '"dark"']]) assert.equal(ok(n, v), false, n + v);
});
test('歌和單字突然少一大半：當成資料弄丟', () => {
  const lib = (n) => recs({ library: Object.fromEntries(Array.from({ length: n }, (_, i) => ['v' + i, { lrc: 'x' }])) }), base = {};
  M.settle(base, M.marks([...lib(40)]));
  assert.equal(M.looksLost(lib(5), base), true); assert.equal(M.looksLost(lib(35), base), false); assert.equal(M.looksLost(new Map(), {}), false);
});
