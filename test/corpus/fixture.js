// 把錄製資料（cache.json、titles.json）縮成測試用的 fixture.json.gz：只留現在的算法會問到的查詢
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const H = require('./replay.js'), { evaluate, load } = require('./evaluate.js');
(async () => {
  const c = load(), a = await evaluate({ modes: H.MODES }), b = await evaluate({ without: true });
  const q = {}, rec = {}, ytm = {};
  for (const k of [...a.used.lrc, ...b.used.lrc]) if (c.q[k]) { q[k] = c.q[k]; for (const i of c.q[k]) rec[i] = c.rec[i]; }
  for (const k of a.used.ytm) if (k in c.ytm) ytm[k] = c.ytm[k];
  // 正確答案的歌詞指紋：判斷找到的是不是那首（完整的答案查詢不放進來）
  const n = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const titles = c.titles.map(t => {
    const r = a.rows.filter(x => x.t.id === t.id), yes = r[0].right, prints = new Set();
    const T = [t.t, ...t.alt].map(n), A = [t.a, ...t.aalt].map(n).filter(Boolean);
    for (const k of H.truthJobs(t)) for (const i of c.q[k] || []) { const x = H.unpack(i, c.rec[i]); if (x.print && yes(x) && T.includes(n(x.trackName)) && A.some(y => n(x.artistName).includes(y))) prints.add(x.print); }
    return { ...t, has: r.some(x => x.has), could: r.some(x => x.could), prints: [...prints].slice(0, 12) };
  });
  // 已知找不到的（limits.txt：影片 ID | 原因），測試時一首一首對
  const limits = {};
  for (const l of fs.readFileSync(path.join(__dirname, 'limits.txt'), 'utf8').split(/\r?\n/)) { const m = l.match(/^([\w-]{11})\s*\|\s*(.+)$/); if (m) limits[m[1]] = m[2]; }
  const buf = zlib.gzipSync(JSON.stringify({ titles, q, rec, ytm, limits }), { level: 9 });
  fs.writeFileSync(path.join(__dirname, 'fixture.json.gz'), buf);
  console.log(`fixture.json.gz ${(buf.length / 1024).toFixed(0)} KB：${titles.length} 個標題、${Object.keys(q).length} 個查詢、${Object.keys(rec).length} 筆；沒錄到 ${a.miss.lrc.size + b.miss.lrc.size}、${a.miss.ytm.size}`);
})();
