// 打拍對時
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { confirmAsk, notify } from '../base/dialog.ts';
import { $, showToast } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { markDirty, song } from '../song.ts';
import { dictActive, dictKey } from '../dictation/dictation.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { userPicked } from '../find/finder.ts';
import { setOffset } from './offset.ts';
import { setLines } from './view.ts';
import { now, seek } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';

export let syncing = null;      // { lines, next }
export function renderSync() {
  const src = syncing ? syncing.lines : song.lines;
  const ol = $('#syncList'); ol.innerHTML = '';
  src.forEach((l, i) => {
    const li = document.createElement('li');
    if (l.time !== null) li.classList.add('done');
    if (syncing && i === syncing.next) li.classList.add('next');
    const sp = document.createElement('span'); sp.className = 't';
    sp.textContent = l.time !== null ? LRC.fmt(l.time).slice(1, -1) : '--:--.--';
    li.appendChild(sp);
    li.appendChild(document.createTextNode(l.text));
    ol.appendChild(li);
  });
  const nx = ol.querySelector('.next'); if (nx) nx.scrollIntoView({ block: 'center' });
}

export function initTapSync() {
  $('#syncStart').onclick = () => {
    if (!song.lines.length) return notify('請先貼上歌詞並按「套用歌詞」。');
    if (!song.id) return notify('請先載入影片。');
    syncing = { lines: song.lines.map(l => ({ time: null, text: l.text })), next: 0, offset: song.offset };
    userPicked();   // 對時途中不要被自動找到的歌詞換掉
    setOffset(0);   // 重新打點記的是影片的原始時間，舊的微調不能再疊上去
    renderSync();
    seek(0);
    document.activeElement.blur();
  };
  $('#syncDone').onclick = async () => {
    if (!syncing) return;
    const cur = syncing;
    const done = syncing.lines.filter(l => l.time !== null);
    if (!done.length) { setOffset(syncing.offset); syncing = null; renderSync(); showTab('view'); showToast('一行都沒有打點，保留原本的歌詞。'); return; }
    const rest = syncing.lines.filter(l => l.time === null);
    if (rest.length && !await confirmAsk(`還有 ${rest.length} 行沒打點，這些行會被丟掉。確定完成？`, '完成')) return;
    if (syncing !== cur) return;   // 等對話框時換歌了（歌單自動播下一首）：不要把這份歌詞套到別首
    syncing = null;
    const before = song.lines;
    setLines(done);
    remapDictKeys(before, song.lines);
    markDirty();
    renderSync();
    showTab('view');
  };
  // 換歌、或對時到一半換了別份歌詞：這次對時作廢（不然歌詞會停住不跟著播，按「完成」還會換回舊的歌詞）
  for (const ev of ['videoChange', 'linesChange']) App.on(ev, () => { if (syncing) { syncing = null; renderSync(); } });
  document.addEventListener('keydown', (e) => {
    if (dictActive()) return dictKey(e);
    if (!syncing || !$('#sync').classList.contains('active') || keyTaken(e)) return;
    if (e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.repeat) return;   // 按住不放的自動重複不算，不然後面好幾行會被一次打完
      if (syncing.next < syncing.lines.length) { syncing.lines[syncing.next++].time = Math.round(now() * 100) / 100; renderSync(); }
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      if (syncing.next > 0) { syncing.lines[--syncing.next].time = null; renderSync(); }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault(); seek(now() - 3);
    }
  });
}
