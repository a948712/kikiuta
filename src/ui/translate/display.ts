import * as LRC from '../../core/lrc.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { App } from '../base/bus.ts';
import { $, setIcon, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { lyricSig, song } from '../song.ts';
import { aiReady } from '../ai/config.ts';
import { dictActive } from '../dictation/dictation.ts';
import { studyTick } from '../player/repeat.ts';
import { now } from '../player/youtube.ts';
import { translateAll } from './google.ts';
import { autoTranslate, showSrc, transSrc } from './sources.ts';

/** 整首歌詞中文翻譯的狀態。翻過的存在 'zh:<影片ID>' */
export const trans = {
  on: store.get('trans', false),
  /** 已經替哪一份歌詞選過翻譯來源；改成 null 再 checkTrans() 就會重新選 */
  shownFor: null,
  /** Google 翻譯正在翻哪部影片 */
  busyVid: null,
  /** 進度文字 */
  progress: '',
  /** 每次換翻譯來源 +1：還在跑的 Google 翻譯發現代數變了就不要再寫入 */
  gen: 0,
};
export const aiJobs = new Map();   // 影片 ID → { ac: AbortController, promise }
export const transBusyNow = () => !!song.id && (trans.busyVid === song.id || aiJobs.has(song.id));
export function paintAiCancel() { $('#trAiCancel').hidden = !(song.id && aiJobs.has(song.id)); }
function abortAllAi() { for (const j of aiJobs.values()) j.ac.abort(); }
export const transKey = () => 'zh:' + (song.id || '');
// 以前存的翻譯可能是簡體：讀出來一律先轉成繁體（沒有簡體就是原本那份）
export function transMap() { return song.id ? ZhTw.map(store.get(transKey(), {})) : {}; }
export function setTransBtn() {
  const b = $('#transBtn');
  b.classList.toggle('on', trans.on);
  b.setAttribute('aria-pressed', String(trans.on));
  setIcon(b, trans.on ? 'check' : 'trans', '中文翻譯');
  $('#transState').textContent = trans.on && trans.progress ? `中文翻譯：${trans.progress}` : '';
  $('#setTrans').checked = trans.on;
  $('#setTransState').textContent = trans.on && trans.progress ? trans.progress : '';
}
export function setTrans(on) {
  trans.on = on; store.set('trans', on);
  if (!on) abortAllAi();     // 關掉翻譯：正在跑的 AI 翻譯也停掉，不再花錢
  document.body.classList.toggle('trans-on', on);
  if (on) showToast(aiReady() ? '已開啟中文翻譯（AI 翻譯，僅供參考）。'
    : '已開啟中文翻譯（Google 翻譯，僅供參考）。到「設定」填金鑰可改用 AI。');
  trans.shownFor = null;          // 重新選翻譯來源
  setTransBtn(); paintTrans(); showSrc();
  checkTrans();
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
function paintNowZh(force) {
  const nl = $('#nowLine');
  const idx = song.lines.length && song.lines[0].time !== null ? LRC.indexAt(song.lines, now() - song.offset) : -1;
  let z = nl.querySelector('.zhline');
  const show = trans.on && idx >= 0 && !dictActive();   // 聽寫時不顯示中文，免得洩漏答案
  if (!force && idx === nowZhIdx && show === nowZhShow && !!z === nowZhHas) return;
  nowZhIdx = idx; nowZhShow = show; nowZhHas = false;
  const t = show ? transMap()[(song.lines[idx].text || '').trim()] : '';
  if (!t) { if (z) z.remove(); return; }
  if (!z) { z = document.createElement('div'); z.className = 'zhline'; nl.appendChild(z); }
  z.textContent = t;
  nowZhHas = true;
}
// 換歌、換歌詞、歌詞串重畫時重新套上翻譯（由 app.js 的事件觸發，取代每 0.5 秒輪詢）
let transCheckQueued = false;
let transLyrics = '';   // 上次自動選來源時的歌詞
export function checkTrans() {
  if (transCheckQueued) return;
  transCheckQueued = true;
  // 等同一輪的 loadVideo＋setLines 都做完再檢查，避免拿新影片 ID 配上一首的歌詞
  setTimeout(() => {
    transCheckQueued = false;
    if (!trans.on) return;
    const sig = song.id + '|' + song.lines.length + '|' + (song.lines[0] ? song.lines[0].text : '');
    const was = transLyrics; transLyrics = song.id + '|' + lyricSig();
    // 換成行數、第一行都一樣的另一份歌詞：原本附的中文不能用了，也要重新選來源
    if (sig !== trans.shownFor || (was !== transLyrics && !transSrc() && !aiJobs.has(song.id))) { trans.shownFor = sig; autoTranslate(); }
    else {
      paintTrans();
      // 只改了中間幾行（行數、第一行都沒變）：Google 翻譯只補沒翻過的行
      if (!aiJobs.has(song.id)) translateAll();
    }
  }, 0);
}

export function initTranslation() {
  $('#transBtn').onclick = (e) => { blurSoon(e); setTrans(!trans.on); };
  $('#setTrans').onchange = (e) => setTrans(e.target.checked);
  document.body.classList.toggle('trans-on', trans.on);
  setTransBtn();
  App.on('videoChange', checkTrans);
  App.on('linesChange', checkTrans);
  App.on('tick', () => {
    studyTick();
    if (trans.on) paintNowZh(false); else if ($('#nowLine .zhline')) $('#nowLine .zhline').remove();
  });
  // 切到聽寫或離開聽寫時，馬上把字幕上的中文藏起來／放回去
  App.on('tabChange', () => { if (trans.on) paintNowZh(true); });
}
