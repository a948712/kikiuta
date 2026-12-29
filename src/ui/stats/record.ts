// 學習紀錄
// 存檔 'stats' = { days: { 'YYYY-MM-DD': { listen 秒, dictLines, dictOk, tries, reviews, lookups, words, sings, goal } },
//                          songs: { 影片ID: { title, listen 秒, plays, lines, last } } }
import { App } from '../base/bus.ts';
import { dayKey } from '../base/format.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { info } from '../player/info.ts';
import { mode, pageState, player, playerReady, webview } from '../player/youtube.ts';

const readStats = () => { const s = store.get('stats', {}); return { ...s, days: s.days || {}, songs: s.songs || {} }; };
export let stats = readStats();
let statsDirty = false;
const today = () => (stats.days[dayKey()] = stats.days[dayKey()] || {});
/** 這首歌的紀錄（沒有就開一筆） */
function songStat() {
  if (!song.id) return null;
  const s = (stats.songs[song.id] = stats.songs[song.id] || { listen: 0, plays: 0 });
  const t = info.track ? `${info.track}${info.artist ? ' / ' + info.artist : ''}` : info.title;
  if (t) s.title = t;
  s.last = Date.now();
  return s;
}
export function logDay(k, n = 1) { const d = today(); d[k] = (d[k] || 0) + n; statsDirty = true; }
/** 連續幾天有學習；今天還沒開始就算到昨天 */
export function streak() {
  const active = (k) => { const d = stats.days[k]; return d && Object.values(d).some(v => v > 0); };
  const d = new Date(); let n = 0;
  if (!active(dayKey(d))) d.setDate(d.getDate() - 1);
  while (active(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
export function logTry() { logDay('tries'); const s = songStat(); if (s) s.tries = (s.tries || 0) + 1; }
export function logDict(v, total) {
  logDay('dictLines'); if (v === 'ok') logDay('dictOk');
  const s = songStat(); if (s && total) s.lines = total;
}
export function isPlaying() {
  if (mode === 'page') return !!webview && !pageState.paused;
  return playerReady && player.getPlayerState && player.getPlayerState() === 1;
}
let playedVid = null, listenAt = performance.now(), listenAcc = 0;
/** 單首重播：再播一遍算多聽一次 */
export function countAgain() { playedVid = null; }
// 每首歌的紀錄不要無限長大：超過 800 首時，不在歌曲清單、又最久沒聽的先刪（每日紀錄不動）
const STATS_SONGS_MAX = 800;
function pruneStatsSongs() {
  const ids = Object.keys(stats.songs);
  if (ids.length <= STATS_SONGS_MAX) return;
  const lib = store.peek('library', {});
  const drop = ids.filter(id => !lib[id] && id !== song.id)
    .sort((a, b) => (stats.songs[a].last || 0) - (stats.songs[b].last || 0))
    .slice(0, ids.length - Math.round(STATS_SONGS_MAX * 0.9));
  for (const id of drop) delete stats.songs[id];
}
export function flushStats() { if (statsDirty) { pruneStatsSongs(); store.set('stats', stats); statsDirty = false; } }
// 備份還原後重新讀紀錄
export function reloadStats() { stats = readStats(); statsDirty = false; }
/** 全部清掉，只保留每首歌的總行數（聽寫進度的分母） */
export function clearStats() {
  const songs = {};
  for (const [id, s] of Object.entries(stats.songs || {})) if (s && s.lines) songs[id] = { lines: s.lines, title: s.title };
  stats = { days: {}, songs }; store.set('stats', stats); statsDirty = false;
}

export function initStatsRecord() {
  // 用實際經過的時間累加（計時器在視窗縮小時可能被降速，不能假設每次剛好 1 秒）
  setInterval(() => {
    const t = performance.now(), dt = Math.min(10, (t - listenAt) / 1000);
    listenAt = t;
    if (!song.id || !isPlaying()) return;
    listenAcc += dt;
    const sec = Math.floor(listenAcc);
    if (!sec) return;
    listenAcc -= sec;
    logDay('listen', sec);
    const s = songStat(); if (!s) return;
    s.listen = (s.listen || 0) + sec;
    if (playedVid !== song.id) { playedVid = song.id; s.plays = (s.plays || 0) + 1; }
  }, 1000);
  // 每 30 秒寫一次就好（關程式前會再寫一次，不會少算）
  setInterval(flushStats, 30000);
  window.addEventListener('beforeunload', flushStats);
  App.on('beforeClose', flushStats);
}
