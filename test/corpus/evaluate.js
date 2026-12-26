// 用錄下來的真實回應重播，算出每個標題的成績。不連網路。
//   node test/corpus/evaluate.js [tune|sealed|all] [lrclib.ts 的路徑] [all＝連自己填、AI 的找法一起算] [-v]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const H = require('./replay.js');
const at = (f) => path.join(__dirname, f);
const read = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
// 有完整的錄製資料就用它；平常只有 fixture.json.gz（只留算法會問到的，node test/corpus/fixture.js 產生）
let data = null;
const load = (fixture) => (!fixture && fs.existsSync(at('cache.json')) ? { ...read('cache.json'), titles: read('titles.json') }
  : data || (data = JSON.parse(zlib.gunzipSync(fs.readFileSync(at('fixture.json.gz'))))));
const n = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// 這筆是不是正確的那首歌：歌名、歌手都對得上；或歌詞指紋跟對得上的那些一樣（翻唱、歌手寫法不同、同一首歌登記成別的名字）
function judge(t, all) {
  const T = [t.t, ...t.alt].map(n).filter(Boolean), A = [t.a, ...t.aalt].map(n).filter(Boolean);
  const nameOk = (r) => { const x = n(r.trackName); return T.some(y => x === y || (y.length >= 3 && x.includes(y)) || (y.length < 3 && n(String(r.trackName).split(/[([（［~〜\-]/)[0]) === y)); };
  const artOk = (r) => { const x = n(r.artistName); return A.some(y => x === y || (y.length >= 2 && x.includes(y)) || (x.length >= 3 && y.includes(x))); };
  const sure = all.filter(r => nameOk(r) && artOk(r));
  const prints = [...(t.prints || []), ...sure.map(r => r.print).filter(Boolean)];
  return (r) => (nameOk(r) && artOk(r)) || prints.some(p => H.alike(p, r.print) >= 0.4);
}

async function evaluate({ set = 'all', lib = path.join(__dirname, '..', '..', 'src', 'core', 'lrclib.ts'), modes = ['自動', '貼標題'], fixture, without } = {}) {
  const LRCLIB = require(path.resolve(lib)), cache = load(fixture), roma = await H.romaji();
  const titles = cache.titles.filter(t => set === 'all' || t.set === set);
  const rows = [], miss = { lrc: new Set(), ytm: new Map() }, used = { lrc: new Set(), ytm: new Set() };
  const rec = (i) => H.unpack(i, cache.rec[i]);
  for (const t of titles) {
    const known = new Map();
    for (const q of [...H.truthJobs(t)]) for (const i of cache.q[q] || []) known.set(i, rec(i));
    const yt = cache.ytm[t.t + '|' + t.a];
    const all = [...known.values(), ...(yt ? [H.ytmEntry(yt)] : [])];
    // without：把正確的那首從歌詞庫拿掉，看會不會套用別的歌（壓力測試，不問 YouTube Music）
    const gone = without ? judge(t, all) : () => false;
    const ways = await H.wants(t, LRCLIB, roma);
    for (const mode of modes) {
      // 同時送出去的算一輪
      let reqs = 0, rounds = 0, wave = null, missed = 0;
      const got = new Map(), ytN = [];
      const fetchFn = (u) => {
        reqs++;
        if (!wave) { rounds++; wave = new Promise(r => setTimeout(() => { wave = null; r(); }, 0)); }
        const q = u.split('?')[1], ids = cache.q[q]; used.lrc.add(q);
        if (!ids) { missed++; miss.lrc.add(q); }
        return wave.then(() => ({ ok: true, status: 200, json: async () => (ids || []).map(i => { const r = rec(i); got.set(i, r); return r; }).filter(r => !gone(r)) }));
      };
      const ytm = async (a, b) => {
        const k = a + '|' + (b || ''); ytN.push(k); used.ytm.add(k);
        if (!(k in cache.ytm)) { missed++; miss.ytm.set(k, [a, b || '']); return null; }
        const e = cache.ytm[k] ? H.ytmEntry(cache.ytm[k]) : null; if (e) got.set(e.id, e); return e;
      };
      const w = { ...ways[H.MODES.indexOf(mode)], roma, ...(without ? {} : { ytm }) };
      const list = await LRCLIB.find(w, fetchFn);
      const pool = [...all, ...[...got.values()].filter(r => !known.has(r.id))];
      const right = judge(t, pool), good = (r) => right(r) && !!r.syncedLyrics && !r.instrumental && r.ja !== false && LRCLIB.jaRatio(r) >= 0.3;
      const i = LRCLIB.pick(list, list.want || w);
      const plainJa = pool.some(r => right(r) && LRCLIB.jaRatio(r) >= 0.3);
      rows.push({ t, mode, has: t.has !== undefined ? t.has : pool.some(good), hasPlain: plainJa, top: !!list[0] && good(list[0]), topRight: !!list[0] && right(list[0]), auto: i >= 0 ? (right(list[i]) ? '對' : '錯') : '',
        could: t.could !== undefined ? t.could : pool.some(r => good(r) && Math.abs(r.duration - t.dur) <= 4), reqs, rounds, ytm: ytN.length, missed, want: list.want || {}, list, picked: i >= 0 ? list[i] : null, right });
    }
  }
  return { rows, miss, used };
}
const med = (a) => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };
function summary(rows) {
  const has = rows.filter(r => r.has), c = (a, f) => a.filter(f).length;
  return { 標題數: rows.length, 歌詞庫有同步日文歌詞: has.length, 第一筆正確: c(has, r => r.top), 正確率: has.length ? (100 * c(has, r => r.top) / has.length).toFixed(1) + '%' : '-',
    自動套用對: c(rows, r => r.auto === '對'), 自動套用錯: c(rows, r => r.auto === '錯'), 可自動套用: c(rows, r => r.could),
    請求中位: med(rows.map(r => r.reqs)), 請求最差: Math.max(...rows.map(r => r.reqs)), 輪數中位: med(rows.map(r => r.rounds)), 輪數最差: Math.max(...rows.map(r => r.rounds)),
    YTM中位: med(rows.map(r => r.ytm)), YTM最差: Math.max(...rows.map(r => r.ytm)), 沒錄到: rows.reduce((a, r) => a + r.missed, 0) };
}
const show = (r) => `${r.mode} [${r.t.kind}] ${r.t.title}（${r.t.channel}，${r.t.dur}s）\n    答案 ${r.t.t} / ${r.t.a}；採用 ${r.want.track} / ${r.want.artist}；請求 ${r.reqs}/${r.rounds} 輪\n`
  + r.list.slice(0, 3).map(x => `    ${r.right(x) ? '○' : '×'} ${x.trackName} / ${x.artistName} ${x.duration}s ${x.syncedLyrics ? '同步' : '純文字'} ${x.ja ? '日文' : '非日文'} ${x.src || ''}`).join('\n');
module.exports = { evaluate, summary, show, load, judge };

if (require.main === module) (async () => {
  const arg = process.argv.slice(2).filter(x => x !== '-v'), v = process.argv.includes('-v');
  const modes = arg[2] === 'all' ? H.MODES : ['自動', '貼標題'];
  const { rows, miss } = await evaluate({ set: arg[0] || 'tune', lib: arg[1], modes });
  for (const m of modes) console.log(m, summary(rows.filter(r => r.mode === m)));
  if (v) for (const r of rows) if ((r.has && !r.top) || r.auto === '錯') console.log((r.auto === '錯' ? '【套錯】' : '') + show(r));
  if (miss.lrc.size + miss.ytm.size) fs.writeFileSync(path.join(__dirname, 'jobs.json'), JSON.stringify({ lrc: [...miss.lrc], ytm: [...miss.ytm.values()] }));
  console.log('沒錄到的查詢', miss.lrc.size, miss.ytm.size);
})();
