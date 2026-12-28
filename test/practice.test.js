const test = require('node:test'), assert = require('node:assert');
const P = require('../src/core/practice.ts');
const { SAMPLES } = require('../src/core/samples.ts');
const T = 1000;   // 「今天」從這裡開始
const card = (w, more) => ({ w, r: w, m: w, due: 1, added: 1, ivl: 0, ease: 2.5, reps: 0, ...more });

test('每日上限：先到期的先複習，今天複習過的張數要扣掉', () => {
  const due = ['a', 'b', 'c', 'd'].map((w) => card(w)), done = [card('x', { rev: T + 5 }), card('y', { rev: T - 5 })];
  const got = P.pickToday(due, [...due, ...done], 3, T);
  assert.deepEqual([got.list.map((c) => c.w).join(''), got.rest], ['ab', 2]);
  assert.deepEqual(P.pickToday(due, due, 0, T), { list: due, rest: 0 });
  assert.equal(P.pickToday(due, due, 100, T).rest, 0);
});
test('每日上限：今天按了「忘記了」的一定要再考，不受上限影響', () => {
  const again = card('忘', { rev: T + 1 }), due = [card('a'), again];
  assert.deepEqual(P.pickToday(due, due, 1, T), { list: [again], rest: 1 });
});
test('聽音選義：四個選項、只有一個對、意思不重複', () => {
  const me = card('夢', { m: '夢、夢想；理想', pos: '名詞' });
  const others = [card('理想', { m: '夢想、理想', pos: '名詞' }), card('歌', { m: '歌曲', pos: '名詞' }), card('走る', { m: '跑', pos: '動詞' })];
  for (let i = 0; i < 50; i++) {
    const got = P.meaningChoices(me, [me, ...others]);
    assert.equal(got.length, 4); assert.equal(got.filter((x) => x.ok).length, 1);
    assert.equal(got.find((x) => x.ok).text, '夢、夢想');
    assert.ok(!got.some((x) => x.text === '夢想、理想'), '意思重疊的字不能當錯的選項');
    assert.equal(new Set(got.map((x) => x.text)).size, 4);
  }
  assert.equal(P.meaningChoices(card('空', { m: '' }), others), null);
  assert.equal(P.meaningChoices(card('空', { m: '', note: '天空' }), others).find((x) => x.ok).text, '天空');
});
test('預習：唱比較多次的先學，再來是簡單的、先出現的', () => {
  const w = (base, count, jl, line) => ({ base, count, jl, line });
  const got = P.rankWords([w('a', 1, 0, 0), w('b', 1, 4, 5), w('c', 3, 1, 9), w('d', 1, 4, 2)], 3);
  assert.equal(got.map((x) => x.base).join(''), 'cdb');
});
test('每日目標：沒有那麼多字可以複習時，做完有的就算達成', () => {
  const day = { listen: 305, dictLines: 3, reviews: 2 };
  assert.ok(P.goalMet(P.goalParts(P.GOALS.easy, day, 0)));
  assert.ok(!P.goalMet(P.goalParts(P.GOALS.easy, day, 1)));
  assert.equal(P.goalParts(P.GOALS.easy, {}, 0).some((p) => p.key === 'cards'), false);
  assert.deepEqual([P.goalParts(undefined, day, 0), P.goalMet([])], [[], false]);
});
test('行事曆：今天的時間過了就從明天開始，每天重複', () => {
  const now = new Date(2026, 11, 31, 21, 0), ics = P.reminderIcs('20:30', now);
  assert.match(ics, /DTSTART:20270101T203000\r\nDTEND:20270101T204500\r\nRRULE:FREQ=DAILY/);
  assert.match(P.reminderIcs('22:00', now), /DTSTART:20261231T220000/);
  const u = new URL(P.reminderUrl('20:30', now));
  assert.equal(u.hostname, 'calendar.google.com'); assert.equal(u.searchParams.get('dates'), '20270101T203000/20270101T204500');
});
test('範例歌：影片 ID 沒有重複，每一級都有', () => {
  assert.equal(new Set(SAMPLES.map((s) => s.id)).size, SAMPLES.length);
  for (const s of SAMPLES) assert.match(s.id, /^[\w-]{11}$/);
  assert.deepEqual([...new Set(SAMPLES.map((s) => s.lv))], [5, 4, 3, 2, 1]);
});
