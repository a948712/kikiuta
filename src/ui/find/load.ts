// 載入
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { notify } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { hasLyrics, song } from '../song.ts';
import { closeSearch, searchYT, showPlaylist } from './search.ts';
import { openSaved, saveIfDirty } from '../library/library.ts';
import { setLines } from '../lyrics/view.ts';
import { loadVideo } from '../player/youtube.ts';

let pickSeq = 0;
export async function pickVideo(id, opts) {
  const seq = ++pickSeq;
  if (song.id && id !== song.id) {
    await saveIfDirty();
    if (seq !== pickSeq) return;   // 等存檔對話框時又選了別首：以最後選的為準
    setLines([]);
  } else if (song.dirty) {   // 又點了同一首：openSaved 會重新載入存好的那份，改過的先存起來
    if (store.peek('library', {})[id]) await saveIfDirty();
    if (seq !== pickSeq) return;
  }
  App.emit('pickVideo', !!(opts && opts.searched));   // layout.js：從搜尋選的歌，換到播放頁
  if (store.peek('library', {})[id]) return openSaved(id);
  const pasted = !song.id && hasLyrics();   // 還沒載入影片就先貼好的歌詞：算是這首還沒儲存的歌詞
  $('#library').value = '';
  loadVideo(id, opts);
  if (pasted) song.dirty = true;
}
// 搜尋框的字是不是網址／影片 ID（避免把帶連字號的 11 字元歌名當成影片 ID）
function idFromInput(text) {
  text = text.trim();
  if (/^[\w-]{11}$/.test(text)) {
    const hasDigit = /\d/.test(text);
    const hasMixedCase = /[a-z]/.test(text) && /[A-Z]/.test(text);
    if (hasMixedCase || (hasDigit && (/[A-Z_-]/.test(text) || !/^\d{4}-\d{4}/.test(text)))) {
      return { id: text, bare: true };
    }
    return null;
  }
  const l = linkFromInput(text);
  return l && l.id ? { id: l.id, bare: false } : null;
}
// 網址（YouTube／YouTube Music 都可以）→ { id（影片）, list（播放清單）, browse（專輯頁）, music }（見 lrc.js 的 ytLink），不是網址回 null
function linkFromInput(text) {
  text = text.trim();
  if (!/youtu\.?be|^https?:|^(www\.|m\.|music\.)?youtube\.com\//i.test(text)) return null;
  const l = LRC.ytLink(text);
  return l.id || l.list || l.browse ? l : null;
}

export function initLoadBox() {
  $('#loadBtn').onclick = () => {
    const text = $('#url').value.trim();
    const res = idFromInput(text);
    const link = res && res.bare ? null : linkFromInput(text);
    if (res) {
      closeSearch();
      $('#url').blur();   // 接著按空白鍵是播放，不是在網址後面打一個空格
      pickVideo(res.id, { fromBareId: res.bare, searched: true });
      // 從專輯／播放清單裡點開的歌（網址帶 list=）：順便列出整個清單，可以一首一首點或整個加入歌單
      // （不自動打開，免得蓋住影片；點一下搜尋框就會出現）
      if (link && LRC.listOk(link.list)) showPlaylist(link, res.id, text, true);
      return;
    }
    if (link && (link.browse || LRC.listOk(link.list))) return showPlaylist(link, null, text);
    if (link && link.list) return notify('讀不到自動合輯（Mix）和個人清單（稍後觀看、喜歡的影片）。請貼單首歌、專輯或一般播放清單的網址。');
    if (/^https?:/i.test(text) || link) return notify('看不懂這個網址，請貼完整的 YouTube 影片網址。');
    if (!text) { $('#url').focus(); return; }
    searchYT(text);
  };
}
