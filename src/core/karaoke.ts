// 演唱進度（卡拉 OK 效果）的時間估計：純函式，方便測試。
// 沒有逐字時間時，用「拍數」（日文的音拍）估計每個字什麼時候唱：
// - 先從整首歌（附近幾行）算出這首歌大概一拍唱多久，每句照這個速度亮字，唱完就停在最後一個字等下一句
//   （以前是把字平均拉滿到下一句開始，句尾拉長音、換氣的時間也被算進去，所以中間的字會亮得太慢）。
// - 長音「ー」、撥音「ん」各算一拍，促音「っ」算半拍，拗音小字（ゃゅょ）不另外算拍；
//   句中的空格、逗號算半拍的停頓。
import type { Line, Word } from './types.ts';

const SMALL = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮㇰ-ㇿ]/;
const TSU = /[っッ]/;
const LONG = /[ー〜～]/;
const KANA = /[\u3041-\u3096\u30a1-\u30fa]/;
const KANJI = /[\u3400-\u9fff\uf900-\ufaff々〆ヶ]/;
const LATIN = /[A-Za-z0-9\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/;
const PAUSE = /[\s\u3000、，,・]/;

/** 一個漢字平均幾拍（只有文字、沒有振假名時用；音讀大多兩拍、訓讀一到三拍） */
export const KANJI_BEATS = 1.8;
/** 句中停頓算幾拍 */
export const PAUSE_BEATS = 0.5;

/** 一個字唱幾拍（停頓另外看 isPause） */
export function charBeats(c: string): number {
  if (!c) return 0;
  if (TSU.test(c)) return 0.5;
  if (SMALL.test(c)) return 0;
  if (LONG.test(c)) return 1;
  if (KANA.test(c)) return 1;
  if (KANJI.test(c)) return KANJI_BEATS;
  if (LATIN.test(c)) return 0.5;   // 英文：大約兩個字母一拍
  return 0;
}
export const isPause = (c: string) => PAUSE.test(c);

/** 讀音（假名）有幾拍；振假名、只顯示讀音的假名用 */
export function readingBeats(s: string): number {
  let n = 0;
  for (const c of String(s || '')) n += charBeats(c);
  return n;
}

/** 一句歌詞大約幾拍（漢字用平均值估）；句首、句尾的空格不算停頓 */
export function textBeats(text: string): number {
  const cs = [...String(text || '')];
  let n = 0, pend = 0, started = false;
  for (const c of cs) {
    const b = charBeats(c);
    if (b > 0) { n += b + (started ? pend : 0); pend = 0; started = true; }
    else if (isPause(c)) pend = PAUSE_BEATS;
  }
  return n;
}

/** 數字由小到大排好後，第 q（0～1）位置的值 */
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** 這一行到下一個有時間的行隔幾秒；最後一行看影片長度（不知道就 null） */
export function lineGap(lines: Line[], idx: number, videoDur = 0): number | null {
  const start = lines[idx] && lines[idx].time;
  if (start === null || start === undefined) return null;
  for (let j = idx + 1; j < lines.length; j++) {
    const t = lines[j].time;
    if (t !== null && t > start) return t - start;
  }
  return videoDur > start ? videoDur - start : null;
}

const RATE_MIN = 0.08, RATE_MAX = 0.7;
/**
 * 每一行附近的歌唱速度（秒／拍）。拿每行「到下一行的時間 ÷ 拍數」，取偏快的那一頭（25%）：
 * 句尾拉長音、換氣會讓這個值變大，最快的那些行最接近真正唱字的速度。
 * 先看前後 8 行（副歌和主歌速度可能不同），樣本不夠就用整首；整首也不夠（少於 4 行）就是 null。
 */
export function songRates(lines: Line[], beatsOf: (l: Line) => number = (l) => textBeats(l.text)): (number | null)[] {
  const samples: (number | null)[] = lines.map((l, i) => {
    const gap = lineGap(lines, i);
    const b = beatsOf(l);
    if (gap === null || gap < 0.3 || gap > 12 || b < 3) return null;
    return gap / b;
  });
  const all = samples.filter((x): x is number => x !== null);
  const clamp = (r: number) => Math.min(RATE_MAX, Math.max(RATE_MIN, r));
  const global = all.length >= 4 ? clamp(quantile(all, 0.25)) : null;
  return lines.map((_, i) => {
    const near: number[] = [];
    for (let j = Math.max(0, i - 8); j <= Math.min(lines.length - 1, i + 8); j++) { const s = samples[j]; if (s !== null) near.push(s); }
    return near.length >= 5 ? clamp(quantile(near, 0.25)) : global;
  });
}

/**
 * 這一句大約唱多久（秒）：拍數 × 速度，再看離下一句多遠調整。
 * - 最多到下一句前一點點（留換氣的時間）。
 * - 可以比算出來的速度慢一些（慢歌會拉長），但不會慢到把整段空檔都填滿。
 * 沒有速度（歌詞太少）時：照舊拉到下一句；後面接很長的間奏就用拍數估。
 */
export function singDur(gap: number | null, beats: number, rate: number | null): number {
  if (!rate) {
    const guess = Math.min(12, Math.max(3, beats * 0.3 + 1));
    if (gap === null) return guess;
    return Math.max(0.3, gap > 12 ? Math.min(gap, guess) : gap);
  }
  const s = Math.max(0.3, beats * rate * 1.1);
  if (gap === null) return s;
  const lo = Math.min(0.55 * gap, s * 1.3);
  return Math.max(0.3, Math.min(0.94 * gap, Math.max(s, lo)));
}

/**
 * 有逐字時間時：rel 秒（從這行開始算）唱到這行文字的第幾個字（可以有小數）。
 * lastEnd＝最後一個字唱到哪（秒），只在最後一個字沒有寫結束時間時用。沒有逐字時間（或對不上文字）傳回 null。
 */
export function wordPos(words: Word[] | undefined, text: string, rel: number, lastEnd: number): number | null {
  if (!Array.isArray(words) || !words.length || words.map(w => w.text).join('') !== text) return null;
  let k = -1;
  for (let j = 0; j < words.length; j++) if (words[j].t <= rel) k = j; else break;
  if (k < 0) return 0;
  let a = 0;
  for (let j = 0; j < k; j++) a += words[j].text.length;
  const w = words[k], b = a + w.text.length;
  let end = w.e !== null && w.e !== undefined ? w.e : words[k + 1] ? words[k + 1].t : Math.max(w.t + 0.3, lastEnd);
  if (end <= w.t) end = w.t + 0.05;
  if (rel >= end) return b;
  return a + (b - a) * ((rel - w.t) / (end - w.t));
}

/**
 * 逐字打拍時一次按一下的單位：連在一起的漢字一組、每個假名一個、英文一個字一組。
 * 小字（ゃゅょ）、「ー」、「っ」跟著前一個；空格和標點也跟著前一個（在句首就跟著後一個）。
 * 全部接起來一定等於原本的文字（逐字時間才對得上）。
 */
export function tapUnits(text: string): string[] {
  const out: string[] = [];
  let lead = '';
  let kind = '';   // 上一個單位是什麼：'kanji'、'latin'、其他
  for (const c of [...String(text || '')]) {
    const attach = SMALL.test(c) || TSU.test(c) || LONG.test(c) || (!KANA.test(c) && !KANJI.test(c) && !LATIN.test(c));
    if (attach) {
      if (out.length) out[out.length - 1] += c; else lead += c;
      if (!(SMALL.test(c) || TSU.test(c) || LONG.test(c))) kind = '';   // 空格、標點把英文字、漢字串斷開
      continue;
    }
    const k = KANJI.test(c) ? 'kanji' : LATIN.test(c) ? 'latin' : 'kana';
    if (out.length && k === kind && k !== 'kana' && !/[\s\u3000、，,・。！？!?]$/.test(out[out.length - 1])) out[out.length - 1] += c;
    else { out.push(lead + c); lead = ''; }
    kind = k;
  }
  if (lead) { if (out.length) out[out.length - 1] += lead; else out.push(lead); }
  return out;
}

/**
 * 逐字打拍的結果 → 這行的新時間和逐字時間。taps＝每個單位開始唱的時間（秒，歌詞的時間軸），長度要跟 units 一樣。
 * 這行的時間改成第一個字開始唱的時間；按得太快（後一個比前一個早）就排回順序。
 */
export function wordsFromTaps(units: string[], taps: number[]): { time: number; words: Word[] } | null {
  if (!units.length || units.length !== taps.length || taps.some(t => !Number.isFinite(t))) return null;
  const ts = [...taps];
  for (let i = 1; i < ts.length; i++) if (ts[i] < ts[i - 1]) ts[i] = ts[i - 1];
  const time = Math.round(ts[0] * 100) / 100;
  return { time, words: units.map((text, i) => ({ text, t: Math.max(0, Math.round((ts[i] - time) * 100) / 100), e: null })) };
}

/**
 * 把逐字打拍的結果套進整首歌詞（不改原本的陣列）。done：第幾行 → 這行每個單位和按下去的時間。
 * 這行的時間改成第一個字開始唱的時間，但不能跑到前一行之前、後一行之後（不然行的順序會亂），
 * 被擋住時逐字時間照實際按的時間重算（第一個字從 0 開始）。
 */
export function applyWordTaps(lines: Line[], done: Map<number, { units: string[]; taps: number[] }>): Line[] {
  const out: Line[] = lines.map(l => (l.words ? { ...l, words: l.words.map(w => ({ ...w })) } : { ...l }));
  const idxs = [...done.keys()].sort((a, b) => a - b);
  for (const i of idxs) {
    const d = done.get(i)!;
    if (!out[i] || d.units.join('') !== out[i].text) continue;
    const r = wordsFromTaps(d.units, d.taps);
    if (!r) continue;
    let prev = -Infinity, next = Infinity;
    for (let j = i - 1; j >= 0; j--) { const t = out[j].time; if (t !== null) { prev = t; break; } }
    for (let j = i + 1; j < out.length; j++) { const t = out[j].time; if (t !== null && !done.has(j)) { next = t; break; } if (done.has(j)) break; }
    const time = Math.round(Math.min(Math.max(r.time, prev + 0.01), next - 0.01) * 100) / 100;
    const base = r.time;
    out[i] = { time, text: out[i].text, words: r.words.map(w => ({ ...w, t: Math.max(0, Math.round((base + w.t - time) * 100) / 100) })) };
  }
  return out;
}

/** AI 逐字對時的一行：第幾行、切好的單位、AI 聽到每個單位開始唱的時間（影片的秒數，聽不清楚是 null） */
export interface AiWordRow { i: number; units: string[]; t: (number | null)[] }
/** AI 的開頭跟原本這行的時間差太多：多半是聽錯地方，這行不用 */
export const AI_MAX_SHIFT = 2.5;

/**
 * AI 聽出來的逐字時間 → applyWordTaps 用的 done。
 * 只用 AI 的「行內節奏」：整行平移到這行原本的開始時間。AI 的絕對時間常常整段偏掉、越後面越偏，
 * 但同一行裡哪個字拉長、哪裡停頓，相對的時間還算可信。原本的行時間（歌詞網站、打拍、AI 對時）通常比較準，所以不動。
 * 這些情況這行不用（放進 bad）：開頭偏太多、順序亂掉、聽不到的字太多、全部擠在同一個時間、超過下一行太多。
 * ofs：歌詞時間微調（影片時間＝歌詞時間＋微調）。
 */
export function aiWordTaps(lines: Line[], rows: AiWordRow[], ofs = 0): { done: Map<number, { units: string[]; taps: number[] }>; bad: number[] } {
  const done = new Map<number, { units: string[]; taps: number[] }>(), bad: number[] = [];
  for (const r of rows) {
    const line = lines[r.i], n = r.units.length;
    if (!line || line.time === null || n < 2 || r.t.length !== n || r.units.join('') !== line.text) { bad.push(r.i); continue; }
    const ts = r.t.map(x => (x === null || !Number.isFinite(x) ? null : x - ofs));
    const known = ts.filter((x): x is number => x !== null).length;
    if (ts[0] === null || known < Math.max(2, Math.ceil(n * 0.6))) { bad.push(r.i); continue; }
    // 順序：倒退一點點（0.3 秒內）當成 AI 寫得不精確，排回順序；倒退更多就是亂了
    let last = ts[0], messy = false;
    for (let k = 1; k < n; k++) {
      const x = ts[k];
      if (x === null) continue;
      if (x < last - 0.3) { messy = true; break; }
      if (x < last) ts[k] = last; else last = x;
    }
    const shift = line.time - ts[0];
    if (messy || Math.abs(shift) > AI_MAX_SHIFT) { bad.push(r.i); continue; }
    const at = ts.map(x => (x === null ? null : x + shift));
    // 聽不清楚的字：照拍數補在前後兩個聽到的字中間；最後幾個都沒聽到就每拍 0.3 秒往後排
    for (let k = 1; k < n; k++) {
      if (at[k] !== null) continue;
      let e = k; while (e < n && at[e] === null) e++;
      const a = at[k - 1]!, w = (j: number) => Math.max(0.5, textBeats(r.units[j]));
      if (e < n) {
        let sum = 0; for (let j = k - 1; j < e; j++) sum += w(j);
        let acc = 0; for (let j = k; j < e; j++) { acc += w(j - 1); at[j] = a + (at[e]! - a) * acc / sum; }
      } else for (let j = k; j < n; j++) at[j] = at[j - 1]! + w(j - 1) * 0.3;
      k = e;
    }
    const first = at[0]!;
    let end = at[n - 1]!;
    if (end - first < 0.05 * (n - 1)) { bad.push(r.i); continue; }   // 全部擠在同一個時間：AI 沒有真的聽
    // 不能唱到下一行開始之後：多一點點就整行等比例壓回來，多太多（超過 1 秒）就不用
    let next = Infinity;
    for (let j = r.i + 1; j < lines.length; j++) if (lines[j].time !== null) { next = lines[j].time!; break; }
    if (end > next - 0.05) {
      if (end - next > 1 || next - 0.05 <= first) { bad.push(r.i); continue; }
      const k = (next - 0.05 - first) / (end - first);
      for (let j = 1; j < n; j++) at[j] = first + (at[j]! - first) * k;
      end = at[n - 1]!;
    }
    done.set(r.i, { units: r.units, taps: at.map(x => Math.round(x! * 100) / 100) });
  }
  return { done, bad };
}
