// 解析 YouTube 網頁裡的資料（搜尋結果、登入的帳號）。純函式，電腦版（yt-auth.ts）、手機版（shim.ts）、擴充功能共用。

// YouTube 的文字欄位有好幾種寫法：字串、{simpleText}、{content}、{runs:[{text}]}
const text = (t) => !t ? '' : typeof t === 'string' ? t
  : t.simpleText || t.content || (Array.isArray(t.runs) ? t.runs.map(r => (r && r.text) || '').join('') : '');

// 從網頁 HTML 取出 ytInitialData（網頁自己用來畫畫面的資料）
function initialData(html) {
  html = String(html || '');
  // 桌面版：var ytInitialData = {...};</script>
  let m = html.match(/(?:var\s+ytInitialData|window\[["']ytInitialData["']\])\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/);
  if (m) { try { return JSON.parse(m[1]); } catch { /* 試下一種 */ } }
  // 手機版：var ytInitialData = '\x7b\x22...';（跳脫過的字串）
  m = html.match(/var\s+ytInitialData\s*=\s*'((?:[^'\\]|\\.)*)'/);
  if (m) {
    try {
      const s = m[1].replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\(.)/g, '$1');
      return JSON.parse(s);
    } catch { /* 看不懂 */ }
  }
  return null;
}

// 一般影片（舊版、手機版的寫法）
function fromVideoRenderer(v) {
  if (!v || !v.videoId) return null;
  if (v.navigationEndpoint && v.navigationEndpoint.reelWatchEndpoint) return null;     // Shorts
  const length = text(v.lengthText);
  return {
    id: v.videoId,
    title: text(v.title || v.headline),
    channel: text(v.ownerText || v.longBylineText || v.shortBylineText),
    length,
    views: text(v.shortViewCountText || v.viewCountText),
    ago: text(v.publishedTimeText),
    live: !length,
  };
}
// 新版的寫法（lockupViewModel）：只要影片，不要播放清單、合輯
function fromLockup(v) {
  if (!v || !v.contentId || !/VIDEO/.test(v.contentType || '')) return null;
  const meta = (v.metadata && v.metadata.lockupMetadataViewModel) || {};
  const rows = ((((meta.metadata || {}).contentMetadataViewModel) || {}).metadataRows || [])
    .map(r => (r.metadataParts || []).map(p => text(p.text)).filter(Boolean));
  let length = '';
  JSON.stringify(v.contentImage || {}, (k, x) => {
    if (!length && typeof x === 'string' && /^\d{1,2}(:\d{2}){1,2}$/.test(x)) length = x;
    return x;
  });
  return {
    id: v.contentId,
    title: text(meta.title),
    channel: (rows[0] || [])[0] || '',
    length,
    views: (rows[1] || [])[0] || '',
    ago: (rows[1] || [])[1] || '',
    live: !length,
  };
}

// 搜尋結果網頁 → [{ id, title, channel, length, views, ago, live }]（依網頁上的順序，不含廣告和 Shorts）
const SKIP = /^(adSlotRenderer|promoted|searchPyvRenderer|reelShelfRenderer|reelItemRenderer|shortsLockupViewModel|movieRenderer|secondarySearchContainerRenderer)/i;
function searchResults(html, max = 30) {
  const data = initialData(html);
  if (!data) return null;
  const out = [], seen = new Set();
  const add = (v) => {
    if (!v || !/^[\w-]{11}$/.test(v.id) || seen.has(v.id)) return;
    seen.add(v.id); out.push(v);
  };
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 60 || out.length >= max) return;
    if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
    for (const [k, v] of Object.entries(o)) {
      if (SKIP.test(k)) continue;
      if (k === 'videoRenderer' || k === 'compactVideoRenderer' || k === 'videoWithContextRenderer') { add(fromVideoRenderer(v)); continue; }
      if (k === 'lockupViewModel') { add(fromLockup(v)); continue; }
      walk(v, depth + 1);
    }
  };
  walk(data, 0);
  return out;
}

