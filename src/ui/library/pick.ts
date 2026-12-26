// 選了一首歌：上一首改過的先存，存過的打開存好的歌詞，沒存過的載入後自動找歌詞
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { hasLyrics, song } from '../song.ts';
import { openSaved, saveIfDirty } from './library.ts';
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
