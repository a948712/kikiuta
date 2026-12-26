// 跟唱模式
import { $ } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { repaintLyrics } from './view.ts';

export let singMode = store.get('sing', 'off');
function applySing() {
  $('#singMode').value = singMode;
  document.body.classList.toggle('sing-hide', singMode === 'hide');
  repaintLyrics();
}

export function initSing() {
  $('#singMode').onchange = (e) => { singMode = e.target.value; store.set('sing', singMode); applySing(); blurSoon(e); };
  applySing();
}
