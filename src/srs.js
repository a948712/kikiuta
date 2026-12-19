// 單字本複習排程（簡化版 SM-2，純函式，方便測試）
// 1 忘記 2 有點難 3 記得 4 很簡單
(function (root) {
  const DAY = 864e5;
  const MIN_EASE = 1.3, MAX_EASE = 3.0, MAX_IVL = 36500;
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // 當地時間 now 那天的 0 點，再加 days 天（用日期加法，夏令時間也對）
  function dayStart(now, days) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + days);
    return d.getTime();
  }

  function schedule(card, g, at) {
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
    const good = reps === 0 ? 1 : reps === 1 ? Math.max(ivl + 1, 3) : Math.max(ivl + 1, Math.round(ivl * ease));
    let next, e = ease;
    if (g === 2) { next = reps ? Math.max(ivl, 1, Math.round(ivl * 1.2)) : 1; e = ease - 0.15; }
    else if (g === 4) { next = reps === 0 ? 4 : Math.max(good + 1, Math.round(ivl * ease * 1.3)); e = ease + 0.15; }
    else next = good;
    c.ivl = clamp(next, 1, MAX_IVL);
    c.ease = Math.round(clamp(e, MIN_EASE, MAX_EASE) * 100) / 100;
    c.reps = reps + 1;
    // 以「天」為單位：晚上 11 點按「記得（1 天）」，隔天一早就該複習
    c.due = dayStart(now, c.ivl);
    c.upd = now;
    return c;
  }

  const api = { schedule, dayStart, DAY, MIN_EASE, MAX_EASE, MAX_IVL };
  if (typeof module !== 'undefined') module.exports = api; else root.SRS = api;
})(this);
