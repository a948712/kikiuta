// 用錄下來的真實回應重播兩百多個 YouTube 標題（test/corpus/）：不連網路
const test = require('node:test'), assert = require('node:assert');
const H = require('./corpus/replay.js'), { evaluate, load } = require('./corpus/evaluate.js');

// 已知找不到的寫在 test/corpus/limits.txt，每一首都要寫原因。只能變少：修好了就要刪掉，多出來就是退步
const LIMITS = load(true).limits;
let once;
const run = () => (once = once || evaluate({ modes: H.MODES, fixture: true }));   // 兩個測試共用一次重播
const name = (r) => `${r.mode}｜${r.t.title}`;

test('真實標題：六種找法都不會套錯，最多 6 個請求、2 輪', async () => {
  const { rows, miss } = await run();
  assert.ok(rows.length >= 200 * H.MODES.length);
  assert.deepEqual(rows.filter(r => r.auto === '錯').map(name), [], '自動套用了別首歌');
  assert.deepEqual(rows.filter(r => r.reqs > 6 || r.rounds > 2).map(name), [], '請求太多');
  // 算法改了就會問到沒錄過的查詢：要重新錄（record.js algo），不能當成「找不到」
  assert.deepEqual([...miss.lrc, ...miss.ytm.keys()], [], '有沒錄到的查詢');
});

test('真實標題：歌詞庫有同步日文歌詞的，正確的那首排第一', async () => {
  // 「AI錯」是故意把歌名、歌手對調的假答案，只要求不套錯
  const { rows } = await run();
  const bad = rows.filter(r => r.mode !== 'AI錯' && r.has && !r.top);
  assert.deepEqual(bad.filter(r => !(r.t.id in LIMITS)).map(name), [], '第一筆不是正確的歌');
  assert.deepEqual(Object.keys(LIMITS).filter(id => !bad.some(r => r.t.id === id)), [], '已經找得到了，從 limits.txt 刪掉');
});
