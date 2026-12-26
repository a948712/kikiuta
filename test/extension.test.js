// 瀏覽器擴充功能（src/extension/api.ts）的找歌詞流程：跟桌面版用同一套比分（LRCLIB.aiPlan＋find）
const test = require('node:test');
const assert = require('node:assert/strict');
const { findLyrics } = require('../src/extension/api.ts');
const { prepare } = require('../src/extension/engine.ts');

const lrc = '[00:01.00]なんもねえ\n[00:05.00]どこにもねえ';
const TITLE = 'TVアニメ『ヤニねこ』オープニングテーマ｜忘れらんねえよ「なんもねえ」Music Video';
const AI = { track: 'なんもねえ', artist: '忘れらんねえよ', trackAlt: [], artistAlt: [], tie: 'ヤニねこ', singer: '' };
async function run(args, opts, { own = null, db } = {}) {
  const asked = [], oldFetch = global.fetch;
  const music = { musicInfo: async () => own, musicFind: async () => null };
  global.fetch = async (u) => {
    const q = new URL(u).searchParams; asked.push(Object.fromEntries(q));
    const key = q.get('track_name') || q.get('q') || '';
    return new Response(JSON.stringify(db.filter(r => key.includes(r.trackName))));
  };
  try { return { r: await findLyrics({ id: 'aaaaaaaaaaa', duration: 200, ...args }, { ...opts, music }), asked }; } finally { global.fetch = oldFetch; }
}
const db = [
  { id: 1, trackName: 'なんもねえ', artistName: '忘れらんねえよ', duration: 200, syncedLyrics: lrc, plainLyrics: 'x' },
  { id: 2, trackName: 'ヤニねこ', artistName: 'someone', duration: 100, syncedLyrics: '[00:01.00]ねこ', plainLyrics: 'ねこ' },
];

test('擴充功能：AI 認的歌名跟規則拆的一起比，自動套用對的那首', async () => {
  const { r } = await run({ title: TITLE, author: 'ch' }, { songFn: async () => AI }, { db });
  assert.equal(r.want.track, 'なんもねえ'); assert.equal(r.pick, 0); assert.equal(r.results[0].id, 1);
  assert.match(r.note, /AI 認出「なんもねえ/); assert.equal(r.want.artistGuess, false);
});
test('擴充功能：AI 失敗就用規則拆的；猜的歌手會標出來', async () => {
  const { r } = await run({ title: TITLE, author: 'ch' }, { songFn: async () => { throw new Error('x'); } }, { db });
  assert.equal(r.want.track, 'なんもねえ'); assert.equal(r.pick, 0); assert.equal(r.note, ''); assert.equal(r.want.artistGuess, true);
});
test('擴充功能：猜的歌手先不拿去搜尋，使用者自己填的才用', async () => {
  const a = await run({ track: 'なんもねえ', artist: '忘れらんねえよ', artistGuess: true }, {}, { db });
  assert.ok(!a.asked.some(q => q.artist_name)); assert.equal(a.r.pick, 0);
  const b = await run({ track: 'なんもねえ', artist: '忘れらんねえよ' }, {}, { db });
  assert.ok(b.asked.some(q => q.artist_name));
});
test('擴充功能：YouTube Music 認得這首歌就不問 AI，自己的歌詞排第一', async () => {
  let n = 0;
  const own = { id: 'aaaaaaaaaaa', title: 'なんもねえ', artist: '忘れらんねえよ', type: 'ATV', length: 200, lyrics: { synced: lrc } };
  const { r } = await run({ title: TITLE, author: 'ch' }, { songFn: async () => { n++; return AI; } }, { db, own });
  assert.equal(n, 0); assert.equal(r.results[0].src, 'ytm'); assert.equal(r.pick, 0);
});
test('擴充功能：歌詞附的簡體中文先轉成繁體', () => {
  const { zh } = prepare({ lrc: '[00:01.00]夢を見ていた\n[00:01.00]我做了一个梦\n[00:05.00]君の声が聞こえる\n[00:05.00]听见你的声音' });
  assert.deepEqual(zh, { 夢を見ていた: '我做了一個夢', 君の声が聞こえる: '聽見你的聲音' });
});
