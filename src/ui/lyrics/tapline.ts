// 對時訊息列（點行對時用）
import { App } from '../base/bus.ts';
import { $, hit, setIcon, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { markDirty, song } from '../song.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { setOffset } from './offset.ts';
import { setLines } from './view.ts';
import { now } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';

let syncUndo = null, syncVid = null;
const fmtOff = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} 秒`;
function showSync(msg: string, opt: { undo?: boolean } = {}) {
  syncVid = song.id;
  $('#syncBox').hidden = false;
  $('#syncMsg').textContent = msg;
  $('#syncUndo').hidden = !opt.undo;
}
function hideSync() { $('#syncBox').hidden = true; }
// ---- 點行對時：在某一行開始唱的瞬間點那一行，整首歌詞就對準 ----
let tapMode = false;
function setTap(on) {
  tapMode = on;
  $('#tapSync').classList.toggle('on', on);
  setIcon($('#tapSync'), on ? 'x' : 'timer', on ? '取消對時' : '點行對時');
  document.body.classList.toggle('tapping', on);
}

export function initTapLine() {
  $('#syncClose').onclick = hideSync;
  $('#syncUndo').onclick = () => {
    if (!syncUndo) return;
    // 存的是對時當下每一行的複本：之後逐行調整過（會直接改 lines 裡的時間）也能改回來
    const cur = song.lines;
    if (syncUndo.vid === song.id) { setLines(syncUndo.lines.map(l => ({ ...l }))); remapDictKeys(cur, song.lines); }
    setOffset(syncUndo.offset);
    markDirty();   // 對時後可能已經存過：復原也要算修改，換歌時才會存
    syncUndo = null;
    showSync('已復原成原本的時間。');
  };
  $('#tapSync').onclick = (e) => {
    blurSoon(e);
    if (tapMode) { setTap(false); hideSync(); return; }
    if (!song.id || !song.lines.length) { showToast('先載入影片和歌詞。'); return; }
    if (song.lines[0].time === null) { showToast('這份歌詞沒有時間軸，請到「設定」→「打拍對時」。'); return; }
    setTap(true);
    if ($('#view') && !$('#view').classList.contains('active')) showTab('view');
    showSync('播放歌曲，某一行「開始唱」時，點右邊的那一行歌詞。按 Esc 取消。');
  };
  // 用 window 的捕捉階段，比「點行跳轉」「點詞查字典」先處理
  window.addEventListener('click', (e) => {
    if (!tapMode) return;
    const li = hit(e, '#lyrics li');
    if (!li) return;
    e.stopPropagation(); e.preventDefault();
    const i = Array.prototype.indexOf.call($('#lyrics').children, li);
    const l = song.lines[i];
    if (!l || l.time === null) return;
    const old = song.offset;
    setOffset(now() - l.time);
    markDirty();
    syncUndo = { vid: song.id, lines: song.lines.map(x => ({ ...x })), offset: old };
    setTap(false);
    showSync(`已對準：「${(l.text || '').slice(0, 20)}」，整首歌詞時間 ${fmtOff(song.offset)}。要保留請按「儲存」。`, { undo: true });
  }, true);
  document.addEventListener('keydown', (e) => { if (tapMode && e.key === 'Escape') { setTap(false); hideSync(); } });
  // 換歌時收起對時訊息
  App.on('videoChange', () => {
    if (syncVid && syncVid !== song.id) { hideSync(); syncVid = null; syncUndo = null; }
    if (tapMode) setTap(false);
  });
}
