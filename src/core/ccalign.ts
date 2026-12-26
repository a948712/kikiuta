// 影片字幕 → 歌詞
// ① 人工上傳的日文字幕：直接當成有時間軸的歌詞（fromJaCues）
// ② 其他語言的人工字幕：只拿它的時間（自動產生的字幕不用，時間不準），歌詞文字用 LRCLIB／YouTube Music 找到的那份（align）
//    - 自動產生的日文字幕：一個字一個字跟歌詞比對（字幕認錯字也沒關係，大部分對得上就好）
//    - 其他語言（翻譯字幕）：一句字幕大多就是一句歌詞。歌詞本身有時間軸 → 找出整體差幾秒再把每句對到最近的字幕；
//      沒有時間軸 → 依順序一句對一句（字幕比較多或比較少時，用每句的長短決定哪裡合併、哪裡跳過）
// 結果對不太上就回 null，照原本的方式（LRCLIB 自己的時間軸，或沒有時間軸）
import * as LC from './lyricclean.ts';
import type { Cue, Line } from './types.ts';

/** segs：自動產生的字幕才有，每個字自己的時間 */
export interface TrackCue extends Cue { segs?: { t: number; text: string }[] }
export interface Track { lang: string; asr?: boolean; name?: string; cues: TrackCue[] }
/** times＝null：對不起來 */
type How = 'snap' | 'asr' | 'lines';
interface Ready { tr: Track; cues: TrackCue[]; ja: boolean }
interface Aligned { times: number[] | null; score: number; offset?: number }
interface Unit { text: string; time: number | null; lines: Line[] }

const KANA = /[ぁ-ゖァ-ヺ]/;
const JA_CHAR = /[ぁ-ゖァ-ヺー㐀-鿿豈-﫿々〆]/;

// 字幕裡不是歌詞的東西：♪、[音楽]、(拍手)、♪～♪
function stripNoise(s: unknown) {
  return String(s || '')
    .replace(/[♪♫♬♩🎵🎶]/gu, ' ')
    .replace(/[\[［【(（]\s*(音楽|拍手|歓声|笑|music|applause|laughter|音樂|掌聲|歡呼|間奏|前奏|後奏|instrumental)[^\]］】)）]*[\]］】)）]/gi, ' ')
    .replace(/[ \t\u3000]+/g, ' ').replace(/ *\n */g, '\n').trim();
}
function cleanCues(cues: readonly TrackCue[] | null | undefined) {
  const out = [];
  for (const c of cues || []) {
    const text = stripNoise(c.text);
    if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
    out.push({ s: +c.s || 0, e: Math.max(+c.e || 0, +c.s || 0), text, segs: c.segs || [] });
  }
  // 有位置／多個視窗的字幕順序可能交錯：照開始時間排好（sort 是穩定的，同時間的維持原順序）
  return out.sort((a, b) => a.s - b.s);
}

// ① 日文字幕 → [{ time, text }]。不像歌詞（太少句、大多沒有假名）回 null
function fromJaCues(cues: readonly TrackCue[]) {
  const cs = cleanCues(cues);
  const jaN = cs.filter(c => KANA.test(c.text)).length;
  if (cs.length < 5 || jaN < 5 || jaN < cs.length * 0.5) return null;
  const lines = [];
  for (const c of cs) {
    const parts = c.text.split('\n').map(s => s.trim()).filter(Boolean);
    const jaParts = parts.filter(p => !LC || !LC.langOf || LC.langOf(p) === 'ja' || !['zh', 'latin', 'ko'].includes(LC.langOf(p)));
    const total = jaParts.reduce((n, p) => n + p.length, 0) || 1;
    let acc = 0, last = c.s;
    for (const p of parts) {
      if (jaParts.includes(p)) {
        // 一個字幕裡有兩行日文（太長被折成兩行）：第二行的時間照字數往後推
        last = c.s + (c.e - c.s) * (acc / total);
        acc += p.length;
      }
      lines.push({ time: Math.round(last * 100) / 100, text: p });
    }
  }
  return lines;
}

