// 純搜尋（沒有 AI）：先只用歌名找，結果太多或沒有能用的才加歌手
const test = require('node:test');
const assert = require('node:assert/strict');
const LRCLIB = require('../src/core/lrclib.ts');

const JA = '[00:01.00]一人になると\n[00:05.00]誰もいない世界に';
const rec = (id, trackName, artistName, duration = 200, o = {}) =>
  ({ id, trackName, artistName, albumName: '', duration, syncedLyrics: JA, plainLyrics: JA, instrumental: false, ...o });
// 假的歌詞庫：跟 LRCLIB 一樣依歌名／歌手找，一次最多 20 筆；urls 記下查了什麼
const db = (rows) => {
  const urls = [], has = (a, b) => a.toLowerCase().includes(b.toLowerCase());
  const fn = async (u) => {
    const q = Object.fromEntries(new URL('http://x' + u).searchParams); urls.push(q);
    const hit = rows.filter(r => (q.q ? q.q.split(' ').every(w => has(r.trackName + ' ' + r.artistName, w)) : has(r.trackName, q.track_name) && (!q.artist_name || has(r.artistName, q.artist_name))));
    return { ok: true, status: 200, json: async () => hit.slice(0, 20) };
  };
  return { fn, urls };
};
// 有沒有「歌名＋歌手」一起搜（拆出來的每一段都會各自當歌名試一次，那個不算）
const usedArtist = (d, a) => d.urls.some(q => q.artist_name || (q.q && q.q.includes(' ' + a)));
const find = (title, author, duration, d) => LRCLIB.find({ ...LRCLIB.parseTitle(title, author), title, author, duration }, d.fn);

test('只用歌名就找到能用的：不用歌手搜尋', async () => {
  const d = db([rec(1, '夜に駆ける', 'YOASOBI', 200)]);
  const list = await find('YOASOBI「夜に駆ける」MV', '', 200, d);
  assert.equal(list.want.track, '夜に駆ける');
  assert.equal(LRCLIB.pick(list, list.want), 0);
  assert.ok(!usedArtist(d, 'YOASOBI'), JSON.stringify(d.urls));
});

test('常見歌名（超過 20 筆）：加上歌手找到對的那首', async () => {
  const d = db([...Array.from({ length: 25 }, (_, i) => rec(i + 1, '花', '別人' + i, 100 + i)), rec(99, '花', '藤井風', 200)]);
  const list = await find('藤井風「花」MV', '', 200, d);
  assert.equal(list[0].id, 99);
  assert.equal(list.want.byArtist, true);
  assert.equal(LRCLIB.pick(list, list.want), 0);
});

test('加歌手找到的不合格（長度差太多）：保留只用歌名的結果', async () => {
  const d = db([...Array.from({ length: 25 }, (_, i) => rec(i + 1, '花', '別人' + i, 100 + i)), rec(99, '花', '藤井風', 260)]);
  const list = await find('藤井風「花」MV', '', 200, d);
  assert.ok(usedArtist(d, '藤井風'));
  assert.ok(!list.want.byArtist);
  assert.equal(list.want.track, '花');
  assert.equal(LRCLIB.pick(list, list.want), -1, '不會自動套用');
});

test('看最好的那一筆，不看數量：動畫名搜到很多首也不會贏', async () => {
  const d = db([...[1, 2, 3, 4, 5].map(i => rec(i, 'ヤニねこ', 'x' + i, 90 + i)), rec(9, 'なんもねえ', '忘れらんねえよ', 200)]);
  const list = await find('ヤニねこ『なんもねえ』', '', 201, d);
  assert.equal(list.want.track, 'なんもねえ');
  assert.equal(list[0].id, 9);
});

test('猜的歌手其實是動畫名：加歌手那輪不會被採用', async () => {
  const title = '最弱テイマーはゴミ拾いの旅を始めました OP『果てのない旅』';
  const d = db([rec(1, 'The Weakest Tamer OP', 'Aina Suzuki', 162, { albumName: '果てのない旅' })]);
  const list = await find(title, '', 162, d);
  assert.equal(list.want.track, '果てのない旅');
  assert.ok(!list.want.byArtist);
});

test('使用者自己填的歌手：直接拿來搜尋；程式猜的（artistGuess）先不用', async () => {
  const rows = [rec(1, '夜に駆ける', 'YOASOBI', 200)];
  const a = db(rows);
  await LRCLIB.find({ track: '夜に駆ける', artist: 'YOASOBI', duration: 200 }, a.fn);
  assert.deepEqual(a.urls[0], { track_name: '夜に駆ける', artist_name: 'YOASOBI' });
  const b = db(rows);
  await LRCLIB.find({ track: '夜に駆ける', artist: 'YOASOBI', duration: 200, artistGuess: true }, b.fn);
  assert.ok(!usedArtist(b, 'YOASOBI'));
});

test('連不上時照樣丟出錯誤；只有加歌手那輪失敗就用歌名的結果', async () => {
  await assert.rejects(find('藤井風「花」MV', '', 200, { fn: async () => { throw new Error('斷線'); } }));
  const d = db([rec(1, '花', '別人', 120)]);
  const fn = async (u) => { if (/artist_name|q=.*(%20|\+)/.test(u)) throw new Error('斷線'); return d.fn(u); };
  const list = await find('藤井風「花」MV', '', 200, { fn });
  assert.equal(list[0].id, 1);
});

