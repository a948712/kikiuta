// 歌曲難度
// 依 JLPT 等級：表裡有等級的詞，涵蓋 90% 要到哪一級（N5 最簡單）；另外算生字（不會）數和已懂比例
import type { SongLevel } from '../base/saved.ts';
import * as LRC from '../../core/lrc.ts';
import { baseOf, countable } from '../../core/words.ts';
import { JLPT } from '../vocab/jlpt-data.ts';
import { App } from '../base/bus.ts';
import { confirmAsk } from '../base/dialog.ts';
import { $, panelOpen } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { showTab } from '../shell/tabs.ts';
import { tkReady, tokenizeAsync, tokenizeMany } from '../lyrics/tokenizer.ts';
import { famData, jlptOf, needJlpt, refreshFam, statusOf, tokStatus } from '../vocab/familiarity.ts';

const LV_COVER = 0.9;
function analyzeTokens(tokLines) { return levelOf(wordsIn(tokLines)); }
// 一首歌裡要算的詞：原形 → 等級（跟熟悉度無關，歌詞沒變就不用重算）
export function wordsIn(tokLines): Map<string, number> {
  const seen = new Map();
  for (const toks of tokLines) {
    for (const t of toks || []) {
      if (!countable(t)) continue;
      const b = baseOf(t);
      if (!seen.has(b)) seen.set(b, jlptOf(t));
    }
  }
  return seen;
}
function levelOf(words) {
  const all = [...words].map(([b, jl]) => ({ jl, st: statusOf(b, jl).st }));
  const total = all.length;
  const unk = all.filter(x => x.st === 'unknown').length, learning = all.filter(x => x.st === 'learning').length;
  const listed = all.filter(x => x.jl).map(x => x.jl);
  let lv = 0;
  if (listed.length >= 5) {
    for (let L = 5; L >= 1; L--) { if (listed.filter(n => n >= L).length / listed.length >= LV_COVER) { lv = L; break; } }
  }
  return { total, unk, learning, known: total - unk - learning, lv, at: Date.now() };
}
async function analyzeLines(ls) {
  const texts = [...new Set(ls.map(l => l.text).filter(Boolean))];
  const m = await tokenizeMany(texts);
  return m && analyzeTokens(texts.map(t => m.get(t)));
}
const lvName = (r) => (r.lv ? `N${r.lv}` : '—');
const pct = (r) => (r.total ? Math.round(r.known / r.total * 100) : 0);
function paintSongLevel(r) {
  const el = $('#songLevel'); el.classList.remove('wait');
  if (!r || !r.total) { el.hidden = true; return; }
  el.hidden = false; el.innerHTML = '';
  const b = document.createElement('b'); b.className = 'lvbadge' + (r.lv ? ' jlbadge jl' + r.lv : '');
  b.textContent = r.lv ? `難度約 N${r.lv}` : '難度：等級資料不足';
  b.title = `有等級的詞，九成在 ${lvName(r)} 以下（N5 最簡單）`;
  const t = document.createElement('span');
  t.textContent = `生字 ${r.unk} 個・學習中 ${r.learning} 個・已懂 ${pct(r)}%`; t.title = `共 ${r.total} 個詞`;
  el.append(b, ' ', t);
  // 字要短：這一列折成兩行，下面的歌詞就會往下跳
  for (const [tab, text, title] of [['prep', '預習', '預習生字：先學這首歌不會的字，再開始聽'], ['rec', '錄音', '錄音跟唱：錄自己唱的，跟原唱比較']] as const) {
    if (tab === 'prep' && !r.unk) continue;
    const go = document.createElement('button'); go.className = 'link'; go.textContent = text; go.title = title;
    go.onclick = () => showTab(tab);
    el.append(' ', go);
  }
  if (r.unk) {
    const btn = document.createElement('button'); btn.className = 'link'; btn.textContent = '其他字都標為已會';
    btn.title = '「不會」的字全部標成已會，學習中的不變';
    btn.onclick = markRestKnown;
    el.append(' ', btn);
  }
}
// 難度要等字典，晚一點才算好：先留好一行的位置，不然歌詞會突然往下移，點到別的字
function holdSongLevel() {
  paintSongLevel(null);
  if (!song.id || !song.lines.length) return;
  const el = $('#songLevel'), b = document.createElement('button'); b.className = 'link'; b.textContent = '難度';
  el.replaceChildren(b); el.classList.add('wait'); el.hidden = false;
}
let levelTimer = 0, levelFor = '';
function songLevelSoon() {
  clearTimeout(levelTimer);
  levelTimer = setTimeout(updateSongLevel, 300);
}
async function updateSongLevel() {
  const vid = song.id, src = song.lines;
  if (!vid || !src.length) { paintSongLevel(null); return; }
  if (!tkReady) { levelTimer = setTimeout(updateSongLevel, 1500); return; }
  if (!JLPT) needJlpt();
  const r = await analyzeLines(src);
  if (vid !== song.id || src !== song.lines) return;   // 算到一半換歌了
  paintSongLevel(r);
  if (r && r.total) saveLevel(vid, r);
  levelFor = vid;
}
// 存起來給「學習 → 歌單」顯示：'songLevel' = { 影片ID: { lv, unk, learning, known, total, at } }
function saveLevel(vid, r) {
  const m = store.get('songLevel', {});
  const old = m[vid];
  if (old && old.lv === r.lv && old.unk === r.unk && old.total === r.total && old.learning === r.learning) return;
  m[vid] = r; store.set('songLevel', m);
}
async function markRestKnown() {
  const src = song.lines;
  const texts = [...new Set(src.map(l => l.text).filter(Boolean))];
  const words = new Set<string>();
  for (const t of texts) {
    const toks = await tokenizeAsync(t);
    for (const k of toks || []) if (countable(k) && tokStatus(k) === 'unknown') words.add(baseOf(k));
  }
  if (!words.size) return;
  const sample = [...words].slice(0, 12).join('、');
  if (!await confirmAsk(`把這首歌裡 ${words.size} 個「不會」的字標成已會？\n${sample}${words.size > 12 ? '…' : ''}\n\n（之後可以在字典視窗改回來）`, '標為已會')) return;
  const m = store.get('wordStatus', {});
  for (const w of words) m[w] = 'known';
  store.set('wordStatus', m);
  refreshFam();
}
// 歌單裡每首歌的難度：沒算過、或熟悉度改過之後，在背景重算已存歌曲
export function songLevelText(id) {
  const r = store.peek('songLevel', {})[id];
  return r && r.total ? `${r.lv ? '難度 N' + r.lv : '難度 —'}・生字 ${r.unk}` : '';
}
let plBusy = false, plMore = false;   // plMore：算到一半又有人叫，算完再看一次
const libWords = new Map();   // 影片 ID → { lrc, jl, words }：歌曲清單裡每首歌的詞，熟悉度變了只要重新對一次
// 簡單的字串雜湊（FNV-1a）：用來判斷歌詞、熟悉度有沒有變，沒變就不用重新斷詞
function strHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
// 熟悉度的「版本」：自己標的狀態、單字本算出的狀態、自動判斷的等級設定、等級資料載好沒
function famSig() {
  const d = famData();
  if (!d.sig) d.sig = strHash(JSON.stringify([d.marks, [...d.vocab].sort(), d.auto, d.jl]));
  return d.sig;
}
async function levelLibrary() {
  if (!tkReady) return;
  if (plBusy) { plMore = true; return; }
  plBusy = true; plMore = false;
  try {
    const lib = store.peek('library', {}), m = store.peek('songLevel', {});
    const upd: Record<string, SongLevel> = {};
    let changed = false, t0 = performance.now();
    const breathe = async () => { if (performance.now() - t0 > 8) { await new Promise(res => setTimeout(res, 0)); t0 = performance.now(); } };   // 讓畫面有機會更新
    // 歌詞和熟悉度都沒變的不用重算
    const todo = Object.entries(lib).filter(([id, s]) => s && s.lrc && !(m[id] && m[id].sig === strHash(s.lrc) + ':' + famSig()));
    const known = ([id, s]) => { const w = libWords.get(id); return w && w.lrc === s.lrc && w.jl === !!JLPT; };
    const need = todo.filter(x => !known(x));
    // 還沒斷過詞的歌：一次送 10 首
    for (let i = 0; i < need.length; i += 10) {
      const songs = [];
      for (const [id, s] of need.slice(i, i + 10)) {
        try { songs.push({ id, lrc: s.lrc, texts: [...new Set(LRC.parse(s.lrc).map(l => l.text).filter(Boolean))] }); } catch { /* 讀不懂的歌詞：跳過 */ }
      }
      const got = await tokenizeMany(songs.flatMap(x => x.texts)), jl = !!JLPT;
      if (!got) break;
      for (const x of songs) { libWords.set(x.id, { lrc: x.lrc, jl, words: wordsIn(x.texts.map(t => got.get(t))) }); await breathe(); }
    }
    for (const x of todo) {
      const [id, s] = x, o = m[id];
      if (!known(x)) continue;
      const r: SongLevel = levelOf(libWords.get(id).words);
      await breathe();
      if (!r.total) continue;
      r.sig = strHash(s.lrc) + ':' + famSig();
      if (!o || o.lv !== r.lv || o.unk !== r.unk || o.total !== r.total || o.learning !== r.learning) changed = true;
      upd[id] = r;
    }
    // 寫入前重新讀一次：算的這段時間裡目前這首歌可能已經存了新的難度，只合併這次算過的
    const cur = store.get('songLevel', {}), lib2 = store.peek('library', {});
    let dirty = false;
    for (const [id, r] of Object.entries(upd)) if (lib2[id]) { cur[id] = r; dirty = true; }
    for (const id of Object.keys(cur)) if (!lib2[id]) { delete cur[id]; dirty = changed = true; }
    if (dirty) store.set('songLevel', cur);
    if (changed) App.emit('levelsChange');
  } finally { plBusy = false; }
  if (plMore) levelLibrary();
}
// 打開歌單時字典或等級資料還沒載好（劇院一開程式就在歌單頁）：載好之後再算一次
const levelAgain = () => { if (panelOpen('plist')) setTimeout(levelLibrary, 50); };

export function initDifficulty() {
  App.on('linesChange', () => { holdSongLevel(); songLevelSoon(); });
  App.on('videoChange', () => { holdSongLevel(); songLevelSoon(); });
  App.on('tabChange', (n) => { if (n === 'view' && levelFor !== song.id) songLevelSoon(); });
  App.on('tabChange', (n) => { if (n === 'plist') { if (!JLPT) needJlpt(); setTimeout(levelLibrary, 50); } });
  App.on('tokenizerReady', levelAgain);
  App.on('wordStatus', songLevelSoon);
  App.on('jlptReady', levelAgain);
}
