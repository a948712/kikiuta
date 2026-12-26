// 把現成的中文翻譯（網頁文章、使用者貼上的文字）對到每一行日文歌詞。
import type { Dict } from './types.ts';

/** 這頁是不是在講這首歌：keys＝歌名、歌手 */
export interface PageContext { title?: string; keys?: string[] }
type Bigrams = Map<string, number>;
interface Prep { n: string; g: Bigrams; total: number }

const KANA = /[ぁ-ゖァ-ヺー]/g;
const HAN = /[㐀-鿿豈-﫿]/g;

const count = (s: unknown, re: RegExp) => (String(s).match(re) || []).length;
// 比對用：去掉空白、標點、符號，片假名轉平假名，英文轉小寫
function norm(s: unknown) {
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s\p{P}\p{S}]/gu, '');
}
function bigrams(s: string) {
  const out: Bigrams = new Map();
  if (s.length === 1) out.set(s, 1);
  for (let i = 0; i < s.length - 1; i++) { const b = s.slice(i, i + 2); out.set(b, (out.get(b) || 0) + 1); }
  return out;
}
// 一行先算好 norm 和 bigram（同一行會跟幾十行比，不要每次重算）
function prep(s: unknown): Prep {
  const n = norm(s);
  const g = bigrams(n);
  let total = 0; for (const v of g.values()) total += v;
  return { n, g, total };
}
function simP(A: Prep, B: Prep) {
  if (!A.n || !B.n) return 0;
  if (A.n === B.n) return 1;
  let inter = 0;
  const [small, big] = A.g.size <= B.g.size ? [A.g, B.g] : [B.g, A.g];
  for (const [k, v] of small) { const w = big.get(k); if (w) inter += Math.min(v, w); }
  return (2 * inter) / (A.total + B.total);
}
// 兩行有多像（0～1）
function sim(a: string, b: string) { return simP(prep(a), prep(b)); }
const isJa = (s: unknown) => count(s, KANA) >= 1 && !isZh(s);
// 像中文翻譯的一行：有漢字、無假名或僅極少數外來語假名、不是網址、不太長
function isZh(raw: unknown) {
  const s = String(raw || '').trim();
  if (!s || s.length > 90 || /https?:|www\.|©|＠|@/.test(s)) return false;
  const han = count(s, HAN), kana = count(s, KANA), n = norm(s).length;
  if (!han || !n) return false;
  if (kana > 0) {
    // 翻譯句裡偶爾夾帶外來語片假名或少數假名：漢字需明顯多於假名且佔比過半
    const hira = count(s, /[ぁ-ゖ]/g);
    if (han <= kana || han < n * 0.5 || hira > 3 || kana > 8) return false;
  }
  return han >= n * 0.35;
}
const JUNK = /^(作詞|作曲|編曲|歌|唄|演唱|翻譯|翻訳|中文|中譯|譯|原文|歌詞|lyrics|詞|曲)\s*[:：／/]/i;
const HEADER = /^[\s【\[（(]*(中文|中譯|翻譯|翻訳|譯文|歌詞|日文|原文|中日)[^\n]{0,4}[】\]）)]*$/;

