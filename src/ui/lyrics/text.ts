import * as Furigana from '../../core/furigana.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { furiFixes } from './readings.ts';
import { romajiOf } from './romaji.ts';
import { singMode } from './sing.ts';
import { furiCache, kmWorker, queueTokenize, tkReady, tokenCache, tokenizer, trimCache } from './tokenizer.ts';
import { famChars } from '../vocab/familiarity.ts';
import { jlptChars } from '../vocab/jlpt.ts';

export let furiMode = store.get('furi', 'hira');
// 每個字要加的 class：JLPT 等級（vocab/jlpt.ts）＋單字熟悉度（vocab/familiarity.ts）。回傳 ['class|第幾個詞', …]，沒有標示的字是 ''
function charMarks(text) {
  const lv = jlptChars(text), fm = famChars(text);
  if (!lv && !fm) return null;
  const out = new Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const a = lv && lv[i] ? lv[i].split(':') : null, b = fm && fm[i] ? fm[i].split(':') : null;
    const cls = [a ? 'jl jl' + a[0] : '', b ? b[0] : ''].filter(Boolean).join(' ');
    out[i] = cls ? cls + '|' + (a ? a[1] : '') + '/' + (b ? b[1] : '') : '';
  }
  return out;
}
const markCls = (m) => (m ? m.split('|')[0] : '');
function appendPlain(el, s, pos, marks) {
  if (!marks) { el.appendChild(document.createTextNode(s)); return; }
  let i = 0;
  while (i < s.length) {
    const key = marks[pos + i] || '';
    let j = i + 1;
    while (j < s.length && (marks[pos + j] || '') === key) j++;
    if (key) { const sp = document.createElement('span'); sp.className = markCls(key); sp.textContent = s.slice(i, j); el.appendChild(sp); }
    else el.appendChild(document.createTextNode(s.slice(i, j)));
    i = j;
  }
}
// 羅馬拼音：畫在這行文字下面
function appendRomaji(el, text) {
  const r = romajiOf(text);
  if (!r) return;
  const d = document.createElement('span'); d.className = 'roline'; d.textContent = r;
  el.appendChild(d);
}
export function paintText(el, text) {
  el.textContent = '';
  const kana = singMode === 'kana';
  const ruby = furiMode !== 'off' || kana;
  if (!tkReady || !tokenizer || !text) { el.textContent = text; return; }
  if (!tokenCache.has(text) && kmWorker) {
    el.textContent = text;
    queueTokenize(text);
    return;
  }
  const lv = charMarks(text);
  if (!ruby && !lv) { el.textContent = text; appendRomaji(el, text); return; }
  let segs = furiCache.get(text);
  if (!segs) {
    try { segs = Furigana.annotate(tokenizer, text); } catch { segs = [{ text }]; }
    trimCache(furiCache, 3000);
    furiCache.set(text, segs);
  }
  const fixes = furiFixes();
  let pos = 0;
  for (const seg of segs) {
    const at = pos; pos += seg.text.length;
    if (!seg.ruby || !ruby) { appendPlain(el, seg.text, at, lv); continue; }
    const reading = fixes[seg.text] || seg.ruby;
    const jl = lv ? markCls(lv[at]) : '';
    if (kana) {
      const k = document.createElement('span');
      k.className = 'kana' + (jl ? ' ' + jl : ''); k.dataset.base = seg.text;
      k.textContent = furiMode === 'kata' ? Furigana.toKata(reading) : reading;
      el.appendChild(k);
      continue;
    }
    const r = document.createElement('ruby');
    r.dataset.base = seg.text; r.dataset.orig = seg.ruby;
    if (jl) r.className = jl;
    if (fixes[seg.text]) r.classList.add('furi-fixed');
    r.title = '點一下可以改讀音';
    r.appendChild(document.createTextNode(seg.text));
    const rt = document.createElement('rt');
    rt.textContent = furiMode === 'kata' ? Furigana.toKata(reading) : reading;
    r.appendChild(rt);
    el.appendChild(r);
  }
  appendRomaji(el, text);
}

export function initFurigana() {
  $('#furi').value = furiMode;
  $('#furi').onchange = (e) => { furiMode = e.target.value; store.set('furi', furiMode); App.emit('textStyle'); };
}