// 帳號選單（/getAccountSwitcherEndpoint，開頭有 )]}'）→ { name, handle }，看不懂回 null
function accountInfo(body) {
  let j;
  try { j = JSON.parse(String(body || '').replace(/^\)\]\}'\s*/, '')); } catch { return null; }
  let first = null, sel = null;
  const walk = (x, d) => {
    if (!x || typeof x !== 'object' || d > 40 || sel) return;
    if (Array.isArray(x)) { x.forEach(y => walk(y, d + 1)); return; }
    if (x.accountName) {
      const a = { name: text(x.accountName), handle: text(x.channelHandle) };
      if (!first) first = a;
      if (x.isSelected) sel = a;
    }
    for (const v of Object.values(x)) walk(v, d + 1);
  };
  walk(j, 0);
  return sel || first;
}

// YouTube 首頁：Premium 會員左上角是「YouTube Premium」的標誌
const isPremium = (html) => /"iconType"\s*:\s*"YOUTUBE_PREMIUM(_STANDALONE)?_LOGO"/.test(String(html || ''));

// getAccountSwitcherEndpoint 的回應（前面有 )]}' 防護字串）是不是正常的 JSON
function parsesAsJson(body) {
  try { JSON.parse(String(body || '').replace(/^\)\]\}'\s*/, '')); return true; } catch { return false; }
}


// ============ YouTube Music（music.youtube.com 的內部介面 youtubei/v1） ============
// 用途：從影片 ID 取得乾淨的歌名／歌手／專輯、歌詞（有時間軸的優先）、播放清單／專輯的歌曲。
// 這裡只負責「要送什麼」和「看懂回來的資料」；真正連線由呼叫的人提供 call(ep, payload) → JSON，
// 電腦版（desktop/yt-auth.ts）直接連，手機版（web/shim.ts）透過雲端小幫手轉送。這不是公開的 API，格式可能會變，看不懂就當作沒有。

