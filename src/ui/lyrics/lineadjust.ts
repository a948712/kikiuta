// 逐行調整歌詞時間
// 跟「點行對時」（整首一起移）不同，這裡只改某一行（或這行以後）的時間。
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { askDialog } from '../base/dialog.ts';
import { $, setIcon, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { markDirty, song } from '../song.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { paintStamp, redrawCurrent } from './view.ts';
import { now } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';

let laOn = false;
const laHist = [];
function addLineAdj() {
  const items = $('#lyrics').children;
  for (let i = 0; i < items.length && i < song.lines.length; i++) {
    if (song.lines[i].time === null || items[i].querySelector('.ladj')) continue;
    const box = document.createElement('span'); box.className = 'ladj';
    for (const [txt, act, tip] of [['−0.1', -0.1, '這行早 0.1 秒'], ['+0.1', 0.1, '這行晚 0.1 秒'], ['', 'now', '這行開始唱時按']] as const) {
      const b = document.createElement('button'); if (txt) b.textContent = txt; else setIcon(b, 'timer');
      b.title = tip; b.setAttribute('aria-label', tip);
      b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); b.blur(); adjLine(i, act); };
      box.appendChild(b);
    }
    items[i].insertBefore(box, items[i].firstChild);
  }
}
function applyTimes(times) {
  const old = song.lines.map(l => ({ time: l.time, text: l.text }));
  times.forEach((t, i) => { if (song.lines[i]) song.lines[i].time = t; });
  remapDictKeys(old, song.lines);   // 聽寫成績是用「時間|歌詞」記的，時間改了要一起搬過去，成績才不會不見
  const items = $('#lyrics').children;
  song.lines.forEach((l, i) => {
    const t = items[i] && items[i].querySelector('.t');
    if (t && l.time !== null) paintStamp(t, l.time);
  });
  $('#lrcText').value = LRC.stringify(song.lines);
  redrawCurrent();
  laMark(true);
  markDirty();
}
function adjLine(i, act) {
  const l = song.lines[i];
  if (!l || l.time === null) return;
  let t = act === 'now' ? now() - song.offset : l.time + act;
  const after = $('#laAfter').checked;
  if (!after) {   // 只動這一行：不能跑到前一行之前、後一行之後
    const prev = song.lines.slice(0, i).reverse().find(x => x.time !== null);
    const next = song.lines.slice(i + 1).find(x => x.time !== null);
    // 本來就跟前後行靠得很近（或同時）：最多留在原本的位置，不要往反方向跑
    if (prev) t = Math.max(Math.min(prev.time + 0.05, l.time), t);
    if (next) t = Math.min(Math.max(next.time - 0.05, l.time), t);
  } else {
    const prev = song.lines.slice(0, i).reverse().find(x => x.time !== null);
    if (prev) t = Math.max(Math.min(prev.time + 0.05, l.time), t);
  }
  t = Math.max(0, Math.round(t * 100) / 100);
  const d = t - l.time;
  if (Math.abs(d) < 0.005) return;
  laHist.push(song.lines.map(x => x.time));
  if (laHist.length > 100) laHist.shift();
  applyTimes(song.lines.map((x, k) => (x.time === null ? null : k === i || (after && k > i) ? Math.max(0, Math.round((x.time + d) * 100) / 100) : x.time)));
  const items = $('#lyrics').children;
  if (items[i]) { items[i].classList.remove('ladj-flash'); void items[i].offsetWidth; items[i].classList.add('ladj-flash'); }
  if (act === 'now') showToast(`這行改到 ${LRC.fmt(t).slice(1, -1)}${after ? '，後面各行一起移動' : ''}`);
}
let laDirty = false;
function laMark(d) {
  laDirty = d;
  $('#laSave').textContent = d ? '儲存（有未儲存的修改）' : '儲存';
}
function setLineAdj(on) {
  laOn = on;
  document.body.classList.toggle('line-adj', on);
  $('#lineAdj').classList.toggle('on', on);
  $('#lineAdjBar').hidden = !on;
  if (on) {
    if (!song.lines.length || song.lines[0].time === null) { setLineAdj(false); showToast('先載入有時間軸的歌詞。'); return; }
    addLineAdj();
    if (!$('#view').classList.contains('active')) showTab('view');
  }
}

export function initLineAdjust() {
  // app.js 每次換歌詞（setLines）後發出；換過的歌詞（套用 AI 對時、選別筆）不能用之前的時間復原
  App.on('linesChange', () => { laHist.length = 0; addLineAdj(); });
  addLineAdj();
  $('#lineAdj').onclick = (e) => { e.target.blur(); setLineAdj(!laOn); };
  $('#laDone').onclick = async () => {
    if (laDirty && song.id && store.peek('library', {})[song.id] && (await askDialog('要把調好的時間存進歌曲清單嗎？', ['儲存', '先不要'])) === 0) $('#saveBtn').click();
    laMark(false); setLineAdj(false);
  };
  $('#laSave').onclick = (e) => { e.target.blur(); $('#saveBtn').click(); if (song.id && store.peek('library', {})[song.id] && !laDirty) showToast('已儲存。'); };
  $('#laUndo').onclick = (e) => { e.target.blur(); const t = laHist.pop(); if (t && t.length === song.lines.length) applyTimes(t); else showToast('沒有可以復原的調整。'); };
  App.on('videoChange', () => { laHist.length = 0; laMark(false); if (laOn) setLineAdj(false); });
  // 從最上面的「儲存」存檔也算存了，離開時不要再問
  App.on('save', (id) => { if (id === song.id) laMark(false); });
}
