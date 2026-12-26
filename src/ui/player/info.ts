// 歌曲資訊（左下）
import { $ } from '../base/dom.ts';

export interface SongInfo {
  id?: string;
  /** 影片標題、頻道 */
  title?: string; author?: string;
  /** 歌名、歌手、專輯（從標題拆的、YouTube Music 給的，或套用的歌詞寫的） */
  track?: string; artist?: string; album?: string;
  /** 套用的歌詞寫的歌曲長度（秒） */
  lyricDur?: number;
  source?: string;
}
export let info: SongInfo = {};
export function resetInfo(id: string) { info = { id }; renderInfo(); }
export function setInfo(patch: SongInfo) { info = { ...info, ...patch }; renderInfo(); }
function renderInfo() {
  const box = $('#songInfo'); if (!box) return;
  const rows = [['影片標題', info.title], ['歌手', info.artist], ['歌名', info.track]];
  const sig = JSON.stringify(rows) + !!info.id;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = '';
  box.hidden = !info.id;
  for (const [k, v] of rows) {
    if (!v) continue;
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    box.append(dt, dd);
  }
}
