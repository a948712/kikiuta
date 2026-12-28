// 單字複習和預習要用的挑選規則（純函式，有單元測試）
import type { Card } from './types.ts';

// ---- 今天要複習哪些 ----
/** rev：上次複習的時間 */
export type RevCard = Card & { rev?: number };
/**
 * 每日上限：到期的卡裡，今天只給 max 張（0＝不限），先到期的先複習。
 * 今天已經複習過、又到期的（按了「忘記了」）一定要再考，不算在上限裡。
 */
export function pickToday<T extends RevCard>(due: T[], all: Iterable<T>, max: number, today: number): { list: T[]; rest: number } {
  if (!(max > 0)) return { list: due, rest: 0 };
  let done = 0;
  for (const c of all) if ((c.rev || 0) >= today) done++;
  let left = Math.max(0, max - done);
  const list = due.filter((c) => (c.rev || 0) >= today || left-- > 0);
  return { list, rest: due.length - list.length };
}

// ---- 聽音選義：四個意思選一個 ----
/** 選項上只放第一個意思，太長會看不完 */
export function shortMeaning(c: { note?: string; m?: string }): string {
  const first = String(c.m || c.note || '').split(/[；;｜\n]| \/ /)[0]!.trim();
  const terms = first.split(/[、，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 3).join('、');
  return terms.length > 24 ? terms.slice(0, 23) + '…' : terms;
}
// 單字本的字還不夠出四個選項時，用這些補
const FILL: Record<string, string[]> = {
  動詞: ['打開', '忘記', '等待', '借出', '洗', '搬運', '決定', '吃'],
  形容詞: ['寒冷的', '便宜的', '忙碌的', '安靜的', '明亮的', '困難的'],
  其他: ['車站', '早餐', '醫院', '天氣', '圖書館', '朋友', '雨傘', '星期天'],
};
const termsOf = (m: string) => new Set(m.split(/[、，,]/).map((x) => x.replace(/[（(].*?[)）]/g, '').trim()).filter(Boolean));
/** 四個選項（打散）；這張卡沒有意思就是 null。意思重疊的字不能當錯的選項，不然兩個都對 */
export function meaningChoices(card: RevCard & { pos?: string }, others: (RevCard & { pos?: string })[], rnd: () => number = Math.random): { text: string; ok: boolean }[] | null {
  const right = shortMeaning(card);
  if (!right) return null;
  const used = termsOf(right), picked: string[] = [];
  const take = (m: string) => {
    if (picked.length >= 3 || !m) return;
    const t = termsOf(m);
    if ([...t].some((x) => used.has(x))) return;
    for (const x of t) used.add(x);
    picked.push(m);
  };
  const mix = <T>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j]!, b[i]!]; } return b; };
  const pool = mix(others.filter((c) => c !== card && c.w !== card.w));
  // 詞性一樣的先用：名詞和動詞混在一起，看選項就猜得到
  for (const c of [...pool.filter((x) => x.pos && x.pos === card.pos), ...pool]) take(shortMeaning(c));
  for (const m of mix(FILL[card.pos || ''] || FILL.其他!)) take(m);
  for (const m of mix(FILL.其他!)) take(m);
  return mix([{ text: right, ok: true }, ...picked.map((text) => ({ text, ok: false }))]);
}

// ---- 預習：這首歌先學哪些字 ----
export interface SongWord { base: string; count: number; line: number; jl: number }
/** 唱比較多次的先學；一樣多就先學簡單的（N5 是 5），等級表裡沒有的字排後面，再照出現的順序 */
export function rankWords<T extends SongWord>(words: T[], max = 20): T[] {
  return [...words].sort((a, b) => b.count - a.count || b.jl - a.jl || a.line - b.line).slice(0, max);
}

// ---- 每日目標 ----
export interface Goal { listen: number; dict: number; cards: number }
export const GOALS: Record<string, Goal> = {
  easy: { listen: 5, dict: 3, cards: 5 },
  normal: { listen: 15, dict: 8, cards: 15 },
  hard: { listen: 30, dict: 20, cards: 30 },
};
export interface GoalPart { key: keyof Goal; done: number; want: number }
/** 今天做到哪了。due：現在還有幾張該複習；沒那麼多字可以複習時，做完有的就算達成 */
export function goalParts(goal: Goal | undefined, day: { listen?: number; dictLines?: number; reviews?: number }, due: number): GoalPart[] {
  if (!goal) return [];
  const reviews = day.reviews || 0, cards = Math.min(goal.cards, reviews + due);
  const parts: GoalPart[] = [
    { key: 'listen', done: Math.floor((day.listen || 0) / 60), want: goal.listen },
    { key: 'dict', done: day.dictLines || 0, want: goal.dict },
    { key: 'cards', done: reviews, want: cards },
  ];
  return parts.filter((p) => p.want > 0);
}
export const goalMet = (parts: GoalPart[]) => parts.length > 0 && parts.every((p) => p.done >= p.want);

// ---- 每天提醒：放進行事曆 ----
const p2 = (n: number) => String(n).padStart(2, '0');
/** 下一次 hh:mm：今天的時間過了就從明天開始 */
function nextAt(time: string, now: Date) {
  const [h = 20, m = 0] = time.split(':').map(Number), d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}
const local = (d: Date) => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`;
const TITLE = '用聴き歌學日文', LONG_MS = 15 * 60000;
/** 每天重複的行程（.ics）：iPhone、Outlook 直接打開就能加；時間不寫時區，就是當地時間 */
export function reminderIcs(time: string, now = new Date()): string {
  const at = nextAt(time, now), stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kikiuta//TW', 'BEGIN:VEVENT', 'UID:kikiuta-daily', `DTSTAMP:${stamp}`,
    `DTSTART:${local(at)}`, `DTEND:${local(new Date(+at + LONG_MS))}`, 'RRULE:FREQ=DAILY', `SUMMARY:${TITLE}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${TITLE}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
/** 開 Google 日曆的新增畫面，內容先填好 */
export function reminderUrl(time: string, now = new Date()): string {
  const at = nextAt(time, now);
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: TITLE, dates: `${local(at)}/${local(new Date(+at + LONG_MS))}`, recur: 'RRULE:FREQ=DAILY' });
}
