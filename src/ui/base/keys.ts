

// 快捷鍵都先問這個：按鍵要不要留給焦點所在的元件。打字、拉滑桿的欄位都要；按鈕、選單、勾選框只有用 Tab 移過去的才要
// （用滑鼠點過之後焦點也會留在上面，但那時按空白鍵、R、方向鍵是快捷鍵，不是再按一次那個按鈕、換掉選好的項目）
let tabbed = false;
export function keyTaken(e: KeyboardEvent) {
  const at = e.target instanceof HTMLElement ? e.target : document.body;
  if (at.closest('textarea, input:not([type=checkbox]):not([type=radio])') || at.isContentEditable) return true;
  return tabbed && !!at.closest(e.key === ' ' || e.key === 'Enter' ? 'select, input, button, a, summary' : 'select, input');
}

export function initKeys() {
  // 輸入法選字中按的鍵（Enter 選字、方向鍵、Esc 取消）不是快捷鍵，也不要當成送出：最早攔下來，所有輸入框一次處理
  window.addEventListener('keydown', (e) => { if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation(); }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbed = true; }, true);
  window.addEventListener('pointerdown', () => { tabbed = false; }, true);
  window.addEventListener('change', (e) => { if (!tabbed && e.target instanceof HTMLSelectElement) e.target.blur(); });   // 不然接著按字母鍵會跳到別的項目（換成別首歌）
}
