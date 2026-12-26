// AB 段落重複
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $, showToast } from '../base/dom.ts';
import { blurSoon, fmtT } from '../base/format.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { dictActive } from '../dictation/dictation.ts';
import { syncing } from '../lyrics/tapsync.ts';
import { now, pause, seek, videoDuration } from './youtube.ts';
import { countAgain } from '../stats/record.ts';

export let ab = null;          // { a, b }（影片時間，秒）
let abVid = null, abSeekAt = 0;
let playStop = null;    // 單字卡「聽例句」：播到這個時間就暫停
// 從 t 開始播，播到 end 就停
let playStopAt = 0;     // 跳轉的時間：剛跳轉時播放器回報的可能還是舊時間，先不要判斷要不要停
let playStart = 0;
export function playRange(t, end) { seek(t); playStart = t; playStop = end; playStopAt = performance.now(); }
function abShow() {
  $('#abState').textContent = !ab ? '' : ab.b === null ? `A ${fmtT(ab.a)}，到終點按 B` : `${fmtT(ab.a)} ↔ ${fmtT(ab.b)} 重複中`;
  $('#abA').classList.toggle('on', !!ab);
  $('#abB').classList.toggle('on', !!ab && ab.b !== null);
}
export function abStart(a, b) {
  // 終點在影片結尾之後（例如重複最後一行）：會先播完、停住或換下一首，永遠不會重複。改成結尾前一點點
  const d = videoDuration();
  if (d && b > d - 0.6 && d - 0.6 > a) b = d - 0.6;
  ab = { a: Math.max(0, a), b }; abVid = song.id; abSeekAt = performance.now(); seek(ab.a); abShow();
}
// ---- 單首重播（「整首」） ----
let loopOne = false, loopAt = -Infinity;
function setLoop(on) { loopOne = on; $('#loopOne').classList.toggle('on', on); $('#loopOne').setAttribute('aria-pressed', String(on)); store.set('loopOne', on); }
export const looping = () => loopOne;
// 一首播完時先問這裡；回傳 true＝已經從頭再播
export function loopSong() {
  if (!loopOne || playStop !== null) return false;   // 單字卡「聽例句」剛好播到影片結尾：不是把歌聽完
  if (performance.now() - loopAt < 1000) return true;   // 同一次播完只處理一次
  loopAt = performance.now(); countAgain();
  seek(0);
  return true;
}
// 每個畫面更新都會由 app.js 的 tick() 發出 'tick' 事件
export function studyTick() {
  if (ab && abVid !== song.id) { ab = null; abShow(); }
  if (playStop !== null && performance.now() - playStopAt >= 700) {
    const t = now();
    // 使用者自己跳到別的地方（點歌詞、AB 重複、聽寫）：不再管這個停止點，免得之後莫名其妙暫停
    if (t > playStop + 1.5 || t < playStart - 1) playStop = null;
    else if (t >= playStop) { playStop = null; pause(); }
  }
  if (!ab || ab.b === null || dictActive() || syncing) return;
  if (performance.now() - abSeekAt < 600) return;   // 剛跳轉時播放器回報的時間可能還是舊的
  if (now() >= ab.b) { abSeekAt = performance.now(); seek(ab.a); }
}

export function initRepeat() {
  App.on('videoChange', () => { playStop = null; });
  $('#abA').onclick = (e) => { blurSoon(e); if (!song.id) return; ab = { a: now(), b: null }; abVid = song.id; abShow(); };
  $('#abB').onclick = (e) => {
    blurSoon(e); if (!song.id) return;
    const t = now();
    const a = ab ? ab.a : Math.max(0, t - 5);    // 沒按 A 就從 5 秒前開始
    if (t <= a + 0.3) return;
    abStart(a, t);
  };
  $('#abLine').onclick = (e) => {
    blurSoon(e);
    if (!song.id || !song.lines.length || song.lines[0].time === null) return;
    // 加 0.3 秒：剛按「下一行」時會停在那行開始前一點點，要算那一行；還在前奏就重複第一行
    const i = Math.max(0, LRC.indexAt(song.lines, now() - song.offset + 0.3));
    const next = song.lines.slice(i + 1).find(l => l.time !== null && l.time > song.lines[i].time);
    abStart(song.lines[i].time + song.offset - 0.2, (next ? next.time : song.lines[i].time + 8) + song.offset);
  };
  // 段落和整首都在重複時，先取消段落
  $('#abOff').onclick = (e) => { blurSoon(e); if (ab) { ab = null; abShow(); } else if (loopOne) setLoop(false); };
  $('#loopOne').onclick = (e) => {
    setLoop(!loopOne); blurSoon(e);
    if (loopOne) showToast('單首重播：播完會從頭再播同一首，再按一次關掉。');
  };
  if (store.get('loopOne', false)) setLoop(true);
}
