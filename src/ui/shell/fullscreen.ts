// 全螢幕
import { App } from '../base/bus.ts';
import { $, setIcon } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { layoutSub } from '../lyrics/subtitle.ts';

function toggleFullscreen() {
  if (typeof App.fullscreenHook === 'function') return App.fullscreenHook();   // 網頁版手機介面自己做全螢幕
  if (document.fullscreenElement) document.exitFullscreen();
  else $('#playerWrap').requestFullscreen().catch(() => {});
}

export function initFullscreen() {
  $('#hintSearch').onclick = () => $('#url').focus();
  $('#fsBtn').onclick = () => { toggleFullscreen(); $('#fsBtn').blur(); };
  document.addEventListener('fullscreenchange', () => {
    document.body.classList.toggle('fs', !!document.fullscreenElement);
    setIcon($('#fsBtn'), document.fullscreenElement ? 'shrink' : 'expand', document.fullscreenElement ? '離開全螢幕' : '全螢幕');
    layoutSub();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'f' && e.key !== 'F') return;
    if (keyTaken(e) || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault(); toggleFullscreen();
  });
}
