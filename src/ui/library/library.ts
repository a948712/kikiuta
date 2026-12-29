// 歌曲清單（存在本機）
// 畫面上顯示的歌名（歌名 / 歌手；沒有的話用影片標題），歌曲清單和歌單頁都照這個排序
import type { SongInfo } from '../player/info.ts';
import type { SavedSong } from '../base/saved.ts';
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { askDialog, confirmAsk, notify } from '../base/dialog.ts';
import { $, showToast } from '../base/dom.ts';
import { soon } from '../base/longlist.ts';
import { dataBroken, dataOk, flushData, store } from '../base/store.ts';
import { hasLyrics, song } from '../song.ts';
import { lyricsPending, waitForLyrics } from '../find/finder.ts';
import { setOffset } from '../lyrics/offset.ts';
import { setLines } from '../lyrics/view.ts';
import { info, setInfo } from '../player/info.ts';
import { embedData, loadVideo, mode, pageTitle, webview } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';

// 換歌前：改過的歌詞／時間還沒存。已在歌曲清單的直接更新；不在清單的問一次
export async function saveIfDirty() {
  if (!song.dirty || !song.id || !hasLyrics()) { song.dirty = false; return; }
  const inLib = !!store.peek('library', {})[song.id];
  if (inLib || await confirmAsk('這首的歌詞或時間改過，要存進歌曲清單嗎？', '儲存')) saveSong();
  song.dirty = false;
}
export const libName = (s: SavedSong | undefined, id = '') => { const i: SongInfo = (s && s.info) || {}; return i.track ? `${i.track}${i.artist ? ' / ' + i.artist : ''}` : String((s && s.title) || id || ''); };
const byName = new Intl.Collator();   // 跟 localeCompare 的順序一樣，但快很多
let libMemo = null;   // { lib, ids }：清單沒變就不用重排
export function libIds(lib) {
  if (libMemo && libMemo.lib === lib) return [...libMemo.ids];
  const ids = Object.keys(lib).map(id => [id, libName(lib[id], id)]).sort((a, b) => byName.compare(a[1], b[1])).map(x => x[0]);
  libMemo = { lib, ids };
  return [...ids];
}
let optSig = null;
export function refreshLibrary() {
  const lib = store.peek('library', {});
  const sel = $('#library'), ids = libIds(lib);
  const sig = ids.map(id => `${id}\0${shortName(lib[id])}\0${lib[id].title}`).join('\n');
  if (sig !== optSig) {
    optSig = sig;
    const all = document.createDocumentFragment();
    for (const id of ids) {
      const o = document.createElement('option'); o.value = id;
      o.textContent = shortName(lib[id]); o.title = lib[id].title;
      all.appendChild(o);
    }
    sel.innerHTML = '<option value="">— 歌曲清單 —</option>';
    sel.appendChild(all);
    sel.style.contain = ''; measureSoon();
  }
  pickOption(song.id && lib[song.id] ? song.id : '');
}
// 選單的寬度由最長的歌名決定，幾百首時每選一首瀏覽器就把全部歌名重量一次（20 毫秒）：先量好、直接告訴它
let measureTimer = 0;
function measureSoon() { clearTimeout(measureTimer); measureTimer = setTimeout(() => soon(measureLib), 1200); }
function measureLib() {
  const sel = $('#library'), st = sel.style;
  st.contain = '';
  if (sel.options.length < 50 || !sel.offsetParent) return;   // 劇院沒有這個選單
  const was = st.cssText;
  st.cssText = 'position:absolute;visibility:hidden;width:max-content;max-width:none';
  const cs = getComputedStyle(sel), w = parseFloat(cs.width) - (cs.boxSizing === 'border-box' ? ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + parseFloat(cs[k]), 0) : 0);
  st.cssText = was;
  if (w > 0) { st.containIntrinsicInlineSize = w + 'px'; st.contain = 'inline-size'; }
}
// 選的跟原本一樣就不要再選一次（一樣會重算）
function pickOption(id) { const sel = $('#library'); if (sel.value !== id) sel.value = id; }
let saveWaiting = false;
export function saveSong() {
  if (!song.id) return false;
  if (!hasLyrics()) return false;   // 沒有歌詞不存（也不會把清單裡存好的歌詞蓋成空的）
  let title = mode === 'page' && webview ? pageTitle() : (embedData() || {}).title;
  title = title || info.title || song.id;
  const saved = { title, lrc: LRC.stringify(song.lines), offset: song.offset, upd: Date.now(),
    info: { track: info.track || '', artist: info.artist || '', album: info.album || '', lyricDur: info.lyricDur || 0 } };
  if (store.put('library', song.id, saved)) {
    song.dirty = false;
    refreshLibrary();
    App.emit('save', song.id);
    return true;
  }
  return false;
}
// 開始練習的歌自動存起來：單字才聽得到例句，下次也找得到。這次開程式後自己刪掉的就不要再存回去
const removed = new Set<string>();
function savePracticed(id: string) {
  if (id !== song.id || removed.has(id) || store.peek('library', {})[id]) return;
  if (saveSong()) showToast('已自動把這首歌存進歌曲清單。');
}
const NAME_MAX = 26;
function shortName(s) {
  const name = libName(s);
  return name.length > NAME_MAX ? name.slice(0, NAME_MAX) + '…' : name;
}
export function openSaved(id) {
  const s = store.peek('library', {})[id]; if (!s) return;
  loadVideo(id); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0); song.dirty = false; showTab('view');
  setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
  pickOption(id);
}

