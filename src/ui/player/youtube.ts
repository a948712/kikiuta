// YouTube
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { showNotice } from '../base/notice.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { dictActive, segEnd, stopSegment } from '../dictation/dictation.ts';
import { ccInfo } from '../find/captions.ts';
import { autoFindFromEmbed, autoFindFromPage, refineByDuration, resetFind } from '../find/finder.ts';
import { renderFound } from '../find/results.ts';
import { keepPlaylist } from '../find/search.ts';
import { ytmInfo } from '../find/ytmusic.ts';
import { onSongEnd, onSongError } from '../library/playlists.ts';
import { setOffset } from '../lyrics/offset.ts';
import { syncing } from '../lyrics/tapsync.ts';
import { renderEmpty, scheduleTick } from '../lyrics/view.ts';
import { info, resetInfo } from './info.ts';
import { loopSong } from './repeat.ts';

export let player = null, playerReady = false, pendingId = null;
const CAN_PAGE = /Electron\//.test(navigator.userAgent);
const EMBED_BLOCKED = [101, 150, 152, 153];
export let mode = 'embed';
export let webview = null;
export let pageState = { t: 0, paused: true, rate: 1, at: 0 };
let bareIdTried = false;
let ytLate = false;   // YouTube 很慢或連不到，畫面上正在說明
const YT_LATE = '連不到 YouTube 播放器，請檢查網路。連上後會自動載入。';
// 一首播完。回傳 true＝已經從頭再播，或歌單已經換下一首
function songEnded() {
  const inSeg = segEnd !== null && dictActive();   // 聽寫最後一行：片段播到影片結尾，不是把歌聽完
  stopSegment();
  // 打拍對時中、聽寫片段播完：不要換下一首，不然打好的點會不見
  if (syncing || inSeg) return false;
  return loopSong() || onSongEnd();   // 單首重播 → 歌單連續播放
}
// 這部影片不能播（已刪除、不公開、地區限制…）：正在連續播放歌單的話，1.5 秒後跳下一首
let songErrTimer = 0;
function songError(why) {
  const id = song.id;
  clearTimeout(songErrTimer);
  songErrTimer = setTimeout(() => {
    if (id !== song.id || syncing) return;
    // 錯誤可能是上一部影片晚到的：這部其實已經在播（1）或緩衝（3）就不要跳
    if (mode === 'embed' && playerReady && player.getPlayerState && [1, 3].includes(player.getPlayerState())) return;
    onSongError(id, why);
  }, 1500);
}
export function loadVideo(id, { fromBareId = false } = {}) {
  bareIdTried = fromBareId;
  const changed = song.id !== id;
  if (info.id !== id) resetInfo(id);
  song.id = id;
  if (changed) {
    resetFind();
    song.loadedAt = Date.now();
    stopSegment(); aim = null;
    setOffset(0);   // 換歌：上一首的時間微調不要帶過來（openSaved／applyFound 之後會再設定）
    renderFound();
    $('#fStatus').textContent = '';
    App.emit('videoChange', id);
    // 新的歌等一下一定要找歌詞（autoFindRun）：不用等 YouTube 播放器準備好，現在就先問歌名歌手和字幕
    if (!fromBareId && !store.peek('library', {})[id]) { ytmInfo(id); ccInfo(id); }
  }
  $('#url').value = `https://www.youtube.com/watch?v=${id}`;
  keepPlaylist(id);
  $('#playerHint').style.display = 'none';
  renderEmpty();
  useEmbedMode();
  if (!playerReady) { pendingId = id; if (ytLate) showNotice(YT_LATE); return; }
  player.cueVideoById(id);
  scheduleTick();
}
function useEmbedMode() {
  mode = 'embed';
  showNotice('');
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'visible';
  if (webview) { webview.remove(); webview = null; }
}
const PAGE_CSS = `
html, body { overflow: hidden !important; background: #000 !important; }
#masthead-container, #secondary, #below, #related, #comments, tp-yt-app-drawer, ytd-mini-guide-renderer { display: none !important; }
#movie_player { position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483647 !important; background: #000 !important; }
#movie_player .html5-video-container, #movie_player video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; }
#movie_player video { object-fit: contain !important; }
.ytp-fullscreen-button, .ytp-size-button { display: none !important; }`;
function usePageMode(id) {
  mode = 'page';
  if (playerReady) player.stopVideo();
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'hidden';
  if (webview) webview.remove();
  const wv = webview = document.createElement('webview');   // 下面延後執行的動作只管這一個，換歌後不要動到新的網頁
  webview.id = 'pageView';
  webview.setAttribute('partition', 'persist:youtube');
  webview.setAttribute('useragent', navigator.userAgent.replace(/ Electron\/\S+/, '').replace(/ (jp-lyrics-player|kikiuta|Kikiuta[^/]*)\/\S+/, ''));
  webview.src = `https://www.youtube.com/watch?v=${id}`;
  webview.addEventListener('page-title-updated', () => setTimeout(() => { if (webview === wv) autoFindFromPage(); }, 1500));
  webview.addEventListener('dom-ready', () => {
    webview.insertCSS(PAGE_CSS);
    for (const ms of [300, 1000, 2500]) setTimeout(() => webview === wv && wv.executeJavaScript('window.dispatchEvent(new Event("resize"))').catch(() => {}), ms);
    for (const ms of [2000, 5000, 10000]) setTimeout(() => webview === wv && wv.executeJavaScript(AUTONAV_OFF).catch(() => {}), ms);
  });
  $('#playerWrap').appendChild(webview);
  pageState = { t: 0, paused: true, rate: 1, at: performance.now() };
  showNotice('');
  scheduleTick();
}
const AUTONAV_OFF = `(() => {
  const b = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
  if (b) b.click();
})()`;
const PAGE_PROBE = `(() => {
  const p = document.querySelector('#movie_player'); const v = p && p.querySelector('video');
  const ad = !!p && p.classList.contains('ad-showing');
  // 影片不能播（已刪除、私人、地區限制…）：YouTube 自己的播放狀態不是 OK，而且影片長度一直出不來
  if (!ad && !(v && v.duration > 0)) {
    let st = '';
    try { const r = p && p.getPlayerResponse ? p.getPlayerResponse() : window.ytInitialPlayerResponse; st = (r && r.playabilityStatus && r.playabilityStatus.status) || ''; } catch (e) {}
    if (st && st !== 'OK') return { bad: st };
  }
  if (!v) return null;
  // 快播完（還在播），或兩次偵測之間已經播完停住（ended）：都算播完
  if (!ad && isFinite(v.duration) && v.duration > 1 && ((!v.paused && v.currentTime >= v.duration - 0.4) || v.ended)) {
    v.pause(); v.currentTime = 0;
    return { t: 0, paused: true, rate: v.playbackRate, d: v.duration, ad: false, end: true };
  }
  return { t: v.currentTime, paused: v.paused, rate: v.playbackRate, d: v.duration, ad };
})()`;
let probing = null;   // 還沒回來的那次偵測 { wv, at }
// 播放中每 0.15 秒問一次（歌詞要跟得上）；暫停時放慢（0.4 秒，視窗縮小時 1.5 秒），不要一直耗 CPU
const probeDelay = () => (mode !== 'page' || !webview ? 500 : !pageState.paused ? 150 : document.hidden ? 1500 : 400);
async function probePage() {
  if (mode !== 'page' || !webview) return;
  // 上一次還沒回來就不要再送，避免堆積。但網頁還在載入時就換歌（webview 被拿掉）或重新整理，那一次可能永遠不會回來：
  // 換了 webview、或等超過 5 秒就重新問，不然之後的歌詞都不會跟著走
  if (probing && probing.wv === webview && performance.now() - probing.at < 5000) return;
  const me = probing = { wv: webview, at: performance.now() };
  try {
    const s = await me.wv.executeJavaScript(PAGE_PROBE);
    if (webview !== me.wv || mode !== 'page') return;   // 等的時候換歌了：這是上一首的狀態
    // 連續 4 秒都說不能播才算（剛載入時狀態可能一下子不對）；同一個網頁只處理一次
    if (s && s.bad) {
      me.wv._badAt = me.wv._badAt || performance.now();
      if (!me.wv._badDone && performance.now() - me.wv._badAt > 4000) { me.wv._badDone = true; songError(`YouTube：${s.bad}`); }
      return;
    }
    me.wv._badAt = 0;
    if (s && !s.ad) {
      pageState = { t: s.t, paused: s.paused, rate: s.rate || 1, d: s.d, at: performance.now() };
      if (isFinite(s.d) && s.d > 0) refineByDuration();
      if (!s.paused) scheduleTick();
    }
    if (s && s.end) songEnded();
    else if (s && s.ad) pageState = { ...pageState, paused: true };
  } catch {} finally { if (probing === me) probing = null; }
}
export function now() {
  if (mode === 'page') {
    const p = pageState;
    return p.paused ? p.t : p.t + (performance.now() - p.at) / 1000 * p.rate;
  }
  return playerReady && player.getCurrentTime ? player.getCurrentTime() : 0;
}
// 網頁模式：對 YouTube 網頁裡的影片（v）做一件事。
// webview 剛放進畫面、還沒接好時會直接丟錯（不是回傳失敗的 Promise），不要讓後面的動作（例如切換分頁）跟著中斷
function pageVideo(js) {
  try { if (webview) webview.executeJavaScript(`(() => { const v = document.querySelector('#movie_player video'); if (v) { ${js} } })()`, true).catch(() => {}); } catch {}
}
let aim = null;   // 上一次要跳去的地方 { t, at }
export function seek(t) {
  t = Math.max(0, t);
  aim = { t, at: performance.now() };
  if (mode === 'page') {
    if (!webview) return;
    pageVideo(`v.currentTime = ${t}; v.play();`);
    pageState = { ...pageState, t, paused: false, at: performance.now() };
    scheduleTick();
    return;
  }
  if (playerReady) { player.seekTo(t, true); player.playVideo(); scheduleTick(); }
}
// 倒退（負數）／快轉 d 秒：跟 seek 不同，暫停中就停在新的位置，不會開始播。
// 連按時播放器回報的還是舊時間，要從上一次跳去的地方接著算；最多跳到結尾前一點點，讓它自己播完
export function jump(d) {
  if (mode === 'page' ? !webview : !(playerReady && [1, 2, 3].includes(player.getPlayerState()))) return;   // 還沒開始播
  const cur = aimed(700) ? aim.t : now(), end = videoDuration();
  let t = Math.max(0, cur + d);
  if (end) t = Math.min(t, Math.max(cur, end - 0.5));
  aim = { t, at: performance.now() };
  if (mode === 'page') {
    pageVideo(`if (!document.querySelector('#movie_player.ad-showing')) v.currentTime = ${t};`);
    pageState = { ...pageState, t, at: performance.now() };
  } else player.seekTo(t, true);
  scheduleTick();
}
export const aimed = (ms) => aim !== null && performance.now() - aim.at < ms;
export function pause() {
  if (mode === 'page') {
    pageVideo('v.pause();');
    pageState = { ...pageState, t: now(), paused: true, at: performance.now() };
    return;
  }
  if (playerReady) player.pauseVideo();
}
export function play() {
  if (mode === 'page') {
    pageVideo('v.play();');
    pageState = { ...pageState, t: now(), paused: false, at: performance.now() };
    scheduleTick();
    return;
  }
  if (playerReady) { player.playVideo(); scheduleTick(); }
}
export function togglePlay() {
  const on = mode === 'page' ? !pageState.paused : playerReady && [1, 3].includes(player.getPlayerState());   // 3＝緩衝中，也算在播
  if (on) pause(); else play();
}
export function setRate(r) {
  if (mode === 'page') return pageVideo(`v.playbackRate = ${r};`);
  if (playerReady && player.setPlaybackRate) player.setPlaybackRate(r);
}
// ---- YouTube 帳號 ----
export function reloadPlayer() {
  if (mode === 'page' && webview) { webview.reload(); return; }
  if (typeof YT === 'undefined' || !YT.Player) return;
  try { if (player && player.destroy) player.destroy(); } catch {}
  player = null; playerReady = false;
  if (!document.getElementById('player')) {
    const d = document.createElement('div'); d.id = 'player';
    $('#playerWrap').prepend(d);
  }
  if (song.id) pendingId = song.id;
  window.onYouTubeIframeAPIReady();
}
export function pageTitle() {
  let t = '';
  try { t = webview ? webview.getTitle() : ''; } catch { /* webview 還沒接好時 getTitle 會丟錯 */ }
  t = String(t || '').replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
  return t === 'YouTube' || /^(https?:\/\/)?(www\.)?youtube\.com\//.test(t) ? '' : t;   // 還沒載入完：標題是網站名或網址
}
// 內嵌播放器目前的影片資料；剛換歌時播放器給的可能還是上一部的，這時回 null
export function embedData() {
  const d = (playerReady && player.getVideoData && player.getVideoData()) || {};
  return d.video_id && d.video_id !== song.id ? null : d;
}
export function videoDuration() {
  if (mode === 'page') return isFinite(pageState.d) ? pageState.d || 0 : 0;
  return playerReady && player.getDuration ? player.getDuration() || 0 : 0;
}

