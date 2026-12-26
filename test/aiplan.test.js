// 找歌詞：AI 認的歌名是拼音時改用標題裡的日文歌名、選歌名的評分
const test = require('node:test');
const assert = require('node:assert/strict');
const LRCLIB = require('../src/core/lrclib.ts');
const Romaji = require('../src/core/romaji.ts');

const TITLE = '最弱テイマーはゴミ拾いの旅を始めました OP『果てのない旅』';
const JA = '[00:01.00]一人になると 息が吸えるの\n[00:05.00]誰もいない世界にほっとした';
const EN = "When I'm here and all alone\nI feel so relieved";
const ROMA = { '果てのない旅': 'hate no nai tabi', 'アイドル': 'aidoru' };
const roma = async (s) => ROMA[s] || s;
const reply = (o) => ({ track: '', artist: '', trackAlt: [], artistAlt: [], singer: '', tie: '', ...o });
const rec = (id, trackName, artistName, duration, lrc, albumName = '') =>
  ({ id, trackName, artistName, albumName, duration, syncedLyrics: lrc.startsWith('[') ? lrc : null, plainLyrics: lrc, instrumental: false });
const COVER = rec(1, 'Hate no Nai Tabi (From "Saijaku Tamer") (English Cover)', 'AirahTea', 160, EN);
const ROMAJI = rec(2, 'The Weakest Tamer OP', 'Aina Suzuki - 鈴木愛奈', 162, '[00:01.00]Hitori ni naru to iki ga sueru no', '果てのない旅');
const lib = (list) => async () => ({ ok: true, status: 200, json: async () => list });

test('AI 給拼音、標題裡有讀音相同的日文歌名：換成日文', async () => {
  const p = await LRCLIB.aiPlan(reply({ track: 'Hate no Nai Tabi', tie: '最弱テイマー' }), TITLE, '', roma);
  assert.equal(p.track, '果てのない旅');
  assert.equal(p.jaName, true);
  assert.deepEqual(p.hints.map(h => h.track), ['果てのない旅']);
});

test('截圖那首：英文翻唱不會讓拼音歌名勝出；YouTube Music 的日文歌詞可以自動套用', async () => {
  const p = await LRCLIB.aiPlan(reply({ track: 'Hate no Nai Tabi' }), TITLE, '', roma);
  const list = await LRCLIB.find({ ...p, title: TITLE, author: '', duration: 162, roma }, lib([COVER, ROMAJI]));
  assert.equal(list.want.track, '果てのない旅');
  const all = LRCLIB.rank([rec('ytm:x', '果てのない旅', '鈴木愛奈', 163, JA), ...list], list.want);
  assert.equal(all[0].id, 'ytm:x');
  assert.equal(LRCLIB.pick(all, list.want), 0);
});

test('真正的英文歌名：讀音不同就照 AI 的；標題只有英文歌名時照樣找得到', async () => {
  const p = await LRCLIB.aiPlan(reply({ track: 'Idol', artist: 'YOASOBI', tie: '推しの子' }), 'TVアニメ『推しの子』OP YOASOBI「アイドル」', '', roma);
  assert.equal(p.track, 'Idol');
  assert.equal(p.jaName, false);
  // 兩個歌名一起比：日文歌詞那個贏
  const both = await LRCLIB.find({ ...p, title: 'TVアニメ『推しの子』OP YOASOBI「アイドル」', author: '', duration: 200 }, lib([rec(1, 'Idol', 'YOASOBI', 200, EN), rec(2, 'アイドル', 'YOASOBI', 200, JA)]));
  assert.equal(both.want.track, 'アイドル');
  assert.equal(both[0].id, 2);
  const only = await LRCLIB.aiPlan(reply({ track: 'Lemon', artist: '米津玄師' }), '米津玄師 - Lemon Official Music Video', '', roma);
  const list = await LRCLIB.find({ ...only, title: '米津玄師 - Lemon Official Music Video', author: '', duration: 160 }, lib([rec(3, 'Lemon', '米津玄師', 160, EN)]));
  assert.equal(list.want.track, 'Lemon');
  assert.equal(list.want.byAi, true);
});

test('標題只有拼音：AI 補的日文原名直接用；拼音轉換失敗也沒關係', async () => {
  const p = await LRCLIB.aiPlan(reply({ track: '果てのない旅', trackAlt: ['Hate no Nai Tabi'], artist: '鈴木愛奈' }), 'Hate no Nai Tabi - Saijaku Tamer OP Full', '', roma);
  assert.equal(p.track, '果てのない旅');
  assert.ok(!p.hints.some(h => h.track === 'Hate no Nai Tabi'), '只是同一個歌名的拼音，不用另外比');
  const q = await LRCLIB.aiPlan(reply({ track: 'Hate no Nai Tabi' }), TITLE, '', async () => { throw new Error('x'); });
  assert.equal(q.track, 'Hate no Nai Tabi');
});

test('「」裡是動畫名：AI 說是作品名的，不拿來當歌名', async () => {
  const title = 'TVアニメ「最弱テイマーはゴミ拾いの旅を始めました」OP主題歌『果てのない旅』';
  assert.match(LRCLIB.parseTitle(title, '').track, /テイマー/, '只看規則會拆成動畫名');
  const p = await LRCLIB.aiPlan(reply({ track: 'Journey', tie: '最弱テイマーはゴミ拾いの旅を始めました' }), title, '', roma);
  // 動畫名搜得到日文歌，也不會贏過 AI 認的歌名
  const list = await LRCLIB.find({ ...p, title, author: '', duration: 162 }, lib([4, 5, 6].map(i => rec(i, '最弱テイマーはゴミ拾いの旅を始めました', 'x', 162, JA))));
  assert.equal(list.want.track, 'Journey');
});

test('真的斷詞字典：果てのない旅 的讀音跟 Hate no Nai Tabi 一樣', async (t) => {
  let km;
  try { km = require('kuromoji'); } catch { return t.skip('沒有安裝 kuromoji'); }
  const dic = require('path').join(require('path').dirname(require.resolve('kuromoji/package.json')), 'dict');
  const tk = await new Promise((res, rej) => km.builder({ dicPath: dic }).build((e, x) => (e ? rej(e) : res(x))));
  const p = await LRCLIB.aiPlan(reply({ track: 'Hate no Nai Tabi' }), TITLE, '', async s => Romaji.fromTokens(tk.tokenize(s)));
  assert.equal(p.track, '果てのない旅');
});