// 比對用：片假名→平假名、全形→半形、去掉空白標點
function norm(s: unknown) {
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

// 歌詞 → 對時間的單位：一行日文（後面附的翻譯行跟著它，用同一個時間）
function makeUnits(lines: readonly Line[] | null | undefined) {
  const ls = (lines || []).filter(l => String(l.text || '').trim());
  const hasTr = !!(ls.length && LC.clean(ls.map(l => ({ time: l.time, text: l.text }))).removed);
  const isForeign = (t: string) => ['zh', 'latin', 'ko'].includes(LC.langOf(t));
  const units = [];
  for (const l of ls) {
    const u = units[units.length - 1];
    // 跟上一行時間相同（或沒有時間軸）的翻譯行
    if (hasTr && u && isForeign(l.text) && (l.time === null || u.time === null || Math.abs(l.time - u.time) <= 1)) { u.lines.push(l); continue; }
    units.push({ text: String(l.text), time: l.time === undefined ? null : l.time, lines: [l] });
  }
  return units;
}

// 補上沒對到的單位的時間：夾在兩個有時間的中間就照字數分；最前面、最後面的照每個字 0.25 秒推
function fillTimes(units: Unit[], t: (number | null)[]) {
  const n = units.length, len = units.map(u => Math.max(1, norm(u.text).length));
  const known = [];
  for (let i = 0; i < n; i++) if (t[i] !== null && t[i] !== undefined && Number.isFinite(t[i]!)) known.push(i);
  if (!known.length) return null;
  const out = t.map(x => x ?? 0);   // 沒有時間的下面會全部補上
  for (let k = 0; k + 1 < known.length; k++) {
    const a = known[k], b = known[k + 1];
    if (b - a < 2) continue;
    let tot = 0; for (let i = a; i < b; i++) tot += len[i];
    let acc = 0;
    for (let i = a + 1; i < b; i++) { acc += len[i - 1]; out[i] = out[a] + (out[b] - out[a]) * acc / tot; }
  }
  for (let i = known[0] - 1; i >= 0; i--) out[i] = Math.max(0, out[i + 1] - len[i] * 0.25 - 0.5);
  for (let i = known[known.length - 1] + 1; i < n; i++) out[i] = out[i - 1] + len[i - 1] * 0.25 + 0.5;
  for (let i = 1; i < n; i++) if (out[i] < out[i - 1] + 0.05) out[i] = out[i - 1] + 0.05;
  return out;
}

// ---- 自動產生的日文字幕：逐字比對（序列比對；字幕前後多出來的部分不扣分） ----
function alignAsr(units: Unit[], cues: readonly TrackCue[]): Aligned | null {
  const S = [], T: number[] = [];
  for (const c of cues) {
    const segs = c.segs && c.segs.length ? c.segs : [{ t: c.s, text: c.text }];
    for (const g of segs) for (const ch of norm(g.text)) { S.push(ch); T.push(g.t); }
  }
  const L: string[] = [], owner: number[] = [];
  units.forEach((u, k) => { for (const ch of norm(u.text)) { L.push(ch); owner.push(k); } });
  const n = L.length, m = S.length;
  if (n < 10 || m < 10 || n * m > 9e6) return null;
  const MATCH = 2, MIS = -1, GAP = -1;
  const W = m + 1;
  const H = new Int32Array((n + 1) * W);
  const B = new Uint8Array((n + 1) * W);   // 1 斜（對上或換字）2 上（歌詞多一個字）3 左（字幕多一個字）
  for (let i = 1; i <= n; i++) { H[i * W] = H[(i - 1) * W] + GAP; B[i * W] = 2; }
  for (let j = 1; j <= m; j++) B[j] = 3;   // 字幕前面多出來的不扣分
  for (let i = 1; i <= n; i++) {
    const li = L[i - 1], row = i * W, prev = row - W;
    for (let j = 1; j <= m; j++) {
      const d = H[prev + j - 1] + (li === S[j - 1] ? MATCH : MIS);
      const up = H[prev + j] + GAP;
      const left = H[row + j - 1] + GAP;
      if (d >= up && d >= left) { H[row + j] = d; B[row + j] = 1; }
      else if (up >= left) { H[row + j] = up; B[row + j] = 2; }
      else { H[row + j] = left; B[row + j] = 3; }
    }
  }
  let j = 0, best = -Infinity;
  for (let x = 0; x <= m; x++) if (H[n * W + x] > best) { best = H[n * W + x]; j = x; }   // 字幕後面多出來的也不扣分
  const hit = new Int32Array(n).fill(-1);
  let i = n;
  while (i > 0) {
    const b = B[i * W + j];
    if (b === 1) { if (L[i - 1] === S[j - 1]) hit[i - 1] = j - 1; i--; j--; }
    else if (b === 2 || j === 0) i--;
    else j--;
  }
  // 每個單位：對上的字夠多，就用第一個對上的字的時間。這句開頭幾個字沒對上（字幕把漢字認成假名之類）：
  // 從字幕那邊往前退同樣的字數（不超過上一句最後對上的字）
  const times: (number | null)[] = units.map(() => null);
  let good = 0;
  let p = 0, lastHit = -1;
  units.forEach((u, k) => {
    const a = p; while (p < n && owner[p] === k) p++;
    const cnt = p - a;
    let matched = 0, first = -1, last = -1;
    for (let x = a; x < p; x++) if (hit[x] >= 0) { matched++; if (first < 0) first = x; last = hit[x]; }
    if (cnt && matched >= Math.max(2, cnt * 0.35)) {
      good++;
      times[k] = T[Math.max(lastHit + 1, hit[first] - (first - a))];
    }
    if (last >= 0) lastHit = last;
  });
  if (good < units.length * 0.5) return null;
  return { times: fillTimes(units, times), score: good / units.length };
}

// ---- 翻譯字幕＋有時間軸的歌詞：整體差幾秒，再對到最近的字幕開頭 ----
// prior：自動日文字幕逐字比對算出的整體差距（有的話只在它附近找，避免每句間隔差不多的歌整段錯開一句）
function alignSnap(units: Unit[], cues: readonly TrackCue[], prior?: number): Aligned | null {
  const b = units.map(u => u.time);
  const idx = b.map((t, i) => (t === null || t === undefined ? -1 : i)).filter(i => i >= 0);
  if (idx.length < units.length * 0.8 || cues.length < 3) return null;
  const starts = cues.map(c => c.s).sort((x, y) => x - y);
  const near = (t: number) => {   // 最近的字幕開頭
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < t) lo = mid + 1; else hi = mid; }
    let best = starts[lo];
    if (lo > 0 && Math.abs(starts[lo - 1] - t) < Math.abs(best - t)) best = starts[lo - 1];
    return best;
  };
  const cands = new Set<number>();
  const hasPrior = typeof prior === 'number' && Number.isFinite(prior);
  for (const i of idx) for (const s of starts) {
    const d = s - b[i]!;
    if (hasPrior ? Math.abs(d - prior) <= 1.5 : Math.abs(d) <= 40) cands.add(Math.round(d * 10) / 10);
  }
  const score = new Map<number, number>();
  for (const d of cands) {
    let n = 0;
    for (const i of idx) if (Math.abs(near(b[i]! + d) - (b[i]! + d)) <= 0.6) n++;
    score.set(d, n);
  }
  let bestD = 0, bestN = -1;
  for (const [d, n] of score) if (n > bestN || (n === bestN && Math.abs(d) < Math.abs(bestD))) { bestN = n; bestD = d; }
  if (bestN < idx.length * 0.5) return null;
  // 沒有 prior：差好幾秒的另一個位置也對得差不多好（每句間隔很平均的歌）就分不出來，不要猜
  if (!hasPrior) {
    let second = 0;
    for (const [d, n] of score) if (Math.abs(d - bestD) > 1.5 && n > second) second = n;
    if (second > bestN * 0.85) return null;
  }
  const times: (number | null)[] = units.map(() => null);
  let prev = -Infinity;
  for (const i of idx) {
    const want = b[i]! + bestD, s = near(want);
    let t = Math.abs(s - want) <= 1.2 ? s : want;
    if (t <= prev) t = Math.max(want, prev + 0.05);
    prev = times[i] = Math.max(0, t);
  }
  return { times: fillTimes(units, times), score: bestN / idx.length, offset: bestD };
}

