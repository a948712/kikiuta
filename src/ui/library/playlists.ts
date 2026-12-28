// 歌單與學習進度
// 'playlists' = { lists: { 名稱: [影片ID] }, cur: 名稱、'*'（全部已儲存的歌曲）或 '**'（最近聽過，沒儲存的也有）、'***'（範例歌）、'****'（推薦給你） }
// 'progress'  = { 影片ID: 'new' | 'learning' | 'done' }（自己標的；沒標就依聽寫紀錄自動判斷）
// 'plMeta'    = { 影片ID: { title, artist } }：從 YouTube Music／YouTube 播放清單匯入、還沒存歌詞的歌的名字
import type { Progress } from '../base/saved.ts';
import type { EndAnswer } from '../player/youtube.ts';
import { SAMPLES } from '../../core/samples.ts';
import { App } from '../base/bus.ts';
import { askDialog } from '../base/dialog.ts';
import { $, panelOpen, pressable, setIcon, showToast } from '../base/dom.ts';
import { fillList } from '../base/longlist.ts';
import { store } from '../base/store.ts';
import { hasLyrics, song } from '../song.ts';
import { songLevelText } from './difficulty.ts';
import { libIds, libName, openSaved, saveIfDirty } from './library.ts';
import { pickVideo } from './pick.ts';
import { newWords, poolSong, recommended } from './recommend.ts';
import { info } from '../player/info.ts';
import { looping } from '../player/repeat.ts';
import { mode, onEnd, pageState, player, playerReady, seek } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';
import { flushStats, stats } from '../stats/record.ts';
import { dictTotals } from '../stats/totals.ts';

