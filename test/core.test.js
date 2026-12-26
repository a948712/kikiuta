const test = require('node:test');
const assert = require('node:assert/strict');
const TransAlign = require('../src/core/transalign.ts');
const Dictation = require('../src/core/dictation.ts');
const LRCLIB = require('../src/core/lrclib.ts');
const YT = require('../src/shared/ytparse.ts');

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
  const L = require('../src/core/lrclib.ts');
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

test('自動套用：同名或歌名只有一部分一樣的別人的歌，時長剛好更接近也不選', () => {
  const syncedLyrics = '[00:01.00]夢ならば\n[00:03.00]どれほど';
  const want = { track: '花', artist: '藤井風', duration: 200 };
  const run = (list) => { const r = LRCLIB.rank(list, want); const i = LRCLIB.pick(r, want); return i < 0 ? null : r[i].id; };
  const hanabi = { id: 1, trackName: '花火', artistName: 'aiko', duration: 200, syncedLyrics };
  const other = { id: 2, trackName: '花', artistName: 'ORANGE RANGE', duration: 200, syncedLyrics };
  const own = { id: 3, trackName: '花', artistName: '藤井風', duration: 202, syncedLyrics };
  assert.equal(run([hanabi, other, own]), 3);
  assert.equal(run([hanabi, other]), 2);   // 歌手寫法可能不一樣：歌名完全一樣還是可以用
  assert.equal(run([hanabi]), null);
  assert.equal(LRCLIB.basePick(LRCLIB.rank([hanabi], want), want), -1);
});

test('標題「歌名 / 歌手」：頻道名是第二段就反過來；濁音拆成兩個字的標題也對得上', () => {
  assert.deepEqual(LRCLIB.parseTitle('夜に駆ける / YOASOBI', 'Ayase / YOASOBI'), { track: '夜に駆ける', artist: 'YOASOBI' });
  assert.deepEqual(LRCLIB.parseTitle('米津玄師 - Lemon', '米津玄師'), { track: 'Lemon', artist: '米津玄師' });
  assert.equal(LRCLIB.parseTitle('優里 - ドライフラワー'.normalize('NFD'), '優里').track, 'ドライフラワー');
});

test('翻譯網頁一段日文、一段中文輪流：照段落配，不會整段錯開', () => {
  const ja = ['夜に駆ける', '君と歩く', '星が光る', '夢を見てた', '風が吹く', '空は青い'];
  const zh = ['奔向夜晚', '與你同行', '星光閃耀', '做了一個夢', '風在吹拂', '天空蔚藍'];
  const want = Object.fromEntries(ja.map((x, i) => [x, zh[i]]));
  const page = [...ja.slice(0, 3), ...zh.slice(0, 3), ...ja.slice(3), ...zh.slice(3), '以上是我的翻譯', '歡迎留言', '請勿轉載', '謝謝大家'];
  assert.deepEqual(TransAlign.alignPage(ja, page).map, want);
});

test('只貼中文、副歌只寫一次：行數剛好等於不重複的歌詞行數就照不重複的配', () => {
  const ja = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ'].map((c, i) => c + 'を見る' + i);
  const zh = ja.map((_, i) => `中文翻譯第${i}行`);
  const m = TransAlign.alignPage([...ja.slice(0, 10), ...ja.slice(0, 2), ...ja.slice(10)], zh).map;
  ja.forEach((x, i) => assert.equal(m[x], zh[i]));
});

test('翻譯：改了幾行歌詞，沒改的照用，改錯字的那行接原本的翻譯', () => {
  const before = ['君の声が聞こえる', '夢を見ていた', '君の声が聞こえる', '走り出す明日へ'], map = { 君の声が聞こえる: '聽見你的聲音', 夢を見ていた: '做了夢', 走り出す明日へ: '奔向明天' };
  const add = (after) => { const m = TransAlign.carry(before, after, map); return Object.fromEntries(Object.entries(m).filter(([k]) => !map[k])); };
  assert.deepEqual(add(['君の声が聞こえる', '夢を見てた', '君の声が聞こえる', '走り出す明日へ']), { 夢を見てた: '做了夢' });          // 改錯字
  assert.deepEqual(add(['君の声が聞こえる', '夢を見ていた', '君の声が聞こえる', '走りだす明日へ']), { 走りだす明日へ: '奔向明天' });   // 最後一行
  assert.deepEqual(add(['夢を見ていた', '新しい行', '走り出す明日へ']), {});                                                       // 刪一行、加一行：不猜
  assert.deepEqual(add(['君の声が聞こえる', 'さよならは言わない', '君の声が聞こえる', '走り出す明日へ']), {});                        // 整句換掉：不是同一句
  assert.deepEqual(TransAlign.carry([], ['夢'], {}), {});
});