// ---- 翻譯字幕＋沒有時間軸的歌詞：依順序一句對一句（動態規劃） ----
// 每句歌詞配一個字幕；可以兩句歌詞共用一個字幕（字幕把兩句合在一起），也可以跳過字幕（一句歌詞被拆成兩個字幕）
// 比的是每句的長短（字幕顯示多久、翻譯有多長）。實測句數差很多時常常整段錯開，所以句數要很接近才用
function alignLines(units: Unit[], cues: readonly TrackCue[]): Aligned | null {
  const N = units.length, M = cues.length;
  if (N < 3 || Math.abs(M - N) > Math.max(2, N * 0.1)) return null;
  const len = units.map(u => Math.max(1, norm(u.text).length));
  const tl = cues.map(c => Math.max(1, norm(c.text).length));
  const dur = cues.map((c, j) => Math.max(0.3, Math.min(c.e - c.s || 3, (cues[j + 1] ? cues[j + 1].s : c.e) - c.s || 3)));
  const sumLen = len.reduce((a, x) => a + x, 0);
  const R = dur.reduce((a, x) => a + x, 0) / sumLen, Rt = tl.reduce((a, x) => a + x, 0) / sumLen;
  const PS = 1.2, PH = 1.2, EDGE = 0.2;
  const cost = (i: number, j: number) => Math.min(2, Math.abs(Math.log(dur[j] / (len[i] * R)))) * 0.7 +
    Math.min(2, Math.abs(Math.log(tl[j] / (len[i] * Rt)))) * 0.7;
  const INF = 1e9;
  let dp = new Float64Array(M), bk = [];
  for (let j = 0; j < M; j++) dp[j] = cost(0, j) + EDGE * j;
  bk.push(new Int32Array(M).fill(-1));
  for (let i = 1; i < N; i++) {
    const nd = new Float64Array(M).fill(INF), nb = new Int32Array(M).fill(-1);
    let runMin = INF, runArg = -1;   // min over k<j of dp[k] - PS*k
    for (let j = 0; j < M; j++) {
      // 跟上一句共用同一個字幕
      let v = dp[j] + PH, arg = j;
      if (runArg >= 0) { const w = runMin + PS * (j - 1); if (w < v) { v = w; arg = runArg; } }
      nd[j] = v + cost(i, j); nb[j] = arg;
      const r = dp[j] - PS * j;
      if (r < runMin) { runMin = r; runArg = j; }
    }
    dp = nd; bk.push(nb);
  }
  let j = 0, best = INF;
  for (let x = 0; x < M; x++) { const v = dp[x] + EDGE * (M - 1 - x); if (v < best) { best = v; j = x; } }
  const at = new Int32Array(N);
  for (let i = N - 1; i >= 0; i--) { at[i] = j; j = bk[i][j]; }
  // 品質：共用、跳過的次數不能太多
  let shared = 0, skipped = 0;
  for (let i = 1; i < N; i++) { if (at[i] === at[i - 1]) shared++; else skipped += at[i] - at[i - 1] - 1; }
  if (shared + skipped > N * 0.3) return null;
  // 共用一個字幕的幾句：照字數分字幕的時間
  const times = new Array(N);
  for (let i = 0; i < N;) {
    let k = i; while (k + 1 < N && at[k + 1] === at[i]) k++;
    const c = cues[at[i]], span = Math.max(dur[at[i]], c.e - c.s);
    let tot = 0; for (let x = i; x <= k; x++) tot += len[x];
    let acc = 0;
    for (let x = i; x <= k; x++) { times[x] = c.s + span * acc / tot; acc += len[x]; }
    i = k + 1;
  }
  return { times: fillTimes(units, times), score: 1 - (shared + skipped) / N };
}

