// 還沒選歌的畫面：今天的目標、該複習的單字、依程度分的範例歌
import { SAMPLES } from '../../core/samples.ts';
import { App } from '../base/bus.ts';
import { $, el } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { showTab } from '../shell/tabs.ts';
import { todayCards } from '../vocab/cards.ts';
import { startReview } from '../vocab/review.ts';
import { setSongOnly } from '../vocab/songwords.ts';
import { pickVideo } from './pick.ts';
import { newWords, recommended } from './recommend.ts';

let level = 5;
function paintSamples() {
  const seg = $('#homeLevels');
  seg.replaceChildren(...[5, 4, 3, 2, 1].map((n) => {
    const b = el('button', n === level ? 'on' : '', 'N' + n);
    b.type = 'button'; b.setAttribute('aria-pressed', String(n === level));
    b.onclick = () => { level = n; paintSamples(); seg.querySelector('.on').focus({ preventScroll: true }); };
    return b;
  }));
  $('#homeSongs').replaceChildren(...SAMPLES.filter((s) => s.lv === level).map((s) => songRow(s)));
}
function songRow(s: { id: string; title: string; artist: string }, note = '') {
  const li = el('li'), b = el('button', 'homesong'), t = el('b', '', s.title), a = el('span', 'muted', s.artist);
  t.lang = a.lang = 'ja'; b.type = 'button'; b.append(t, a);
  if (note) b.append(el('span', 'muted recn', note));
  b.onclick = () => pickVideo(s.id);
  li.append(b);
  return li;
}
/** 推薦給你：有存過歌或單字才知道會什麼，第一次用的人先看範例歌 */
function paintRec() {
  const used = Object.keys(store.peek('library', {})).length || Object.keys(store.peek('vocab', {})).length || Object.keys(store.peek('wordStatus', {})).length;
  const list = used ? recommended().slice(0, 5) : [];
  $('#homeRec').hidden = !list.length;
  $('#homeRecSongs').replaceChildren(...list.map((p) => songRow(p, newWords(p))));
}
function paint() {
  const home = $('#home');
  home.hidden = !!song.id || song.lines.length > 0;
  if (home.hidden) return;
  paintRec();
  const { list } = todayCards();
  $('#homeDue').hidden = !list.length;
  $('#homeDueN').textContent = `有 ${list.length} 個單字該複習了`;
  const lib = Object.keys(store.peek('library', {})).length;
  $('#homeLead').textContent = lib ? '' : '點一首歌就會播放，歌詞、讀音會自動出現。點歌詞裡的漢字可以查意思。';
}

export function initHome() {
  paintSamples();
  $('#homeReview').onclick = () => { showTab('vocab'); setSongOnly(false); startReview(); };
  for (const ev of ['videoChange', 'linesChange', 'vocabChange', 'wordStatus', 'recommendReady'] as const) App.on(ev, paint);
  App.on('panelChange', (n) => { if (n === 'view') paint(); });
  paint();
}
