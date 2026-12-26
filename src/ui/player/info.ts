// 歌曲資訊（左下）
import { $ } from '../base/dom.ts';

export let info = {};
export function resetInfo(id) { info = { id }; renderInfo(); }
export function setInfo(patch) { info = { ...info, ...patch }; renderInfo(); }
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