// ② lines：歌詞（LRC.parse 的結果，可以沒有時間）；tracks：[{ lang, asr, cues }]（日文人工字幕以外的）
// → { lines: [{ time, text }]（原本的每一行，換成字幕的時間）, track, how, score } 或 null
function align(lines: readonly Line[] | null | undefined, tracks: readonly Track[] | null | undefined) {
  const units = makeUnits(lines);
  if (units.length < 3) return null;
  const synced = units.filter(u => u.time !== null && u.time !== undefined).length >= units.length * 0.8;
  // 試的順序（實測五首 MV 的結果）：有時間軸 → 翻譯字幕對齊最準，再來自動日文字幕；
  // 沒時間軸 → 自動日文字幕逐字比對最準，翻譯字幕一句對一句最後才用（只算大致對上）
  // 自動產生的字幕不用（使用者實測時間不準）；下面處理自動字幕的部分留著，但不會走到
  const ts = (tracks || []).filter(tr => !tr.asr).map(tr => ({ tr, cues: cleanCues(tr.cues), ja: /^ja/i.test(tr.lang || '') })).filter(x => x.cues.length >= 3);
  const passes: [How, (x: Ready) => boolean | undefined][] = synced
    ? [['snap', x => !x.tr.asr], ['asr', x => x.tr.asr && x.ja], ['snap', x => x.tr.asr]]
    : [['asr', x => x.tr.asr && x.ja], ['lines', x => !x.tr.asr]];
  // 有時間軸時先用自動日文字幕估計整體差幾秒，給翻譯字幕對齊參考
  let prior: number | undefined;
  if (synced) {
    for (const x of ts.filter(x => x.tr.asr && x.ja)) {
      const r = alignAsr(units, x.cues);
      if (!r) continue;
      const d: number[] = [];
      units.forEach((u, k) => { if (u.time !== null && u.time !== undefined) d.push(r.times![k] - u.time); });
      d.sort((a, b) => a - b);
      if (d.length) prior = d[d.length >> 1];
      break;
    }
  }
  const fn: Record<How, (u: Unit[], c: TrackCue[]) => Aligned | null> = { snap: (u, c) => alignSnap(u, c, prior), asr: alignAsr, lines: alignLines };
  for (const [how, ok] of passes) for (const { tr, cues } of ts.filter(ok)) {
    const r = fn[how](units, cues);
    if (!r || !r.times) continue;
    const out: Line[] = [];
    units.forEach((u, k) => { for (const l of u.lines) out.push({ time: Math.round(r.times![k] * 100) / 100, text: l.text }); });
    return { lines: out, track: { lang: tr.lang, asr: !!tr.asr, name: tr.name || '' }, how, score: r.score, offset: r.offset };
  }
  return null;
}