export function initLibrary() {
  window.addEventListener('beforeunload', () => {
    if (song.dirty && song.id && hasLyrics() && store.peek('library', {})[song.id]) saveSong();
  });
  // 關視窗前主程式會先呼叫這個（desktop/main.ts 的 close），等資料真的寫進檔案才關：
  //  - 改過、但不在歌曲清單的歌：回傳 'ask'，主程式問要不要存，再用 'save'／'discard' 呼叫一次
  //  - 回傳 'ok'（都寫好了）或 'fail'（有資料沒寫成功，主程式會問要不要照樣關）
  window.__kkBeforeClose = async (choice) => {
    const unsaved = song.dirty && song.id && hasLyrics();
    if (!choice && unsaved && !store.peek('library', {})[song.id]) return 'ask';
    if (unsaved && (choice === 'save' || store.peek('library', {})[song.id])) saveSong();
    if (choice === 'discard') song.dirty = false;
    App.emit('beforeClose');   // 例如存學習紀錄
    if (!dataOk || dataBroken) return 'ok';
    return (await flushData()) ? 'ok' : 'fail';
  };
  App.on('layoutChange', measureSoon);
  App.on('practice', savePracticed);
  App.on('save', (id) => removed.delete(id));
  $('#saveBtn').onclick = async () => {
    if (!song.id) return notify('請先載入影片。');
    if (hasLyrics()) { saveSong(); return; }
    // 剛按搜尋／載入就按儲存：歌詞還沒找到，等找完再存（不要存一首空的歌詞）
    if (saveWaiting) return;
    const btn = $('#saveBtn'), label = [...btn.childNodes], id = song.id;
    if (lyricsPending()) {
      saveWaiting = true; btn.disabled = true; btn.textContent = '等歌詞…';
      showToast('歌詞還在找，找到後會自動儲存。');
      let ok;
      try { ok = await waitForLyrics(id); }
      finally { saveWaiting = false; btn.disabled = false; btn.replaceChildren(...label); }
      if (id !== song.id) return;
      if (ok) { if (saveSong()) showToast('已儲存（含歌詞）。'); return; }
    }
    notify('還沒有歌詞，所以沒有儲存。請先到「找歌詞」選一筆，或到「設定 → 編輯／貼上歌詞」貼上。');
  };
  $('#deleteBtn').onclick = async () => {
    const id = $('#library').value; if (!id) return;
    const s0 = store.peek('library', {})[id]; if (!s0) return;
    const extra = ['zhai:', 'dict:', 'furiFix:'].some(p => store.raw(p + id) != null);
    const pick = await askDialog(`從歌曲清單刪除「${shortName(s0)}」？\n\n` +
      (extra ? '「刪除歌曲」會保留 AI 翻譯、聽寫成績和改過的讀音；「全部刪除」會一起刪掉，不能復原。' : '刪除後不能復原。'),
    extra ? ['刪除歌曲', '全部刪除', '取消'] : ['刪除', '取消']);
    const all = extra ? pick === 1 : pick === 0;
    if (!(pick === 0 || all)) return;
    const lib = store.get('library', {});
    delete lib[id];
    store.set('library', lib);
    // 網路翻譯的快取一定清掉（可以再找）；付費的 AI 翻譯、聽寫成績、改過的讀音只有選「全部刪除」才刪
    for (const prefix of ['zh:', 'zhsrc:', 'zhlrc:', ...(all ? ['zhai:', 'furiFix:', 'dict:'] : [])]) store.remove(prefix + id);
    removed.add(id);
    App.emit('deleteSong', { id, all });
    refreshLibrary();
    showToast(`已刪除「${shortName(s0)}」。`);
  };
  $('#library').onchange = async (e) => {
    const id = e.target.value;
    if (!id) return;   // 選到「— 歌曲清單 —」：什麼都不做
    if (id !== song.id) await saveIfDirty();
    openSaved(id);
  };
  refreshLibrary();
}
