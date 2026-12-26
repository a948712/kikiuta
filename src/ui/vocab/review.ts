import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $, $$, setIcon, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { saveIfDirty } from '../library/library.ts';
import { setOffset } from '../lyrics/offset.ts';
import { setLines } from '../lyrics/view.ts';
import { setInfo } from '../player/info.ts';
import { playRange } from '../player/repeat.ts';
import { loadVideo } from '../player/youtube.ts';
import { logDay } from '../stats/record.ts';
import { cardKey, dueCards, dueLoad, ivlText, locateWord, putCard, schedule } from './cards.ts';

export let review = null;    // { queue:[word], cur, back }
export function endReview(msg = '') {
  review = null; $('#vCard').hidden = true; $('#vList').hidden = false;
  App.emit('vocabChange');
  if (msg) $('#vDue').textContent = msg;
}
function nextCard() {
  if (!review) return;
  const voc = store.peek('vocab', {});
  while (review.queue.length && !voc[review.queue[0]]) review.queue.shift();
  if (!review.queue.length) return endReview(`複習完了！這次複習 ${review.done} 張。`);
  const c = voc[review.queue[0]];
  review.cur = cardKey(c); review.back = false;
  $('#vLeft').textContent = `還有 ${review.queue.length} 張`;
  $('#vWord').textContent = c.w;
  const ln = $('#vLine'); ln.innerHTML = '';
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
  for (let g = 1; g <= 4; g++) $('#vI' + g).textContent = ivlText(schedule(c, g, load));
  $('#vBack').hidden = true; $('#vGrade').hidden = true; $('#vShow').hidden = false;
  $('#vPlay').hidden = !(c.line && c.vid && c.t !== null && c.t !== undefined);
}
export function showBack() {
  if (!review || review.back) return;
  review.back = true;
  $('#vBack').hidden = false; $('#vGrade').hidden = false; $('#vShow').hidden = true;
}
export function grade(g) {
  if (!review || !review.back) return;
  const c = store.peek('vocab', {})[review.cur];
  review.queue.shift();
  if (c) {
    putCard(c, schedule(c, g));
    if (g === 1) review.queue.push(cardKey(c));      // 忘記的這一輪最後再考一次
    logDay('reviews');
  }
  review.done++;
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
  $('#vReview').onclick = (e) => {
    blurSoon(e);
    const q = dueCards().map(cardKey);
    if (!q.length) return;
    review = { queue: q, done: 0 };
    $('#vCard').hidden = false; $('#vList').hidden = true;
    nextCard();
  };
  $('#vQuit').onclick = () => endReview();
  $('#vShow').onclick = (e) => { blurSoon(e); showBack(); };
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
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!review.back) showBack(); else grade(3); }
    else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); if (!review.back) showBack(); else grade(+e.key); }
    else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); $('#vPlay').click(); }
  });
}