// ③ 人工上傳的中文字幕 → 中文翻譯 { 日文那行: 中文 }：照時間對（歌詞每行從開始到下一行開始，跟哪個字幕重疊最多）
// offset：歌詞時間微調（正數＝歌詞延後），歌詞第 i 行在影片的 time + offset 秒。對到不到一半的行就回 null
function zhFromCues(lines: readonly Line[] | null | undefined, cues: readonly TrackCue[] | null | undefined, offset?: number) {
  const cs = cleanCues(cues).filter(c => c.e > c.s).sort((x, y) => x.s - y.s);
  const off = Number(offset) || 0;
  const ls = (lines || []).filter(l => l.time !== null && l.time !== undefined && String(l.text || '').trim());
  if (cs.length < 3 || ls.length < 3) return null;
  const map = Object.create(null), all = new Set();   // 歌詞剛好是 constructor 之類的字也能對上
  for (let i = 0; i < ls.length; i++) {
    const text = String(ls[i].text).trim();
    all.add(text);
    const a = ls[i].time! + off;
    let b = a + 6;
    for (let k = i + 1; k < ls.length; k++) if (ls[k].time! > ls[i].time!) { b = Math.min(ls[k].time! + off, a + 12); break; }
    let best = null, bestOv = 0;
    for (const c of cs) {
      if (c.s >= b) break;
      const ov = Math.min(b, c.e) - Math.max(a, c.s);
      if (ov > bestOv) { bestOv = ov; best = c; }
    }
    if (!best || bestOv < 0.3 || bestOv < 0.35 * Math.min(b - a, best.e - best.s)) continue;
    // 雙語字幕（一行日文一行中文）只拿沒有假名的那幾行
    const zh = best.text.split('\n').map(x => x.trim()).filter(x => x && !KANA.test(x)).join(' ');
    if (zh && !(text in map)) map[text] = zh;
  }
  const hit = Object.keys(map).length;
  if (hit < all.size * 0.5) return null;
  return { map, hit, total: all.size };
}

export { zhFromCues, stripNoise, cleanCues, fromJaCues, norm, makeUnits, align, alignAsr, alignSnap, alignLines, JA_CHAR };