// 網頁的文字行 → { map: {日文: 中文}, hit: 對到幾行, total }
// ctx（網路搜尋時才有）：{ title: 網頁標題, keys: [歌名, 歌手] }。網頁裡沒有日文歌詞時，
// 要網頁有提到歌名或歌手、而且中文是一整段連續的，才照順序對（避免把廣告、選單文字當成翻譯）
function alignPage(jaLines: readonly string[], pageLines: readonly string[], ctx?: PageContext | null) {
  const page = pageLines.map(l => String(l).replace(/ /g, ' ').trim()).filter(l => l && l.length < 200 && !JUNK.test(l) && !HEADER.test(l));
  const uniq = [...new Set(jaLines.map(t => (t || '').trim()).filter(t => t && norm(t)))];
  const cache = new Map<string, Prep>();
  const P = (t: string) => { let v = cache.get(t); if (!v) { v = prep(t); cache.set(t, v); } return v; };
  const S = (a: string, b: string) => simP(P(a), P(b));
  const map: Dict = {};
  let last = -1;
  // 整段日文、整段中文輪流的網頁：先照段落配好（行數一樣才一行對一行），不能把「緊接在後面的中文」當成最後一行日文的翻譯
  const blk = blocks();
  function blocks() {
    const jaL = page.map(l => isJa(l) || uniq.some(u => S(u, l) >= 0.6)), zhL = page.map((l, i) => !jaL[i] && isZh(l));
    const inLy = (l: string) => uniq.some(u => S(u, l) >= 0.6);
    const list = [];
    for (let i = 0; i < page.length;) {
      if (!jaL[i]) { i++; continue; }
      let a = i; while (i < page.length && jaL[i]) i++;
      const b = i; while (i < page.length && zhL[i]) i++;
      while (a < b && !inLy(page[a])) a++;     // 段落前面的標題之類，不是歌詞
      if (b > a && i > b) list.push({ a, r: b - a, b, z: i - b });
    }
    const isSt = (x: { r: number; z: number }) => x.r >= 2 && x.z >= 2, sum = (l: { z: number }[]) => l.reduce((n, x) => n + x.z, 0);
    if (sum(list.filter(isSt)) <= sum(list.filter(x => !isSt(x)))) return null;   // 大多是一行日文一行中文
    const to = new Map<number, number>();
    list.forEach((x, k) => {
      if (!isSt(x)) to.set(x.b - 1, x.b);
      // 最後一段的中文後面常接著「以上是翻譯」之類的字，多的不管；其他段落行數不一樣就不猜
      else if (x.r === x.z || (k === list.length - 1 && x.z > x.r)) for (let n = 0; n < x.r; n++) to.set(x.a + n, x.b + n);
    });
    return to;
  }
  // 方式一：日文一行、中文一行交錯（最常見）
  for (const ja of uniq) {
    let best = -1, bestS = 0;
    const tryRange = (from: number, to: number) => {
      for (let j = from; j < to; j++) {
        const s = S(ja, page[j]);
        if (s > bestS) { bestS = s; best = j; }
        if (s === 1) break;
      }
    };
    tryRange(last + 1, page.length);
    if (bestS < 0.6) tryRange(0, last + 1);
    if (bestS < 0.6) continue;
    last = best;
    if (blk) { if (blk.has(best)) map[ja] = page[blk.get(best)!]; }
    else for (let k = best + 1; k <= best + 2 && k < page.length; k++) {
      const c = page[k];
      if (isZh(c) && !uniq.some(u => S(u, c) > 0.6)) { map[ja] = c; break; }
      if (isJa(c)) break;
    }
    // 同一行「日文　中文」寫在一起
    if (!map[ja]) {
      const m = page[best].split(/\s{2,}|\u3000+|\s*[／|｜]\s*|\t/).map(x => x.trim()).filter(Boolean);
      if (m.length === 2 && S(ja, m[0]) >= 0.6 && isZh(m[1])) map[ja] = m[1];
    }
  }
  let hit = Object.keys(map).length;
  // 方式二：日文整段在前、中文整段在後 → 依順序一行對一行
  // 網頁裡有日文、卻完全對不上這首歌 → 不是同一首，不用猜
  const pageHasJa = page.filter(isJa).length >= 3;     // 只有標題那一兩行日文的，不算有日文歌詞
  const anyMatch = page.some(l => isJa(l) && uniq.some(u => S(u, l) >= 0.6));
  const keys = ctx ? (ctx.keys || []).map(norm).filter(k => k.length >= 2) : [];
  const whole = ctx ? norm((ctx.title || '') + page.slice(0, 400).join('')) : '';
  const named = !ctx || keys.some(k => whole.includes(k));
  if ((hit < uniq.length * 0.6 || hit <= 1) && (anyMatch || (!pageHasJa && named))) {
    const zh = page.filter(l => isZh(l) && !isJa(l));
    const seq = jaLines.map(t => (t || '').trim()).filter(t => t && norm(t));
    // 先找行數剛好一樣的（中文可能只寫一次副歌，剛好等於不重複的行數），都沒有才接受差一點的
    for (const [n, exact] of [[seq.length, true], [uniq.length, true], [seq.length, false], [uniq.length, false]] as [number, boolean][]) {
      // 找一段剛好 n 行（或差 1、2 行）的連續中文
      const runs: string[][] = [];
      let run: string[] = [];
      for (const l of page) {
        if (isZh(l)) run.push(l);
        else if (isJa(l) || run.length) { if (run.length) runs.push(run); run = []; }
      }
      if (run.length) runs.push(run);
      const pool = runs.length ? runs.reduce((a, b) => (b.length > a.length ? b : a)) : zh;
      const tol = exact ? 0 : Math.max(1, Math.round(n * 0.08));
      const list = Math.abs(pool.length - n) <= tol ? pool : (anyMatch || !ctx) && Math.abs(zh.length - n) <= tol ? zh : null;
      if (!list) continue;
      const src = n === seq.length ? seq : uniq;
      const m2: Dict = {};
      src.forEach((ja, i) => { if (list[i] && !m2[ja]) m2[ja] = list[i]; });
      const h2 = Object.keys(m2).length;
      if (h2 > hit) { Object.keys(map).forEach(k => delete map[k]); Object.assign(map, m2); hit = h2; }
      break;
    }
  }
  return { map, hit, total: uniq.length };
}

/**
 * 使用者改了幾行歌詞（改錯字、加一行、刪一行）：原本的翻譯接到改過的那幾行。
 * 前後都找得到的行當作基準，兩個基準之間的行數沒變、又長得夠像，就是同一行改了字。回傳加上新行的翻譯
 */
function carry(before: string[], after: string[], map: Dict): Dict {
  const old = before.map(t => t.trim()), out = { ...map };
  let from = 0;   // before 用到哪裡
  for (let i = 0; i < after.length;) {
    const same = old.indexOf(after[i].trim(), from);
    if (same >= 0) { from = same + 1; i++; continue; }
    let j = i, next = -1;   // 改過的這幾行：i～j-1，對到 before 的 from～next-1
    for (; j < after.length; j++) { next = old.indexOf(after[j].trim(), from); if (next >= 0) break; }
    const end = next < 0 ? old.length : next;
    if (end - from === j - i) for (let k = 0; k < j - i; k++) {
      const a = old[from + k], b = after[i + k].trim();
      if (b && !(b in out) && map[a] && sim(a, b) >= 0.5) out[b] = map[a];
    }
    from = end; i = j;
  }
  return out;
}

export { norm, sim, isJa, isZh, alignPage, carry };
