// 很長的清單（單字本、歌單、學習紀錄）
// items：[{ key, sig, make, update }]，照順序放進 box。畫面看得到的（前 first 個）馬上畫，其他的分批趁空檔補上，
// 所以打開幾千個單字的單字本不會卡住；重畫時 sig 沒變的那一列沿用原本的元素（捲動位置、焦點都不會跑掉）。
//   make()：做一列新的；update(元素)：每次重畫都叫（只有會隨時間變的部分）
// first：馬上畫幾個；rest：之後每一批最多做幾毫秒（表格每次加列都要整張重新排版，剩下的一次加完）

const LISTS = new Map();   // box → { rows: Map key → { el, sig }, job, first }
export function fillList(box, items, first = 40, rest = 6) {
  let L = LISTS.get(box);
  if (!L) LISTS.set(box, L = { rows: new Map(), job: 0 });
  L.first = first;
  const job = ++L.job, keep = new Set(), used = new Set();
  items.forEach((it, k) => {
    if (used.has(it.key)) it.key += '\0' + k;   // 重複的鍵（匯入的資料）：各自一列
    used.add(it.key);
    const r = L.rows.get(it.key);
    if (r && r.sig === it.sig && !r.el.classList.contains('editing')) keep.add(r.el);
  });
  const drop = [...box.childNodes].filter(n => !keep.has(n));
  if (drop.length > 50 && drop.length > box.childNodes.length / 2) {
    // 大部分都不要了：先藏起來再全部清掉、放回要留的，比一個一個拿掉快很多（只重算樣式，不會動到捲動位置）
    const was = box.style.display;
    box.style.display = 'none'; void getComputedStyle(box).display;
    box.replaceChildren(); box.style.display = was;
  } else for (const n of drop) n.remove();
  if (L.rows.size > items.length + 8000) for (const k of [...L.rows.keys()]) if (!used.has(k)) L.rows.delete(k);   // 用不到的列不要一直留著
  let i = 0, at = box.firstChild;
  // 最多做 ms 毫秒、放進 max 列（本來就在原位的不算），全部做完回傳 true
  const run = (ms, max) => {
    const t = performance.now();
    for (let put = 0; i < items.length; i++) {
      if (put >= max || (put && i % 8 === 0 && performance.now() - t > ms)) return false;
      const it = items[i];
      let r = L.rows.get(it.key);
      if (!r || r.sig !== it.sig || (!keep.has(r.el) && r.el.classList.contains('editing'))) L.rows.set(it.key, r = { el: it.make(), sig: it.sig });
      if (it.update) it.update(r.el);
      if (r.el === at) at = at.nextSibling; else { box.insertBefore(r.el, at); put++; }
    }
    return true;
  };
  L.step = (max) => L.job !== job || run(Infinity, max);
  const more = () => { if (L.job === job && !run(rest, Infinity)) soon(more); };
  if (!run(Infinity, first)) soon(more);
}
// 幾個分頁共用同一個捲軸（原版的「學習」）：換分頁後要停在原本的位置，先把清單補到那麼長
export function fillTo(scroller, top) {
  for (const [box, L] of LISTS) if (box.offsetParent && scroller.contains(box)) while (scroller.scrollHeight - scroller.clientHeight < top && !L.step(100));
  scroller.scrollTop = top;
}
// 離開分頁：沒有捲動過的長清單只留前面幾列（其他的留在記憶體），下次打開才不用整串重新排版
export function trimLists() {
  for (const [box, L] of LISTS) {
    if (!box.offsetParent || box.childNodes.length <= L.first) continue;
    let up = box; while (up && !up.scrollTop) up = up.parentElement;
    if (up) continue;   // 捲到一半：全部留著，回來時還在原位
    const job = ++L.job;
    soon(() => { if (L.job === job && !box.offsetParent) while (box.childNodes.length > L.first) box.lastChild.remove(); });
  }
}
// 讓瀏覽器先把畫面更新、處理完點按再繼續
export const soon = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 60 }) : setTimeout(fn, 8));