const ymd = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');
// 送出的內容：WEB_REMIX＝網頁版 YouTube Music；ANDROID_MUSIC＝手機 App（只有它會給歌詞時間軸）
// 平常用日文介面（歌名、歌手是日文原名）；tw＝台灣中文介面，搜尋結果不一樣，有些歌只有這樣才搜得到
function musicPayload(body: Record<string, unknown>, mobile = false, tw = false) {
  const loc = tw ? { hl: 'zh-TW', gl: 'TW' } : { hl: 'ja', gl: 'JP' };
  const client = mobile
    ? { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', ...loc }
    : { clientName: 'WEB_REMIX', clientVersion: `1.${ymd()}.01.00`, ...loc };
  return { context: { client, user: {} }, ...body };
}

// 在整包資料裡找某個名字的物件（深度優先）
function findAll(o, key, out = [], depth = 0) {
  if (!o || typeof o !== 'object' || depth > 80) return out;
  if (Array.isArray(o)) { for (const x of o) findAll(x, key, out, depth + 1); return out; }
  for (const [k, v] of Object.entries(o)) {
    if (k === key && v && typeof v === 'object') out.push(v);
    findAll(v, key, out, depth + 1);
  }
  return out;
}
const pageType = (be) => ((((be || {}).browseEndpointContextSupportedConfigs || {}).browseEndpointContextMusicConfig || {}).pageType || '').replace(/^MUSIC_PAGE_TYPE_/, '');
const lenSec = (s) => {
  s = String(s || '').trim();
  if (!/^\d+(:\d{1,2}){1,2}$/.test(s)) return 0;
  return s.split(':').reduce((a, b) => a * 60 + +b, 0);
};
const SEP_RUN = /^\s*(•|·|&|＆|,|，|、|and|x|×)\s*$/i;

// 「歌手 • 專輯 • 3:45」這種一串文字（runs）→ { artists, album, length }
// 第一段（第一個 • 之前）是歌手；後面有專輯連結的是專輯、像 3:45 的是長度，其他（播放次數、年份）不要
function byline(runs) {
  const segs = [[]];
  for (const r of runs || []) {
    if (r && /^\s*•\s*$/.test(r.text || '')) segs.push([]);
    else if (r) segs[segs.length - 1].push(r);
  }
  const artists = [];
  let album = '', length = '';
  segs.forEach((seg, i) => {
    for (const r of seg) {
      const t = String(r.text || '').trim();
      if (!t || SEP_RUN.test(t)) continue;
      const be = r.navigationEndpoint && r.navigationEndpoint.browseEndpoint;
      const pt = pageType(be);
      if (be && (/^MPRE/.test(be.browseId || '') || pt === 'ALBUM')) album = t;
      else if (lenSec(t)) length = t;
      else if (i === 0 || (be && /ARTIST|USER_CHANNEL/.test(pt))) artists.push(t);
    }
  });
  return { artists, album, length };
}

// 播放器旁邊的「下一首」清單（next 的回應）裡，找到這部影片的資料
// → { ok, id, title, artist, artists, album, length(秒), type: ATV(歌曲)/OMV(官方 MV)/UGC(一般影片)…, lyricsId }
function musicVideo(json, id) {
  const all = findAll(json, 'playlistPanelVideoRenderer');
  const v = all.find(x => x.videoId === id) || (all[0] && !id ? all[0] : null);
  const lyricsEp = findAll(json, 'browseEndpoint').find(b => pageType(b) === 'TRACK_LYRICS');
  if (!v) return { ok: false, id, lyricsId: lyricsEp ? lyricsEp.browseId : '' };
  const b = byline((v.longBylineText || v.shortBylineText || {}).runs);
  const cfg = JSON.stringify(v.navigationEndpoint || {}).match(/"musicVideoType":"MUSIC_VIDEO_TYPE_(\w+)"/);
  return {
    ok: true, id: v.videoId,
    title: text(v.title),
    artists: b.artists, artist: b.artists.join('、'),
    album: b.album,
    length: lenSec(text(v.lengthText)) || lenSec(b.length),
    type: cfg ? cfg[1] : '',
    lyricsId: lyricsEp ? lyricsEp.browseId : '',
  };
}

const fmtTime = (ms) => {
  const t = Math.max(0, ms) / 1000, m = Math.floor(t / 60), s = t - m * 60;
  return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
};
// 歌詞頁（browse MPLYt…）→ { synced: LRC 文字或 ''、plain: 純文字、source: 「提供元: Musixmatch」之類 }，沒有歌詞回 null
function musicLyrics(json) {
  const data = findAll(json, 'lyricsData').find(d => Array.isArray(d.timedLyricsData));
  if (data && Array.isArray(data.timedLyricsData) && data.timedLyricsData.length) {
    const rows = data.timedLyricsData;
    const plain = rows.map(r => r.lyricLine || '').join('\n').trim();
    const timed = rows.every(r => r.cueRange && r.cueRange.startTimeMilliseconds !== undefined);
    const synced = timed ? rows.map(r => fmtTime(+r.cueRange.startTimeMilliseconds) + (r.lyricLine || '').trim()).join('\n') : '';
    return plain ? { synced, plain, source: text(data.sourceMessage) || '' } : null;
  }
  const shelf = findAll(json, 'musicDescriptionShelfRenderer')[0];
  const plain = shelf ? text(shelf.description).trim() : '';
  return plain ? { synced: '', plain, source: text(shelf.footer) || '' } : null;
}

// 清單裡的一首（搜尋結果、播放清單、專輯共用）→ { id, title, channel(歌手), artist, album, length('3:45') }
function musicItem(v, albumName = '') {
  const cols = (v.flexColumns || []).map(c => ((c.musicResponsiveListItemFlexColumnRenderer || {}).text || {}).runs || []);
  const fixed = (v.fixedColumns || []).map(c => text(((c.musicResponsiveListItemFixedColumnRenderer || {}).text)));
  let id = (v.playlistItemData || {}).videoId || '';
  if (!id) for (const r of cols[0] || []) { const w = r.navigationEndpoint && r.navigationEndpoint.watchEndpoint; if (w && w.videoId) { id = w.videoId; break; } }
  if (!/^[\w-]{11}$/.test(id)) return null;
  const rest = [];
  cols.slice(1).forEach((runs, i) => { if (i) rest.push({ text: ' • ' }); rest.push(...runs); });
  const b = byline(rest);
  const length = b.length || fixed.find(t => lenSec(t)) || '';
  const artist = b.artists.join('、');
  return { id, title: (cols[0] || []).map(r => r.text || '').join('').trim(), channel: artist, artist, album: b.album || albumName || '', length };
}
// 搜尋「歌曲」的結果 → [musicItem]
function musicSongs(json) {
  return findAll(json, 'musicResponsiveListItemRenderer').map(v => musicItem(v)).filter(Boolean);
}
// 播放清單／專輯頁（browse VL… 或 MPREb…）→ { title, items:[musicItem] }
function musicList(json) {
  let title = '';
  for (const k of ['musicResponsiveHeaderRenderer', 'musicDetailHeaderRenderer', 'musicEditablePlaylistDetailHeaderRenderer', 'musicImmersiveHeaderRenderer']) {
    const h = findAll(json, k)[0];
    if (h && text(h.title)) { title = text(h.title); break; }
  }
  if (!title) title = (((json || {}).microformat || {}).microformatDataRenderer || {}).title || '';
  const seen = new Set();
  // 專輯頁的歌只放在第一個清單（後面的「推薦」是輪播，不是 musicResponsiveListItemRenderer）
  const items = musicSongs(json).filter(x => !seen.has(x.id) && seen.add(x.id));
  if (!title && items.length) {
    const al = items.map(x => x.album).filter(Boolean);
    if (al.length > items.length / 2 && al.every(a => a === al[0])) title = al[0];
  }
  return { title, items };
}

const mnorm = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[\s　・\-–—'"’!！?？、。,.()（）「」『』【】\[\]~〜]/g, '');

// ---- 電腦版、手機版、擴充功能都用的流程（call(ep, payload) 由呼叫的人提供）----
async function musicGetLyrics(lyricsId, call) {
  if (!lyricsId) return null;
  let ly = null;
  try { ly = musicLyrics(await call('browse', musicPayload({ browseId: lyricsId }, true))); } catch { /* 改用網頁版的再試 */ }
  if (ly && ly.synced) return ly;
  try { return musicLyrics(await call('browse', musicPayload({ browseId: lyricsId }, false))) || ly; } catch { return ly; }
}
// 影片 ID → 歌曲資料＋這部影片自己的歌詞
async function musicInfo(id, call) {
  const n = await call('next', musicPayload({ videoId: id, isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL' }));
  const v = musicVideo(n, id);
  return { ...v, lyrics: await musicGetLyrics(v.lyricsId, call) };
}
// 用歌名＋歌手在 YouTube Music 找「歌曲」版本，拿它的歌詞（MV、翻唱影片通常沒有時間軸歌詞，歌曲版才有）
// 找法（跟 LRCLIB 的「歌名＋歌手」／「只用歌名」比較同一個想法）：
//   1. 「歌名 歌手」用日文、台灣中文兩種介面各搜一次（搜尋結果不一樣；中文介面的歌手名常是羅馬拼音，例如 Wasureranneyo）
//   2. 都找不到歌名、歌手都對得上的歌，再「只用歌名」搜
//   3. 歌名對得上的依序打開（最多 4 首），用日文介面回來的歌手名（漢字）再比一次歌手：
//      有歌詞、歌手也對上的就用它；都對不上，就用第一首有歌詞的。翻唱、Remix、伴奏排最後。
//   4. 還是沒有：YouTube Music 的搜尋結果每次不太一樣（有的歌只在某些地區搜得到），換「歌手 歌名」的順序再搜一次
// 回傳格式同 musicInfo；找不到有歌詞的回 null
const SONGS_ONLY = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';
const COVER = /cover|remix|karaoke|instrumental|off\s*vocal|music\s*box|カバー|カラオケ|オルゴール|歌ってみた|翻唱|伴奏/i;
async function musicFind(track, artist, call) {
  track = String(track || '').trim(); artist = String(artist || '').trim();
  if (!mnorm(track)) return null;
  const nt = mnorm(track), na = mnorm(artist);
  const nameOk = (x) => { const t = mnorm(x.title); return !!t && (t === nt || t.includes(nt) || nt.includes(t)); };
  const artOk = (x) => !na || [x.artist, ...String(x.artist || '').split('、')].some(a => { const n = mnorm(a); return n && (n.includes(na) || na.includes(n)); });
  const params = decodeURIComponent(SONGS_ONLY);
  const search = ([query, tw]) => call('search', musicPayload({ query: query.slice(0, 150), params }, false, tw)).then(musicSongs).catch(() => []);
  const tried = new Set();
  let fallback = null;
  // 幾份結果交錯合併（各自的前幾名優先），只留歌名對得上、還沒試過的；歌手對上的排前面，翻唱排後面
  const pick = (lists) => {
    const seen = new Set(), cands = [];
    for (let i = 0; i < 20; i++) for (const l of lists) { const x = l[i]; if (x && nameOk(x) && !seen.has(x.id) && !tried.has(x.id)) { seen.add(x.id); cands.push(x); } }
    return cands.sort((a, b) => (+artOk(b) - +artOk(a)) || (+COVER.test(a.title) - +COVER.test(b.title)));
  };
  const open = async (cands, max) => {
    for (const c of cands.slice(0, max)) {
      tried.add(c.id);
      const info = await musicInfo(c.id, call).catch(() => null);
      if (!info || !info.lyrics) continue;
      if (!info.ok) Object.assign(info, { ok: true, id: c.id, title: c.title, artist: c.artist, album: c.album, length: lenSec(c.length) });
      if (artOk(info) && !COVER.test(info.title)) return info;
      if (!fallback) fallback = info;
    }
    return null;
  };
  const q = `${track} ${artist}`.trim();
  let lists = await Promise.all([[q, false], [q, true]].map(search));
  if (na && !lists.some(l => l.slice(0, 10).some(x => nameOk(x) && artOk(x)))) lists = lists.concat(await Promise.all([[track, false], [track, true]].map(search)));
  const hit = await open(pick(lists), 4);
  if (hit || !na) return hit || fallback;
  const again = await Promise.all([[`${artist} ${track}`, false], [`${artist} ${track}`, true], [q, true]].map(search));
  return (await open(pick(again), 3)) || fallback;
}
// 長的播放清單「下一批歌」的接續碼，沒有回 ''。只看歌曲清單本身的（頁面最外層的接續碼是下面的推薦，不是歌）
function listNext(json) {
  const shelf = findAll(json, 'musicPlaylistShelfRenderer')[0] || findAll(json, 'musicPlaylistShelfContinuation')[0] || (json || {}).onResponseReceivedActions;
  const cmd = findAll(findAll(shelf, 'continuationItemRenderer').pop(), 'continuationCommand').find(c => typeof c.token === 'string');
  const old = findAll(shelf, 'nextContinuationData')[0];
  return (cmd && cmd.token) || (old && typeof old.continuation === 'string' && old.continuation) || '';
}
// 播放清單（list=PL…、OLAK5uy_…（專輯）、RDCLAK5uy_…）或專輯頁（browse/MPREb_…）→ { title, items, why }
async function musicPlaylist({ list, browse }, call) {
  const browseId = browse && /^MPRE[\w-]+$/.test(browse) ? browse : list && /^[\w-]+$/.test(list) ? 'VL' + list : '';
  if (!browseId) return { title: '', items: [], why: '看不出是哪個播放清單' };
  let j = await call('browse', musicPayload({ browseId }));
  const r = musicList(j);
  // 一次最多給 100 首左右，後面的要用「接續碼」再問；中途失敗就用已經讀到的，more 告訴畫面沒讀完
  const seen = new Set(r.items.map(x => x.id)), used = new Set();
  let next = r.items.length ? listNext(j) : '', more = false;
  for (let i = 0; next && !used.has(next); i++) {
    more = i >= 50;   // 上限（約 5000 首），避免一直讀下去
    if (more) break;
    used.add(next);
    try { j = await call('browse', musicPayload({ continuation: next })); } catch { more = true; break; }
    for (const x of musicSongs(j)) if (!seen.has(x.id)) { seen.add(x.id); r.items.push(x); }
    next = listNext(j);
  }
  return { ...r, more, why: r.items.length ? '' : '這個播放清單是空的、不公開，或 YouTube Music 打不開它' };
}

// ---------- 影片字幕（給歌詞用） ----------
// 用 Android 版 YouTube 的 player 介面問字幕清單（網頁版給的字幕網址要另外的驗證碼，Android 版的可以直接下載）
const CC_CLIENT = { clientName: 'ANDROID', clientVersion: '20.10.38', hl: 'ja', gl: 'JP' };
function playerPayload(videoId) { return { context: { client: CC_CLIENT }, videoId, contentCheckOk: true, racyCheckOk: true }; }
// player 的回應 → [{ lang, name, asr（自動產生）, url }]。網址只收 www.youtube.com/api/timedtext
function captionTracks(j) {
  const r = (((j || {}).captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks;
  if (!Array.isArray(r)) return [];
  const out = [];
  for (const t of r) {
    let u;
    try { u = new URL(String(t.baseUrl || '')); } catch { continue; }
    if (u.protocol !== 'https:' || u.hostname !== 'www.youtube.com' || u.pathname !== '/api/timedtext' || u.port || u.username || u.password) continue;
    if (/(^|&)exp=xpe/.test(u.search.slice(1))) continue;   // 要驗證碼才能下載的
    if (u.searchParams.has('tlang')) continue;               // 自動翻譯的字幕（不用）
    u.searchParams.delete('fmt'); u.searchParams.set('fmt', 'json3');
    // 自動產生的字幕：kind 欄位、網址的 kind=asr、或 vssId 是「a.」開頭，任何一個符合就算
    const asr = String(t.kind || '').toLowerCase() === 'asr' || u.searchParams.get('kind') === 'asr' || /^a\./.test(String(t.vssId || ''));
    out.push({ lang: String(t.languageCode || ''), name: text(t.name), asr, url: u.toString() });
  }
  return out;
}
// 字幕內容（json3）→ [{ s, e（秒）, text, segs: [{ t（秒）, text }] }]。自動產生的字幕每個詞有自己的時間
function timedText(j) {
  const ev = (j && Array.isArray(j.events)) ? j.events : [];
  const out = [];
  for (const e of ev) {
    if (!e || !Array.isArray(e.segs)) continue;
    const s = (Number(e.tStartMs) || 0) / 1000;
    e.segs = e.segs.filter(g => g && typeof g === 'object');
    const segs = e.segs.map(g => ({ t: s + (Number(g.tOffsetMs) || 0) / 1000, text: String(g.utf8 || '') }))
      .filter(g => g.text && g.text !== '\n');
    const t = e.segs.map(g => String(g.utf8 || '')).join('').trim();
    if (!t) continue;
    out.push({ s: Math.round(s * 1000) / 1000, e: Math.round((s + (Number(e.dDurationMs) || 0) / 1000) * 1000) / 1000, text: t, segs });
  }
  return out;
}
const isJaLang = (l) => /^ja(\b|-|_|$)/i.test(l || '');
// 要下載哪幾個字幕（最多三個）：人工上傳的日文字幕排第一（直接當歌詞）；人工上傳的中文字幕（當中文翻譯，也拿時間）；
// 再來是只拿時間用的：人工的其他語言（英文優先）。自動產生的字幕、自動翻譯的字幕都不用（時間不準）
const ZH_PREF = ['zh-tw', 'zh-hant', 'zh-hk', 'zh', 'zh-cn', 'zh-hans', 'zh-sg'];
const zhRank = (l) => { const i = ZH_PREF.indexOf(String(l || '').toLowerCase()); return i < 0 ? (/^zh/i.test(l || '') ? ZH_PREF.length : -1) : i; };
function pickTracks(tracks) {
  const ja = tracks.find(t => !t.asr && isJaLang(t.lang));
  const zh = tracks.filter(t => !t.asr && zhRank(t.lang) >= 0).sort((a, b) => zhRank(a.lang) - zhRank(b.lang))[0];
  const pref = (t) => (/^en/i.test(t.lang) ? 0 : 1);
  const others = ja && zh ? 0 : ja || zh ? 1 : 2;   // 人工的其他語言字幕：只拿時間，日文、中文都有就不用
  const manual = tracks.filter(t => !t.asr && t !== ja && t !== zh && zhRank(t.lang) < 0).sort((a, b) => pref(a) - pref(b)).slice(0, others);
  // 自動產生的字幕（含自動翻譯）時間不準（使用者實測），一律不用
  return [...(ja ? [ja] : []), ...(zh ? [zh] : []), ...manual];
}

export { text, initialData, searchResults, accountInfo, isPremium, parsesAsJson,
  musicPayload, musicVideo, musicLyrics, musicSongs, musicList, musicInfo, musicFind, musicPlaylist,
  playerPayload, captionTracks, timedText, pickTracks, isJaLang, zhRank };
