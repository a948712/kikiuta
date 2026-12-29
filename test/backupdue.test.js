// 手機版什麼時候提醒備份
const test = require('node:test');
const assert = require('node:assert');
const { backupDue } = require('../src/core/backupdue.ts');

const DAY = 864e5, NOW = 1e12;
const due = (o) => backupDue({ library: {}, vocab: {}, last: 0, later: 0, ...o }, NOW);
const ago = (d) => NOW - d * DAY;

test('從來沒備份過：第一首歌存了 3 天後提醒', () => {
  assert.equal(due({ library: { a: { upd: ago(1) } } }), null);
  assert.deepEqual(due({ library: { a: { upd: ago(4) } } }), { songs: 1, words: 0, days: null });
});
test('東西很少不提醒：沒有歌、單字不到 5 個', () => {
  const v = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, { added: ago(9) }]));
  assert.equal(due({}), null);
  assert.equal(due({ vocab: v(4) }), null);
  assert.equal(due({ vocab: v(5) }).words, 5);
});
test('備份過：隔 14 天而且之後改過才提醒', () => {
  assert.equal(due({ library: { a: { upd: ago(1) } }, last: ago(10) }), null);
  assert.equal(due({ library: { a: { upd: ago(40) } }, last: ago(20) }), null);
  assert.equal(due({ library: { a: { upd: ago(40) }, b: { upd: ago(1) } }, last: ago(20) }).days, 20);
});
test('按了過幾天再說就先不提醒；手機時間調過也不會永遠不提醒', () => {
  const library = { a: { upd: ago(9) } };
  assert.equal(due({ library, later: NOW + DAY }), null);
  assert.ok(due({ library, later: NOW - 1 }));
  assert.ok(due({ library, later: NOW + 99 * DAY, last: NOW + 50 * DAY }));
});
