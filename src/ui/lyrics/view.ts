// 歌詞顯示與動畫排程
// 沒有歌詞時的說明：還沒選歌、選了歌但沒有歌詞，要做的事不一樣
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { song } from '../song.ts';
import { dictActive, dictTick, dropQuestion, segAt, segEnd } from '../dictation/dictation.ts';
import { newSpan, paintProgress, stopProgress } from './progress.ts';
import { singMode } from './sing.ts';
import { syncing } from './tapsync.ts';
import { furiMode, paintText } from './text.ts';
import { preTokenize, tkReady } from './tokenizer.ts';
import { aimed, mode, now, pageState, player, playerReady, seek } from '../player/youtube.ts';

let currentIdx = -2;
export function renderEmpty() {
  $('#emptyMsg').style.display = song.lines.length ? 'none' : '';
  $('#emptyTitle').textContent = song.id ? '這首歌還沒有歌詞' : '歌詞會顯示在這裡';
  $('#emptyText').textContent = song.id ? '搜尋歌詞，或貼上自己找到的。' : '載入歌曲後會自動找歌詞，跟著影片捲動。';
  $('#emptyActs').hidden = !song.id;
}
// 歌詞前面的時間。小數另外包起來：版面「劇院」平常不顯示（layouts.css）
export function paintStamp(box, time) {
  const s = LRC.fmt(time).slice(1, -1), cs = document.createElement('span');
  cs.className = 'cs'; cs.textContent = s.slice(-3);
  box.replaceChildren(s.slice(0, -3), cs);
}
export function setLines(newLines) {
  song.lines = newLines;
  currentIdx = -2;
  dropQuestion();   // 上一首的聽寫題目、片段不要帶到新歌
  const ol = $('#lyrics');
  ol.innerHTML = '';
  const uniqTexts = [];
  const seenText = new Set();
  song.lines.forEach((l) => {
    const tStr = l.text || '♪';
    if (l.text && !seenText.has(l.text)) { seenText.add(l.text); uniqTexts.push(l.text); }
    const li = document.createElement('li');
    if (l.time !== null) {
      const t = document.createElement('span'); t.className = 't'; paintStamp(t, l.time);
      li.appendChild(t);
    }
    const txt = document.createElement('span'); txt.className = 'txt';
    paintText(txt, tStr);
    li.appendChild(txt);
    li.onclick = () => { if (l.time !== null) seek(l.time + song.offset); };
    if (l.time !== null) {
      li.tabIndex = 0; li.setAttribute('role', 'button');
      li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); li.click(); } };
    }
    ol.appendChild(li);
  });
  ol.classList.toggle('long', song.lines.length >= 30);   // redesign.css：固定留捲軸的位置
  renderEmpty();
  $('#lrcText').value = LRC.stringify(song.lines);
  if (song.lines.length && song.lines[0].time === null) {
    $('#nowLine').textContent = '這份歌詞沒有時間軸，請用「設定 → 打拍對時」加上時間。';
  } else $('#nowLine').textContent = '';

  preTokenize(uniqTexts);
  App.emit('linesChange', song.lines);
  scheduleTick();
}
// 使用者自己捲動歌詞串時，8 秒內不要自動捲回目前這行（不然會一直被拉回來），並顯示「回到目前這行」
let userScrollUntil = 0;
let tickRaf = 0;
function shouldKeepTicking() {
  // 聽寫片段：剛開始播的幾秒（播放器狀態還沒變成播放）繼續看；暫停了就不用一直跑
  if (segEnd !== null && performance.now() - segAt < 3000) return true;
  if (aimed(1500)) return true;   // 暫停中按 ← →：播放器晚一點才回報新的時間，歌詞要跟過去
  if (mode === 'page') return !pageState.paused;
  if (playerReady && player.getPlayerState) {
    const st = player.getPlayerState();
    if (st === 1 || st === 3) return true; // playing or buffering
  }
  return false;
}
export function scheduleTick() {
  if (!tickRaf) tickRaf = requestAnimationFrame(tick);
}
export function tick() {
  tickRaf = 0;
  dictTick();
  App.emit('tick');
  if (syncing) stopProgress();   // 打拍對時中：不要留著上一次亮的字
  if (!syncing && song.lines.length && song.lines[0].time !== null) {
    const idx = LRC.indexAt(song.lines, now() - song.offset);
    if (idx !== currentIdx) {
      const was = currentIdx, items = $('#lyrics').children;
      currentIdx = idx; newSpan();
      // 只有前後兩行之間的樣子會變；-2＝歌詞重畫過，全部重新標
      const from = was === -2 ? 0 : Math.max(0, Math.min(was, idx)), to = was === -2 ? items.length : Math.min(items.length, Math.max(was, idx) + 1);
      for (let i = from; i < to; i++) {
        items[i].classList.toggle('current', i === idx);
        items[i].classList.toggle('past', i < idx);
      }
      paintText($('#nowLine'), dictActive() ? '' : (idx >= 0 ? song.lines[idx].text : ''));
      if (idx >= 0 && $('#view').classList.contains('active') && performance.now() > userScrollUntil) {
        items[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
    paintProgress(idx, now() - song.offset);
  }
  // 要用 scheduleTick：上面的事件（例如 AB 重複跳回起點的 seek）可能已經排了下一次，再排就會變成兩條一起跑、越跑越多
  if (shouldKeepTicking()) scheduleTick();
}
/** 目前這行在下一個畫面重畫 */
export function redrawCurrent() { currentIdx = -2; scheduleTick(); }
export function repaintLyrics() {
  document.body.classList.toggle('furi', furiMode !== 'off' && singMode !== 'kana' && tkReady);
  const items = $('#lyrics').children;
  for (let i = 0; i < items.length && i < song.lines.length; i++) {
    const t = items[i].querySelector('.txt'); if (t) paintText(t, song.lines[i].text || '♪');
  }
  redrawCurrent();
  App.emit('repaint');
}

export function initLyricsView() {
  (() => {
    const view = $('#view'), btn = $('#backToNow');
    const mark = () => { userScrollUntil = performance.now() + 8000; btn.hidden = false; clearTimeout(mark.t); mark.t = setTimeout(() => { btn.hidden = true; }, 8000); };
    view.addEventListener('wheel', mark, { passive: true });
    view.addEventListener('touchmove', mark, { passive: true });
    view.addEventListener('keydown', (e) => { if (['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) mark(); });
    btn.onclick = () => { userScrollUntil = 0; btn.hidden = true; redrawCurrent(); };
  })();
  // 用滑鼠點過歌詞後，焦點不要留在那一行：不然「每行暫停」時按空白鍵會變成跳回那一行，而不是繼續播
  window.addEventListener('mouseup', () => { const a = document.activeElement; if (a && a.matches('#lyrics li')) a.blur(); }, true);
  scheduleTick();
}
