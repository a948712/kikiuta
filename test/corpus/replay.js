// 找歌詞的真實標題測試：共用的讀檔、重播、判斷對錯
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const Romaji = require(path.join(ROOT, 'src', 'core', 'romaji.ts'));

// videos.txt → [{ id, kind, t 歌名, a 歌手, alt 歌名其他寫法, aalt 歌手其他寫法 }]
function videos() {
  return fs.readFileSync(path.join(__dirname, 'videos.txt'), 'utf8').split(/\r?\n/).filter(l => l && l[0] !== '#').map(l => {
    const [id, kind, t, a, alt, aalt] = l.split('|'), sp = (s) => (s || '').split(';').filter(Boolean);
    return { id, kind, t, a, alt: sp(alt), aalt: sp(aalt) };
  });
}
// 加上影片的真實標題、頻道名、長度，並分成調整用（tune）、封存（sealed）、備用（extra）。
// 照歌名的雜湊值排，跟找歌詞的結果無關；同一首歌的影片一定在同一邊
function titles(meta, info) {
  const ok = videos().map(v => ({ ...v, title: (meta[v.id] || {}).title || '', channel: (meta[v.id] || {}).channel || '', dur: (info[v.id] || {}).length || 0 }))
    .filter(v => v.title && v.dur >= 60 && v.dur <= 600);
  const groups = new Map();
  for (const v of ok) groups.set(v.t, [...(groups.get(v.t) || []), v]);
  const order = [...groups].map(([k, g]) => [crypto.createHash('sha1').update('kikiuta' + k).digest('hex'), g]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const n = { sealed: 0, tune: 0 }, out = [];
  for (const [, g] of order) {
    const set = n.sealed + g.length <= 50 ? 'sealed' : n.tune + g.length <= 150 ? 'tune' : 'extra';
    if (set !== 'extra') n[set] += g.length;
    out.push(...g.map(v => ({ ...v, set })));
  }
  return out;
}

// 歌詞指紋：每三個字一組算雜湊，留最小的 12 個。同一首歌（不管誰上傳）大半會一樣，不同的歌幾乎都不一樣
function print(text) {
  const s = String(text || '').replace(/\[[^\][]*\]/g, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (s.length < 20) return '';
  const mins = new Array(12).fill(0xffffffff);
  for (let i = 0; i + 3 <= s.length; i++) {
    let h = 2166136261;
    for (let k = 0; k < 3; k++) h = Math.imul(h ^ s.charCodeAt(i + k), 16777619);
    for (let j = 0; j < 12; j++) { let x = Math.imul(h ^ (j * 0x9e3779b1), 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x = (x ^ (x >>> 16)) >>> 0; if (x < mins[j]) mins[j] = x; }
  }
  return mins.map(m => (m & 0xffff).toString(16).padStart(4, '0')).join('');
}
const alike = (a, b) => { if (!a || !b) return 0; let n = 0; for (let i = 0; i < 48; i += 4) if (a.slice(i, i + 4) === b.slice(i, i + 4)) n++; return n / 12; };

// 一筆歌詞資料的存法：[歌名, 歌手, 專輯, 長度, 有時間軸 1＋有文字 2＋純音樂 4, 日文比例(%), 指紋]（YouTube Music 的最後多一個影片 ID）
const pack = (x, ja) => [x.trackName || '', x.artistName || '', x.albumName || '', Math.round((x.duration || 0) * 100) / 100,
  (x.syncedLyrics ? 1 : 0) + (x.plainLyrics ? 2 : 0) + (x.instrumental ? 4 : 0), Math.round(ja * 100), print(x.plainLyrics || x.syncedLyrics), ...(typeof x.id === 'string' ? [x.id] : [])];
// 還原成 LRCLIB 的格式。歌詞換成假的，只保留「有沒有、是不是日文」
function unpack(id, r) {
  const n = Math.round(r[5] / 10), line = Array.from({ length: 10 }, (_, i) => (i < n ? 'あ' : 'a'));
  return { id, trackName: r[0], artistName: r[1], albumName: r[2], duration: r[3], instrumental: !!(r[4] & 4),
    syncedLyrics: r[4] & 1 ? line.map(x => '[00:01.00]' + x).join('\n') : null, plainLyrics: r[4] & 2 ? line.join('\n') : '', print: r[6] };
}
const ytmEntry = (r) => ({ ...unpack('ytm:' + r[7], r), src: 'ytm' });

let rt = null;
function romaji() {
  return rt || (rt = new Promise((res, rej) => {
    const pkg = require.resolve('kuromoji/package.json', { paths: [ROOT, path.join(ROOT, 'web')] });
    require(path.dirname(pkg)).builder({ dicPath: path.join(path.dirname(pkg), 'dict/') }).build((e, tk) => (e ? rej(e) : res(async (s) => Romaji.fromTokens(tk.tokenize(String(s || ''))))));
  }));
}

// 一個標題的各種找法。沒有開 AI：載入影片時（知道頻道名）、自己把標題貼到歌名欄、自己填歌名歌手、只填歌名；
// 有開 AI：AI 認對、AI 認錯（把歌手或動畫名當成歌名，歌手也給錯）
const MODES = ['自動', '貼標題', '填歌名歌手', '只填歌名', 'AI對', 'AI錯'];
async function wants(t, LRCLIB, roma) {
  const base = { ...LRCLIB.parseTitle(t.title, t.channel), title: t.title, author: t.channel, duration: t.dur };
  const n = LRCLIB.norm, other = LRCLIB.candidates(t.title, t.channel).map(c => c.track).find(x => ![t.t, ...t.alt].some(y => n(x).includes(n(y)) || n(y).includes(n(x)))) || t.a;
  const ai = async (track, artist) => ({ ...base, ...await LRCLIB.aiPlan({ track, artist, trackAlt: [], artistAlt: [], singer: '', tie: '' }, t.title, t.channel, roma) });
  return [base, { track: t.title, artist: '', duration: t.dur }, { track: t.t, artist: t.a, duration: t.dur, video: { title: t.title, author: t.channel } }, { track: t.t, artist: '', duration: t.dur, video: { title: t.title, author: t.channel } }, await ai(t.t, t.a), await ai(other, t.t)];
}
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); return p.toString(); };
// 調整算法時可能會用到的查詢（先一起錄，免得一直重錄）
async function expand(t, LRCLIB, roma) {
  const c = LRCLIB.candidates(t.title, t.channel), names = [...new Set(c.map(x => x.track))].slice(0, 8), out = new Set();
  for (const n of names) {
    out.add(qs({ track_name: n })); out.add(qs({ q: n }));
    if (/[\u3040-\u30ff\u3400-\u9fff]/.test(n)) {
      const r = (await roma(n)).toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
      if (r) for (const f of new Set([r, r.replace(/[ ']/g, '')])) { out.add(qs({ q: f })); out.add(qs({ track_name: f })); }
    }
  }
  for (const x of c.slice(0, 6)) if (x.artist) { out.add(qs({ track_name: x.track, artist_name: x.artist })); out.add(qs({ q: `${x.track} ${x.artist}` })); }
  return [...out];
}
// 用正確答案去查：判斷歌詞庫到底有沒有這首
function truthJobs(t) {
  const out = new Set(), T = [t.t, ...t.alt].slice(0, 4), A = [t.a, ...t.aalt].slice(0, 3);
  for (const x of T) { out.add(qs({ track_name: x })); for (const a of A) out.add(qs({ track_name: x, artist_name: a })); }
  for (const a of A) out.add(qs({ q: `${t.t} ${a}` }));
  return [...out];
}

module.exports = { videos, titles, print, alike, pack, unpack, ytmEntry, romaji, wants, MODES, expand, truthJobs, qs };
