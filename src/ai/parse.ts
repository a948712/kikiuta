// 看懂 AI 的回覆：回覆可能多了說明文字、被截斷、格式不對，能救多少算多少
import { clip } from './prompts.ts';

// 平衡括號掃描 JSON，避免前後文含有 { } 時被截斷或破壞。
// 這段在主程式跑、輸入是 AI 的回覆：限制長度，而且每個「{」最多掃一次結尾
// （之前一堆沒關的「{」會每個都掃到字串尾，變成 n² 的時間，整個程式卡住）。
const PICK_MAX = 200000;
export function pickJson(text: unknown): any {
  let s = String(text || '');
  if (s.length > PICK_MAX) s = s.slice(0, PICK_MAX);
  // 最常見的情況：整段就是 JSON
  const t = s.trim();
  if (t[0] === '{' && t[t.length - 1] === '}') {
    try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  }
  // end[i]：從 i 這個「{」開始掃時對應的「}」位置；-1 還不知道、-2 掃到字串尾都沒關（從這裡開始一定不會成功）。
  // 某次掃描時 i 不在字串裡，從 i 開始掃的結果就跟這次一樣，可以直接沿用，不用再掃一次。
  const end = new Int32Array(s.length).fill(-1);
  const stack: number[] = [];
  for (let start = s.indexOf('{'); start >= 0; start = s.indexOf('{', start + 1)) {
    if (end[start] === -2) continue;
    if (end[start]! < 0) {
      let inStr = false, esc = false;
      stack.length = 0;
      for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') stack.push(i);
        else if (ch === '}') {
          end[stack.pop()!] = i;
          if (!stack.length) break;
        }
      }
      for (const k of stack) end[k] = -2;
      if (end[start]! < 0) continue;
    }
    try { return JSON.parse(s.slice(start, end[start] + 1)); } catch { /* 換下一個「{」 */ }
  }
  return null;
}

