// 每行自動暫停
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $, setIcon, showToast } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { dictActive } from '../dictation/dictation.ts';
import { syncing } from '../lyrics/tapsync.ts';
import { ab } from './repeat.ts';
import { now, pause, play, seek } from './youtube.ts';
import { isPlaying } from '../stats/record.ts';

let apOn = store.get('autoPause', false);
let apLast = -2, apWait = null;   // apWait = 停在第幾行的結尾（等使用者繼續）
let apSkip = -1;                   // 剛按繼續：這個邊界不要再停一次
let apFrom = -1;                   // 按 R 重聽會從那行前面一點開始播：那行開頭（秒）以前的換行不要停
function paintAp() {
  setIcon($('#autoPause'), apOn ? 'check' : 'pause', '每行暫停');
  $('#autoPause').classList.toggle('on', apOn);
  $('#autoPause').setAttribute('aria-pressed', String(apOn));
  // 開著時這一行一直有字：不然每次暫停、繼續，下面的內容會跟著上下跳
  $('#apState').textContent = !apOn ? '' : apWait !== null ? '已暫停：空白鍵繼續、R 重聽這行' : '唱完一行會自動暫停';
}
const hasTimes = () => song.lines.length && song.lines[0].time !== null;
// 下一行（時間比這行晚的第一行）的開始時間
function nextStart(i) {
  const n = song.lines.slice(i + 1).find(l => l.time !== null && l.time > song.lines[i].time);
  return n ? n.time : null;
}
function apContinue() { if (apWait === null) return; apWait = null; paintAp(); play(); }
function apReplay() {
  if (apWait === null || !song.lines[apWait]) return;
  const i = apWait;
  apWait = null; apSkip = -1; apLast = i; apFrom = song.lines[i].time; paintAp();
  seek(Math.max(0, song.lines[i].time + song.offset - 0.2));
}

export function initAutoPause() {
  $('#autoPause').onclick = (e) => {
    apOn = !apOn; store.set('autoPause', apOn); apWait = null; apLast = -2; paintAp(); e.currentTarget.blur();
    if (apOn) showToast('每唱完一行自動暫停：空白鍵繼續、R 重聽。');
  };
  App.on('tick', () => {
    if (!apOn || !song.id || !hasTimes() || dictActive() || syncing || (ab && ab.b !== null)) { apLast = -2; return; }
    const playing = isPlaying();
    if (!playing) return;
    if (apWait !== null) { apWait = null; paintAp(); }   // 使用者自己按了播放
    const t = now() - song.offset;
    const i = LRC.indexAt(song.lines, t);
    if (i < 0) { apLast = i; return; }
    const ns = nextStart(i);
    if (apSkip === i && ns !== null && t < ns - 0.5) apSkip = -1;   // 停下來之後自己點回這行重聽：唱完要再停
    if (t < apFrom - 1) apFrom = -1;
    // 快唱到下一行（提早 0.12 秒，免得下一行的第一個音被播出來）就停；跳轉造成的換行不算
    if (ns !== null && t >= ns - 0.12 && t < ns + 0.5 && apLast === i && apSkip !== i && ns > apFrom) {
      pause(); apWait = i; apSkip = i; paintAp();
      return;
    }
    if (i !== apLast) { if (apSkip !== i) apSkip = -1; apLast = i; }
  });
  document.addEventListener('keydown', (e) => {
    if (!apOn || apWait === null || dictActive()) return;
    if (!$('#view').classList.contains('active')) return;   // 只在歌詞分頁：單字本複習時按空白鍵不要順便讓影片繼續
    if (keyTaken(e) || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!$('#dictPop').hidden || !$('#gramPop').hidden) return;
    if (e.key === ' ') { e.preventDefault(); apContinue(); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); apReplay(); }
  });
  App.on('videoChange', () => { apWait = null; apLast = -2; apSkip = -1; apFrom = -1; paintAp(); });
  paintAp();
}
