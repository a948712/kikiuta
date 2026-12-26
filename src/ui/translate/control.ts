// 中文翻譯的開關，和什麼時候要重新選來源、補翻
import { App } from '../base/bus.ts';
import { $, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { lyricSig, song } from '../song.ts';
import { aiReady } from '../ai/config.ts';
import { paintNowZh, paintTrans, setTransBtn } from './display.ts';
import { translateAll } from './google.ts';
import { autoTranslate, showSrc } from './sources.ts';
import { aiJobs, recheckTrans, trans, transSrc } from './state.ts';

function abortAllAi() { for (const j of aiJobs.values()) j.ac.abort(); }
export function setTrans(on) {
  trans.on = on; store.set('trans', on);
  if (!on) abortAllAi();     // 關掉翻譯：正在跑的 AI 翻譯也停掉，不再花錢
  document.body.classList.toggle('trans-on', on);
  if (on) showToast(aiReady() ? '已開啟中文翻譯（AI 翻譯，僅供參考）。'
    : '已開啟中文翻譯（Google 翻譯，僅供參考）。到「設定」填金鑰可改用 AI。');
  setTransBtn(); paintTrans(); showSrc();
  recheckTrans();
}
// 換歌、換歌詞、歌詞串重畫時重新套上翻譯
let transCheckQueued = false;
let transLyrics = '';   // 上次自動選來源時的歌詞
function checkTrans() {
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
  for (const ev of ['videoChange', 'linesChange', 'transRecheck'] as const) App.on(ev, checkTrans);
  // 字幕上的中文：接在歌詞畫好之後（view.ts 的 'paint' 先登記）
  App.on('paint', () => { if (trans.on) paintNowZh(false); else if ($('#nowLine .zhline')) $('#nowLine .zhline').remove(); });
  // 切到聽寫或離開聽寫時，馬上把字幕上的中文藏起來／放回去
  App.on('tabChange', () => { if (trans.on) paintNowZh(true); });
}
