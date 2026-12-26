// 微調
import { $ } from '../base/dom.ts';
import { markDirty, song } from '../song.ts';
import { redrawCurrent } from './view.ts';

export function setOffset(v) {
  song.offset = Math.round(v * 10) / 10;
  $('#offsetVal').textContent = `${song.offset > 0 ? '+' : ''}${song.offset.toFixed(1)} 秒`;
  redrawCurrent();
}

export function initOffset() {
  document.querySelectorAll('[data-off]').forEach(b => b.onclick = (e) => { setOffset(song.offset + parseFloat(b.dataset.off)); markDirty(); if (e.detail) b.blur(); });   // 用滑鼠按的：焦點不要留著，不然接著按空白鍵會再調一次
}
