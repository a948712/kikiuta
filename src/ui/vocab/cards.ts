// 單字本的卡片：找卡、排下次複習（間隔重複）
import * as Furigana from '../../core/furigana.ts';
import { pickToday } from '../../core/practice.ts';
import * as SRS from '../../core/srs.ts';
import type { SongCard } from '../base/saved.ts';
import { store } from '../base/store.ts';

const DAY = 864e5;
// 單字本搜尋：不分英文大小寫（匯出 Anki 也用）
export function cardMatches(c, q) {
  const k = String(q || '').toLowerCase();
  return [c.w, c.r, c.m, c.note, c.line, c.title].some(v => v && String(v).toLowerCase().includes(k));
}
// 在例句裡找單字的位置：單字本存的是原形（踊る），歌詞裡常是活用形（踊っている），
// 找不到原形時改找詞幹（去掉詞尾的假名），回傳 { k, len }，找不到回 null
export function locateWord(line, w) {
  if (!line || !w) return null;
  let k = line.indexOf(w);
  if (k >= 0) return { k, len: w.length };
  const kh = Furigana.toHira(w), lh = Furigana.toHira(line);
  if (kh !== w && (k = lh.indexOf(kh)) >= 0) return { k, len: w.length };
  for (let n = w.length - 1; n >= 1; n--) {
    const stem = w.slice(0, n);
    if (!/[一-鿿々]/.test(stem) && stem.length < 2) break;   // 只剩一個假名太容易認錯
    k = line.indexOf(stem);
    if (k < 0) continue;
    let len = stem.length;
    // 詞幹後面接著的平假名（活用語尾）一起標起來，最多 4 個字
    while (len < stem.length + 4 && k + len < line.length && /[ぁ-ゖ]/.test(line[k + len])) len++;
    return { k, len };
  }
  return null;
}
export const vocabAll = () => store.get('vocab', {});
// 單字本的鍵：通常就是原形（c.w）；同形異音（今日 きょう／こんにち）第二個以後存成「原形【讀音】」，鍵記在 c.k
export const cardKey = (c) => c.k || c.w;
export function vocabKeyFor(voc, base, reading) {
  // 這個讀音已經有自己的卡（例如「辛い【つらい】」）：用那張，不要因為原形那張被刪了又建一張重複的
  const rk = reading ? `${base}【${Furigana.toHira(reading)}】` : '';
  if (rk && voc[rk]) return rk;
  const old = voc[base];
  if (!old || !reading || !old.r || Furigana.toHira(old.r) === Furigana.toHira(reading)) return base;
  return `${base}【${Furigana.toHira(reading)}】`;
}
/** only：只要其中一些卡（例如只看這首歌的） */
type Only = ((c: SongCard) => boolean) | undefined;
export function dueCards(only?: Only) {
  const t = Date.now();
  return Object.values(store.peek('vocab', {})).filter(c => c.due <= t && (!only || only(c))).sort((a, b) => a.due - b.due);
}
// ---- 每日上限 ----
let more = { day: 0, n: 0 };   // 今天的份做完了，自己又多要幾張（只管今天）
const extra = () => (more.day === SRS.dayStart(Date.now(), 0) ? more.n : 0);
/** 每天最多複習幾張，0 是不限。以前就在用的人維持不限 */
export const dayMax = () => store.peek('vMax', store.isNew() ? 30 : 0);
/** 今天要複習的卡；rest：到期了、但超過每日上限的有幾張 */
export function todayCards(only?: Only) {
  const max = dayMax();
  return pickToday(dueCards(only), Object.values(store.peek('vocab', {})), max ? max + extra() : 0, SRS.dayStart(Date.now(), 0));
}
/** 還沒到期的，快到期的先 */
export function earlyCards(only: Only, max: number) {
  const t = Date.now();
  return Object.values(store.peek('vocab', {})).filter(c => c.due > t && (!only || only(c))).sort((a, b) => a.due - b.due).slice(0, max);
}
export function askMore(n: number) { more = { day: SRS.dayStart(Date.now(), 0), n: extra() + n }; }
// 依回答排下次複習：邏輯在 core/srs.ts（純函式，有單元測試）
export function schedule(c, g, load = dueLoad(c)) { return SRS.schedule(c, g, Date.now(), load); }
// 幾天後的那天已經排了幾張別的卡：同一天加的單字才會分散到不同天複習，不會每次都擠在同一天
export function dueLoad(card) {
  const byDay = dueDays(), at = Date.now(), mine = store.peek('vocab', {})[cardKey(card)], own = mine ? SRS.dayStart(mine.due, 0) : null;
  return (days) => { const d = SRS.dayStart(at, days); return (byDay.get(d) || 0) - (d === own ? 1 : 0); };
}
// 每一天有幾張卡要複習（全部的卡）。評分只動一張，跟著加減就好，不用整本重算
let dayMemo = { voc: null, map: null };
function dueDays() {
  const voc = store.peek('vocab', {});
  if (dayMemo.voc !== voc) {
    const map = new Map(), start = new Map();   // start：每 15 分鐘 → 那天的 0 點（換算日期很慢，同一段時間只算一次）
    for (const c of Object.values(voc)) {
      const k = Math.floor(c.due / 9e5);
      let d = start.get(k); if (d === undefined) start.set(k, d = SRS.dayStart(c.due, 0));
      map.set(d, (map.get(d) || 0) + 1);
    }
    dayMemo = { voc, map };
  }
  return dayMemo.map;
}
export function putCard(old, card) {
  const map = dueDays();
  store.put('vocab', cardKey(card), card);
  const a = SRS.dayStart(old.due, 0), b = SRS.dayStart(card.due, 0);
  map.set(a, map.get(a) - 1); map.set(b, (map.get(b) || 0) + 1);
  dayMemo.voc = store.peek('vocab', {});
}
export const ivlText = (c) => c.ivl ? `${c.ivl} 天` : '10 分';
export function dueText(c) {
  const d = c.due - Date.now();
  if (d <= 0) return '該複習了';
  if (d < DAY) return d < 3600e3 ? `${Math.ceil(d / 60000)} 分鐘後` : `${Math.round(d / 3600e3)} 小時後`;
  return `${Math.round(d / DAY)} 天後`;
}