// ---- 整份結果比分 ----
const HATE = [
  rec(1, 'Hatenonaitabi', 'Aina Suzuki', 162, { albumName: 'Hatenonaitabi - Single' }),
  rec(2, 'Hatenonaitabi', 'Aina Suzuki', 162, { syncedLyrics: null }),
  rec(3, 'Hate no Nai Tabi (From "Saijaku Tamer") (English Cover)', 'AirahTea', 160, { syncedLyrics: null, plainLyrics: 'When I am here\nall alone' }),
];
const roma = async (s) => ({ '果てのない旅': 'hate no nai tabi', '最弱テイマーはゴミ拾いの旅を始めました': 'sai jaku teimaa wa gomi hiroi no tabi o hajimemashita' }[s] || 'sai jaku teimaa hate no nai tabi');
const ytm = async (t) => ('果てのない旅'.includes(t) || t.includes('果てのない旅') ? rec('ytm:x', '果てのない旅', '鈴木愛奈', 163, { src: 'ytm' }) : null);

test('截圖那首：貼整串標題（只用空格、OP 隔開也一樣）跟只填歌名，找到的結果相同', async () => {
  const short = await LRCLIB.find({ track: '果てのない旅', artist: '', duration: 162, roma, ytm }, db(HATE).fn);
  assert.deepEqual(short.map(r => r.id), [1, 'ytm:x', 2, 3]);
  for (const track of ['最弱テイマーはゴミ拾いの旅を始めました 果てのない旅', '最弱テイマーはゴミ拾いの旅を始めました OP 果てのない旅', '最弱テイマーはゴミ拾いの旅を始めました OP『果てのない旅』', '【MV】果てのない旅 / 最弱テイマーはゴミ拾いの旅を始めました']) {
    const list = await LRCLIB.find({ track, artist: '', duration: 162, roma, ytm }, db(HATE).fn);
    assert.equal(list.want.track, '果てのない旅', track);
    assert.deepEqual(list.map(r => r.id), short.map(r => r.id), track);
    assert.equal(LRCLIB.pick(list, list.want), 0);
  }
});

test('整份結果：先比最好那筆的分數，同分才比日文歌詞筆數', async () => {
  const title = 'ヤニねこ『なんもねえ』', w = { title, track: 'なんもねえ', artist: '', author: '', duration: 200 };
  // ヤニねこ 有 6 筆但長度都差很多；なんもねえ 只有 1 筆但完全符合
  const a = await LRCLIB.find(w, db([...[1, 2, 3, 4, 5, 6].map(i => rec(i, 'ヤニねこ', 'x' + i, 90 + i)), rec(9, 'なんもねえ', 'y', 200)]).fn);
  assert.deepEqual(a.map(r => r.id), [9]);
  // 最好那筆同分：筆數多的贏
  const b = await LRCLIB.find(w, db([rec(1, 'なんもねえ', 'x', 200), rec(2, 'ヤニねこ', 'y', 200), rec(3, 'ヤニねこ', 'z', 120)]).fn);
  assert.equal(b.want.track, 'ヤニねこ');
});

test('AI 的歌名跟規則拆的一起比：AI 認錯時改用規則拆的；歌手先不搜，太多筆才搜', async () => {
  const title = '藤井風「花」MV', base = { title, author: '', duration: 200, track: 'x', artist: '' };
  const wrong = await LRCLIB.aiPlan({ track: '満ちてゆく', artist: '藤井風' }, title, '', null);
  const a = db([rec(1, '花', '藤井風', 200)]);
  const la = await LRCLIB.find({ ...base, ...wrong }, a.fn);
  assert.equal(la.want.track, '花');
  assert.equal(la.want.byAi, false);
  const right = await LRCLIB.aiPlan({ track: '花', artist: '藤井風' }, title, '', null);
  const c = db([rec(1, '花', '藤井風', 200)]);
  await LRCLIB.find({ ...base, ...right }, c.fn);
  assert.ok(!usedArtist(c, '藤井風'), JSON.stringify(c.urls));
  const d = db([...Array.from({ length: 25 }, (_, i) => rec(i + 1, '花', '別人' + i, 100 + i)), rec(99, '花', '藤井風', 200)]);
  const ld = await LRCLIB.find({ ...base, ...right }, d.fn);
  assert.ok(usedArtist(d, '藤井風'));
  assert.equal(ld[0].id, 99);
  assert.equal(ld.want.byAi, true);
});

test('LRCLIB 連不上但 YouTube Music 找得到：還是列出來，並回報錯誤', async () => {
  const list = await LRCLIB.find({ track: '果てのない旅', artist: '', duration: 162, ytm }, async () => { throw new Error('斷線'); });
  assert.deepEqual(list.map(r => r.id), ['ytm:x']);
  assert.match(list.error.message, /斷線/);
});

test('英文歌名中間的空格不拆', () => {
  const t = LRCLIB.candidates('YOASOBI Racing into the Night 夜に駆ける', '').map(c => c.track);
  assert.ok(t.includes('夜に駆ける'));
  assert.ok(!t.includes('Night'));
});
