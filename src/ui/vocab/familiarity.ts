import { JLPT } from './jlpt-data.ts';
import { App } from '../base/bus.ts';
import { confirmAsk } from '../base/dialog.ts';
import { $, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { levelAgain, songLevelSoon } from '../library/difficulty.ts';
import { tkReady, tokenizer, trimCache } from '../lyrics/tokenizer.ts';
import { repaintLyrics } from '../lyrics/view.ts';
import { ensureJlpt, jlptOfToken } from './jlpt.ts';

// 2026-12-17 加的學習功能（在 extra.js 之後載入，跟其他檔案只透過 App 事件／掛鉤溝通）：
//  1. 單字熟悉度（不會／學習中／已會）標示＋歌曲難度   2. 每行自動暫停   3. 羅馬拼音   4. 聽寫的 AI 講解

// ---- 單字熟悉度 ----
// 'wordStatus' = { 原形: 'known' | 'learning' | 'unknown' }（自己在字典視窗標的，優先）
// 沒標的字：在單字本裡 → 學習中（複習間隔 ≥ 21 天算已會）；famAuto 設定的 JLPT 等級以下 → 已會；其他 → 不會
let famOn = store.get('famOn', false);
let famSub = store.get('famSub', false);
let famAuto = store.oneOf('famAuto', ['5', 'off', '4', '3']);
const KNOWN_IVL = 21;
const SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
const SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
const JP = /[ぁ-ゖァ-ヺ一-鿿々]/;
const isKana = (s) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
export const baseOf = (t) => (t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form);
// 要算進熟悉度／難度的詞（跟 JLPT 顏色一樣跳過助詞、助動詞、一個假名等）
export function countable(t) {
  if (SKIP_POS.has(t.pos) || SKIP_DETAIL.has(t.pos_detail_1)) return false;
  const b = baseOf(t);
  if (!JP.test(b)) return false;
  return !(b.length < 2 && isKana(b));
}
export const jlptOf = (t) => (JLPT ? jlptOfToken(t) : 0);
// 單字本、自己標的狀態有變才重算（比對存檔的原始字串）
let memo = null;
export function famData() {
  const a = store.raw('wordStatus'), b = store.raw('vocab');
  if (memo && memo.a === a && memo.b === b && memo.auto === famAuto && memo.jl === !!JLPT) return memo;
  const vocab = new Map();
  for (const c of Object.values(store.peek('vocab', {}))) {
    if (!c || !c.w) continue;
    const st = (c.ivl || 0) >= KNOWN_IVL ? 'known' : 'learning';
    if (vocab.get(c.w) !== 'learning') vocab.set(c.w, st);   // 同形異音有兩張卡：有一張還在學就算學習中
  }
  memo = { a, b, auto: famAuto, jl: !!JLPT, marks: store.get('wordStatus', {}), vocab, cache: new Map(), ver: (memo ? memo.ver : 0) + 1 };
  return memo;
}
// 一個詞的熟悉度；why：'mark'（自己標的）、'vocab'（單字本）、'jlpt'（依等級自動）、''（預設不會）
export function statusOf(base, jl) {
  const d = famData();
  if (d.marks[base]) return { st: d.marks[base], why: 'mark' };
  if (d.vocab.has(base)) return { st: d.vocab.get(base), why: 'vocab' };
  if (famAuto !== 'off' && jl && jl >= Number(famAuto)) return { st: 'known', why: 'jlpt' };
  return { st: 'unknown', why: '' };
}
export const tokStatus = (t) => statusOf(baseOf(t), jlptOf(t)).st;
// 給 app.js 的 paintText：每個字回傳 'fam-u:第幾個詞'（不會）／'fam-l:…'（學習中），已會的字是 ''
export function famChars(text) {
  if (!famOn && !famSub) return null;
  if (!tokenizer || !tkReady) return null;
  const d = famData();
  if (d.cache.has(text)) return d.cache.get(text);
  let r = null;
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks || !toks.length) return null;   // 背景斷詞還沒好：先不快取
    r = new Array(text.length).fill('');
    let pos = 0, k = 0, any = false;
    for (const t of toks) {
      const len = t.surface_form.length;
      if (countable(t)) {
        const st = tokStatus(t);
        if (st !== 'known') { const c = st === 'learning' ? 'fam-l' : 'fam-u'; for (let i = 0; i < len; i++) r[pos + i] = c + ':' + k; any = true; }
      }
      pos += len; k++;
    }
    if (!any) r = null;
  } catch { return null; }
  trimCache(d.cache, 2000);
  d.cache.set(text, r);
  return r;
}
function paintFamSet() {
  $('#famOn').checked = famOn; $('#famSub').checked = famSub; $('#famAuto').value = famAuto;
  document.body.classList.toggle('fam-no-list', !famOn);
  document.body.classList.toggle('fam-no-sub', !famSub);
}
// 等級資料（jlpt.js）由 extra.js 需要時才載入：熟悉度依等級自動算、歌曲難度都要用
export function needJlpt() {
  if (JLPT) return;
  ensureJlpt().then((ok) => { if (ok) { memo = null; refreshFam(); levelAgain(); } });
}
export function refreshFam() { memo = null; repaintLyrics(); songLevelSoon(); }
// 字典視窗裡的「這個字我：不會／學習中／已會」
const FAM_NAME = { unknown: '不會', learning: '學習中', known: '已會' };
let famWord = null;
function paintDictFam() {
  if (!famWord) return;
  const { st, why } = statusOf(famWord.base, famWord.jl);
  for (const b of $('#dpFam').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.fam === st);
    b.setAttribute('aria-pressed', String(b.dataset.fam === st));
  }
  $('#dpFamAuto').textContent = why === 'vocab' ? '（依單字本）' : why === 'jlpt' ? `（N${famWord.jl}，依設定當作已會）` : '';
}

