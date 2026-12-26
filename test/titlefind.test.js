// 找歌詞：真實標題裡量到的每一種失敗，各留一個小例子（歌詞庫是假的，歌名、歌手的寫法照真實的情況）
const test = require('node:test');
const assert = require('node:assert/strict');
const LRCLIB = require('../src/core/lrclib.ts');

// 每首歌各自的假歌詞：同一個 key 就是同一首
const text = (key, n = 12) => Array.from({ length: n }, (_, i) => [...key].map(c => String.fromCharCode(0x3042 + (c.charCodeAt(0) * 7 + i * 13) % 80)).join('') + 'のうた' + 'あいうえおかきくけこさしすせそ'[i]);
let id = 0;
const song = (key, trackName, artistName, duration, o = {}) => {
  const ls = text(key), plainLyrics = ls.join('\n');
  return { id: ++id, trackName, artistName, albumName: '', duration, plainLyrics, syncedLyrics: ls.map((l, i) => `[00:${String(i + 10)}.00]${l}`).join('\n'), instrumental: false, ...o };
};
// 跟 LRCLIB 一樣：查詢的每個字都要有（用標點、空白分字），一次最多 20 筆
const words = (s) => String(s || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// q（同時比歌名、歌手、專輯）給的 20 筆跟 track_name 的不一樣：qRows 是 q 搜尋時的順序
function lib(rows, qRows = rows) {
  const asked = []; let rounds = 0, wave = null;
  const fetchFn = (u) => {
    const q = Object.fromEntries(new URL('http://x' + u).searchParams); asked.push(q);
    if (!wave) { rounds++; wave = new Promise(r => setTimeout(() => { wave = null; r(); }, 0)); }
    const all = (need, have) => words(need).every(w => have.includes(w));
    const hit = (q.q ? qRows : rows).filter(r => (q.q ? all(q.q, words(`${r.trackName} ${r.artistName} ${r.albumName}`)) : all(q.track_name, words(r.trackName)) && all(q.artist_name, words(r.artistName))));
    return wave.then(() => ({ ok: true, status: 200, json: async () => hit.slice(0, 20) }));
  };
  return { fetchFn, asked, get rounds() { return rounds; } };
}
async function find(title, author, duration, rows, more = {}) {
  const l = lib(rows), list = await LRCLIB.find({ ...LRCLIB.parseTitle(title, author), title, author, duration, ...more }, l.fetchFn);
  assert.ok(l.asked.length <= 6, `最多 6 個請求，送了 ${l.asked.length} 個：${JSON.stringify(l.asked)}`);
  assert.ok(l.rounds <= 2, `最多 2 輪，用了 ${l.rounds} 輪`);
  const i = LRCLIB.pick(list, list.want);
  return { list, top: list[0], auto: i >= 0 ? list[i] : null, asked: l.asked };
}
const many = (n, name, f = (i) => ({})) => Array.from({ length: n }, (_, i) => song('別' + i, name, '別人' + i, 100 + i * 3, f(i)));

test('歌名在括號、引號、「曲：」裡面：找得到', async () => {
  const cases = [
    ['TVアニメ「RE-MAIN」オープニング ノンクレジット映像（曲：ENHYPEN「Forget Me Not」）', 'Forget Me Not', 'ENHYPEN'],
    ['TVアニメ「最果てのパラディン」ノンクレジットED【やなぎなぎ「標火」】', '標火', 'やなぎなぎ'],
    ['[ BANSANKA - 晩餐歌 ] by Tuki | Lyrics (Romaji - English - Kanji)', '晩餐歌', 'tuki.'],
    ['❄「求婚大作戰」主題曲:小さな恋のうた《小小戀歌》 －粉ミルク (Cover)中文字幕❄', '小さな恋のうた', 'MONGOL800'],
    ['AKFG- Haruka Kanata (Lyric - romanji)', 'Haruka Kanata', 'ASIAN KUNG-FU GENERATION'],
    ['花に亡霊　MV', '花に亡霊', 'ヨルシカ'],
    ['【けいおん】🎸♬Cagayake!GIRLS♪🎸（歌詞付き）', 'Cagayake!GIRLS', '桜高軽音部'],
    ['SawanoHiroyuki[nZk]:Aimer-RE:I AM 中日字幕', 'RE:I AM', 'SawanoHiroyuki[nZk]:Aimer'],
  ];
  for (const [title, name, artist] of cases) {
    const { top } = await find(title, '某頻道', 200, [song('A', name, artist, 250)]);
    assert.equal(top && top.trackName, name, title);
  }
});

test('常見歌名：標題寫了歌手，就用歌手分出是哪一首', async () => {
  const { top, auto } = await find('美波「Good Morning」MV', '美波', 196, [...many(25, 'Good Morning'), song('A', 'Good Morning', '美波', 197)]);
  assert.equal(top.artistName, '美波');
  assert.equal(auto.artistName, '美波');
});

test('常見歌名、歌詞庫沒有這位歌手的：不套用別人的同名歌', async () => {
  const { auto } = await find('木村結香 / 桜【Music Video】', '木村結香', 283, [song('A', '桜', '河口恭吾', 282), song('B', '桜', 'コブクロ', 330)]);
  assert.equal(auto, null);
});

test('同名的歌：別人的時長比較接近，也不能套用別人的', async () => {
  const rows = [song('A', '誓い', 'BEGIN', 305), song('B', '誓い', '雨宮天', 295), song('B', '誓い', 'Sora Amamiya', 296)];
  const { top, auto } = await find('雨宮天「誓い」Music Video', '雨宮天公式YouTubeチャンネル', 307, rows);
  assert.match(top.artistName, /雨宮天|Amamiya/);
  assert.equal(auto, null);
});

test('歌手登記成羅馬拼音：同一首歌裡有一筆的歌手對得上就算', async () => {
  const rows = [song('A', '踊り子', 'Vaundy Official', 240), song('B', '踊り子', 'Uta', 200), song('B', '踊り子', '歌太郎', 260)];
  const { auto } = await find('歌太郎 - 踊り子', '歌太郎', 200, rows);
  assert.equal(auto.artistName, 'Uta');
});

test('翻唱、標題沒寫原唱：這個歌名只有一首、好幾個人登記過，照樣自動套用', async () => {
  const rows = [song('A', 'フォニイ', 'ツミキ', 188), song('A', 'フォニイ', 'ツミキ feat. 可不', 187), song('A', 'フォニイ', '花譜', 201)];
  const { auto } = await find('フォニイ / 篠崎シャノン cover', '篠崎シャノン', 188, rows);
  assert.ok(auto);
});

test('翻唱、同名的歌有兩首：列出來，登記的人多的排第一，不自動套用', async () => {
  const rows = [song('B', '打上花火', '川嶋あい', 282), song('A', '打上花火', 'DAOKO', 291), ...['DAOKO×米津玄師', 'まふまふ', 'DAOKO, 米津玄師', '米津玄師', 'Uru'].map((a, i) => song('A', '打上花火', a, 290 + i))];
  const { top, auto } = await find('打上花火 [Covered by KOBASOLO] (中文歌词)', 'JJ Lyric Studio', 282, rows);
  assert.notEqual(top.artistName, '川嶋あい');
  assert.equal(auto, null);
});

test('同步歌詞登記成英文歌名：跟只有純文字的那筆歌詞一樣，就排第一', async () => {
  const rows = [song('A', 'ダレモ', 'TOGENASHI TOGEARI', 187, { albumName: 'ダレモ', syncedLyrics: null }), song('A', 'No one', 'トゲナシトゲアリ', 187, { albumName: 'ダレモ' }), song('B', '飛べない蝶', 'TOGENASHI TOGEARI', 160, { albumName: 'ダレモ' })];
  const { top } = await find('トゲナシトゲアリ「ダレモ」 - アニメ「ガールズバンドクライ」', 'ガールズバンドクライ', 189, rows);
  assert.equal(top.trackName, 'No one');
});

test('同步歌詞的長度差很多（影片是電視版、加長版）：還是排在純文字前面', async () => {
  const rows = [song('A', 'いつも何度でも', '木村弓', 215), song('A', 'いつも何度でも', '木村弓', 244, { syncedLyrics: null })];
  const { top } = await find('いつも何度でも「千と千尋の神隠し」／木村弓', '某頻道', 245, rows);
  assert.ok(top.syncedLyrics);
});

test('同名的歌很多、標題只有動畫名：登記的歌名裡寫了那部動畫的排前面', async () => {
  const rows = [...many(22, 'Orange'), song('A', 'Orange (Shigatsu Wa Kimi No Uso) [Ending]', 'Berioska', 350), song('A', 'Orange', '7!!', 339)];
  const { top } = await find('SHIGATSU WA KIMI NO USO (ENDING 2) - ORANGE (Cover)', 'Anime on Piano', 312, rows);
  assert.ok(['Berioska', '7!!'].includes(top.artistName), top.artistName);
});

test('歌手名、團名不當成歌名：轉載的人把歌手寫在歌名欄，也不會套用別首歌', async () => {
  const rows = [song('A', 'スピッツ / ロビンソン', 'spitzclips', 269), song('B', 'スピカ', 'スピッツ', 285), song('C', 'ヨルシカ', '言って。(Music Video)', 243), song('D', 'だから僕は音楽を辞めた', 'ヨルシカ', 260)];
  const a = await find('スピッツ / スピカ', 'spitzclips', 269, rows);
  assert.equal(a.top.trackName, 'スピカ'); assert.equal(a.auto, null);
  const b = await find('ヨルシカ - だから僕は音楽を辞めた (Music Video)', 'ヨルシカ / n-buna Official', 243, rows);
  assert.equal(b.top.trackName, 'だから僕は音楽を辞めた'); assert.equal(b.auto, null);
});

test('英文歌手名要整個字對上：Ado 不算出現在 shadow 裡', () => {
  const want = { track: '唱', artist: '', title: '唱 (shadow ver.)', author: '', duration: 200 };
  const list = LRCLIB.rank([song('A', '唱', 'Ado', 200), song('B', '唱', '某人', 230)], want);
  assert.equal(LRCLIB.pick(list, want), -1);
});

test('AI 把歌名和歌手認反：還是找得到', async () => {
  const title = 'あいみょん - マリーゴールド【OFFICIAL MUSIC VIDEO】';
  const plan = await LRCLIB.aiPlan({ track: 'あいみょん', artist: 'マリーゴールド' }, title, 'あいみょん', null);
  const { top } = await find(title, 'あいみょん', 322, [song('A', 'マリーゴールド', 'あいみょん', 306)], plan);
  assert.equal(top.trackName, 'マリーゴールド');
});

test('自己只填歌名：正在播的影片標題裡有歌手，就用來分同名的歌（不拿去搜尋）', async () => {
  const l = lib([song('A', '花', 'ORANGE RANGE', 250), song('B', '花', '藤井風', 249), song('C', '花', '中孝介', 285)]);
  const want = { track: '花', artist: '', duration: 250, video: { title: 'Fujii Kaze - 花 / 藤井風', author: 'HEHN RECORDS' } };
  const list = await LRCLIB.find(want, l.fetchFn);
  assert.equal(list[0].artistName, '藤井風');
  assert.equal(LRCLIB.pick(list, { ...want, ...list.want }), 0);
  assert.ok(!l.asked.some(q => /藤井/.test(JSON.stringify(q))));
});

test('自己只填歌名、同名的歌太多：拿正在播的影片標題裡的歌手去分', async () => {
  const l = lib([...many(25, 'COLORS'), song('A', 'COLORS', 'FLOW', 224)]);
  const want = { track: 'COLORS', artist: '', duration: 224, video: { title: 'FLOW「COLORS」MUSIC VIDEO', author: 'FLOW Official YouTube Channel' } };
  const list = await LRCLIB.find(want, l.fetchFn);
  assert.equal(list[0].artistName, 'FLOW');
  assert.equal(LRCLIB.pick(list, { ...want, ...list.want }), 0);
  assert.deepEqual(l.asked[0], { track_name: 'COLORS' });
});

test('自己填了歌名、歌手，但登記的版本太多：把剩下的請求拿去找長度一樣的版本', async () => {
  const rows = [...Array.from({ length: 24 }, (_, i) => song('A', 'only my railgun', 'fripSide', 230 + (i % 3))), song('A', 'only my railgun', 'fripSide', 265)];
  const l = lib(rows, [...rows].reverse());
  const want = { track: 'only my railgun', artist: 'fripSide', artistKnown: 'fripSide', duration: 265 };
  const list = await LRCLIB.find(want, l.fetchFn), i = LRCLIB.pick(list, { ...want, ...list.want });
  assert.equal(i >= 0 && list[i].duration, 265);
  assert.equal(list[0].duration, 265);
  assert.ok(l.asked.length <= 6 && l.rounds <= 2);
});

test('「Kan/Rom/Eng/Vie」是歌詞的語言，不當成歌名去搜', async () => {
  const { top, asked } = await find('Lemon - Kenshi Yonezu - Lyrics Kan/Rom/Eng/Vie', '某頻道', 259, [song('A', 'Lemon', '米津玄師', 256), song('B', 'Kan', '別人', 200), song('C', 'Rom', '別人', 259)]);
  assert.equal(top.trackName, 'Lemon');
  assert.ok(!asked.some(q => /^(Kan|Rom|Eng|Vie)$/.test(q.track_name || q.q)), JSON.stringify(asked));
});

test('標題裡有翻唱的人又有原唱：先用第一輪結果裡真的有的那位歌手去分', async () => {
  const rows = [...Array.from({ length: 24 }, (_, i) => song('A', 'ドライフラワー', i % 8 ? 'Ado' : '優里', 280 + (i % 8))), song('A', 'ドライフラワー', '優里', 307)];
  const { auto } = await find('【歌ってみた】ドライフラワー/優里 covered by NANAMI（color-code）', 'color-code official', 307, rows);
  assert.equal(auto && auto.duration, 307);
});

test('自己填的歌名本身有引號、括號：整個當歌名搜，不拆開', async () => {
  const l = lib([...many(25, 'Dear. Mr'), song('A', 'Dear. Mr「F」', 'ずっと真夜中でいいのに。', 329), ...many(25, 'F')]);
  const want = { track: 'Dear. Mr「F」', artist: 'ずっと真夜中でいいのに。', artistKnown: 'ずっと真夜中でいいのに。', duration: 329 };
  const list = await LRCLIB.find(want, l.fetchFn);
  assert.equal(list[0].trackName, 'Dear. Mr「F」');
  assert.equal(LRCLIB.pick(list, { ...want, ...list.want }), 0);
  assert.deepEqual(l.asked[0], { track_name: 'Dear. Mr「F」', artist_name: 'ずっと真夜中でいいのに。' });
});

test('有人把歌名、歌手登記反了：標題裡的歌手（英文寫法）不當成歌名', async () => {
  const rows = [song('A', '帰ろう', '藤井風', 313), song('B', 'Fujii Kaze', 'Shinunoga E-Wa', 185), song('B', 'Fujii Kaze - Shinunoga E-Wa', 'Fujii Kaze', 185), song('B', '死ぬのがいいわ / Fujii Kaze', '藤井風', 186), song('C', 'きらり / Fujii Kaze', '藤井風', 232)];
  const { top } = await find('帰ろう / 藤井風(Fujii Kaze) Cover', '某人', 291, rows, { hints: [{ track: '帰ろう', artist: '藤井風', ai: true }], people: ['藤井風'] });
  assert.equal(top.trackName, '帰ろう');
});

test('「歌手 歌名」一起搜到的，兩個都可能是歌名：都拿來比', async () => {
  const rows = [...many(25, 'FLOW'), ...many(25, 'COLORS'), song('A', 'COLORS', 'FLOW', 224)];
  // AI 把歌手當成歌名
  const { top } = await find('FLOW「COLORS」MUSIC VIDEO (MBS・TBS系アニメ『コードギアス 反逆のルルーシュ』前期オープニングテーマ)', '某頻道', 224, rows, { hints: [{ track: 'FLOW', artist: 'COLORS', ai: true }], people: ['COLORS'] });
  assert.equal(top.trackName, 'COLORS'); assert.equal(top.artistName, 'FLOW');
});

test('自己填了歌名、歌手：登記的歌名後面多了英文名，歌手對得上就算同一首', async () => {
  const l = lib([song('A', '残酷な夜に輝け - Shine in the Cruel Night', 'LiSA', 384)]);
  const want = { track: '残酷な夜に輝け', artist: 'LiSA', artistKnown: 'LiSA', duration: 385 };
  const list = await LRCLIB.find(want, l.fetchFn);
  assert.equal(LRCLIB.pick(list, { ...want, ...list.want }), 0);
  // 歌手對不上的不算
  const l2 = lib([song('A', '残酷な夜に輝け - 別の歌', '某人', 384)]), x = await LRCLIB.find(want, l2.fetchFn);
  assert.equal(LRCLIB.pick(x, { ...want, ...x.want }), -1);
});
