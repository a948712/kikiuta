// 無障礙檢查（axe-core，WCAG 2.1 A／AA）：按鈕沒有名字、字太淡、欄位沒有說明…
// more.js（三種版面、深淺色）和 mobile.js 都用這份
const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TABS = ['view', 'find', 'settings', 'edit', 'sync', 'aialign', 'prep', 'rec', 'dict', 'vocab', 'stats', 'plist'];
async function scan(p, where) {
  if (!await p.evaluate(() => !!window.axe)) await p.evaluate(AXE);
  const bad = await p.evaluate(async () => {
    // 剛換深淺色時顏色還在漸變，機器忙的時候會拖很久：等全部變完再看，不然會看到一半新、一半舊的顏色
    const fading = () => document.getAnimations().filter((a) => a instanceof CSSTransition);
    for (let i = 0; i < 20 && fading().length; i++) await Promise.all(fading().map((a) => a.finished.catch(() => {})));
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], resultTypes: ['violations'] });
    return r.violations.map((v) => { const n = v.nodes[0], c = n.any.find((x) => x.data?.contrastRatio)?.data; return `${v.id} ${v.nodes.length} 個，例如 ${n.target.join(' ')}${c ? `（對比 ${c.contrastRatio}：${c.fgColor} 在 ${c.bgColor} 上）` : ''}`; });
  });
  return bad.map((x) => `${where}：${x}`);
}
/** 每一頁都看一次；設定裡收起來的說明也打開 */
async function scanTabs(p, where) {
  const bad = [];
  for (const tab of TABS) {
    await p.evaluate((t) => { __test.app.showTab(t); for (const d of document.querySelectorAll('#settings details')) d.open = true; }, tab);
    await p.waitForTimeout(250);
    bad.push(...await scan(p, `${where} ${tab}`));
  }
  return bad;
}
module.exports = { scan, scanTabs };
