// 圖示：index.html 最上面的 <symbol>，24×24 細線，顏色跟著文字

export const $ = (s) => document.querySelector(s);
/** 這個分頁（或子分頁）現在開著嗎 */
export const panelOpen = (id) => $('#' + id).classList.contains('active');
export function showToast(msg, ms = 3500) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(showToast.timer); showToast.timer = setTimeout(() => t.classList.remove('show'), ms);
}
export const icoHtml = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// 換掉按鈕（或一行狀態文字）的內容：圖示＋文字；text 空的就只有圖示
export function setIcon(el, name, text = '') {
  el.innerHTML = icoHtml(name);
  if (text) { const s = document.createElement('span'); s.className = 'lb'; s.textContent = text; el.append(s); }
}
export function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
