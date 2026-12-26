/** 找一個元件。index.html 裡一定有的才這樣用（test/architecture.test.js 會檢查），所以不逐個標型別 */
export const $ = (s: string): any => document.querySelector(s);
/** 找全部 */
export const $$ = (s: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(s)];
/** 事件發生的地方，往外找符合的元件；沒有就是 null */
export const hit = (e: Event, s: string) => (e.target instanceof Element ? e.target.closest<HTMLElement>(s) : null);
/** 這個分頁（或子分頁）現在開著嗎 */
export const panelOpen = (id: string): boolean => $('#' + id).classList.contains('active');
/** 不是按鈕、但點了有作用的東西（一行歌詞、一筆結果）：用 Tab 移得過去，Enter、空白鍵也能按 */
export function pressable(el: HTMLElement, label?: string) {
  el.tabIndex = 0; el.setAttribute('role', 'button');
  if (label) el.setAttribute('aria-label', label);
  el.onkeydown = (e) => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); el.click(); } };
}
let toastTimer = 0;
export function showToast(msg: string, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
// 圖示：index.html 最上面的 <symbol>，24×24 細線，顏色跟著文字
export const icoHtml = (name: string) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// 換掉按鈕（或一行狀態文字）的內容：圖示＋文字；text 空的就只有圖示
export function setIcon(el: Element, name: string, text = '') {
  el.innerHTML = icoHtml(name);
  if (text) { const s = document.createElement('span'); s.className = 'lb'; s.textContent = text; el.append(s); }
}
/** 做一個元件：標籤、class、文字 */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
