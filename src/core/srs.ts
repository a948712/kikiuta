// 單字本複習排程（簡化版 SM-2，純函式，方便測試）
// 1 忘記 2 有點難 3 記得 4 很簡單
import type { Card } from './types.ts';

/** 1 忘記、2 有點難、3 記得、4 很簡單 */
export type Grade = 1 | 2 | 3 | 4;
/** 幾天後那天已經排了幾張 */
export type DayLoad = (days: number) => number;

const DAY = 864e5;
const MIN_EASE = 1.3, MAX_EASE = 3.0, MAX_IVL = 36500;
const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// 當地時間 now 那天的 0 點，再加 days 天（用日期加法，夏令時間也對）
function dayStart(now: number, days: number) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

// 同一天加的單字，之後每次都會排在同一天。load(幾天後) ＝ 那天已經排了幾張：
// 在原本的日子前後找張數最少的一天（3 天以上才動，間隔越長能動的範圍越大，跟 Anki 一樣）
function spread(ivl: number, min: number, max: number, load?: DayLoad) {
  const mid = clamp(ivl, min, max);
  if (!load || ivl < 3) return mid;
  const r = Math.floor(1 + 0.15 * (Math.min(ivl, 7) - 2.5) + 0.1 * Math.max(0, Math.min(ivl, 20) - 7) + 0.05 * Math.max(0, ivl - 20));
  let best = mid, least = load(mid);
  for (let d = 1; d <= r && least > 0; d++) {
    for (const x of [ivl - d, ivl + d]) {
      const n = x >= min && x <= max ? load(x) : Infinity;
      if (n < least) { best = x; least = n; }
    }
  }
  return best;
}

function schedule<T extends Partial<Card>>(card: T, g: Grade, at?: number | null, load?: DayLoad) {
  const now = at == null ? Date.now() : at;
  const c = { ...card };
  const reps = Math.max(0, Math.floor(num(c.reps, 0)));
  const ivl = clamp(Math.round(num(c.ivl, 0)), 0, MAX_IVL);
  const ease = clamp(num(c.ease, 2.5), MIN_EASE, MAX_EASE);
  if (g === 1) {
    c.lapses = Math.max(0, Math.floor(num(c.lapses, 0))) + 1;
    c.reps = 0; c.ivl = 0;
    c.ease = clamp(ease - 0.2, MIN_EASE, MAX_EASE);
    c.due = now + 10 * 60 * 1000;   // 10 分鐘後再出現
    c.upd = now;
    return c;
  }
  // 先算「記得」的間隔，「很簡單」一定比它長、「有點難」不會比原本短
  const good = spread(reps === 0 ? 1 : reps === 1 ? Math.max(ivl + 1, 3) : Math.max(ivl + 1, Math.round(ivl * ease)), ivl + 1, MAX_IVL, load);
  let next, e = ease;
  if (g === 2) { next = reps ? spread(Math.max(ivl, 1, Math.round(ivl * 1.2)), Math.max(ivl, 1), good, load) : 1; e = ease - 0.15; }
  else if (g === 4) { next = spread(reps === 0 ? 4 : Math.max(good + 1, Math.round(ivl * ease * 1.3)), good + 1, MAX_IVL, load); e = ease + 0.15; }
  else next = good;
  c.ivl = clamp(next, 1, MAX_IVL);
  c.ease = Math.round(clamp(e, MIN_EASE, MAX_EASE) * 100) / 100;
  c.reps = reps + 1;
  // 以「天」為單位：晚上 11 點按「記得（1 天）」，隔天一早就該複習
  c.due = dayStart(now, c.ivl);
  c.upd = now;
  return c;
}

export { schedule, dayStart, DAY, MIN_EASE, MAX_EASE, MAX_IVL };
