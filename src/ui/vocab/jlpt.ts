// JLPT 等級顏色
import { levelOfToken, levelOfWord } from '../../core/jlptlevel.ts';
import { JLPT, loadJlpt } from './jlpt-data.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { popCtx } from '../dictionary/popup.ts';
import { tokenizer, trimCache } from '../lyrics/tokenizer.ts';
import { repaintLyrics } from '../lyrics/view.ts';

let jlptOn = store.get('jlptOn', false);       // 右邊歌詞串要不要標顏色（預設不標）
let jlptSub = store.get('jlptSub', false);     // 影片字幕（#nowLine，含疊在影片上、全螢幕）要不要也標（預設不標）
let jlptMode = store.oneOf('jlpt', ['all', 'n4', 'n3']);   // 標哪些：all／n4（不標 N5）／n3（只標 N3～N1）
const jlptCache = new Map();
export const jlptOfWord = (base, surface) => (JLPT ? levelOfWord(JLPT, base, surface) : 0);
export const jlptOfToken = (t) => (JLPT ? levelOfToken(JLPT, t) : 0);
// 單字表（約 210KB）不在啟動時載入：有開 JLPT 顏色才馬上載，否則等程式閒下來再載（字典等級徽章、Anki 標籤要用）
let jlptJob = null;
export function ensureJlpt() {
  if (JLPT) return Promise.resolve(true);
  jlptJob ??= loadJlpt().then((ok) => {
    jlptJob = null;
    if (ok) { jlptCache.clear(); if (jlptOn || jlptSub) repaintLyrics(); }
    return ok;
  });
  return jlptJob;
}
const jlptShown = (n) => n && (jlptMode === 'all' || (jlptMode === 'n4' && n <= 4) || (jlptMode === 'n3' && n <= 3));
// 給 app.js 的 paintText 用：回傳每個字的 '等級:第幾個詞'，沒有等級的字是 ''
export function jlptChars(text) {
  if (!jlptOn && !jlptSub) return null;
  if (!JLPT) { ensureJlpt(); return null; }
  if (!tokenizer) return null;
  let r = jlptCache.get(text);
  if (r) return r;
  r = new Array(text.length).fill('');
  let pos = 0, k = 0, any = false;
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks.length) return null;   // 背景斷詞還沒好：先不快取，等斷好重畫時再算
    for (const t of toks) {
      const len = t.surface_form.length, n = jlptOfToken(t);
      if (jlptShown(n)) { for (let i = 0; i < len; i++) r[pos + i] = n + ':' + k; any = true; }
      pos += len; k++;
    }
  } catch { return null; }
  if (!any) r = null;
  trimCache(jlptCache, 2000);
  jlptCache.set(text, r);
  return r;
}
function paintJlptSet() {
  $('#jlptOn').checked = jlptOn;
  $('#jlptMode').value = jlptMode;
  $('#jlptSub').checked = jlptSub;
  $('#jlptMode').disabled = !jlptOn && !jlptSub;
  // 顏色是畫在文字上的；哪一邊不要顯示，就用 CSS 把那一邊的線藏起來
  document.body.classList.toggle('jlpt-no-list', !jlptOn);
  document.body.classList.toggle('jlpt-no-sub', !jlptSub);
}

export function initJlpt() {
  $('#jlptOn').onchange = (e) => { jlptOn = e.target.checked; store.set('jlptOn', jlptOn); paintJlptSet(); jlptCache.clear(); ensureJlpt(); repaintLyrics(); };
  $('#jlptSub').onchange = (e) => { jlptSub = e.target.checked; store.set('jlptSub', jlptSub); paintJlptSet(); jlptCache.clear(); ensureJlpt(); repaintLyrics(); };
  $('#jlptMode').onchange = (e) => { jlptMode = e.target.value; store.set('jlpt', jlptMode); jlptCache.clear(); repaintLyrics(); };
  paintJlptSet();
  if (jlptOn || jlptSub) ensureJlpt();
  else setTimeout(() => (window.requestIdleCallback || setTimeout)(() => ensureJlpt()), 4000);
  // 字典小視窗加上 JLPT 等級（study.js 打開字典時發出 'dictOpen'）
  App.on('dictOpen', async (w) => {
    if (!JLPT) await ensureJlpt();
    if (!popCtx || popCtx.word !== w) return;
    const n = jlptOfWord(w.basic, w.surface);
    const m = $('#dpMorph');
    if (n && !m.querySelector('.jlbadge')) { const b = document.createElement('span'); b.className = 'jlbadge jl' + n; b.textContent = 'JLPT N' + n; m.prepend(b, ' '); }
  });
}
