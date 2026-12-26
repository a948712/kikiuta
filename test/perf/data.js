// 量速度用的假資料：很多歌、很多單字的使用者（歌詞是用 JLPT 單字表隨便組的，不是真的歌詞）
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const hex = (k) => Buffer.from(k, 'utf8').toString('hex');

function words() {
  const w = {};
  new Function('window', fs.readFileSync(path.join(ROOT, 'src', 'jlpt.js'), 'utf8'))(w);
  return Object.keys(w.JLPT.W).filter(x => /[一-鿿]/.test(x) && x.length <= 4).sort();
}
// 固定的亂數：每次產生的資料都一樣，前後才能比較
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const pad = (n, l = 2) => String(n).padStart(l, '0');
const stamp = (t) => `[${pad(Math.floor(t / 60))}:${(t % 60).toFixed(2).padStart(5, '0')}]`;
const vid = (i) => 'song' + pad(i, 7);

function makeData({ songs = 500, vocab = 3000, lines = 60, dictSongs = 300, days = 400 } = {}) {
  const W = words(), r = rng(20261226), pick = (a) => a[Math.floor(r() * a.length)];
  const TAIL = ['を見ていた', 'が聞こえる', 'の中で笑った', 'に手を伸ばして', 'は消えない', 'と歩いて行く', 'を忘れないで', 'も泣いている'];
  const line = () => `${pick(W)}の${pick(W)}${pick(TAIL)}　${pick(W)}${pick(TAIL)}`;
  const now = 1798300000000, D = 864e5, data = {};
  const library = {}, stats = { days: {}, songs: {} }, progress = {}, songLevel = {}, dictBest = {};
  const put = (k, v) => { data[k] = JSON.stringify(v); };
  for (let i = 0; i < songs; i++) {
    const id = vid(i), ls = [], zh = {};
    for (let j = 0; j < lines; j++) { const t = 5 + j * 4, s = line(); ls.push([t, s]); zh[s] = '這一行的中文翻譯，大概就是這麼長' + j; }
    const track = pick(W) + pick(W), artist = pick(W) + '子';
    library[id] = { title: `${artist}『${track}』Official Music Video`, lrc: ls.map(([t, s]) => stamp(t) + s).join('\n'), offset: 0, upd: now - i * D, info: { track, artist, album: '', lyricDur: 250 } };
    put('zh:' + id, zh); put('zhsrc:' + id, { type: 'google', label: 'Google 翻譯', sig: '' });
    if (i % 2) put('zhai:' + id, { map: zh, model: 'test' });
    if (i < dictSongs) put('dict:' + id, Object.fromEntries(ls.slice(0, 40).map(([t, s], k) => [t.toFixed(2) + '|' + s, ['ok', 'retry', 'shown'][k % 3]])));
    stats.songs[id] = { listen: 200 + i, plays: 1 + i % 9, lines, last: now - i * 36e5, title: `${track} / ${artist}` };
    if (i % 3 === 0) progress[id] = ['new', 'learning', 'done'][i % 4 % 3];
    dictBest[id + '|1|blocks'] = 100 + i;
    songLevel[id] = { total: 120, unk: 60, learning: 10, known: 50, lv: 3, at: now };
  }
  for (let i = 0; i < days; i++) { const d = new Date(now - i * D); stats.days[`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`] = { listen: 1800, dictLines: 20, dictOk: 12, reviews: 30, lookups: 9, words: 4, tries: 25 }; }
  const voc = {};
  for (let i = 0; i < Math.min(vocab, W.length); i++) {
    const w = W[i];
    voc[w] = { w, r: 'よみかた', m: '意思一、意思二、意思三', pos: '名詞', note: i % 5 ? '' : '自己寫的筆記', added: now - i * 6e5, upd: now, due: i % 10 ? now + 1e12 : now - 1e6, ivl: i % 40, ease: 2.5, reps: i % 7, lapses: 0, line: line(), vid: vid(i % songs), t: 10, end: 14, title: '歌名' + i % songs };
  }
  put('library', library); put('stats', stats); put('progress', progress); put('songLevel', songLevel); put('dictBest', dictBest); put('vocab', voc);
  put('playlists', { lists: { 歌單一: Object.keys(library).slice(0, Math.min(200, songs)) }, cur: '*' });
  put('hintShown', true); put('trans', true);
  return data;
}
function writeData(userData, opt) {
  const dir = path.join(userData, 'data');
  fs.mkdirSync(dir, { recursive: true });
  const data = makeData(opt);
  for (const [k, raw] of Object.entries(data)) fs.writeFileSync(path.join(dir, hex(k) + '.json'), raw);
  fs.writeFileSync(path.join(dir, '.migrated'), 'x');
  return { files: Object.keys(data).length, bytes: Object.values(data).reduce((a, s) => a + Buffer.byteLength(s), 0) };
}
module.exports = { makeData, writeData, vid };
