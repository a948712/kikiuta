// 播放清單／專輯（YouTube Music 或 YouTube 的 list= 網址）
// 用上方搜尋結果的同一個框列出歌曲：點一首就播放
import { api } from '../base/api.ts';
import { App } from '../base/bus.ts';
import { $, setIcon, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { pickVideo } from '../library/pick.ts';
import { plImport } from '../library/playlists.ts';

let sPlaylist = null;   // { title, items }：目前框裡顯示的播放清單
// 載入了一首歌：網址框換成這首的網址。它在框裡的播放清單裡的話，點回搜尋框還能叫出清單選下一首
function showUrl(id) {
  $('#url').value = `https://www.youtube.com/watch?v=${id}`;
  if (sPlaylist && sPlaylist.items.some(v => v.id === id)) sLastQ = $('#url').value;
}
export async function showPlaylist(link, cur, text, quiet) {
  const seq = ++sSeq;
  sLastQ = text; sResults = []; sSel = -1; sPlaylist = null;
  if (!quiet) $('#searchPop').hidden = false;
  $('#sStatus').textContent = link.browse || /^OLAK5uy_/.test(link.list || '') ? '讀取專輯中…' : '讀取播放清單中…';
  $('#sList').innerHTML = '';
  const qs = new URLSearchParams(link.browse ? { browse: link.browse } : { list: link.list });
  let r;
  try { r = await (await api('/yt/playlist?' + qs)).json(); }
  catch { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sPlaylist = sResults.length ? { title: r.title || '', items: sResults } : null;
  sSel = sResults.length ? Math.max(0, sResults.findIndex(v => v.id === cur)) : -1;
  const st = $('#sStatus'); st.textContent = '';
  if (!sResults.length) st.textContent = `讀不到這個播放清單${r.why ? '：' + r.why : ''}。`;
  else {
    st.append(`${r.title ? `「${r.title}」` : '播放清單'}${r.more ? `只讀到前 ${sResults.length} 首（後面的這次沒讀到）` : `共 ${sResults.length} 首`}：點一首就播放。`);
    const b = document.createElement('button');
    b.className = 'sImport'; setIcon(b, 'plus', '全部加入歌單');
    b.title = '在「學習 → 歌單」建立歌單，可以連續播放';
    b.onclick = (e) => { e.stopPropagation(); plImport(sPlaylist.title, sPlaylist.items); closeSearch(); };
    st.appendChild(b);
  }
  if (!cur) $('#url').focus();
  renderSearch();
  if (quiet && sResults.length) {
    sLastQ = $('#url').value.trim();   // 載入影片後網址框換成了影片網址：點搜尋框時叫出這個清單
    showToast(`這首在${r.title ? `「${r.title}」` : '播放清單'}裡（共 ${sResults.length} 首）。點搜尋框可以看整個清單。`);
  }
}
// ---- 搜尋 YouTube ----
let sResults = [], sSel = -1, sSeq = 0, sLastQ = '';
export async function searchYT(q) {
  const seq = ++sSeq;
  sLastQ = q; sResults = []; sSel = -1; sPlaylist = null;
  $('#searchPop').hidden = false;
  $('#sStatus').textContent = `搜尋「${q}」中…`;
  $('#sList').innerHTML = '';
  let r;
  try { r = await (await api('/yt/search?q=' + encodeURIComponent(q))).json(); }
  catch { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sSel = sResults.length ? 0 : -1;
  $('#sStatus').textContent = sResults.length
    ? `「${q}」的搜尋結果：點一部就播放${document.documentElement.classList.contains('m') ? '' : '（↑↓ 選擇、Enter 播放、Esc 關閉）'}`
    : `沒有找到影片${r.why || r.error ? '：' + (r.why || r.error) : ''}。也可以直接貼 YouTube 網址。`;
  if (document.activeElement === $('#loadBtn') && !document.documentElement.classList.contains('m')) $('#url').focus();   // 用按鈕搜尋的：↑↓、Enter、Esc 也要能用
  renderSearch();
}
function renderSearch() {
  const ol = $('#sList'); ol.innerHTML = '';
  const lib = store.peek('library', {});
  sResults.forEach((v, i) => {
    const li = document.createElement('li');
    const th = document.createElement('div'); th.className = 'sthumb';
    const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`;
    th.appendChild(img);
    if (v.length || v.live) { const d = document.createElement('span'); d.className = 'slen' + (v.live ? ' live' : ''); d.textContent = v.live ? '直播' : v.length; th.appendChild(d); }
    const box = document.createElement('div'); box.className = 'sinfo';
    const t = document.createElement('b'); t.textContent = v.title || v.id;
    const m = document.createElement('span'); m.className = 'smeta'; m.textContent = [v.channel, v.album, v.views, v.ago].filter(Boolean).join(' · ');
    box.append(t, m);
    if (lib[v.id]) { const tag = document.createElement('em'); tag.className = 'stag'; setIcon(tag, 'check', '已存在歌曲清單（有存好的歌詞）'); box.appendChild(tag); }
    li.append(th, box);
    li.onmouseenter = () => { sSel = i; markSearch(); };
    li.onclick = () => pickResult(i);
    ol.appendChild(li);
  });
  markSearch();
}
function markSearch() {
  [...$('#sList').children].forEach((li, i) => li.classList.toggle('sel', i === sSel));
  const cur = $('#sList').children[sSel];
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}
function pickResult(i) {
  const v = sResults[i]; if (!v) return;
  closeSearch();
  $('#url').blur();
  pickVideo(v.id, { searched: true });
}
export function closeSearch() { $('#searchPop').hidden = true; }
const reopenSearch = () => { if (sResults.length && $('#url').value.trim() === sLastQ) $('#searchPop').hidden = false; };

export function initSearch() {
  App.on('videoLoad', showUrl);
  $('#url').onkeydown = (e) => {
    const open = !$('#searchPop').hidden && sResults.length > 0;
    if (e.key === 'ArrowDown' && open) { e.preventDefault(); sSel = (sSel + 1) % sResults.length; markSearch(); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); sSel = (sSel - 1 + sResults.length) % sResults.length; markSearch(); }
    else if (e.key === 'Escape') closeSearch();
    else if (e.key === 'Enter') {
      if (open && sSel >= 0 && $('#url').value.trim() === sLastQ) return pickResult(sSel);
      $('#loadBtn').click();
    }
  };
  $('#url').onfocus = reopenSearch;
  $('#url').onclick = reopenSearch;
  document.addEventListener('mousedown', (e) => {
    if ($('#searchPop').hidden || !e.target.closest) return;
    if (!e.target.closest('#searchPop, #url, #loadBtn')) closeSearch();
  });
}
