// 找歌詞：找不到時改用歌名的羅馬拼音再找一輪
const test = require('node:test');
const assert = require('node:assert/strict');
const LRCLIB = require('../src/core/lrclib.ts');
const JA = '[00:01.00]夢を見ていた\n[00:05.00]君の声が聞こえる';
const rec = (id, trackName, artistName, duration = 200) => ({ id, trackName, artistName, albumName: '', duration, syncedLyrics: JA, plainLyrics: JA, instrumental: false });
const ROMA = { '夜に駆ける': 'yoru ni kakeru', '東京': 'toukyou', '米津玄師': 'yonezu kenshi', 'さくら': 'sakura' };
const roma = async (s) => ROMA[s] || s;
// 假的歌詞庫：hit(查詢參數) 回傳清單；urls 記下查了什麼
const db = (hit) => { const urls = []; const fn = async (u) => { const q = new URL('http://x' + u).searchParams; urls.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => hit(q) }; }; return { fn, urls }; };

test('歌名是日文、歌詞庫只有拼音歌名：用拼音找得到，而且可以自動套用', async () => {
  const d = db(q => (/yoru ni kakeru/i.test(q.get('q') || q.get('track_name') || '') ? [rec(1, 'Yoru ni Kakeru', 'YOASOBI'), rec(2, 'Yoru ni Kakeru (Piano)', '某人', 90)] : []));
  const want = { track: '夜に駆ける', artist: 'YOASOBI', duration: 200 };
  const list = await LRCLIB.find({ ...want, roma }, d.fn);
  assert.equal(list[0].id, 1);
  assert.equal(list.roma, 'yoru ni kakeru');
  assert.equal(LRCLIB.pick(list, list.want), 0);
  assert.equal((await LRCLIB.find(want, d.fn)).length, 0, '沒有給 roma 就跟原本一樣');
});
test('影片歌名是拼音、歌詞庫是日文歌名：從這位歌手的歌裡用拼音比出來', async () => {
  const d = db(q => (q.get('q') === 'YOASOBI' ? [rec(5, '群青', 'YOASOBI'), rec(6, '夜に駆ける', 'YOASOBI')] : []));
  const list = await LRCLIB.find({ track: 'Yoru ni Kakeru', artist: 'YOASOBI', duration: 200, roma: async s => (s === '群青' ? 'gunjou' : roma(s)) }, d.fn);
  assert.deepEqual(list.map(r => r.id), [6]);
  assert.equal(LRCLIB.pick(list, list.want), 0);
});
test('長音、拼法不同也算同一個：toukyou＝Tokyo＝Tōkyō；si＝shi、tu＝tsu', () => {
  const k = LRCLIB.romaKey;
  assert.equal(k('toukyou'), k('Tokyo')); assert.equal(k('Tōkyō'), k('tokyo'));
  assert.equal(k('sinzyuku'), k('shinjuku')); assert.equal(k('tukuru'), k('tsukuru')); assert.equal(k('huyu'), k('fuyu'));
  assert.equal(k('chuushin'), k('chushin')); assert.equal(k('shuu'), k('syuu'));
  assert.notEqual(k('yoru'), k('yori'));
});
test('斷詞的空格跟歌詞庫不一樣、歌手有罕用漢字也找得到：てねてね／悒うつぼ → tenetene／uutubo', async () => {
  const d = db(q => (q.get('track_name') === 'tenetene' ? [rec(3, 'tenetene', 'uutubo', 117)] : []));
  const r = async s => ({ 'てねてね': 'te nete ne', '悒うつぼ': '悒 utsu bo' }[s] || s);
  const list = await LRCLIB.find({ track: 'てねてね', artist: '悒うつぼ', duration: 117, roma: r }, d.fn);
  assert.equal(list.length, 1);
  assert.equal(list.roma, 'tenetene');
  assert.equal(LRCLIB.pick(list, list.want), 0);
});
test('歌詞庫用訓令式拼法（つ＝tu、し＝si）也會送出去查', async () => {
  const d = db(() => []);
  await LRCLIB.find({ track: '東京', artist: '', duration: 0, roma: async () => 'tsuki shizuku' }, d.fn);
  const sent = d.urls.map(u => u.track_name);
  for (const s of ['tsuki shizuku', 'tsukishizuku', 'tuki sizuku', 'tukisizuku']) assert.ok(sent.includes(s), s);
});
test('短的拼音又對不上歌手：只列出來，不自動套用', async () => {
  const d = db(q => (/sakura/i.test(q.get('track_name') || '') ? [rec(9, 'Sakura', '別人')] : []));
  const list = await LRCLIB.find({ track: 'さくら', artist: '米津玄師', duration: 200, roma }, d.fn);
  assert.equal(list.length, 1);
  assert.equal(LRCLIB.pick(list, list.want), -1);
});
test('一般搜尋就找到了：不多查；拼音轉換失敗也不影響原本的結果', async () => {
  const d = db(() => [rec(1, '夜に駆ける', 'YOASOBI')]); let n = 0;
  await LRCLIB.find({ track: '夜に駆ける', artist: 'YOASOBI', duration: 200, roma: async () => { n++; return ''; } }, d.fn);
  assert.equal(n, 0);
  const e = db(() => []);
  assert.equal((await LRCLIB.find({ track: '夜に駆ける', artist: 'YOASOBI', roma: async () => { throw new Error('x'); } }, e.fn)).length, 0);
});
