// 聽歌前先學這首的生字：把不會的字依「唱幾次」排好，看意思、聽發音，一次加進單字本
import { rankWords, type SongWord } from '../../core/practice.ts';
import { baseOf, countable } from '../../core/words.ts';
import { App, type Word } from '../base/bus.ts';
import { $, el, panelOpen, pressable, setIcon, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { addCard, cardKeyOf, type Looked, meaningOf } from '../dictionary/addcard.ts';
import { lookupAll } from '../dictionary/lookup.ts';
import { lineCtx, wordOfToken } from '../dictionary/pick.ts';
import { openDict } from '../dictionary/popup.ts';
import { readingFor } from '../dictionary/sense.ts';
import { tkReady, tokenizeMany } from '../lyrics/tokenizer.ts';
import { showTab } from '../shell/tabs.ts';
import { hasLyrics, song } from '../song.ts';
import { famData, jlptOf, markWord, tokStatus } from '../vocab/familiarity.ts';
import { ensureJlpt } from '../vocab/jlpt.ts';
import { startReview } from '../vocab/review.ts';
import { locateWord } from '../vocab/cards.ts';
import { setSongOnly } from '../vocab/songwords.ts';
import { sayButton } from '../vocab/speak.ts';

const MAX = 20;
interface PrepWord extends SongWord { word: Word; ctx: Looked; job: Promise<void> | null; li: HTMLElement; state: '' | 'added' | 'known' }
let words: PrepWord[] = [], madeFor: unknown = null, total = 0, seq = 0;

const say = (text: string) => { $('#prepState').textContent = text; };
/** 這首歌不會的字（自己標的、單字本、自動當作已會的等級都算進去） */
async function songWords() {
  const texts = [...new Set(song.lines.map((l) => l.text).filter(Boolean))];
  const got = await tokenizeMany(texts);
  if (!got) return null;
  const found = new Map<string, SongWord & { word: Word }>();
  song.lines.forEach((l, line) => {
    for (const t of got.get(l.text) || []) {
      if (!countable(t) || tokStatus(t) !== 'unknown') continue;
      const base = baseOf(t), old = found.get(base);
      if (old) old.count++; else found.set(base, { base, count: 1, line, jl: jlptOf(t), word: wordOfToken(t) });
    }
  });
  return [...found.values()];
}
async function build() {
  const me = ++seq, src = song.lines;
  madeFor = null; words = []; $('#prepList').replaceChildren(); $('#prepAll').hidden = $('#prepReview').hidden = true;
  if (!hasLyrics()) { say('先選一首有歌詞的歌，這裡會列出它的生字。'); return; }
  say('正在找這首歌的生字…');
  if (!tkReady) return;   // 斷詞字典好了會再來一次
  await ensureJlpt();
  const all = me === seq ? await songWords() : null;
  if (me !== seq || !all) return;
  madeFor = src; total = all.length;
  words = rankWords(all, MAX).map((w) => ({ ...w, ctx: { ...lineCtx(w.line), word: w.word }, job: null, li: el('li'), state: '' }));
  words.forEach(paintRow);
  $('#prepList').replaceChildren(...words.map((w) => w.li));
  paintHead();
  // 意思一次查兩個，照順序補上
  let next = 0;
  const worker = async () => { while (next < words.length && me === seq) await lookup(words[next++]!); };
  worker(); worker();
}
function lookup(w: PrepWord) {
  w.job ??= lookupAll(w.word, (res) => { Object.assign(w.ctx, res); paintRow(w); }).then((res) => { Object.assign(w.ctx, res); paintRow(w); }, () => {});
  return w.job;
}
function paintHead() {
  const left = words.filter((w) => !w.state).length, auto = famData().auto;
  if (!total) say('這首歌沒有不會的字，可以直接開始聽。');
  else say(`${total} 個字還不會${total > words.length ? `，先學唱最多次的 ${words.length} 個` : ''}。${auto === 'off' ? '' : `N5${auto === '5' ? '' : `～N${auto}`} 的字當作已會，沒有列出來。`}`);
  $('#prepAll').hidden = !left; setIcon($('#prepAll'), 'plus', `全部加入單字本（${left} 個）`);
  $('#prepReview').hidden = !words.some((w) => w.state === 'added');
}
function paintRow(w: PrepWord) {
  const base = w.ctx.lookWord || w.base, r = readingFor(w.ctx) || (base === w.word.surface ? w.word.reading : '');
  const head = el('div', 'vh'), b = el('b', '', base);
  b.lang = 'ja'; pressable(b, `查 ${base}`);
  b.onclick = () => { const rc = b.getBoundingClientRect(); openDict(w.word, lineCtx(w.line), rc.left + 120, rc.bottom); };
  head.append(b, el('span', 'vr', r && r !== base ? r : ''));
  if (w.jl) head.append(el('span', 'jlbadge jl' + w.jl, 'N' + w.jl));
  head.append(el('span', 'vdue', `唱 ${w.count} 次`), sayButton(el('button'), () => ({ w: base, r }), base));
  const m = el('div', 'vm', meaningOf(w.ctx) || (w.ctx.lookWord ? '查不到意思' : '查詢中…'));
  const line = el('div', 'vl'), text = w.ctx.line || '', at = locateWord(text, w.word.surface);
  line.lang = 'ja';
  if (at) line.append(text.slice(0, at.k), el('mark', '', text.slice(at.k, at.k + at.len)), text.slice(at.k + at.len)); else line.textContent = text;
  const add = el('button'), known = el('button', '', w.state === 'known' ? '已標為已會' : '我會了');
  setIcon(add, w.state === 'added' ? 'check' : 'plus', w.state === 'added' ? '已加入' : '加入單字本');
  add.disabled = known.disabled = !!w.state;
  add.onclick = () => add1([w]);
  known.onclick = () => { w.state = 'known'; markWord(w.base, 'known'); paintRow(w); paintHead(); };
  const row = el('div', 'row'); row.append(add, known);
  w.li.classList.toggle('done', !!w.state);
  w.li.replaceChildren(head, m, line, row);
}
/** 加進單字本；意思還沒查到的先等它 */
async function add1(list: PrepWord[]) {
  const all = $('#prepAll'); all.disabled = true;
  let n = 0;
  for (const w of list) {
    if (w.state) continue;
    await lookup(w);
    if (w.state) continue;   // 等的時候按了「我會了」
    if (!store.peek('vocab', {})[cardKeyOf(w.ctx, store.peek('vocab', {}))]) n++;
    addCard(w.ctx); w.state = 'added'; paintRow(w);
  }
  all.disabled = false;
  if (words.includes(list[0]!)) paintHead();
  App.emit('vocabChange');
  const vid = list[0]?.ctx.vid;
  if (vid) App.emit('practice', vid);
  if (list.length > 1) showToast(`已加入 ${n} 個字。先複習一次再聽歌，比較記得住。`);
}

export function initPrep() {
  App.on('tabChange', (n) => { if (n === 'prep' && (madeFor !== song.lines || !words.length)) build(); else if (n !== 'prep' && !madeFor) seq++; });
  const again = () => { madeFor = null; if (panelOpen('prep')) build(); };
  App.on('linesChange', again);
  App.on('tokenizerReady', again);
  $('#prepAll').onclick = () => add1(words.filter((w) => !w.state));
  $('#prepReview').onclick = () => { showTab('vocab'); setSongOnly(true); startReview(); };
}
