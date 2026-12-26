import * as LRC from '../../core/lrc.ts';
import * as LRCLIB from '../../core/lrclib.ts';
import * as LyricClean from '../../core/lyricclean.ts';
import * as Lyricsfile from '../../core/lyricsfile.ts';
import { App } from '../base/bus.ts';
import { confirmAsk, notify } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { mmss } from '../base/format.ts';
import { store } from '../base/store.ts';
import { lyricSig, markDirty, song } from '../song.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { finder, userPicked } from './finder.ts';
import { cleanLyrics, cleanNote } from '../lyrics/clean.ts';
import { setOffset } from '../lyrics/offset.ts';
import { renderSync } from '../lyrics/tapsync.ts';
import { info, setInfo } from '../player/info.ts';
import { showTab } from '../shell/tabs.ts';

/** 「找歌詞」列出來的結果；applied＝套用的是第幾筆（-1＝都不是） */
export const results = { list: [], applied: -1 };
export function renderFound(applied = -1) {
  const ol = $('#fResults'); ol.innerHTML = '';
  $('#findTab').textContent = results.list.length ? `找歌詞 (${results.list.length})` : '找歌詞';
  results.list.slice(0, 30).forEach((r, i) => {
    const li = document.createElement('li');
    if (i === applied) li.classList.add('applied');
    const name = document.createElement('b'); name.textContent = r.trackName || '?';
    const meta = document.createElement('span'); meta.className = 'meta';
    const diff = r.diff === null || r.diff === undefined ? '' : r.diff === 0 ? '（時長相同）' : `（差 ${r.diff} 秒）`;
    meta.textContent = `${r.artistName || ''} · ${mmss(r.duration)}${diff}${r.albumName ? ' · ' + r.albumName : ''}`;
    const tag = document.createElement('span');
    tag.className = 'tag' + (r.syncedLyrics ? ' sync' : '');
    tag.textContent = r.instrumental ? '純音樂' : foundWordLines(r) ? '逐字同步' : r.syncedLyrics ? '同步' : r.plainLyrics ? '純文字' : '無歌詞';
    const lang = document.createElement('span');
    if (!r.instrumental && (r.syncedLyrics || r.plainLyrics)) {
      if (!r.ja) { lang.className = 'tag nonja'; lang.textContent = '非日文'; }
      else if (r._mixed ?? (r._mixed = !!LyricClean.clean(LRC.parse(r.syncedLyrics || r.plainLyrics)).removed)) { lang.className = 'tag'; lang.textContent = '日文＋翻譯'; lang.title = '套用時會拿掉翻譯，中文翻譯另外存起來'; }
      else { lang.className = 'tag'; lang.textContent = '日文'; }
    }
    const src = document.createElement('span');
    if (r.src === 'cc') {
      src.className = 'tag ytm'; src.textContent = r.ccKind === 'ja' ? 'YouTube 日文字幕' : 'YouTube 字幕時間';
      src.title = r.ccKind === 'ja' ? '影片上傳者附的日文字幕，直接當歌詞'
        : `歌詞文字來自 ${r.baseSrc === 'ytm' ? 'YouTube Music' : 'LRCLIB'}，時間用影片字幕「${r.ccTrack}」對上`;
    } else if (r.src === 'ytm') {
      src.className = 'tag ytm'; src.textContent = 'YouTube Music';
      src.title = [r.ytmType === 'ATV' ? '歌曲版' : r.ytmType === 'OMV' ? '官方 MV' : '', r.ytmSource].filter(Boolean).join('・');
    }
    const peek = document.createElement('div'); peek.className = 'peek';
    peek.textContent = (r.plainLyrics || '').split('\n').filter(Boolean).slice(0, 2).join('\n');
    li.append(name, meta, src, tag, lang, peek);
    li.tabIndex = 0; li.setAttribute('role', 'button');
    li.onclick = async () => {
      if (!await replaceSavedOk(r)) return;
      userPicked(); applyFound(results.list.indexOf(r), false);
    };
    li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); li.click(); } };
    ol.appendChild(li);
  });
}
// 已存進歌曲清單的歌：點別筆歌詞會蓋掉存好的歌詞和時間微調，內容不一樣時先問
async function replaceSavedOk(r) {
  const s = song.id && store.peek('library', {})[song.id];
  const text = r.syncedLyrics || r.plainLyrics;
  const wl = foundWordLines(r);
  if (!s || (!text && !wl)) return true;
  const lrc = LRC.stringify(LyricClean.clean(wl ? copyLines(wl) : LRC.parse(text)).lines);
  if (lrc === s.lrc && !(s.offset || 0)) return true;
  const id = song.id;
  const ok = await confirmAsk('要用這筆歌詞取代已儲存的歌詞和時間嗎？', '取代');
  return ok && id === song.id;
}
// LRCLIB 的結果如果附了 Lyricsfile 而且有逐字時間，就用它（演唱進度可以一個字一個字照實際時間亮）
export function foundWordLines(r) {
  if (!r || typeof r.lyricsfile !== 'string' || !r.lyricsfile.trim() || r.lyricsfile.length > 2e6 || typeof Lyricsfile === 'undefined') return null;
  if (r._lfLines !== undefined) return r._lfLines;
  let out = null;
  try { const p = Lyricsfile.parse(r.lyricsfile); if (p.wordLines && p.lines.length) out = p.lines; } catch { /* 讀不懂就照舊用 LRC */ }
  Object.defineProperty(r, '_lfLines', { value: out, enumerable: false, writable: true });
  return out;
}
const copyLines = (ls) => ls.map(l => (l.words ? { ...l, words: l.words.map(w => ({ ...w })) } : { ...l }));
export function applyFound(i, auto) {
  const r = results.list[i]; if (!r) return;
  const text = r.syncedLyrics || r.plainLyrics;
  const wl = foundWordLines(r);
  if (!text && !wl) return notify('這筆沒有歌詞內容（可能是純音樂）。');
  const SRC = r.src === 'cc' ? (r.ccKind === 'ja' ? 'YouTube 日文字幕' : `${r.baseSrc === 'ytm' ? 'YouTube Music' : 'LRCLIB'} 歌詞＋影片字幕時間`)
    : r.src === 'ytm' ? 'YouTube Music' : 'LRCLIB';
  const before = song.lines;
  const c = cleanLyrics(wl ? copyLines(wl) : LRC.parse(text), r.src === 'cc' ? SRC : SRC + ' 歌詞');
  setOffset(0);
  results.applied = i;
  if (auto) finder.appliedSig = lyricSig(); else { remapDictKeys(before, song.lines); markDirty(); }   // 換成別的版本：聽寫成績跟著搬到新時間
  renderFound(i);
  // 自動套用、但歌手對不上：多半是翻唱，照樣套用，也不用提醒（使用者 2026-12-24 要求）；只用來決定歌手名稱要不要換。
  // 這部影片自己的日文字幕、YouTube Music 歌詞不用比
  const otherArtist = auto && finder.want && r.artistName && r.ccKind !== 'ja' && !String(r.id).endsWith('ytm:' + song.id)
    && !LRCLIB.artistOk(r, { artist: finder.want.want.artist, title: info.title, author: finder.want.author });
  // 原本的歌手可靠（YouTube Music 或 AI 認的，或寫在影片標題裡）就不要換掉；只是拿頻道名猜的，用歌詞庫的
  const sure = otherArtist && info.artist && (finder.artistGuess === null || LRCLIB.norm(info.title).includes(LRCLIB.norm(info.artist)));
  // 用拼音找到的：歌名原本是日文就留著，不要換成拼音
  const jp = /[\u3040-\u30ff\u3400-\u9fff]/, keepName = r.roma && jp.test(info.track || '') && !jp.test(r.trackName || '');
  setInfo({ track: keepName ? info.track : r.trackName, artist: (keepName || sure) && info.artist ? info.artist : r.artistName, album: r.albumName || '', lyricDur: r.duration || 0,
    source: `${SRC}（${wl ? '逐字時間' : r.syncedLyrics ? '有時間軸' : '純文字'}）` });
  const who = `${r.trackName} / ${r.artistName}`;
  if (!r.syncedLyrics && !wl) {
    $('#fStatus').textContent = `已套用「${who}」，但沒有時間軸，請用「打拍對時」加上時間。${cleanNote(c)}`;
    showTab('sync'); renderSync();
    App.emit('needTiming', 'found');   // aialign.js：可以自動用 AI 對時
    return;
  }
  const ccNote = r.src !== 'cc' ? '' : r.ccKind === 'ja' ? `字幕：${r.ccTrack}。`
    : `時間來自影片字幕「${r.ccTrack}」${r.ccHow === 'lines' ? '（大致對上，可能要微調）' : ''}。`;
  $('#fStatus').textContent = `已${auto ? '自動' : ''}套用「${who}」（來源：${SRC}${r.ytmSource ? '・' + r.ytmSource : ''}）。${ccNote}${cleanNote(c)}時間不準用「歌詞時間微調」，歌詞不對就點別筆。`;
  if (auto) $('#nowLine').textContent = `已自動找到歌詞：${who}（${SRC}）`;
  if (!auto) showTab('view');
}