export function initFamiliarity() {
  $('#famOn').onchange = (e) => { famOn = e.target.checked; store.set('famOn', famOn); paintFamSet(); needJlpt(); refreshFam(); };
  $('#famSub').onchange = (e) => { famSub = e.target.checked; store.set('famSub', famSub); paintFamSet(); needJlpt(); refreshFam(); };
  $('#famAuto').onchange = (e) => { famAuto = e.target.value; store.set('famAuto', famAuto); needJlpt(); refreshFam(); };
  $('#famClear').onclick = async () => {
    const n = Object.keys(store.get('wordStatus', {})).length;
    if (!n) { showToast('還沒有自己標過熟悉度的字。'); return; }
    if (!await confirmAsk(`要清除自己標的 ${n} 個字的熟悉度嗎？（單字本不受影響）`, '清除')) return;
    store.remove('wordStatus'); refreshFam(); showToast('已清除。');
  };
  paintFamSet();
  if (famOn || famSub || famAuto !== 'off') needJlpt();
  App.on('dictOpen', (w) => {
    const base = (w && (w.basic || w.surface)) || '';
    $('#dpFam').hidden = !base || !JP.test(base);
    famWord = { base, jl: 0 };
    paintDictFam();
    // 等級要用 kuromoji token 才查得準：用原形查一次
    if (base && JLPT) {
      famWord.jl = jlptOfToken({ basic_form: base, surface_form: w.surface || base, pos: '', pos_detail_1: '' });
      paintDictFam();
    }
  });
  $('#dpFam').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fam]');
    if (!b || !famWord) return;
    e.stopPropagation();
    const m = store.get('wordStatus', {});
    // 點自己標過的同一個狀態＝取消自己標的（回到依單字本／等級自動判斷）
    if (m[famWord.base] === b.dataset.fam) delete m[famWord.base]; else m[famWord.base] = b.dataset.fam;
    store.set('wordStatus', m);
    memo = null;
    paintDictFam();
    repaintLyrics(); songLevelSoon();
    const now2 = statusOf(famWord.base, famWord.jl);
    showToast(`「${famWord.base}」：${FAM_NAME[now2.st]}${now2.why === 'mark' ? '' : '（回到自動判斷）'}`);
    b.blur();
  });
}