// 「編號|中文」一行一句 → 照編號放好，沒有的是空字串
export function aiParse(text: unknown, n: number, offsetIdx = 0) {
  const out = new Array<string>(n).fill('');
  const clean = String(text || '').replace(/\*\*|`/g, '');
  for (const row of clean.split(/\r?\n/)) {
    const m = row.trim().match(/^\[?([0-9０-９]{1,3})\]?\s*[|｜:：.．、]\s*(.*)$/);
    if (m) {
      const i = +m[1]!.normalize('NFKC') - 1 - offsetIdx;
      if (i >= 0 && i < n && !out[i]) out[i] = m[2]!.trim();
    }
  }
  return out;
}

/** AI 從影片標題認出來的歌 */
export interface TitleReply { track: string; artist: string; trackAlt: string[]; artistAlt: string[]; cover: boolean; singer: string; tie: string; sure: number }
// 整理 AI 回的歌名／歌手（拿掉多餘的引號、空白，限制長度）
export function cleanTitleReply(j: any): TitleReply | null {
  if (!j || typeof j !== 'object') return null;
  const one = (v: unknown) => clip(v, 120).replace(/^[\s「『"“'【\[]+|[\s」』"”'】\]]+$/g, '').replace(/\s+/g, ' ').trim();
  const many = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map(one).filter(Boolean).slice(0, 4);
  const out = {
    track: one(j.track), artist: one(j.artist), trackAlt: many(j.trackAlt), artistAlt: many(j.artistAlt),
    cover: j.cover === true || j.cover === 'true', singer: one(j.singer), tie: one(j.tie),
    sure: Math.max(0, Math.min(1, Number(j.sure) || 0)),
  };
  if (!out.track) return null;
  out.trackAlt = out.trackAlt.filter(x => x !== out.track);
  out.artistAlt = out.artistAlt.filter(x => x !== out.artist);
  return out;
}

// "83.4"、83.4、"1:23.4"、"01:23"、"00:01:23.4" → 秒；看不懂 → null
export function alignTime(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const t = String(v == null ? '' : v).trim().normalize('NFKC').replace(/^(\d+),(\d+)/, '$1.$2');   // 83,4 → 83.4
  if (!t || /^null$/i.test(t)) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(s|sec|秒)?$/i);
  if (m) return +m[1]!;
  m = t.match(/^(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return (+(m[1] || 0)) * 3600 + +m[2]! * 60 + +m[3]!;
  return null;
}

// 只有數字、沒有「:」的時間（83.4、"83.4"、"83.4 秒"）。分:秒的字串不會被看錯，不用檢查
const plainNumber = (v: unknown) => typeof v === 'number' || /^\s*\d+(?:[.,]\d+)?\s*(?:s|sec|秒)?\s*$/i.test(String(v == null ? '' : v).normalize('NFKC'));
const mmss = (t: number) => Math.floor(t / 100) * 60 + (t % 100);

/**
 * Gemini 看影片時心裡用的是「分:秒」，有時候要它回秒數，它會把 1:06.3 直接寫成 106.3（把分和秒黏在一起），
 * 結果 1 分鐘以後的每一行都晚 40 秒、2 分鐘以後晚 80 秒…（使用者 2026-12-29 回報「有時會跳一整段」）。
 * 這種寫法的特徵：100 以上的數字「後兩位」一定小於 60（106、114、159，不會有 160～199），
 * 而且 60～99 完全沒有（1 分 00 秒寫成 100）。真的秒數只要歌超過 2 分 40 秒、每幾秒就有一行，就不可能長這樣。
 * 是這種寫法就整首換回秒數；換完要比影片長度短（有給長度的話）。
 */
export function looksMinSec(nums: readonly number[], duration = 0) {
  const big = nums.filter(t => t >= 100);
  if (nums.length < 4 || big.length < 2 || !nums.some(t => t < 60)) return false;
  if (nums.some(t => t >= 60 && t < 100) || big.some(t => Math.floor(t) % 100 >= 60)) return false;
  if (duration && Math.max(...nums.map(mmss)) > duration + 2) return false;
  return true;
}

// AI 回的 JSON → times[i]（秒或 null）、sure[i]（0～1 或 null）
export function alignParse(text: unknown, n: number, duration = 0) {
  const times = new Array<number | null>(n).fill(null), sure = new Array<number | null>(n).fill(null);
  const j = pickJson(text);
  let rows: any[] | null = j && Array.isArray(j.lines) ? j.lines : null;
  if (!rows && Array.isArray(j)) rows = j;
  if (!rows) {
    const t = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { const a = JSON.parse(t); if (Array.isArray(a)) rows = a; else if (a && Array.isArray(a.lines)) rows = a.lines; } catch {}
  }
  // 回應被截斷（超過輸出上限）或 JSON 壞掉：一筆一筆撈出看得懂的 {"n":…,"start":…}，不要整首重跑（重跑要再付一次整部影片的錢）
  if (!rows) {
    rows = [];
    const re = /\{\s*"(?:n|line)"\s*:\s*"?(\d+)"?\s*,\s*"(?:start|time)"\s*:\s*("[^"]*"|[\d.]+|null)(?:\s*,\s*"sure"\s*:\s*([\d.]+|null))?/g;
    for (const m of String(text || '').matchAll(re)) {
      rows.push({ n: +m[1]!, start: m[2] === 'null' ? null : m[2]!.replace(/"/g, ''), sure: m[3] == null || m[3] === 'null' ? null : +m[3] });
    }
  }
  // 先全部讀出來，看是不是「分秒黏在一起」的寫法（見 looksMinSec），再照影片長度篩
  const got: { k: number, t: number, plain: boolean, sure: number | null }[] = [];
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const k = parseInt(row.n != null ? row.n : row.line, 10) - 1;
    if (!(k >= 0 && k < n)) continue;
    const v = row.start != null ? row.start : row.time;
    const t = alignTime(v);
    if (t === null) continue;
    const s = row.sure == null || row.sure === '' ? NaN : Number(row.sure);   // null 不要變成 0（把握 0%）
    got.push({ k, t, plain: plainNumber(v), sure: Number.isFinite(s) ? Math.max(0, Math.min(1, s)) : null });
  }
  const minSec = looksMinSec(got.filter(g => g.plain).map(g => g.t), duration);
  for (const g of got) {
    const t = minSec && g.plain ? mmss(g.t) : g.t;
    if (times[g.k] !== null || (duration && t > duration + 2)) continue;   // 同一行回了兩次：用第一個看得懂的
    times[g.k] = Math.round(t * 100) / 100;
    sure[g.k] = g.sure;
  }
  return { times, sure, hit: times.filter(t => t !== null).length, total: n, ...(minSec ? { fixedMinSec: true } : {}) };
}

/**
 * AI 逐字對時的回覆 → 每行每個字的時間（秒或 null）。want：編號 → 這行切成幾個字。
 * 字數對不上的行整行不用（對不上就不知道哪個時間是哪個字）。
 */
export function wordsParse(text: unknown, want: ReadonlyMap<number, number>, duration = 0) {
  const j = pickJson(text);
  let rows: any[] | null = j && Array.isArray(j.lines) ? j.lines : Array.isArray(j) ? j : null;
  // 回應被截斷：一行一行撈出看得懂的 {"n":…,"t":[…]}
  if (!rows) {
    rows = [];
    for (const m of String(text || '').matchAll(/\{\s*"n"\s*:\s*"?(\d+)"?\s*,\s*"t"\s*:\s*(\[[^\]]*\])/g)) {
      try { rows.push({ n: +m[1]!, t: JSON.parse(m[2]!) }); } catch { /* 這行壞了 */ }
    }
  }
  const got: { n: number; vals: unknown[] }[] = [];
  for (const row of rows) {
    const n = parseInt(row?.n, 10);
    if (!want.has(n) || !Array.isArray(row.t) || row.t.length !== want.get(n) || got.some((g) => g.n === n)) continue;
    got.push({ n, vals: row.t });
  }
  // 分秒黏在一起的寫法（見 looksMinSec）：看整首所有純數字的時間
  const plains = got.flatMap((g) => g.vals.filter(plainNumber).map(alignTime).filter((t): t is number => t !== null));
  const minSec = looksMinSec(plains, duration);
  const lines: { n: number; t: (number | null)[] }[] = [];
  for (const g of got) {
    const t = g.vals.map((v) => {
      let x = alignTime(v);
      if (x === null) return null;
      if (minSec && plainNumber(v)) x = mmss(x);
      return duration && x > duration + 2 ? null : Math.round(x * 100) / 100;
    });
    if (t.filter((x) => x !== null).length >= 2) lines.push({ n: g.n, t });
  }
  return { lines, hit: lines.length, total: want.size, ...(minSec ? { fixedMinSec: true } : {}) };
}
