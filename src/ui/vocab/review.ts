import * as LRC from '../../core/lrc.ts';
import { meaningChoices } from '../../core/practice.ts';
import { App } from '../base/bus.ts';
import { $, $$, el, setIcon, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { saveIfDirty } from '../library/library.ts';
import { setOffset } from '../lyrics/offset.ts';
import { setLines } from '../lyrics/view.ts';
import { setInfo } from '../player/info.ts';
import { playRange } from '../player/repeat.ts';
import { loadVideo, pause } from '../player/youtube.ts';
import { isPlaying, logDay } from '../stats/record.ts';
import { askMore, cardKey, dayMax, dueLoad, earlyCards, ivlText, locateWord, putCard, schedule, todayCards } from './cards.ts';
import { MORE } from './list.ts';
import { songOnly } from './songwords.ts';
import { hush, sayButton, speak, speakOrTell } from './speak.ts';

/** 複習中。queue：還沒考的卡（鍵）；cur：現在這張；back：翻開答案了；listen：這張是聽音選義；wrong：選錯了或不知道；early：提前複習（還沒到期，記得的不改下次複習的時間） */
interface Review { queue: string[]; done: number; cur: string; back: boolean; listen: boolean; wrong: boolean; mute: boolean; early: boolean }
export let review: Review | null = null;
export function endReview(msg = '') {
  review = null; $('#vCard').hidden = true; $('#vList').hidden = false; $('#vOpts').hidden = false;
  $('#vocab').classList.remove('reviewing');
  hush();
  App.emit('vocabChange');
  if (msg) $('#vDue').textContent = msg;
}
/** 開始複習今天的份；做完了就再多要幾張。只看這首歌、但都還沒到期：可以提前複習 */
export function startReview() {
  const only = songOnly();
  let today = todayCards(only);
  if (!today.list.length && today.rest) { askMore(Math.min(MORE, today.rest)); today = todayCards(only); }
  const early = !today.list.length && !!only;
  if (early) today = { list: earlyCards(only, MORE), rest: 0 };
  if (!today.list.length) return;
  review = { queue: today.list.map(cardKey), done: 0, cur: '', back: false, listen: false, wrong: false, mute: false, early };
  $('#vCard').hidden = false; $('#vList').hidden = true; $('#vOpts').hidden = true;
  $('#vocab').classList.add('reviewing');   // 手機畫面小：只留題目
  nextCard();
}
const curCard = () => (review ? store.peek('vocab', {})[review.cur] : undefined);
const mode = () => store.peek('vMode', store.isNew() ? 'mix' : 'word');
// 聽音選義：先聽再選意思，選之前看不到字。混合時，第一次學的字先用看的
function choicesFor(c) {
  if (review.mute || mode() === 'word' || (mode() === 'mix' && (!c.reps || Math.random() < 0.5))) return null;
  return meaningChoices(c, Object.values(store.peek('vocab', {})));
}
function nextCard() {
  if (!review) return;
  const voc = store.peek('vocab', {});
  while (review.queue.length && !voc[review.queue[0]]) review.queue.shift();
  if (!review.queue.length) return endReview(`複習完了！這次複習 ${review.done} 張。`);
  const c = voc[review.queue[0]], opts = choicesFor(c);
  Object.assign(review, { cur: cardKey(c), back: false, listen: !!opts, wrong: false });
  $('#vLeft').textContent = `還有 ${review.queue.length} 張`;
  $('#vWord').textContent = c.w; $('#vWord').hidden = !!opts;
  const ln = $('#vLine'); ln.innerHTML = ''; ln.hidden = !!opts;
  if (c.line) {
    const hit = locateWord(c.line, c.w);
    if (hit) {
      ln.append(c.line.slice(0, hit.k));
      const mk = document.createElement('mark'); mk.textContent = c.line.slice(hit.k, hit.k + hit.len); ln.appendChild(mk);
      ln.append(c.line.slice(hit.k + hit.len));
    } else ln.textContent = c.line;
  }
  $('#vRead').textContent = c.r && c.r !== c.w ? c.r : '';
  $('#vMean').innerHTML = '';
  if (c.note) { const n = document.createElement('div'); n.className = 'vnote'; n.textContent = c.note; $('#vMean').appendChild(n); }
  if (c.m) { const n = document.createElement('div'); n.textContent = c.m; $('#vMean').appendChild(n); }
  if (c.title) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = `出自：${c.title}`; $('#vMean').appendChild(n); }
  const load = dueLoad(c);
  for (let g = 1; g <= 4; g++) $('#vI' + g).textContent = review.early && g > 1 ? '不變' : ivlText(schedule(c, g, load));
  $('#vBack').hidden = true; $('#vGrade').hidden = true; $('#vShow').hidden = false;
  $('#vAgain').hidden = !opts; $('#vPick').hidden = !opts;
  setIcon($('#vAgain'), 'sound', '再聽一次 (R)');
  $('#vPick').replaceChildren(...(opts || []).map((o, i) => choice(o, i)));
  $('#vPlay').hidden = !!opts || !canPlay(c);
  if (opts) { if (isPlaying()) pause(); hear(); }
}
const canPlay = (c) => !!(c.line && c.vid && c.t !== null && c.t !== undefined);
function choice(o: { text: string; ok: boolean }, i: number) {
  const b = el('button', 'choice'); b.type = 'button';
  b.append(el('kbd', '', String(i + 1)), el('span', '', o.text));
  b.dataset.ok = o.ok ? '1' : '';
  b.onclick = (e) => { if (e.detail) b.blur(); pickMeaning(i); };
  return b;
}
function pickMeaning(i: number) {
  if (!review || review.back || !review.listen) return;
  const b = $('#vPick').children[i]; if (!b) return;
  b.classList.add(b.dataset.ok ? 'good' : 'bad');
  showBack(!b.dataset.ok);
}
// 聽音選義的題目。唸不出來就沒辦法考：這次複習都改成看字
async function hear() {
  const me = review, cur = review.cur, c = curCard();
  if (!c || await speak(c) || review !== me) return;
  review.mute = true;
  showToast('現在唸不出單字，這次先改成看字想意思。');
  if (review.cur === cur && !review.back) nextCard();
}
export function showBack(wrong = false) {
  if (!review || review.back) return;
  review.back = true; review.wrong = wrong;
  const c = curCard();
  for (const b of $('#vPick').children) { b.disabled = true; if (b.dataset.ok) b.classList.add('good'); }
  $('#vWord').hidden = $('#vLine').hidden = false; $('#vAgain').hidden = true;
  $('#vBack').hidden = false; $('#vGrade').hidden = false; $('#vShow').hidden = true;
  $('#vPlay').hidden = !c || !canPlay(c);
  // 聽音選義剛剛已經唸過了；歌正在播就不要一起出聲
  if (c && !review.listen && store.peek('vSpeak', true) && !isPlaying()) speak(c);
}
export function grade(g) {
  if (!review || !review.back) return;
  const c = curCard();
  review.queue.shift();
  if (c) {
    // 提前複習時還記得：太早了，不能當成間隔又拉長一次
    if (!review.early || g === 1) putCard(c, { ...schedule(c, g), rev: Date.now() });
    if (g === 1) review.queue.push(cardKey(c));      // 忘記的這一輪最後再考一次
    logDay('reviews');
  }
  review.done++;
  hush();
  nextCard();
}

