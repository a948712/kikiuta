// 微調
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { markDirty, song } from '../song.ts';

export function setOffset(v) {
  song.offset = Math.round(v * 10) / 10;
  $('#offsetVal').textContent = `${song.offset > 0 ? '+' : ''}${song.offset.toFixed(1)} 秒`;
  App.emit('offsetChange');
}

export function initOffset() {
  App.on('videoChange', () => setOffset(0));   // 上一首的時間微調不要帶過來（存好的、找到的歌詞之後會再設定）
  document.querySelectorAll('[data-off]').forEach(b => b.onclick = (e) => { setOffset(song.offset + parseFloat(b.dataset.off)); markDirty(); if (e.detail) b.blur(); });   // 用滑鼠按的：焦點不要留著，不然接著按空白鍵會再調一次
}