export function initYoutube() {
  window.onYouTubeIframeAPIReady = () => {
    if (player) return;
    player = new YT.Player('player', {
      width: '100%', height: '100%',
      playerVars: { rel: 0, playsinline: 1, modestbranding: 1, cc_load_policy: 0, fs: 0 },
      events: {
        onReady: () => {
          playerReady = true;
          if (ytLate) { ytLate = false; showNotice(''); }
          if (pendingId) { const pid = pendingId; pendingId = null; loadVideo(pid); }
        },
        onStateChange: (e) => {
          if (mode !== 'embed') return;
          scheduleTick();
          // 連續換歌時，上一部影片的狀態可能晚一步才到：不要當成這部的（autoFindFromEmbed 會等這部的資料好了再找歌詞）
          if (!embedData()) return autoFindFromEmbed();
          App.emit('playerState', e.data);
          if (e.data === 5 || e.data === 1) {
            autoFindFromEmbed();
            refineByDuration();
          }
          if (e.data === 0 && song.id) {
            if (songEnded()) return;
            player.cueVideoById(song.id);
          }
        },
        onError: (e) => {
          if (mode !== 'embed' || !song.id) return;
          if (EMBED_BLOCKED.includes(e.data) && CAN_PAGE) return usePageMode(song.id);
          songError(`錯誤 ${e.data}`);   // 正在播歌單：等一下自動跳下一首
          // 網頁版沒辦法改用 YouTube 網頁播放
          if (EMBED_BLOCKED.includes(e.data)) return showNotice(`這部影片不允許在別的網站播放（錯誤 ${e.data}）。請換同一首歌的其他版本（例如搜尋「歌名 歌手 Topic」），或用電腦版。`);
          if (bareIdTried && (e.data === 2 || e.data === 100)) {
            showNotice(`找不到影片（錯誤 ${e.data}）。輸入的是歌名的話，請改用搜尋。`);
            return;
          }
          showNotice(`影片無法播放（錯誤 ${e.data}）。`);
        },
      },
    });
  };
  // 播放器的程式從 YouTube 下載（iframe_api，它再去下載第二個檔案）。跟其他程式分開載入：YouTube 很慢或連不到時，其他功能照樣能用。
  // 20 秒還沒好就重新下載，連上網路後不用重開程式
  (function loadYT() {
    if (typeof YT !== 'undefined') { if (YT.loaded) return; YT.loading = 0; }   // 第二個檔案沒下載到：讓它重來
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
    setTimeout(loadYT, 20000);
  })();
  setTimeout(() => { if (!player) { ytLate = true; showNotice(YT_LATE); } }, 8000);
  (function probeLoop() { setTimeout(() => { probePage(); probeLoop(); }, probeDelay()); })();
}