// 聽別首歌的例句：影片載好就自動播那一句
let playWhenReady: { id: string; t: number; end: number; until: number } | null = null;
const playLabel = (text: string) => setIcon($('#vPlay'), 'play', text);
function playExample() {
  const w = playWhenReady;
  if (!w) return;
  playWhenReady = null; playLabel('聽例句');
  if (review && w.id === song.id && performance.now() < w.until) playRange(w.t, w.end);
}

export function initReview() {
  App.on('videoLength', playExample);
  App.on('videoChange', () => { if (playWhenReady) { playWhenReady = null; playLabel('聽例句'); } });
  $('#vReview').onclick = (e) => { blurSoon(e); startReview(); };
  $('#vMode').value = mode(); $('#vMax').value = String(dayMax()); $('#vSpeak').checked = store.peek('vSpeak', true);
  $('#vMode').onchange = (e) => store.set('vMode', e.target.value);
  $('#vMax').onchange = (e) => { store.set('vMax', +e.target.value); App.emit('vocabChange'); };
  $('#vSpeak').onchange = (e) => store.set('vSpeak', e.target.checked);
  $('#vAgain').onclick = (e) => { blurSoon(e); hear(); };
  sayButton($('#vSay'), () => curCard() || null);
  $('#vQuit').onclick = () => endReview();
  $('#vShow').onclick = (e) => { blurSoon(e); showBack(review?.listen); };   // 聽了不知道是什麼意思：跟選錯一樣
  $$('#vGrade [data-grade]').forEach(b => b.onclick = (e) => { blurSoon(e); grade(+b.dataset.grade); });
  $('#vPlay').onclick = async (e) => {
    blurSoon(e);
    if (!review) return;
    const c = store.peek('vocab', {})[review.cur]; if (!c || !c.vid) return;
    if (c.vid !== song.id) {
      const s = store.peek('library', {})[c.vid];
      if (!s) { showToast(`要先載入這首歌${c.title ? `（${c.title}）` : ''}才能聽例句。`); return; }
      await saveIfDirty();
      loadVideo(c.vid); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0);
      setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
      $('#library').value = c.vid;   // 歌曲清單也要跟著換，不然「刪除」會刪到上一首
      playWhenReady = { id: c.vid, t: c.t, end: c.end || c.t + 8, until: performance.now() + 20000 };   // 太久才好就不要突然出聲
      playLabel('影片載入中…');
      return;
    }
    playRange(c.t, c.end || c.t + 8);
  };
  document.addEventListener('keydown', (e) => {
    if (!review || !$('#vocab').classList.contains('active')) return;
    if (keyTaken(e)) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!review.back) showBack(review.listen); else grade(review.wrong ? 1 : 3); }
    else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); if (review.back) grade(+e.key); else if (review.listen) pickMeaning(+e.key - 1); else showBack(); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); if (!review.listen || review.back) speakOrTell(curCard()); else hear(); }
    else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); if (!$('#vPlay').hidden) $('#vPlay').click(); }
  });
}
