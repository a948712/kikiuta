// 點歌詞裡的字查字典、右鍵查字典或講解整句文法
// 目前唱到的那一行（右邊歌詞串）和影片下方／疊在影片上的字幕：左鍵點詞就查字典。
// 其他行點了照舊是跳到那一行；漢字上的振假名點了照舊是改讀音（小視窗裡也有查字典）。
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { openGrammar } from './grammar.ts';
import { charAtPoint, lineCtx, lineOf, walkLine, wordAt, wordAtAsync } from './pick.ts';
import { closeDict, openDict } from './popup.ts';

let lastRuby = null;   // 改讀音的小視窗裡的「查字典」要查哪個字
let downAt = null;

export function initDictClicks() {
  document.addEventListener('contextmenu', async (e) => {
    const target = e.target.closest && e.target.closest('#lyrics li, #nowLine, #vLine');
    if (!target) return;
    const el = target.matches('#lyrics li') ? target.querySelector('.txt') : target;
    if (!el) return;
    e.preventDefault();
    const pos = charAtPoint(el, e.clientX, e.clientY);
    const { text } = walkLine(el), ctx = el.id === 'vLine' ? null : lineCtx(lineOf(el));   // 先記下是哪一行：等斷詞的時候可能換到下一行、歌詞重畫
    const w = await wordAtAsync(text, pos);
    if (!w) {   // 點在單字以外（時間、空白、標點）：講解整句文法（extra.js）
      if (el.id !== 'vLine') openGrammar(ctx, e.clientX, e.clientY);
      return;
    }
    openDict(w, ctx, e.clientX, e.clientY);
  });
  document.addEventListener('click', (e) => {
    const r = e.target.closest && e.target.closest('ruby[data-base]');
    if (r) lastRuby = r;
    const pop = $('#dictPop');
    if (!pop.hidden && !App.dictDock && !e.target.closest('#dictPop') && !e.target.closest('#feLookup')) closeDict();
  }, true);
  $('#feLookup').onclick = async () => {
    const r = lastRuby; if (!r || !r.isConnected) return;
    const el = r.closest('.txt, #nowLine'); if (!el) return;
    const { text, found } = walkLine(el, { node: r, off: 0 }), ctx = lineCtx(lineOf(el)), b = r.getBoundingClientRect();
    const w = (await wordAtAsync(text, found)) || { surface: r.dataset.base, basic: r.dataset.base, reading: r.dataset.orig || '' };
    $('#feCancel').click();
    openDict(w, ctx, b.left + b.width / 2, b.bottom);
  };
  // 視窗打開後內容才變多（字典結果、AI 校驗）：下緣超出畫面就往上移，不然「加入單字本」那排按鈕會按不到。文法解說也一樣。
  {
    const keepIn = (pop) => {
      if (pop.hidden) return;
      const r = pop.getBoundingClientRect();
      if (r.bottom > innerHeight - 8) pop.style.top = Math.max(8, innerHeight - 8 - r.height) + 'px';
    };
    const pops = [$('#dictPop'), $('#gramPop')], ro = new ResizeObserver(() => pops.forEach(keepIn));
    for (const pop of pops) ro.observe(pop);
    window.addEventListener('resize', () => pops.forEach(keepIn));
  }
  document.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
  document.addEventListener('click', async (e) => {
    if (e.button !== 0 || !e.target.closest) return;
    if (!App.wordClick && e.target.closest('ruby[data-base]')) return;
    const li = e.target.closest(App.wordClick ? '#lyrics li' : '#lyrics li.current');
    const el = li ? li.querySelector('.txt') : e.target.closest('#nowLine');
    if (!el || (li && !e.target.closest('.txt'))) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;   // 是拖動字幕，不是點
    const pos = charAtPoint(el, e.clientX, e.clientY);
    const text = walkLine(el).text;
    // 跟右鍵一樣：這句還沒斷詞（剛換歌、快取被清掉）就等斷詞好再查，不要當成沒點到詞
    if (pos < 0 || !text[pos] || /[\s\p{P}\p{S}]/u.test(text[pos])) return;
    e.stopPropagation(); e.preventDefault();
    const ctx = lineCtx(lineOf(el)), x = e.clientX, y = e.clientY;
    const w = wordAt(text, pos) || await wordAtAsync(text, pos);
    if (w) openDict(w, ctx, x, y);
  }, true);
}
