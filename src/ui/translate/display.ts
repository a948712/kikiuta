// 中文翻譯畫在歌詞串、字幕和按鈕上
import * as LRC from '../../core/lrc.ts';
import { $, panelOpen, setIcon } from '../base/dom.ts';
import { song } from '../song.ts';
import { now } from '../player/youtube.ts';
import { aiJobs, trans, transBusyNow, transMap } from './state.ts';

export function paintAiCancel() { $('#trAiCancel').hidden = !(song.id && aiJobs.has(song.id)); }
export function setTransBtn() {
  const b = $('#transBtn');
  b.classList.toggle('on', trans.on);
  b.setAttribute('aria-pressed', String(trans.on));
  setIcon(b, trans.on ? 'check' : 'trans', '中文翻譯');
  $('#transState').textContent = trans.on && trans.progress ? `中文翻譯：${trans.progress}` : '';
  $('#setTrans').checked = trans.on;
  $('#setTransState').textContent = trans.on && trans.progress ? trans.progress : '';
}
export function paintTrans() {
  const items = $('#lyrics').children;
  const map = trans.on ? transMap() : {};
  for (let i = 0; i < items.length && i < song.lines.length; i++) {
    let z = items[i].querySelector('.zh');
    const key = (song.lines[i].text || '').trim();
    const t = map[key] || (transBusyNow() && key ? '翻譯中…' : '');
    if (!trans.on || !t) { if (z) z.remove(); continue; }
    if (!z) { z = document.createElement('div'); z.className = 'zh'; items[i].appendChild(z); }
    z.textContent = t;
    z.classList.toggle('wait', !map[key]);
  }
  paintNowZh(true);
}
let nowZhIdx = -3, nowZhShow = null, nowZhHas = false;
// 每格畫面都會呼叫：同一行、同樣顯示狀態就什麼都不做（翻譯更新時 paintTrans 會用 force 重畫）
export function paintNowZh(force) {
  const nl = $('#nowLine');
  const idx = song.lines.length && song.lines[0].time !== null ? LRC.indexAt(song.lines, now() - song.offset) : -1;
  let z = nl.querySelector('.zhline');
  const show = trans.on && idx >= 0 && !panelOpen('dict');   // 聽寫時不顯示中文，免得洩漏答案
  if (!force && idx === nowZhIdx && show === nowZhShow && !!z === nowZhHas) return;
  nowZhIdx = idx; nowZhShow = show; nowZhHas = false;
  const t = show ? transMap()[(song.lines[idx].text || '').trim()] : '';
  if (!t) { if (z) z.remove(); return; }
  if (!z) { z = document.createElement('div'); z.className = 'zhline'; nl.appendChild(z); }
  z.textContent = t;
  nowZhHas = true;
}
