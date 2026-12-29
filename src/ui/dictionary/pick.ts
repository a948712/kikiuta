// 查字典（在歌詞上按右鍵）
// 找出滑鼠指到的是這行的第幾個字（振假名不算，ruby 和「只顯示讀音」的假名當成原本的漢字）
import * as Furigana from '../../core/furigana.ts';
import * as LRC from '../../core/lrc.ts';
import { song } from '../song.ts';
import { furiFixes } from '../lyrics/readings.ts';
import { tokenCache, tokenizeAsync, tokenizer } from '../lyrics/tokenizer.ts';
import { info } from '../player/info.ts';
import { now } from '../player/youtube.ts';

export function walkLine(el: Element, stopAt?: { node: Node; off: number }) {
  let text = '', found = -1;
  (function walk(n: Element) {
    for (const c of n.childNodes) {
      if (c instanceof Text) {
        if (stopAt && found < 0 && c === stopAt.node) found = text.length + stopAt.off;
        text += c.nodeValue;
      } else if (c instanceof HTMLElement) {
        if (c.tagName === 'RT' || c.classList.contains('zhline') || c.classList.contains('roline')) continue;
        if (c.dataset.base !== undefined) {
          if (stopAt && found < 0 && (c === stopAt.node || c.contains(stopAt.node))) found = text.length;
          text += c.dataset.base;
          continue;
        }
        walk(c);
      }
    }
  })(el);
  return { text, found };
}
export function charAtPoint(el, x, y) {
  const r = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
  if (!r || !el.contains(r.startContainer)) return -1;
  let node = r.startContainer, off = r.startOffset;
  if (node.nodeType === 3 && off > 0) {
    // 游標落在字的右半邊時會算到下一個字，檢查前一個字是不是才是被點的
    const pr = document.createRange(); pr.setStart(node, off - 1); pr.setEnd(node, off);
    const b = pr.getBoundingClientRect();
    if (x >= b.left && x <= b.right && y >= b.top - 4 && y <= b.bottom + 4) off -= 1;
  }
  if (node.nodeType === 3 && off >= node.nodeValue.length && node.nodeValue.length) off = node.nodeValue.length - 1;
  // 點在文字右邊／行尾的空白時，caretRangeFromPoint 仍會回傳最後一個字：確認滑鼠真的落在那個字上
  if (!pointOnChar(node, off, x, y)) return -1;
  return walkLine(el, { node, off }).found;
}
function pointOnChar(node, off, x, y) {
  let rects;
  if (node.nodeType === 3) {
    if (!node.nodeValue.length) return false;
    const r = document.createRange(); r.setStart(node, off); r.setEnd(node, Math.min(node.nodeValue.length, off + 1));
    rects = r.getClientRects();
  } else if (node.getClientRects) rects = node.getClientRects();
  if (!rects || !rects.length) return true;   // 量不到位置（例如測試環境）就照舊
  return [...rects].some(b => x >= b.left - 3 && x <= b.right + 3 && y >= b.top - 6 && y <= b.bottom + 6);
}
/** 斷詞的結果 → 查字典用的詞 */
export function wordOfToken(t) {
  const own = Furigana.withFixes(t.surface_form, t.reading, furiFixes());   // 自己改過讀音的照改過的
  return {
    surface: t.surface_form,
    basic: t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form,
    reading: own || (t.reading && t.reading !== '*' ? Furigana.toHira(t.reading) : ''), own: !!own,
    pos: t.pos, detail: t.pos_detail_1 !== '*' ? t.pos_detail_1 : '',
    form: t.conjugated_form !== '*' ? t.conjugated_form : '',
  };
}
// 依位置斷詞，回傳那個詞（含原形、詞性）
export function wordAt(text, pos) {
  if (pos < 0 || !text) return null;
  if (tokenizer) {
    for (const t of tokenizer.tokenize(text)) {
      const s = t.word_position - 1, e = s + t.surface_form.length;
      if (pos >= s && pos < e) {
        if (t.pos === '記号' || !t.surface_form.trim()) return null;
        return wordOfToken(t);
      }
    }
    return null;
  }
  // 斷詞字典還沒載入：用瀏覽器內建的斷詞
  if (window.Intl && Intl.Segmenter) {
    for (const s of new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)) {
      if (pos >= s.index && pos < s.index + s.segment.length) return s.isWordLike ? { surface: s.segment, basic: s.segment, reading: '' } : null;
    }
  }
  return null;
}
// 背景斷詞還沒斷過這句（例如單字卡上的例句、快取剛被清掉）：先等斷詞好再找詞，不要直接當成「沒點到詞」
export async function wordAtAsync(text, pos) {
  if (pos >= 0 && text && tokenizer && typeof tokenizeAsync === 'function' && !tokenCache.has(text)) {
    try { await tokenizeAsync(text); } catch {}
  }
  return wordAt(text, pos);
}
// 這行歌詞在第幾行（用來記例句的時間）
export function lineOf(el) {
  const li = el.closest('#lyrics li');
  if (li) return [...li.parentElement.children].indexOf(li);
  if (el.id === 'nowLine') return LRC.indexAt(song.lines, now() - song.offset);
  return -1;
}
export function lineCtx(i) {
  if (i < 0 || !song.lines[i]) return null;
  const next = song.lines.slice(i + 1).find(l => l.time !== null && l.time > (song.lines[i].time || 0));
  return {
    i, line: song.lines[i].text, vid: song.id,
    t: song.lines[i].time !== null ? Math.max(0, song.lines[i].time + song.offset - 0.2) : null,
    end: song.lines[i].time !== null ? (next ? next.time : song.lines[i].time + 8) + song.offset : null,
    title: info.track || info.title || '',
  };
}
// 給 AI 看的前一句、後一句。字典開著時可能已經換了歌、換了歌詞：那時候的 lines 不是這一句的，寧可空白
export function nearLines(ctx) {
  const i = ctx && typeof ctx.i === 'number' ? ctx.i : -1;
  if (i < 0 || ctx.vid !== song.id || !song.lines[i] || song.lines[i].text !== ctx.line) return { prev: '', next: '' };
  return { prev: i > 0 ? song.lines[i - 1].text : '', next: song.lines[i + 1] ? song.lines[i + 1].text : '' };
}
