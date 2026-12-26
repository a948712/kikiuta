// AI 對時（Gemini 聽影片）的純計算部分：把 AI 給的時間整理成每一行的結果、挑掉順序錯亂的行、組出新的歌詞。
// 不碰畫面，Node 測試（test/aialign.test.js）和畫面（ui/lyrics/aialign.ts）共用。
import type { Line } from './types.ts';

export interface AlignReply { times?: (number | null)[]; sure?: (number | null)[] }
export interface AlignRow { i: number; text: string; old: number | null; t: number | null; sure: number | null; ok: boolean; why: string }
/** 上一次實際用掉的量，拿來校正預估 */
export interface AlignUsage { model: string; sec: number; inTok: number; outTok: number; lines: number }
/** 每一行的時間怎麼來的：AI、原本的、用前後行估計的 */
export type AlignHow = 'ai' | 'old' | 'guess' | null;
interface EstimateInput { sec?: number; n?: number; chars?: number; model?: string; price?: { in: number; out: number } | null; last?: AlignUsage | null }

const r2 = (x: number) => Math.round(x * 100) / 100;
const median = (a: number[]): number | null => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// 送給 AI 的歌詞：每一行都送（空白行是間奏），編號就是行的位置，回來不用再比對文字
const request = (lines: readonly Line[]) => lines.map(l => String((l && l.text) || '').replace(/[\r\n]+/g, ' ').trim());

// 一串時間裡，最長的「由小到大」那一組（其他的就是順序錯亂、不可信的行）
function longestRising(times: (number | null)[]) {
  const idx = times.map((t, i) => (t === null ? -1 : i)).filter(i => i >= 0);
  const tails = [], prev = new Array(times.length).fill(-1), tailIdx = [];
  for (const i of idx) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid]! <= times[i]!) lo = mid + 1; else hi = mid; }
    tails[lo] = times[i]; tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const keep = new Set();
  for (let k = tailIdx[tails.length - 1]; k !== undefined && k >= 0; k = prev[k]) keep.add(k);
  return keep;
}

// res = { times:[秒|null], sure:[0～1|null] }（/ai/align 的回覆）。ofs：目前的「歌詞時間微調」
// 每一行：old（原本實際顯示的時間）、t（AI 的時間）、ok（AI 的時間可以用）、why（不能用的原因）
function rows(lines: readonly Line[], res: AlignReply | null | undefined, ofs = 0) {
  const times = lines.map((_, i) => {
    const t = res && Array.isArray(res.times) ? res.times[i] : null;
    return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? t : null;
  });
  const keep = longestRising(times);
  return lines.map((l, i) => {
    const s = res && Array.isArray(res.sure) ? res.sure[i] : null;
    const row = {
      i, text: String(l.text || ''),
      old: l.time === null || l.time === undefined ? null : r2(l.time + ofs),
      t: times[i], sure: typeof s === 'number' ? s : null, ok: false, why: '',
    };
    if (times[i] === null) row.why = row.text.trim() ? 'none' : 'blank';
    else if (!keep.has(i)) row.why = 'order';
    else row.ok = true;
    return row;
  });
}

// AI 的時間和原本的時間平均差多少（原本就有時間軸時，給使用者參考）
function compare(rs: AlignRow[]) {
  const d = rs.flatMap(r => (r.ok && r.t !== null && r.old !== null ? [r.t - r.old] : []));
  if (d.length < 3) return null;
  const m = median(d)!;
  return { diff: r2(m), spread: r2(median(d.map(x => Math.abs(x - m)))!), n: d.length };
}

// 組出新的歌詞：
//  - AI 的時間可以用的行：AI 的時間 + shift（使用者在預覽裡整體調整的秒數）
//  - 其他行：keepOld 時用原本的時間（要照順序才用），不然用前後的行平均分配（標成「估計」）
//  - 原本的「歌詞時間微調」已經算進 old 裡，套用後微調歸零
function build(lines: readonly Line[], rs: AlignRow[], { shift = 0, keepOld = true } = {}) {
  const times = rs.map(r => (r.ok && r.t !== null ? Math.max(0, r2(r.t + shift)) : null));
  const how: AlignHow[] = rs.map(r => (r.ok ? 'ai' : null));
  if (keepOld) {
    for (let i = 0; i < rs.length; i++) {
      if (times[i] !== null || rs[i].old === null) continue;
      const t = rs[i].old!;
      let prev = null; for (let k = i - 1; k >= 0; k--) if (times[k] !== null) { prev = times[k]; break; }
      let next = null; for (let k = i + 1; k < rs.length; k++) if (times[k] !== null) { next = times[k]; break; }
      if ((prev === null || t >= prev) && (next === null || t <= next)) { times[i] = t; how[i] = 'old'; }
    }
  }
  const known = times.map((t, i) => (t === null ? -1 : i)).filter(i => i >= 0);
  if (known.length) {
    for (let i = 0; i < times.length; i++) {
      if (times[i] !== null) continue;
      let pa: number | undefined; for (const k of known) { if (k < i) pa = k; else break; }
      const pb = known.find(k => k > i);
      let t: number;
      if (pa !== undefined && pb !== undefined) t = times[pa]! + (times[pb]! - times[pa]!) * (i - pa) / (pb - pa);
      else if (pa !== undefined) t = times[pa]! + 3 * (i - pa);
      else t = Math.max(0, times[pb!]! - 3 * (pb! - i));
      times[i] = r2(t); how[i] = 'guess';
    }
  }
  for (let i = 1; i < times.length; i++) { const a = times[i - 1], b = times[i]; if (a !== null && b !== null && b < a) times[i] = a; }
  const out = lines.map((l, i) => {
    const n: Line = { time: times[i], text: l.text };
    if (how[i] === 'old' && Array.isArray(l.words)) n.words = l.words.map(w => ({ ...w }));   // 原本的逐字時間是相對行首的，照樣能用
    return n;
  });
  const count = (h: AlignHow) => how.filter(x => x === h).length;
  return { lines: out, how, ai: count('ai'), old: count('old'), guess: count('guess') };
}

// 花費預估：Gemini 看影片的 token 數 ≈ 聲音每秒 32 + 畫面（每 5 秒一張、低解析度 66）＋歌詞文字；回傳每行約 22 tokens＋思考。
// n：歌詞行數。last：上一次 AI 對時實際用量（同一個模型），有的話照影片長度等比例校正。
const PER_SEC = 32 + 66 * 0.2;
function estimate({ sec = 0, n = 0, chars = 0, model = '', price = null, last = null }: EstimateInput = {}) {
  sec = Math.max(30, sec || 240);
  let inTok, outTok, tuned = false;
  if (last && last.model === model && last.sec > 0 && last.inTok > 0) {
    const k = sec / last.sec;
    inTok = Math.round(last.inTok * k);
    outTok = Math.round(last.outTok * (last.lines > 0 && n ? n / last.lines : k));
    tuned = true;
  } else {
    inTok = Math.round(sec * PER_SEC + 500 + chars * 1.2 + n * 4);
    outTok = Math.round(n * 22 + 1500);
  }
  const usd = price ? (inTok * price.in + outTok * price.out) / 1e6 : null;
  return { inTok, outTok, usd, tuned, sec };
}

export { request, rows, compare, build, longestRising, median, estimate };
