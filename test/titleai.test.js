const test = require('node:test');
const assert = require('node:assert/strict');
const LRCLIB = require('../src/core/lrclib.ts');
const { cleanTitleReply, pickJson } = require('../src/ai/parse.ts');

test('cleanTitleReply 整理 AI 回的歌名／歌手', () => {
  const j = pickJson('```json\n{"track":"「なんもねえ」","artist":" 忘れらんねえよ ","trackAlt":["Nanmonee","なんもねえ"],"artistAlt":"Wasureranneyo","cover":"false","tie":"ヤニねこ","sure":1.4}\n```');
  const t = cleanTitleReply(j);
  assert.equal(t.track, 'なんもねえ');
  assert.equal(t.artist, '忘れらんねえよ');
  assert.deepEqual(t.trackAlt, ['Nanmonee']);
  assert.deepEqual(t.artistAlt, ['Wasureranneyo']);
  assert.equal(t.cover, false);
  assert.equal(t.sure, 1);
  assert.equal(cleanTitleReply({ artist: 'x' }), null);
  assert.equal(cleanTitleReply(null), null);
});

test('LRCLIB.find 以 AI 認的歌名優先，不被動畫名的結果蓋過', async () => {
  const title = 'TVアニメ『ヤニねこ』オープニングテーマ｜忘れらんねえよ「なんもねえ」Music Video';
  const lrc = '[00:01.00]なんもねえ\n[00:05.00]どこにもねえ';
  const db = [
    { id: 1, trackName: 'なんもねえ', artistName: '忘れらんねえよ', duration: 200, syncedLyrics: lrc, plainLyrics: 'なんもねえ' },
    // 動畫名搜得到很多不相關的歌
    ...[2, 3, 4, 5].map(i => ({ id: i, trackName: 'ヤニねこ', artistName: 'someone' + i, duration: 100 + i, syncedLyrics: '[00:01.00]ねこ', plainLyrics: 'ねこ' })),
  ];
  const asked = [];
  const fetchFn = async (url) => {
    const q = new URLSearchParams(url.split('?')[1]);
    asked.push(Object.fromEntries(q));
    const key = q.get('track_name') || q.get('q') || '';
    const hits = db.filter(r => key.includes(r.trackName) || r.trackName.includes(key));
    return { ok: true, status: 200, json: async () => hits };
  };
  const want = { track: 'なんもねえ', artist: '忘れらんねえよ', duration: 200, title, author: '', hints: [{ track: 'なんもねえ', artist: '忘れらんねえよ' }] };
  const list = await LRCLIB.find(want, fetchFn);
  assert.equal(list.want.track, 'なんもねえ');
  assert.equal(list.want.byAi, true);
  assert.equal(list[0].id, 1);
  assert.equal(LRCLIB.pick(list, list.want), 0);
  assert.deepEqual(asked[0], { track_name: 'なんもねえ' }, '先只用歌名，不用歌手');
  assert.ok(!asked.some(q => q.artist_name));
});

test('LRCLIB.find：AI 認的歌名找不到時退回規則拆的結果', async () => {
  const db = [{ id: 9, trackName: '夜に駆ける', artistName: 'YOASOBI', duration: 260, syncedLyrics: '[00:01.00]沈むように', plainLyrics: '沈むように' }];
  const fetchFn = async (url) => {
    const q = new URLSearchParams(url.split('?')[1]);
    const key = q.get('track_name') || q.get('q') || '';
    return { ok: true, status: 200, json: async () => db.filter(r => key.includes(r.trackName)) };
  };
  const list = await LRCLIB.find({ track: '夜に駆ける', artist: 'YOASOBI', duration: 260, title: 'YOASOBI「夜に駆ける」 Official Music Video', author: 'Ayase / YOASOBI',
    hints: [{ track: 'Racing Into The Night', artist: 'YOASOBI' }] }, fetchFn);
  assert.equal(list.want.track, '夜に駆ける');
  assert.ok(!list.want.byAi);
  assert.equal(list[0].id, 9);
  assert.equal(LRCLIB.isLong('なんもねえ'), false);
  assert.equal(LRCLIB.isLong('YOASOBI「夜に駆ける」'), true);
});
