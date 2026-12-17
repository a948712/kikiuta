const test = require('node:test');
const assert = require('node:assert/strict');
const TransAlign = require('../src/transalign');
const Dictation = require('../src/dictation');
const LRCLIB = require('../src/lrclib');
const YT = require('../lib/ytparse');

test('TransAlign.isZh accepts Chinese lines containing occasional Japanese kana', () => {
  assert.equal(TransAlign.isZh('在澀谷的「スクランブル」交叉口相遇'), true);
  assert.equal(TransAlign.isZh('唱著ラララ的歌聲'), true);
  assert.equal(TransAlign.isZh('君の名前を呼んでいる'), false);
});

test('TransAlign.alignPage aligns interleaved and sequential translations', () => {
  const ja = ['夜に駆ける', '君と歩く'];
  const interleaved = ['夜に駆ける', '奔向夜晚', '君と歩く', '與你同行'];
  const r1 = TransAlign.alignPage(ja, interleaved);
  assert.equal(r1.hit, 2);
  assert.equal(r1.map['夜に駆ける'], '奔向夜晚');
  assert.equal(r1.map['君と歩く'], '與你同行');

  const sequential = ['夜に駆ける', '君と歩く', '', '奔向夜晚', '與你同行'];
  const r2 = TransAlign.alignPage(ja, sequential);
  assert.equal(r2.hit, 2);
  assert.equal(r2.map['君と歩く'], '與你同行');
});

test('Dictation.split, shuffle, and check handle Japanese words and punctuation', () => {
  const blocks = Dictation.split('夜空に、星が光る！', 'word');
  assert.ok(blocks.some(b => b.fixed && b.text === '、'));
  assert.ok(blocks.some(b => b.fixed && b.text === '！'));
  const slots = blocks.filter(b => !b.fixed).map(b => b.text);
  assert.deepEqual(Dictation.check(blocks, slots), slots.map(() => true));

  const shuf = Dictation.shuffle([1, 2, 3, 4], () => 0);
  assert.equal(shuf.length, 4);
  assert.notDeepEqual(shuf, [1, 2, 3, 4]);
});

test('LRCLIB.parseTitle, rank, and pick prioritize synced Japanese lyrics', () => {
  const p = LRCLIB.parseTitle('YOASOBI「夜に駆ける」 Official Music Video', 'Ayase / YOASOBI');
  assert.equal(p.track, '夜に駆ける');
  assert.equal(p.artist, 'YOASOBI');

  const ranked = LRCLIB.rank([
    { id: 1, trackName: '夜に駆ける', artistName: 'YOASOBI', duration: 260, plainLyrics: '夜に駆ける\n沈むように' },
    { id: 2, trackName: '夜に駆ける', artistName: 'YOASOBI', duration: 261, syncedLyrics: '[00:01.00]夜に駆ける\n[00:05.00]沈むように' },
  ], { track: '夜に駆ける', artist: 'YOASOBI', duration: 260 });

  assert.equal(ranked[0].id, 2);
  assert.equal(LRCLIB.pick(ranked, { track: '夜に駆ける', artist: 'YOASOBI', duration: 260 }), 0);
});

test('ytparse extracts search results, account info, and premium status', () => {
  const payload = JSON.stringify({
    contents: {
      videoRenderer: {
        videoId: 'dQw4w9WgXcQ',
        title: { runs: [{ text: 'Test MV' }] },
        ownerText: { runs: [{ text: 'Test Channel' }] },
        lengthText: { simpleText: '3:33' },
        shortViewCountText: { simpleText: '1M views' },
      },
      reelShelfRenderer: { videoRenderer: { videoId: 'aaaaaaaaaaa' } },
    },
  });
  const items = YT.searchResults(`<script>var ytInitialData = ${payload};</script>`);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'dQw4w9WgXcQ');
  assert.equal(items[0].title, 'Test MV');

  assert.deepEqual(YT.accountInfo(`)]}'\n{"accountName":{"simpleText":"Taro"},"channelHandle":{"simpleText":"@taro"},"isSelected":true}`), {
    name: 'Taro', handle: '@taro',
  });
  assert.equal(YT.isPremium('{"iconType":"YOUTUBE_PREMIUM_LOGO"}'), true);
  assert.equal(YT.isPremium('{"iconType":"YOUTUBE_LOGO"}'), false);
});

test('標題清理不會把 Ed、Op 這類名字當成雜訊；LRCLIB 排序穩定', () => {
  const L = require('../src/lrclib');
  assert.equal(L.parseTitle('Ed Sheeran - Shape of You').artist, 'Ed Sheeran');
  assert.equal(L.parseTitle('米津玄師 - Lemon MV').track, 'Lemon');
  const list = [
    { id: 1, trackName: 'Lemon', artistName: '米津玄師', duration: 255, syncedLyrics: '[00:01.00]夢ならばどれほどよかったでしょう', plainLyrics: 'x' },
    { id: 2, trackName: 'Lemon', artistName: '米津玄師', duration: 240, syncedLyrics: '[00:01.00]夢ならばどれほどよかったでしょう', plainLyrics: 'x' },
    { id: 3, trackName: 'Lemon', artistName: '米津玄師', duration: 256, plainLyrics: '夢ならばどれほどよかったでしょう' },
  ];
  const a = L.rank(list, { track: 'Lemon', artist: '米津玄師', duration: 256 }).map(r => r.id);
  const b = L.rank([...list].reverse(), { track: 'Lemon', artist: '米津玄師', duration: 256 }).map(r => r.id);
  assert.deepEqual(a, b);
  assert.equal(a[0], 1);
});

test('標題拆歌名：Official髭男dism 不會被當成雜訊、全形冒號沒空白也拆得開、MUSiC CLiP 是雜訊', () => {
  assert.deepEqual(LRCLIB.parseTitle('Official髭男dism - Pretender［Official Video］', 'Official髭男dism'), { track: 'Pretender', artist: 'Official髭男dism' });
  assert.deepEqual(LRCLIB.parseTitle('Vaundy：踊り子', 'Vaundy'), { track: '踊り子', artist: 'Vaundy' });
  assert.deepEqual(LRCLIB.parseTitle('King Gnu - 白日 MUSiC CLiP', 'King Gnu'), { track: '白日', artist: 'King Gnu' });
  assert.equal(LRCLIB.parseTitle('Re:ゼロ Redo', '').track, 'Re:ゼロ Redo');
});
