// 羅馬拼音
import * as Furigana from '../../core/furigana.ts';
import * as Romaji from '../../core/romaji.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { furiFixes } from './readings.ts';
import { tkReady, tokenizer, trimCache } from './tokenizer.ts';

let roOn = store.get('romaji', false);
let roWhere = store.oneOf('roWhere', ['both', 'sub', 'list']);
const roCache = new Map();
let roFixSig = null;
export function romajiOf(text) {
  if (!roOn || !text || !tokenizer || !tkReady || typeof Romaji === 'undefined') return '';
  const fixes = furiFixes();
  if (roFixSig !== fixes) { roFixSig = fixes; roCache.clear(); }
  if (roCache.has(text)) return roCache.get(text);
  let r = '';
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks || !toks.length) return '';
    const fix = (surf, t) => fixes[surf] || Furigana.withFixes(surf, t && t.reading, fixes);
    r = Romaji.fromTokens(mergeFixed(toks, fix), fix);
  } catch { return ''; }
  trimCache(roCache, 3000);
  roCache.set(text, r);
  return r;
}
// 被切開、合起來才是使用者改過讀音的詞：先併成一個詞再轉羅馬字
function mergeFixed(toks, fix) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    let hit = 0;
    for (let len = 3; len >= 2 && !hit && !(i > 0 && toks[i - 1].pos_detail_1 === '数'); len--) {   // 「二十一人」不是「ひとり」
      if (i + len > toks.length) continue;
      if (fix(toks.slice(i, i + len).map(t => t.surface_form).join(''))) hit = len;
    }
    if (!hit) { out.push(toks[i]); continue; }
    const surf = toks.slice(i, i + hit).map(t => t.surface_form).join('');
    out.push({ surface_form: surf, reading: fix(surf), pos: '名詞', pos_detail_1: '一般' });
    i += hit - 1;
  }
  return out;
}
function paintRo() {
  $('#roOn').checked = roOn; $('#roWhere').value = roWhere; $('#roWhere').disabled = !roOn;
  document.body.classList.toggle('ro-no-sub', roWhere === 'list');
  document.body.classList.toggle('ro-no-list', roWhere === 'sub');
}

export function initRomaji() {
  $('#roOn').onchange = (e) => { roOn = e.target.checked; store.set('romaji', roOn); paintRo(); App.emit('textStyle'); };
  $('#roWhere').onchange = (e) => { roWhere = e.target.value; store.set('roWhere', roWhere); paintRo(); };
  paintRo();
  if (roOn) App.emit('textStyle');
}