const PROGRESS_NAME = { new: '新歌', learning: '練習中', done: '學過' };
let plIds = [];   // 清單上現在的歌，照順序
const plData = () => {
  const { lists = {}, cur = nothingYet() ? SAMPLE : '*' } = store.get('playlists', {});
  return { lists, cur: !isReal(cur) || lists[cur] ? cur : '*' };
};
const RECENT = '**', SAMPLE = '***', RECOMMEND = '****', isReal = (cur: string) => !['*', RECENT, SAMPLE, RECOMMEND].includes(cur);
const sampleOf = new Map(SAMPLES.map((s) => [s.id, s]));
/** 最近聽過的歌，新的在前面（聽不到 10 秒的不算） */
function recentIds() {
  return Object.entries(stats.songs).filter(([, s]) => s.last && s.listen >= 10).sort((a, b) => b[1].last - a[1].last).slice(0, 30).map(([id]) => id);
}
/** 第一次用，什麼歌都還沒有：先打開範例歌 */
const nothingYet = () => SAMPLES.length > 0 && !Object.keys(store.peek('library', {})).length && !recentIds().length;
const idsOf = (d, lib) => (d.cur === '*' ? libIds(lib) : d.cur === RECENT ? recentIds() : d.cur === RECOMMEND ? recommended().map((p) => p.id) : d.cur === SAMPLE ? SAMPLES.map((s) => s.id) : d.lists[d.cur]);
function progressOf(id) {
  const p = store.peek('progress', {})[id];
  if (p) return p;
  const d = store.peek(`dict:${id}`, null);
  return d && Object.keys(d).length ? 'learning' : 'new';
}
export const progressName = (id) => PROGRESS_NAME[progressOf(id)];
function songScore(id, dt) {
  const r = dt[id];
  const n = r ? r.ok + r.retry + r.shown : 0;
  const total = (stats.songs[id] || {}).lines || 0;
  return { n: total ? Math.min(n, total) : n, total, rate: n ? Math.round(r.ok / n * 100) : null };
}
const metaName = (m) => (m ? `${m.title}${m.artist ? ' / ' + m.artist : ''}` : '');
// 播得了的歌：存過歌詞的，從播放清單匯入的，或最近聽過的（後兩種播到時會自動找歌詞）
const plCanPlay = (id, lib, meta) => !!(lib[id] || meta[id] || stats.songs[id] || sampleOf.has(id) || poolSong(id));
// 把播放清單（find/search.ts 的 showPlaylist）整個建成一個歌單；同名的歌單就把沒有的歌加到後面
export function plImport(title, items) {
  items = (items || []).filter(v => v && /^[\w-]{11}$/.test(v.id));
  if (!items.length) { showToast('這個播放清單沒有歌。'); return; }
  const d = plData();
  const name = String(title || '').trim().slice(0, 30) || 'YouTube Music 歌單';
  const list = d.lists[name] = d.lists[name] || [];
  const meta = store.get('plMeta', {});
  let added = 0;
  for (const v of items) {
    if (!meta[v.id]) meta[v.id] = { title: v.title || v.id, artist: v.artist || v.channel || '' };
    if (!list.includes(v.id)) { list.push(v.id); added++; }
  }
  store.set('plMeta', meta);
  d.cur = name;
  plSave(d);
  showTab('plist');
  showToast(added ? `已把 ${added} 首加入歌單「${name}」。播放時會自動找歌詞。` : `「${name}」裡已經有這些歌了。`);
}
// 版面「劇院」的封面：影片縮圖（其他版面不顯示，圖片也不會下載）
function songCover(id, onclick) {
  const box = document.createElement('div'); box.className = 'plcover'; box.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  img.onerror = () => img.remove();
  box.append(img); box.onclick = onclick || null;
  return box;
}
export function renderPlist() {
  flushStats();
  const d = plData(), lib = store.peek('library', {}), meta = store.get('plMeta', {});
  const sel = $('#plSel'); sel.innerHTML = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  add('*', `（全部已儲存的歌曲 ${Object.keys(lib).length} 首）`);
  add(RECENT, '（最近聽過）');
  add(RECOMMEND, '（推薦給你）');
  if (SAMPLES.length) add(SAMPLE, '（範例歌 N5～N1）');
  for (const [name, ids] of Object.entries(d.lists)) add(name, `${name}（${ids.length} 首）`);
  sel.value = d.cur;
  const real = isReal(d.cur);
  $('#plRename').disabled = !real; $('#plDel').disabled = !real;
  const ids = plIds = idsOf(d, lib);
  const recOf = new Map(d.cur === RECOMMEND ? recommended().map((p) => [p.id, p]) : []);
  const dt = dictTotals();
  const ol = $('#plList');
  const cnt = { new: 0, learning: 0, done: 0 }; let ok = 0, all = 0;
  fillList(ol, ids.map((id) => {
    const s = lib[id], pg = progressOf(id), sc = songScore(id, dt);
    cnt[pg]++;
    const r = dt[id]; if (r) { ok += r.ok; all += r.ok + r.retry + r.shown; }
    const ex = sampleOf.get(id) || poolSong(id), rec = recOf.get(id), m = !s && (ex || meta[id] || (stats.songs[id] && { title: stats.songs[id].title || id, artist: '' })), listen = (stats.songs[id] || {}).listen || 0;
    const name = s ? libName(s, id) : ex ? metaName(ex) : m ? `${metaName(m)}（還沒存歌詞）` : `${id}（已從歌曲清單刪除）`;
    const text = [
      sc.n ? `聽寫 ${sc.n}${sc.total ? '/' + sc.total : ''} 行・一次對 ${sc.rate}%` : '還沒聽寫',
      listen ? `聽了 ${listen >= 3600 ? (listen / 3600).toFixed(1) + ' 小時' : Math.round(listen / 60) + ' 分'}` : '',
      rec ? `${newWords(rec)}・已懂 ${Math.round(rec.known / rec.total * 100)}%` : songLevelText(id) || (sampleOf.has(id) ? `適合 N${sampleOf.get(id)!.lv}` : ''),
    ].filter(Boolean).join('　');
    const p = sc.n && sc.total ? Math.min(100, sc.n / sc.total * 100) + '%' : '', kind = s ? 1 : m ? 2 : 0;
    return { key: id, sig: [real, pg, kind, name, text, p].join('\0'), make: () => plRow({ id, pg, kind, name, text, p, real }),
      update: (li) => li.classList.toggle('playing', id === song.id) };
  }));
  $('#plSum').textContent = ids.length
    ? `共 ${ids.length} 首：學過 ${cnt.done}、練習中 ${cnt.learning}、新歌 ${cnt.new}${all ? `；聽寫一次答對率 ${Math.round(ok / all * 100)}%` : ''}`
    : '';
  $('#plEmpty').textContent = ids.length ? '' : real
    ? '這個歌單還沒有歌。播一首歌，按「加入目前這首」。'
    : d.cur === RECOMMEND ? '正在挑適合你的歌…'
    : d.cur === RECENT ? '還沒有聽過的歌。播一首歌，就會出現在這裡。'
    : '還沒有儲存的歌。開始練習的歌會自動存進來，也可以按「儲存」。';
  $('#plAuto').checked = store.get('plAuto', true);
  $('#plShuffle').checked = store.get('plShuffle', false);
  $('#plStop').hidden = !plPlaying;
}
// 歌單的一列。kind：1 存過歌詞、2 匯入還沒存、0 已經刪除
function plRow({ id, pg, kind, name: title, text, p, real }) {
  const li = document.createElement('li'); li.dataset.pg = pg;
  const at = () => [...li.parentNode.children].indexOf(li);   // 現在是第幾首（移動、刪除別首之後會變）
  if (!kind) li.classList.add('gone');
  const name = document.createElement('a'); name.className = 'plname';
  name.textContent = title;
  name.title = kind === 1 ? '播放這首（從這首開始連續播）' : kind ? '播放這首（會自動找歌詞）' : '';
  if (kind) { name.onclick = () => plStart(plIds, at()); pressable(name, `播放 ${title}`); }
  const st = document.createElement('select'); st.className = 'pg pg-' + pg; st.title = '學習進度'; st.setAttribute('aria-label', `學習進度：${title}`);
  for (const [v, t] of Object.entries(PROGRESS_NAME)) { const o = document.createElement('option'); o.value = v; o.textContent = t; st.appendChild(o); }
  st.value = pg;
  st.onchange = () => { const m = store.get('progress', {}); m[id] = st.value as Progress; store.set('progress', m); renderPlist(); };
  const info2 = document.createElement('span'); info2.className = 'plinfo muted'; info2.textContent = text;
  const bar = document.createElement('i'); bar.className = 'plbar';
  if (p) bar.style.setProperty('--p', p);
  li.append(songCover(id, name.onclick), name, st);
  if (real) {
    const tools = document.createElement('span'); tools.className = 'pltools';
    for (const [t, f, tip] of [['up', -1, '往上移'], ['down', 1, '往下移'], ['x', 0, '從這個歌單拿掉']] as const) {
      const b = document.createElement('button'); setIcon(b, t); b.title = tip;
      if (!f) b.className = 'danger'; b.setAttribute('aria-label', tip);
      b.onclick = () => plMove(at(), f);
      tools.appendChild(b);
    }
    li.appendChild(tools);
  }
  li.append(info2, bar);
  return li;
}
function plSave(d) { store.set('playlists', d); renderPlist(); }
let plNameFor = null;   // 'new' 或 'rename'
function plAsk(kind) {
  plNameFor = kind;
  $('#plNameBox').hidden = false;
  $('#plName').value = kind === 'rename' ? plData().cur : '';
  $('#plName').focus(); $('#plName').select();
}
function plMove(k, f) {
  const d = plData(); const list = d.lists[d.cur]; if (!list) return;
  if (f === 0) list.splice(k, 1);
  else { const j = k + f; if (j < 0 || j >= list.length) return; [list[k], list[j]] = [list[j], list[k]]; }
  plSave(d);
}
// 連續播放
let plPlaying = null;   // { order:[影片ID], idx }
let plAsking = false;   // 換歌前正在問要不要存檔：這時候還沒換到下一首，不能當成「使用者自己換了別首」
async function plPlayIdx() {
  plAsking = true;
  try { await saveIfDirty(); } finally { plAsking = false; }
  if (!plPlaying) return;   // 等存檔對話框時已經停止連續播放
  const id = plPlaying.order[plPlaying.idx];
  const tab = App.currentTab;
  if (store.peek('library', {})[id]) openSaved(id);   // openSaved 會切到歌詞頁
  else await pickVideo(id);      // 匯入、還沒存歌詞的歌：載入後會自動找歌詞
  if (tab && tab !== 'view') showTab(tab);   // 留在原本看的分頁（在歌詞頁就不要被切走）
  playWhenReady(id);
  renderPlist();
}
// 載入後自動開始播：內嵌播放器等它回報「已載入」（狀態 5）才按播放，不用固定等幾秒；
// 網頁模式等影片長度出來（代表影片載好了），還是暫停就從頭播
let plWait = null;
function playWhenReady(id) {
  if (plWait) plWait.cancel();
  let done = false;
  const t0 = performance.now();
  const onState = (st) => tryPlay(st);
  // 只清自己的：換到下一首之後 plWait 已經是新的那首的
  const finish = () => { done = true; clearTimeout(timer); clearInterval(poll); if (plWait === me) plWait = null; App.off('playerState', onState); };
  const timer = setTimeout(finish, 30000);   // 30 秒還沒好就放棄（網路太慢或影片不能播）
  const tryPlay = (st?: number) => {
    if (done || song.id !== id) return finish();
    if (mode === 'embed') {
      if (!playerReady || !player.getPlayerState) return;
      // 剛換影片時播放器回報的還是上一部的狀態：先等播放器事件，1.5 秒都沒事件才改用輪詢
      if (st === undefined && performance.now() - t0 < 1500) return;
      const cur = st ?? player.getPlayerState();
      if (cur === 1) return finish();
      if (cur === 5) player.playVideo();   // 已載入（cued）才按；使用者自己按暫停（2）不要硬播
    } else if (mode === 'page') {
      if (!(pageState && Number.isFinite(pageState.d) && pageState.d > 0)) return;
      finish();
      if (pageState.paused) seek(0);
    }
  };
  App.on('playerState', onState);
  // 網頁模式沒有播放器事件：每 0.5 秒檢查一次，最多 30 秒
  const poll = setInterval(() => tryPlay(), 500), me = plWait = { cancel: finish };
  tryPlay();
}
function plStart(ids, from = 0) {
  const lib = store.peek('library', {}), meta = store.get('plMeta', {});
  let order = ids.filter(id => plCanPlay(id, lib, meta));
  if (!order.length) { showToast('這個歌單沒有可以播的歌。'); return; }
  let idx = Math.max(0, order.indexOf(ids[from]));
  if ($('#plShuffle').checked) {
    const first = order[idx];
    const rest = order.filter(x => x !== first);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    order = [first, ...rest]; idx = 0;
  }
  plPlaying = { order, idx };
  if (looping()) showToast('單首重播開著，關掉「重複」的「整首」才會播下一首。');
  plPlayIdx();
}
let plEndAt = 0;
let plSkipped = 0;   // 連續跳過幾首
// 影片不能播（已刪除、不公開、不能嵌入…）：正在播歌單就跳下一首；打拍對時中不要跳
function skipBroken({ id, why }) {
  if (!plPlaying || plAsking || song.tapping || !store.get('plAuto', true) || plPlaying.order[plPlaying.idx] !== id) return;
  const saved = store.peek('library', {})[id], meta = store.get('plMeta', {})[id];
  const name = (saved && libName(saved, id)) || (meta && meta.title) || info.title || id;
  plSkipped++;
  if (plPlaying.idx + 1 >= plPlaying.order.length) {
    plPlaying = null; if (plWait) plWait.cancel();
    showToast(`「${name}」不能播放（${why}），後面沒有歌了，歌單播完了。`);
    renderPlist();
    return;
  }
  plPlaying.idx++;
  showToast(`「${name}」不能播放（${why}），自動跳到下一首${plSkipped > 1 ? `（已連續跳過 ${plSkipped} 首）` : ''}。`);
  plPlayIdx();
}
// 一首播完：換下一首
function playNext(): EndAnswer {
  if (!plPlaying || !store.get('plAuto', true)) return undefined;
  if (plAsking) return 'playing';
  if (performance.now() - plEndAt < 3000) return 'playing';   // 同一次播完只處理一次
  if (plPlaying.order[plPlaying.idx] !== song.id) { plPlaying = null; return undefined; }   // 中途自己換了別首
  plEndAt = performance.now();
  plPlaying.idx++;
  if (plPlaying.idx >= plPlaying.order.length) { plPlaying = null; showToast('歌單播完了。'); renderPlist(); return undefined; }
  plPlayIdx();
  return 'playing';
}

