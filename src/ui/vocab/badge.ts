// 分頁上「單字本 (3)」的數字：有幾張該複習了
import { App } from '../base/bus.ts';
import { $, panelOpen } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { renderVocab } from './list.ts';
import { review } from './review.ts';

let lastDue = -1;
export function updateDueBadge() {
  const at = Date.now();
  let n = 0;
  for (const c of Object.values(store.peek('vocab', {}))) if (c.due <= at) n++;
  // 單字本開著（沒在複習、沒在改卡片）時，該複習的數量變了：面板上的「開始複習」和剩餘時間也要跟著更新
  if (n !== lastDue && lastDue !== -1 && panelOpen('vocab') && !review && !$('#vList .vedit')) { lastDue = n; renderVocab(); }
  lastDue = n;
  $('#vocabTab').textContent = n ? `單字本 (${n})` : '單字本';
  $('#studyText').textContent = n ? `學習 (${n})` : '學習';
  $('#studyTab').title = n ? `聽寫、單字本、學習紀錄｜有 ${n} 個單字該複習了` : '聽寫、單字本、學習紀錄';
}

export function initDueBadge() {
  setInterval(updateDueBadge, 30000);
  App.on('vocabChange', updateDueBadge);
  updateDueBadge();
}
