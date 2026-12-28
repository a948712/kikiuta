// 字典視窗的「漢字」：把查的詞拆成一個一個漢字，看意思、讀音，和單字本裡有同一個字的詞
import { findKanji, kanjiOf, type KanjiInfo } from '../../core/kanjiinfo.ts';
import { App, type Word } from '../base/bus.ts';
import { $, el } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { fetchZh } from './lookup.ts';
import { openDict, popCtx } from './popup.ts';

let data: Promise<string> | null = null;
const load = () => (data ??= import('../../core/kanji.ts').then((m) => m.KANJI, (err) => { data = null; throw err; }));

/** 單字本裡也有這個漢字的詞（最近加的先） */
const family = (k: string, not: string) => [...new Map(Object.values(store.peek('vocab', {})).filter((c) => c.w !== not && c.w.includes(k)).sort((a, b) => b.added - a.added).map((c) => [c.w, c])).values()].slice(0, 5);
function row(x: KanjiInfo, word: string) {
  const li = el('li'), big = el('b', '', x.k), box = el('div'), read = el('div', 'kjread');
  big.lang = 'ja';
  const mean = el('div', 'kjmean', x.en);
  if (x.jl) mean.append(' ', el('span', 'jlbadge jl' + x.jl, 'N' + x.jl));
  for (const [name, list] of [['音', x.on], ['訓', x.kun]] as const) {
    if (!list.length) continue;
    const v = el('span', '', list.join('、')); v.lang = 'ja';
    read.append(el('span', 'dppos', name), v, ' ');
  }
  box.append(mean, read);
  const more = family(x.k, word);
  if (more.length) {
    const f = el('div', 'kjfam'); f.append('單字本裡也有：');
    for (const c of more) {
      const b = el('button', 'link', c.w); b.type = 'button'; b.lang = 'ja';
      b.onclick = () => { const r = $('#dictPop').getBoundingClientRect(); openDict({ surface: c.w, basic: c.w, reading: c.r }, { cardKey: c.k || c.w }, r.left + r.width / 2, r.top - 14); };
      f.append(b, ' ');
    }
    box.append(f);
  }
  li.append(big, box);
  return { li, mean };
}
async function show(w: Word) {
  const box = $('#dpKanji'), word = w.basic || w.surface, chars = kanjiOf(word);
  box.hidden = true; box.replaceChildren();
  if (!chars.length) return;
  const all = await load().catch(() => '');
  if (popCtx?.word !== w) return;   // 等的時候查了別的字
  const found = chars.map((k) => findKanji(all, k)).filter((x) => x !== null);
  if (!found.length) return;
  const rows = found.map((x) => row(x, word)), ul = el('ul');
  ul.append(...rows.map((r) => r.li));
  box.append(el('div', 'dpzht', '漢字'), ul);
  box.hidden = false;
  // 意思原本是英文：一次一起翻（Google 翻譯問太多次會被限制）
  if (!store.peek('dictZh', true)) return;
  const zh = await fetchZh(found.map((x) => x.en).join('\n'), 'en'), lines = String(zh?.text || '').split('\n').map((x) => x.trim());
  if (popCtx?.word !== w || lines.length !== found.length) return;
  rows.forEach((r, i) => { if (lines[i]) { r.mean.title = found[i]!.en; r.mean.firstChild!.textContent = lines[i]!; } });
}

export function initKanji() { App.on('dictOpen', show); }
