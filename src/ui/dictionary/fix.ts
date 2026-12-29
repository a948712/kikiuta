// 字典視窗裡的「改讀音」：點歌詞的字是查字典，所以改讀音的按鈕放在這裡
import { App } from '../base/bus.ts';
import { $, el } from '../base/dom.ts';
import { openFuriEdit } from '../lyrics/readings.ts';
import { popCtx } from './popup.ts';

function paintFix() {
  const box = $('#dpFix'), li = popCtx && popCtx.i >= 0 ? $('#lyrics').children[popCtx.i] : null;
  const seen = new Set(), list = [];
  for (const r of li ? li.querySelectorAll('.txt ruby[data-base]') : []) {
    const base = r.dataset.base;
    if (!popCtx.word.surface.includes(base) || seen.has(base)) continue;
    seen.add(base); list.push(r);
  }
  box.hidden = !list.length;
  box.replaceChildren(...(list.length ? [el('span', 'muted', '改讀音')] : []), ...list.map((r) => {
    const b = el('button'), jp = el('b', '', r.dataset.base);
    b.type = 'button'; b.title = `改「${r.dataset.base}」的讀音`; jp.lang = 'ja';
    b.onclick = () => openFuriEdit(r, b);
    b.append(jp, ` ${(r.querySelector('rt') || {}).textContent || ''}`);
    return b;
  }));
}

export function initDictFix() {
  App.on('dictOpen', paintFix);
  App.on('repaint', () => { if (popCtx && !$('#dictPop').hidden) paintFix(); });   // 讀音改好了：按鈕上的字也要換
}
