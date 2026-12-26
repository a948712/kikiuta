import * as LRCLIB from '../../core/lrclib.ts';
import * as Romaji from '../../core/romaji.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { hasLyrics, lyricSig, song } from '../song.ts';
import { aiSongName } from './ainame.ts';
import { ccCands, ccInfo } from './captions.ts';
import { applyFound, renderFound, results } from './results.ts';
import { ytmClean, ytmEntry, ytmInfo, ytmSong } from './ytmusic.ts';
import { tkReady, tokenizeAsync } from '../lyrics/tokenizer.ts';
import { info, setInfo } from '../player/info.ts';
import { embedData, mode, pageState, pageTitle, player, videoDuration } from '../player/youtube.ts';

/** 自動找歌詞的狀態 */
export const finder = {
  /** 這部影片找過了（失敗要重試時改回 null） */
  doneFor: null,
  /** 現在這部影片要找什麼：{ id, want, author, userPicked } */
  want: null,
  /** 自動套用的那份歌詞（lyricSig）：使用者改過就不要再自動換 */
  appliedSig: null,
  /** 歌手欄的值是程式從標題猜的（不是使用者填的、YouTube Music 或 AI 認的）：搜尋時先只用歌名 */
  artistGuess: null,
  /** 正在找的有幾個（自動找、「找歌詞」分頁的搜尋） */
  busy: 0,
};
export function autoFindFromEmbed(tries = 0) {
  const d = embedData(), id = song.id;
  // 還是上一部的資料：等一下再看（最多 10 秒），不要拿上一首的標題去找歌詞
  if (!d) { if (tries < 20) setTimeout(() => { if (id === song.id && mode === 'embed') autoFindFromEmbed(tries + 1); }, 500); return; }
  if (!d.title) return;
  autoFind(d.title, d.author, player.getDuration ? player.getDuration() : 0);
}
export function autoFindFromPage() {
  const title = pageTitle();
  if (!title) return;
  autoFind(title, '', isFinite(pageState.d) ? pageState.d : 0);
}
/** 使用者自己選了、改了歌詞：自動找歌詞不要再換掉 */
export function userPicked() { if (finder.want) finder.want.userPicked = true; }
export function resetFind() { results.list = []; results.applied = -1; finder.doneFor = null; finder.want = null; }
const autoFails = new Map();   // 影片 ID → 自動找歌詞連線失敗幾次（失敗可以再試，但最多 3 次）
async function autoFind(title, author, duration) {
  const id = song.id;
  if (!id || finder.doneFor === id) return;
  finder.doneFor = id;
  finder.busy++;
  try { await autoFindRun(id, title, author, duration); }
  finally { finder.busy--; }
}
async function autoFindRun(id, title, author, duration) {
  const sig0 = lyricSig(), seq0 = findSeq;
  const want = LRCLIB.parseTitle(title, author);
  want.duration = Math.round(duration) || 0;
  if (store.peek('library', {})[id]) return;
  setInfo({ title, track: info.track || want.track, artist: info.artist || want.artist });
  $('#fTrack').value = want.track; $('#fArtist').value = finder.artistGuess = want.artist;
  want.title = title; want.author = author || '';
  // 開始找之前就有使用者自己的歌詞（先貼歌詞才載入影片、或連線失敗後自己貼了再重試）：只列出結果，不要套用
  finder.want = { id, want, author: author || '', userPicked: hasLyrics() || !!(finder.want && finder.want.id === id && finder.want.userPicked) };
  // 先問 YouTube Music：歌曲、官方 MV 的歌名歌手是乾淨的（不用從「【MV】歌手『歌名』Official…」去猜）
  $('#fStatus').textContent = '向 YouTube Music 查歌名、歌手…';
  ccInfo(id);   // 影片的字幕等一下也要用（runFind）：現在就一起問，不要一個等一個
  const ym = await ytmInfo(id);
  if (id !== song.id) return;
  const clean = ytmClean(ym);
  if (clean) {
    want.track = ym.title; want.artist = ym.artist; want.title = ''; want.author = '';
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist; finder.artistGuess = null;
    setInfo({ track: ym.title, artist: ym.artist, album: ym.album || info.album || '' });
  }
  // 長標題：先請 AI 分出歌名和歌手（沒設定 AI、關掉、失敗或逾時就照原本的規則拆；YouTube Music 已經認得就不用）
  if (!clean && LRCLIB.isLong(title)) {
    const t = await askAiSongName(title, author, want.duration);
    if (id !== song.id) return;
    if (t) {
      const guessed = info.track === want.track && info.artist === want.artist;
      const plan = await LRCLIB.aiPlan(t, title, author, romaOf);
      if (id !== song.id) return;
      Object.assign(want, plan);
      $('#fTrack').value = want.track; $('#fArtist').value = want.artist; finder.artistGuess = null;
      if (guessed) setInfo({ track: want.track, artist: want.artist });
    }
  }
  if (findSeq !== seq0) return;   // 這段時間使用者自己按了搜尋：以自己搜尋的為準，不要蓋掉
  const mine = findSeq + 1;
  const list = await runFind(want);
  if (findSeq !== mine) return;
  if (!list && id === song.id) {   // 連線失敗：之後播放狀態改變時再試（最多 3 次）
    const n = (autoFails.get(id) || 0) + 1; autoFails.set(id, n);
    if (n < 3) finder.doneFor = null;
  }
  if (id !== song.id || !list) return;
  if (list.want) {
    const guessed = info.track === want.track && info.artist === want.artist;
    want.track = list.want.track; want.artist = list.want.artist;
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
    finder.artistGuess = clean || want.hints ? null : want.artist;
    if (guessed) setInfo({ track: want.track, artist: want.artist });
  }
  const i = LRCLIB.pick(list, want);
  // 搜尋的這幾秒內使用者自己貼了歌詞、調了時間：不要蓋掉
  const untouched = !finder.want.userPicked && lyricSig() === sig0;
  if (i >= 0 && untouched) applyFound(i, true);
  else if (list.length && untouched) $('#nowLine').textContent = `找到 ${list.length} 筆可能的歌詞，到「找歌詞」分頁選一個。`;
}
// 問 AI（最多等 20 秒）；換歌時取消
let aiNameAbort = null;
async function askAiSongName(title, author, duration) {
  if (aiNameAbort) aiNameAbort.abort();
  const ac = aiNameAbort = new AbortController();
  const stop = () => ac.abort();
  const timer = setTimeout(stop, 20000);
  App.on('videoChange', stop);
  const status = $('#fStatus');
  try { return await aiSongName(title, author, duration, ac.signal); }
  catch { return null; }
  finally {
    clearTimeout(timer);
    App.off('videoChange', stop);
    if (aiNameAbort === ac) aiNameAbort = null;
    if (status.textContent.startsWith('AI 正在')) status.textContent = '';
  }
}
export function refineByDuration() {
  const d = Math.round(videoDuration());
  if (!d || !finder.want || finder.want.id !== song.id || finder.want.want.duration || !results.list.length) return;
  finder.want.want.duration = d;
  const applied = results.list[results.applied];
  results.list = LRCLIB.rank(results.list, finder.want.want);
  results.applied = applied ? results.list.indexOf(results.list.find(r => r.id === applied.id)) : -1;
  renderFound(results.applied);
  if (finder.want.userPicked || song.dirty || (song.lines.length && lyricSig() !== finder.appliedSig)) return;
  const i = LRCLIB.pick(results.list, finder.want.want);
  if (i >= 0 && i !== results.applied) applyFound(i, true);
}
// 歌名、歌手 → 羅馬拼音（夜に駆ける → yoru ni kakeru），給找歌詞用。振假名字典還沒載好就等一下（最多 8 秒），還是沒有就不用拼音找
async function romaOf(text) {
  if (typeof Romaji === 'undefined' || !text) return '';
  for (let i = 0; i < 160 && !tkReady; i++) await new Promise(r => setTimeout(r, 50));
  try { const toks = await tokenizeAsync(text); return toks && toks.length ? Romaji.fromTokens(toks) : ''; } catch { return ''; }
}
let findSeq = 0;   // 自動找和手動搜尋可能同時在跑：以最後開始的那次為準
async function runFind(want) {
  const seq = ++findSeq;
  const status = $('#fStatus');
  if (!want.track) { status.textContent = '請輸入歌名。'; return null; }
  status.textContent = `搜尋中：${want.track}${want.artist ? ' / ' + want.artist : ''}…`;
  $('#fResults').innerHTML = '';
  const id = song.id;
  if (id) { ytmInfo(id); ccInfo(id); }   // 這部影片自己的 YouTube Music 歌詞、字幕：跟 LRCLIB 同時問
  let lrcErr = null;
  // 先放在區域變數：搜尋還沒回來就換歌時，不能把上一首的結果蓋到 findResults（refineByDuration 會拿去套用）
  let found;
  try {
    found = await LRCLIB.find({ ...want, roma: romaOf, ytm: ytmSong(id) });
    lrcErr = found.error || null;   // LRCLIB 連不上，但 YouTube Music 有找到
  } catch (err) {
    found = []; lrcErr = err;
  }
  if (id !== song.id || seq !== findSeq) return null;
  results.list = found;
  // 這部影片自己的 YouTube Music 歌詞放前面：排序條件都一樣時優先
  const keep = { want: found.want, tried: found.tried, names: found.names, roma: found.roma };
  const w0 = found.want || want;
  const own = id ? await ytmInfo(id) : null;
  if (id !== song.id || seq !== findSeq) return null;
  if (own && own.lyrics) results.list = Object.assign(LRCLIB.rank([ytmEntry(own), ...results.list], { ...w0, duration: want.duration }), keep);
  // 影片本身的字幕（日文字幕直接當歌詞；其他字幕拿時間對上面找到的歌詞）
  if (id) {
    status.textContent = '看看影片有沒有字幕…';
    const ccE = await ccCands(id, { ...w0, title: want.title, author: want.author, duration: want.duration }, results.list).catch(() => []);
    if (id !== song.id || seq !== findSeq) return null;
    if (ccE.length) {
      results.list = Object.assign(LRCLIB.rank([...ccE, ...results.list], { ...w0, duration: want.duration }), keep);
    }
  }
  if (lrcErr && !results.list.length) {
    status.textContent = `連不到 LRCLIB（${lrcErr.message}）。檢查網路後再按一次搜尋。`;
    $('#findTab').textContent = '找歌詞';
    return null;
  }
  renderFound();
  const fw = results.list.want;
  const used = fw && fw.byAi
    ? `（AI 從影片標題認出「${fw.track}${fw.artist ? ' / ' + fw.artist : ''}」）`
    : fw && (fw.track !== want.track || fw.artist !== want.artist || (want.hints && want.hints.length))
      ? `（用「${fw.track}${fw.artist ? ' / ' + fw.artist : ''}」找到的結果最好）` : '';
  const romaNote = results.list.roma ? `（也用拼音「${results.list.roma}」搜尋）` : '';
  const ytmN = results.list.filter(r => r.src === 'ytm').length;
  const ccR = results.list.find(r => r.src === 'cc');
  const ytmNote = (ytmN ? `（其中 ${ytmN} 筆來自 YouTube Music）` : '') +
    (ccR ? (ccR.ccKind === 'ja' ? '（第一筆是這部影片的日文字幕）' : `（第一筆用了這部影片的字幕「${ccR.ccTrack}」的時間）`) : '');
  const from = [ytmN && 'YouTube Music', ccR && '影片字幕'].filter(Boolean).join('和');
  status.textContent = (lrcErr ? `LRCLIB 連不上（${lrcErr.message}）${from ? `，只列出${from}的歌詞` : ''}。` : '') + (results.list.length
    ? `找到 ${results.list.length} 筆${ytmNote}${used}${romaNote}，點一筆套用（綠色「同步」＝有時間軸）。`
    : `沒找到${romaNote}。試試只填歌名、用日文原名，或到「設定 → 編輯／貼上歌詞」貼上。`);
  return results.list;
}
async function manualFind() {
  userPicked();
  const want = { track: $('#fTrack').value.trim(), artist: $('#fArtist').value.trim(), duration: Math.round(videoDuration()) || 0 };
  // 正在播的影片標題：同名的歌很多、又沒填歌手時，用標題裡的歌手來分
  if (song.id && info.title) want.video = { title: info.title, author: finder.want && finder.want.id === song.id ? finder.want.author : '' };
  if (want.artist && want.artist === finder.artistGuess) want.artistGuess = true;
  // 歌名欄貼的是整串長標題：也先請 AI 分出歌名和歌手
  if (want.track && LRCLIB.isLong(want.track)) {
    const id = song.id;
    const t = await askAiSongName(want.track, want.artist, want.duration);
    if (id !== song.id) return;
    if (t) {
      const title = want.track, author = want.artist;
      const plan = await LRCLIB.aiPlan(t, title, author, romaOf);
      if (id !== song.id) return;
      Object.assign(want, plan, { title, author, artistKnown: want.artistGuess ? '' : author });
      $('#fTrack').value = want.track; $('#fArtist').value = want.artist; finder.artistGuess = null;
      const list = await runFind(want);
      // 最後用的是別的歌名（例如標題裡的日文歌名）：欄位跟著換；這段時間使用者自己改過就不動
      if (list && list.want && id === song.id && $('#fTrack').value === want.track && $('#fArtist').value === want.artist) {
        $('#fTrack').value = list.want.track; $('#fArtist').value = list.want.artist;
      }
      return list;
    }
  }
  return runFind(want);
}
// 「自動找歌詞還沒開始」只在影片剛載入的 10 秒內算在找（沒有標題、網路失敗時自動找歌詞不會開始，不要讓儲存白等 30 秒）
export const lyricsPending = () => !!song.id && (finder.busy > 0 ||
  (finder.doneFor !== song.id && !store.peek('library', {})[song.id] && Date.now() - song.loadedAt < 10000));
// 等這首的歌詞：有歌詞 → true；換歌、找完了還是沒有、或逾時 → false
export function waitForLyrics(id, ms = 30000) {
  const t0 = Date.now();
  return new Promise((res) => {
    const check = () => {
      if (id !== song.id) return res(false);
      if (hasLyrics()) return res(true);
      if (!lyricsPending() || Date.now() - t0 > ms) return res(false);
      setTimeout(check, 300);
    };
    check();
  });
}

export function initFinder() {
  $('#fSearch').onclick = async () => {
    finder.busy++;
    try { return await manualFind(); }
    finally { finder.busy--; }
  };
  $('#fArtist').addEventListener('input', () => { finder.artistGuess = null; });
  for (const el of ['#fTrack', '#fArtist']) $(el).onkeydown = (e) => { if (e.key === 'Enter') $('#fSearch').click(); };
}
