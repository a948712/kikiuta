/* Kikiuta 擴充功能：所有對外連線都在背景程式（background.ts）裡做。
 * 擴充功能有 host_permissions，可以直接連 LRCLIB、Jisho、Google 翻譯、YouTube Music，不用雲端小幫手。 */
import * as LRCLIB from '../core/lrclib.ts';
import { googleZhUrl, jotoba, lookupWord, parseGoogleZh } from '../shared/dictionary.ts';
import * as YTParse from '../shared/ytparse.ts';

const UA_NOTE = 'Kikiuta browser extension (https://github.com/a948712/kikiuta)';

async function getJSON(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// ---- LRCLIB：core/lrclib.ts 會呼叫 fetchFn('/lrclib/search?...')，這裡換成真正的網址 ----
const lrclibFetch = (u) => fetch('https://lrclib.net/api/' + u.replace(/^\/lrclib\//, ''), { headers: { 'Lrclib-Client': UA_NOTE } });

// ---- YouTube Music 內部介面：Origin／Referer 由 background.ts 的 declarativeNetRequest 規則補上 ----
async function ytmCall(ep, payload) {
  if (!/^(next|browse|search)$/.test(ep)) throw new Error('bad endpoint');
  return getJSON(`https://music.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
    method: 'POST', credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
function timeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t;
  return Promise.race([p, new Promise<null>((res) => { t = setTimeout(() => res(null), ms); })]).finally(() => clearTimeout(t));
}

// 換成跟 LRCLIB 結果一樣的格式（跟桌面版的 ytmEntry 一樣）
function ytmEntry(m) {
  const ly = m.lyrics || {};
  return {
    id: 'ytm:' + m.id, src: 'ytm', ytmType: m.type || '', ytmSource: ly.source || '',
    trackName: m.title || '', artistName: m.artist || '', albumName: m.album || '', duration: m.length || 0,
    syncedLyrics: ly.synced || null, plainLyrics: ly.plain || '', instrumental: false,
  };
}
const ytmClean = (m) => !!(m && m.ok !== false && m.title && m.artist && /^(ATV|OMV|OFFICIAL_SOURCE_MUSIC)$/.test(m.type || '') && !LRCLIB.isLong(m.title));

// 自動找歌詞：流程同桌面版 autoFind／runFind
// 回傳 { want, results:[…排序好], pick: 自動套用的索引或 -1, note, error }
// artistGuess：artist 是上次自動找時猜的（使用者沒改過），搜尋時先只用歌名
// opts.songFn(id, title, author, duration)：AI 從影片標題認歌名歌手（有填 AI 金鑰才有）；opts.roma(text)：轉成羅馬拼音
export async function findLyrics({ id, title, author, duration, track, artist, artistGuess }, opts: { songFn?: ((id, title, author, duration) => Promise<any>) | null; roma?: (text: string) => Promise<string>; music?: Pick<typeof YTParse, 'musicInfo' | 'musicFind'> } = {}) {
  const music = opts.music || YTParse;   // 測試時換成假的
  let want;
  let note = '';
  if (track) want = { track, artist: artist || '', duration: Math.round(duration) || 0, artistGuess: !!artistGuess };
  else {
    want = LRCLIB.parseTitle(title, author);
    want.duration = Math.round(duration) || 0;
    want.title = title; want.author = author || '';
  }
  // 1. 這部影片自己在 YouTube Music 的資料（歌名歌手、歌詞）
  const own = id ? await timeout(music.musicInfo(id, ytmCall).catch(() => null), 15000) : null;
  const clean = !track && ytmClean(own);
  if (clean) {
    want = { track: own.title, artist: own.artist, duration: want.duration };
    note = 'YouTube Music 認得這首歌。';
  }
  // 2. YouTube Music 不認得、標題要用猜的：有 AI 就請 AI 認歌名歌手，跟規則拆的一起比分
  let song = null;
  if (!track && !clean && opts.songFn) {
    song = await timeout(opts.songFn(id, title, author, want.duration).catch(() => null), 30000);
    if (song && song.track) Object.assign(want, await LRCLIB.aiPlan(song, title, author, opts.roma)); else song = null;
  }
  // 3. LRCLIB＋YouTube Music 的歌曲版（這部影片自己就有時間軸歌詞時不用另外找）
  const ytm = own && own.lyrics && own.lyrics.synced ? null : async (t, a) => {
    const f = await timeout(music.musicFind(t, a, ytmCall).catch(() => null), 25000);
    return f && f.lyrics && f.id !== id ? ytmEntry(f) : null;
  };
  let list: any[] & { want?: any; error?: Error } = [], lrcErr = null;
  try {
    list = await LRCLIB.find({ ...want, roma: opts.roma, ytm }, lrclibFetch);
    lrcErr = list.error || null;
  } catch (err) { lrcErr = err; }
  const w0 = list.want || want;
  if (song) {
    note = `🤖 AI 認出「${song.track}${song.artist ? ' / ' + song.artist : ''}」`
      + (w0.byAi || !list.length ? '。' : `，比較後採用結果最好的「${w0.track}${w0.artist ? ' / ' + w0.artist : ''}」。`);
  }
  // 4. 這部影片自己的 YouTube Music 歌詞放前面
  const extra = own && own.lyrics ? [ytmEntry(own)] : [];
  const finalWant = { ...w0, duration: want.duration };
  const results = extra.length ? LRCLIB.rank([...extra, ...list], finalWant) : list;
  const pick = LRCLIB.pick(results, finalWant);
  return {
    want: { track: w0.track || '', artist: w0.artist || '', duration: want.duration, artistGuess: !clean && !song && (!track || !!artistGuess) },
    results: results.slice(0, 30).map(r => ({
      id: r.id, src: r.src || 'lrclib', trackName: r.trackName, artistName: r.artistName, albumName: r.albumName,
      duration: r.duration, diff: r.diff, ja: r.ja, syncedLyrics: r.syncedLyrics || null, plainLyrics: r.plainLyrics || '',
      instrumental: !!r.instrumental, ytmSource: r.ytmSource || '',
    })),
    pick, note,
    error: lrcErr && !results.length ? lrcErr.message : '',
  };
}

// ---- Google 翻譯（日→繁中；sl='en' 翻英文） ----
const zhCache = new Map();
export async function zh(text, sl = 'ja') {
  const key = sl + '|' + text;
  if (zhCache.has(key)) return zhCache.get(key);
  try {
    const out = parseGoogleZh(await getJSON(googleZhUrl(text, sl, 4000)));
    if (zhCache.size > 800) zhCache.clear();
    zhCache.set(key, out);
    return out;
  } catch { return null; }
}
// 整首翻譯：一次送多行（用換行分隔），回傳跟輸入一樣多行的陣列；對不上就回 null
export async function zhLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i += 40) {
    const chunk = lines.slice(i, i + 40);
    const r = await zh(chunk.join('\n'));
    const got = r && r.text ? r.text.split('\n') : [];
    if (got.length !== chunk.length) {      // 行數對不上：一行一行翻
      for (const l of chunk) { const x = await zh(l); out.push(x ? x.text : ''); }
    } else out.push(...got.map(s => s.trim()));
  }
  return out;
}

// ---- 字典：Jisho（JMdict）；連不上改用 Jotoba ----
const jishoCache = new Map();
let jishoDownUntil = 0;
async function jisho(word) {
  if (jishoCache.has(word)) return jishoCache.get(word);
  let data = null;
  if (Date.now() > jishoDownUntil) {
    try { const j = await getJSON('https://jisho.org/api/v1/search/words?keyword=' + encodeURIComponent(word)); if (Array.isArray(j.data)) data = j.data; }
    catch { jishoDownUntil = Date.now() + 10 * 60 * 1000; }
  }
  if (!data) {
    try { data = (await jotoba(word)).data; } catch (err) { return { error: err.message }; }
  }
  data = data.slice(0, 6);
  if (jishoCache.size > 500) jishoCache.clear();
  jishoCache.set(word, data);
  return data;
}

export const lookup = (w, useZh = true) => lookupWord(w, { jisho, zh: useZh ? zh : null });
