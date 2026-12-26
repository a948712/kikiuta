const test = require('node:test');
const assert = require('node:assert');
const { schedule, dayStart, MAX_IVL } = require('../src/core/srs.ts');

const base = { w: '猫', ivl: 0, ease: 2.5, reps: 0, lapses: 0 };
const NOW = new Date(2026, 11, 19, 23, 30).getTime();   // 當地時間晚上 11:30

test('忘記：10 分鐘後再考、ease 下降、lapses +1', () => {
  const c = schedule(base, 1, NOW);
  assert.strictEqual(c.ivl, 0);
  assert.strictEqual(c.reps, 0);
  assert.strictEqual(c.lapses, 1);
  assert.ok(Math.abs(c.ease - 2.3) < 1e-9);
  assert.strictEqual(c.due, NOW + 600000);
});

test('第一次：有點難／記得 1 天、很簡單 4 天', () => {
  const h = schedule(base, 2, NOW);
  assert.strictEqual(h.ivl, 1);
  assert.ok(Math.abs(h.ease - 2.35) < 1e-9);
  assert.strictEqual(schedule(base, 3, NOW).ivl, 1);
  const e = schedule(base, 4, NOW);
  assert.strictEqual(e.ivl, 4);
  assert.ok(Math.abs(e.ease - 2.65) < 1e-9);
});

test('間隔以天為單位：晚上按「記得（1 天）」隔天 0 點就到期', () => {
  const c = schedule(base, 3, NOW);
  assert.strictEqual(c.due, new Date(2026, 11, 20).getTime());
  assert.strictEqual(dayStart(NOW, 0), new Date(2026, 11, 19).getTime());
});

test('第二次：記得 3 天；很簡單比記得長', () => {
  const c = { ivl: 1, reps: 1, ease: 2.5 };
  assert.strictEqual(schedule(c, 3, NOW).ivl, 3);
  assert.ok(schedule(c, 4, NOW).ivl > 3);
});

test('先很簡單（4 天）再按記得：間隔不會變短', () => {
  assert.ok(schedule({ ivl: 4, reps: 1, ease: 2.65 }, 3, NOW).ivl >= 5);
});

test('一直按有點難：間隔不會卡在 1 天', () => {
  assert.ok(schedule({ ivl: 1, reps: 3, ease: 1.3 }, 2, NOW).ivl >= 1);
  assert.ok(schedule({ ivl: 2, reps: 3, ease: 1.3 }, 2, NOW).ivl >= 2);
  assert.ok(schedule({ ivl: 5, reps: 3, ease: 1.3 }, 2, NOW).ivl >= 6);
});

test('ease 有下限 1.3', () => {
  assert.strictEqual(schedule({ ivl: 10, reps: 3, ease: 1.3 }, 1, NOW).ease, 1.3);
});

test('連按 30 次很簡單：ease 有上限、間隔有上限、日期有效', () => {
  let c = { ...base };
  for (let i = 0; i < 30; i++) c = schedule(c, 4, NOW);
  assert.ok(c.ease <= 3.0);
  assert.ok(c.ivl <= MAX_IVL);
  assert.ok(!Number.isNaN(new Date(c.due).getTime()));
});

test('欄位是字串（匯入的資料）：當成數字算，不會變成字串相加', () => {
  assert.strictEqual(schedule({ ivl: '5', ease: '2.5', reps: 3 }, 3, NOW).ivl, 13);
});

test('upd 用傳入的時間；不改到原本的物件', () => {
  const orig = { ...base };
  for (const g of [1, 2, 3, 4]) assert.strictEqual(schedule(orig, g, 1000).upd, 1000);
  assert.deepStrictEqual(orig, base);
});

test('同一天加的單字：之後分散到不同天，間隔的先後順序不變', () => {
  // 30 張同一天加入，每次到期都按「記得」；load ＝ 那天已經排了幾張別的卡
  const cards = Array.from({ length: 30 }, () => ({ ...base, due: NOW }));
  const loadOf = (me, at) => (days) => cards.filter(c => c !== me && dayStart(c.due, 0) === dayStart(at, days)).length;
  const maxDay = () => { const n = {}; for (const c of cards) n[dayStart(c.due, 0)] = (n[dayStart(c.due, 0)] || 0) + 1; return Math.max(...Object.values(n)); };
  const step = () => cards.forEach((c, i) => {
    const at = Math.max(c.due, NOW), load = loadOf(c, at), next = [2, 3, 4].map(g => schedule(c, g, at, load).ivl);
    assert.ok(next[0] >= c.ivl && next[0] <= next[1] && next[1] < next[2], JSON.stringify([c.ivl, next]));
    if (c.ivl) assert.ok(next[1] > c.ivl);
    cards[i] = schedule(c, 3, at, load);
  });
  step(); assert.strictEqual(maxDay(), 30);   // 第一次都是隔天
  step(); assert.ok(maxDay() <= 10, String(maxDay()));
  step(); step(); assert.ok(maxDay() <= 6, String(maxDay()));
});

test('分散：只在附近幾天裡挑最空的，一樣空就用原本的日子', () => {
  const c = { ivl: 8, reps: 3, ease: 2.5 };   // 記得＝20 天後
  assert.strictEqual(schedule(c, 3, NOW, () => 0).ivl, 20);
  assert.strictEqual(schedule(c, 3, NOW, () => 5).ivl, 20);
  assert.strictEqual(schedule(c, 3, NOW, (d) => (d === 21 ? 0 : 5)).ivl, 21);
  assert.strictEqual(schedule(c, 3, NOW, (d) => (d === 30 ? 0 : 5)).ivl, 20);
  assert.strictEqual(schedule(c, 3, NOW, (d) => (d === 18 ? 0 : 5)).due, dayStart(NOW, 18));   // 存的是分散後的間隔
  assert.strictEqual(schedule({ ivl: 1, reps: 1, ease: 2.5 }, 1, NOW, () => 0).ivl, 0);
});