export function initPlaylists() {
  onEnd(playNext);
  App.on('videoError', skipBroken);
  App.on('levelsChange', () => { if (panelOpen('plist')) renderPlist(); });
  App.on('recommendReady', () => { if (panelOpen('plist')) renderPlist(); });
  // 刪掉歌曲時選「全部刪除」才一起清掉它的學習進度標記（只刪歌曲的話保留，加回來還在）
  App.on('deleteSong', ({ id, all }) => {
    if (!all) return;
    const p = store.get('progress', {});
    if (p[id]) { delete p[id]; store.set('progress', p); }
    const best = store.get('dictBest', {}), ks = Object.keys(best).filter(k => k.startsWith(id + '|'));   // 聽寫最高分也是聽寫成績
    if (ks.length) { for (const k of ks) delete best[k]; store.set('dictBest', best); }
  });
  App.on('tabChange', (n) => { if (n === 'plist') renderPlist(); });
  $('#plSel').onchange = (e) => {
    if (plNameFor === 'rename') $('#plNameBox').hidden = true;   // 改名改到一半換歌單：不要改到別的歌單
    const d = plData(); d.cur = e.target.value; plSave(d);
  };
  $('#plNew').onclick = () => plAsk('new');
  $('#plRename').onclick = () => plAsk('rename');
  $('#plNameCancel').onclick = () => { $('#plNameBox').hidden = true; };
  $('#plName').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('#plNameOk').click(); if (e.key === 'Escape') $('#plNameCancel').click(); };
  $('#plNameOk').onclick = () => {
    const name = $('#plName').value.trim().slice(0, 30);
    if (!name || !isReal(name)) return;
    const d = plData();
    if (d.lists[name] && !(plNameFor === 'rename' && name === d.cur)) { askDialog('已經有同名的歌單了。', ['知道了']); return; }
    if (plNameFor === 'rename' && isReal(d.cur)) {
      const ids = d.lists[d.cur]; delete d.lists[d.cur]; d.lists[name] = ids;
    } else d.lists[name] = d.lists[name] || [];
    d.cur = name;
    $('#plNameBox').hidden = true;
    plSave(d);
  };
  $('#plDel').onclick = async () => {
    const d = plData(); if (!isReal(d.cur)) return;
    if ((await askDialog(`刪除歌單「${d.cur}」？（歌曲和學習紀錄會保留）`, ['刪除', '取消'])) !== 0) return;
    delete d.lists[d.cur]; d.cur = '*'; plSave(d);
  };
  $('#plAdd').onclick = (e) => {
    e.target.blur();
    if (!song.id) { showToast('先播一首歌。'); return; }
    if (!hasLyrics()) { showToast('這首還沒有歌詞，先套用歌詞再加入。'); return; }
    if (!store.peek('library', {})[song.id]) $('#saveBtn').click();     // 先存進歌曲清單（有歌詞，會馬上存）
    const d = plData();
    if (!isReal(d.cur)) {
      if (!Object.keys(d.lists).length) d.lists['我的歌單'] = [];
      d.cur = Object.keys(d.lists)[0];
    }
    const list = d.lists[d.cur];
    if (list.includes(song.id)) { showToast(`已經在「${d.cur}」裡了。`); renderPlist(); return; }
    list.push(song.id);
    showToast(`已加入「${d.cur}」。`);
    plSave(d);
  };
  // 還沒選歌的畫面：直接打開最近聽過的歌
  $('#hintRecent').hidden = !recentIds().length;
  $('#hintRecent').onclick = () => { store.set('playlists', { ...plData(), cur: RECENT }); showTab('plist'); };
  $('#plAuto').onchange = (e) => store.set('plAuto', e.target.checked);
  $('#plShuffle').onchange = (e) => store.set('plShuffle', e.target.checked);
  $('#plPlay').onclick = (e) => {
    e.target.blur();
    const d = plData(), lib = store.peek('library', {});
    const ids = idsOf(d, lib);
    plStart(ids || [], 0);
  };
  $('#plStop').onclick = () => { plPlaying = null; if (plWait) plWait.cancel(); renderPlist(); };
  App.on('playerState', (st) => { if (st === 1) plSkipped = 0; });
}
