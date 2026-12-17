/* Kikiuta 擴充功能的背景程式。
 * Edge／Chrome：Manifest V3 service worker（用 importScripts 載入其他檔）。
 * Firefox：背景頁，其他檔由 manifest 的 background.scripts 先載入。 */
/* global KikiutaAPI, KikiutaAI, KikiutaEngine, kuromoji */
'use strict';
// Service worker 沒有 XMLHttpRequest，振假名字典（kuromoji）用它讀檔：用 fetch 補一個最小的
if (typeof XMLHttpRequest === 'undefined') {
  self.XMLHttpRequest = class KikiutaXhr {
    open(_m, url) { this.url = url; }
    send() {
      fetch(this.url).then(async (r) => {
        this.status = r.status; this.statusText = r.statusText;
        this.response = await r.arrayBuffer();
        if (this.onload) this.onload.call(this);
      }).catch((err) => { if (this.onerror) this.onerror(err); });
    }
  };
}
if (typeof importScripts === 'function' && typeof KikiutaAPI === 'undefined') {
  importScripts('lib/lrc.js', 'lib/lyricclean.js', 'lib/furigana.js', 'lib/jlpt.js', 'lib/kuromoji/build/kuromoji.js',
    'lib/lrclib.js', 'lib/ytparse.js', 'lib/ai.js', 'api.js', 'engine.js');
}
const B = typeof browser !== 'undefined' ? browser : chrome;

// ---- 按工具列圖示打開側邊欄 ----
if (B.sidePanel && B.sidePanel.setPanelBehavior) {
  B.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} else if (B.sidebarAction) {                         // Firefox
  B.action.onClicked.addListener(() => { B.sidebarAction.toggle(); });
}

// ---- YouTube Music 內部介面要看 Origin：擴充功能自己送出的請求（不是分頁送的）補上 music.youtube.com ----
async function setupRules() {
  if (!B.declarativeNetRequest) return;
  const rule = {
    id: 1, priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'origin', operation: 'set', value: 'https://music.youtube.com' },
        { header: 'referer', operation: 'set', value: 'https://music.youtube.com/' },
        { header: 'cookie', operation: 'set', value: 'SOCS=CAI; CONSENT=YES+1' },
        { header: 'accept-language', operation: 'set', value: 'ja,zh-TW;q=0.9' },
      ],
    },
    condition: { urlFilter: '||music.youtube.com/youtubei/', tabIds: [-1], resourceTypes: ['xmlhttprequest', 'other'] },
  };
  // Claude API 看到瀏覽器送的 Origin 會要求這個標頭（金鑰只存在這個瀏覽器、只送去 Anthropic）
  const claude = {
    id: 2, priority: 1,
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'anthropic-dangerous-direct-browser-access', operation: 'set', value: 'true' }] },
    condition: { urlFilter: '||api.anthropic.com/', tabIds: [-1], resourceTypes: ['xmlhttprequest', 'other'] },
  };
  try { await B.declarativeNetRequest.updateSessionRules({ removeRuleIds: [1, 2], addRules: [rule, claude] }); }
  catch (err) { console.warn('Kikiuta: 無法設定 YouTube Music 規則', err); }
}
setupRules();
B.runtime.onInstalled.addListener(setupRules);
if (B.runtime.onStartup) B.runtime.onStartup.addListener(setupRules);

// ---- 側邊欄與影片頁上的字幕都透過這裡連網 ----
B.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== 'string' || !/^(api|eng|ui):/.test(msg.type)) return;
  if (sender.id !== B.runtime.id) return;
  if (msg.type === 'ui:open') { openPanel(sender, msg.tab); reply({ ok: true }); return; }
  const run = {
    'eng:ensure': () => ensure(msg.video || {}),
    'eng:find': () => findFor(msg.video || {}, msg.args || null),
    'eng:apply': () => applyFound(String(msg.id || ''), msg.index | 0),
    'eng:zh': () => ensureZh(String(msg.id || ''), !!msg.forceAi),
    'eng:offset': () => setOffset(String(msg.id || ''), +msg.delta || 0, msg.abs),
    'api:find': () => KikiutaAPI.findLyrics(msg.args || {}, { songFn: msg.aiSong ? aiSongFor : null }),
    'api:ai': () => ai(String(msg.path || ''), msg.body || {}),
    'api:lookup': () => KikiutaAPI.lookup(msg.word || {}, msg.zh !== false),
    'api:zhLines': () => KikiutaAPI.zhLines((msg.lines || []).map(String).slice(0, 400)),
  }[msg.type];
  if (!run) return;
  Promise.resolve().then(run).then(
    (res) => reply({ ok: true, res }),
    (err) => reply({ ok: false, error: (err && err.message) || String(err) }),
  );
  return true;   // 非同步回覆
});

// ---- AI（Gemini／DeepSeek／Claude）：金鑰存在這個瀏覽器的 storage 'aiCfg'，每次請求時交給 ai.js（沿用網頁版） ----
const PROVIDERS = ['gemini', 'deepseek', 'claude'];
const loadAi = async () => (await B.storage.local.get('aiCfg')).aiCfg || {};
async function saveAi(c) {
  const provider = PROVIDERS.includes(c.provider) ? c.provider : (PROVIDERS.find(p => c[p + 'Key']) || 'gemini');
  // content.js 只需要知道「能不能用 AI」，看不到金鑰
  await B.storage.local.set({ aiCfg: c, aiOn: !!c[provider + 'Key'] });
}
async function ai(path, body) {
  if (!/^\/ai\/(config|translate|dict|grammar|song)$/.test(path)) throw new Error('bad path');
  const cfg = await loadAi();
  if (path === '/ai/config' && Object.keys(body).length) {
    if (PROVIDERS.includes(body.provider)) cfg.provider = body.provider;
    for (const pv of PROVIDERS) {
      const k = body[pv + 'Key'];
      if (typeof k === 'string') { if (k.trim()) cfg[pv + 'Key'] = k.trim(); else delete cfg[pv + 'Key']; }
      const m = body[pv + 'Model'];
      if (typeof m === 'string' && /^[\w.\-]{1,60}$/.test(m)) cfg[pv + 'Model'] = m;
    }
    await saveAi(cfg);
  }
  const r = await KikiutaAI.aiRoute(path, { ...body, _cfg: cfg });
  if (r && r._last) { const c = await loadAi(); c.last = { ...(c.last || {}), ...r._last }; await saveAi(c); delete r._last; }
  return r;
}
// 從影片標題認歌名歌手（同桌面版 aiSongFor），結果記在 storage 'aiSong'
async function aiSongFor(vid, title, author) {
  if (!vid || !title || !(await B.storage.local.get('aiOn')).aiOn) return null;
  const { aiSong: cache = {} } = await B.storage.local.get('aiSong');
  if (cache[vid] && cache[vid].title === title) return cache[vid].song;
  let r;
  try { r = await ai('/ai/song', { title, author: author || '' }); } catch { return null; }   // AI 失敗就照原本的方式找
  if (!r || r.error || !r.song) return null;
  cache[vid] = { title, song: r.song, at: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > 300) keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0)).slice(0, keys.length - 300).forEach(k => delete cache[k]);
  await B.storage.local.set({ aiSong: cache });
  return r.song;
}

// ============ 歌詞引擎：不用開側邊欄也會自己找歌詞、加振假名（影片上的「聴」按鈕叫這裡） ============
const VID_RE = /^[\w-]{11}$/;
const getK = async (k, d) => { const r = await B.storage.local.get(k); return r[k] === undefined ? d : r[k]; };
const loadCfg = async () => ({ ...KikiutaEngine.DEF_CFG, ...(await getK('cfg', {})) });
let tkPromise = null;
function tokenizer() {
  if (!tkPromise) {
    tkPromise = new Promise((res) => {
      kuromoji.builder({ dicPath: 'lib/kuromoji/dict/' }).build((err, tk) => {
        if (err) { console.warn('Kikiuta: 振假名字典載入失敗', err); tkPromise = null; res(null); } else res(tk);
      });
    });
  }
  return tkPromise;
}
async function writeOv(id, song) {
  const tk = await tokenizer();
  await B.storage.local.set({ ['ov:' + id]: KikiutaEngine.buildOv(song, tk, new Map()) });
}
async function findFor(video, args) {
  if (!VID_RE.test(video.id || '')) throw new Error('不是影片頁');
  const cfg = await loadCfg(), aiOn = !!(await getK('aiOn', false));
  const useAi = !!(cfg.aiSong && aiOn && !(args && args.track));
  const r = await KikiutaAPI.findLyrics(args ? { id: video.id, duration: video.duration, ...args }
    : { id: video.id, title: video.title, author: video.author, duration: video.duration }, { songFn: useAi ? aiSongFor : null });
  const found = { id: video.id, title: video.title || '', want: r.want, note: r.note || '', error: r.error || '', pick: r.pick, results: r.results, at: Date.now() };
  await B.storage.local.set({ lastFound: found });
  return { want: r.want, note: found.note, error: found.error, pick: r.pick, results: r.results.map(KikiutaEngine.brief) };
}
async function applyFound(id, index) {
  const lf = await getK('lastFound', null);
  if (!lf || lf.id !== id || !lf.results[index]) throw new Error('找不到這筆結果，請重新搜尋');
  const song = KikiutaEngine.prepare(KikiutaEngine.songFromResult(lf.results[index]));
  await B.storage.local.set({ ['song:' + id]: { ...song, title: lf.title, saved: Date.now() }, lastFound: { ...lf, applied: index } });
  await writeOv(id, song);
  const cfg = await loadCfg();
  if (cfg.ovZh || cfg.listZh) ensureZh(id).catch(() => {});
  return { track: song.track, artist: song.artist, src: song.src };
}
const finding = new Map();
// 換到一部影片：已有歌詞 → 確認字幕資料是新版；沒有 → 自動找（設定「換歌時自動找歌詞」）
async function ensure(video) {
  const id = video.id || '';
  if (!VID_RE.test(id)) return { state: 'none' };
  const song = await getK('song:' + id, null);
  if (song && Array.isArray(song.lines)) {
    const ov = await getK('ov:' + id, null);
    if (!ov || ov.v !== KikiutaEngine.OV_VER) await writeOv(id, song);
    const cfg = await loadCfg();
    if (cfg.ovZh && song.lines.some(l => l.text.trim() && !(song.zh || {})[l.text.trim()])) ensureZh(id).catch(() => {});
    return { state: 'ok', track: song.track, artist: song.artist, src: song.src };
  }
  if (song) {                                   // 舊格式（還沒整理過）
    KikiutaEngine.prepare(song);
    await B.storage.local.set({ ['song:' + id]: { ...song, saved: Date.now() } });
    await writeOv(id, song);
    return { state: 'ok', track: song.track, artist: song.artist, src: song.src };
  }
  const cfg = await loadCfg();
  if (!cfg.autoFind && !video.force) return { state: 'off' };
  if (!finding.has(id)) {
    finding.set(id, (async () => {
      const r = await findFor(video, null);
      if (r.pick >= 0) {
        const s = await applyFound(id, r.pick);
        return { state: 'ok', applied: true, count: r.results.length, ...s };
      }
      return { state: 'none', count: r.results.length, note: r.note, error: r.error };
    })().finally(() => setTimeout(() => finding.delete(id), 1500)));
  }
  return finding.get(id);
}
// 中文翻譯：歌詞附帶的 → AI（有金鑰、設定優先 AI）→ Google 翻譯。結果存回歌曲，字幕資料只改中文（不用重新斷詞）
const zhBusy = new Map();
function ensureZh(id, forceAi) {
  const key = id + (forceAi ? '!' : '');
  if (!zhBusy.has(key)) zhBusy.set(key, doZh(id, forceAi).finally(() => zhBusy.delete(key)));
  return zhBusy.get(key);
}
async function doZh(id, forceAi) {
  const song = await getK('song:' + id, null);
  if (!song || !Array.isArray(song.lines)) throw new Error('這首還沒有歌詞');
  const cfg = await loadCfg(), aiOn = !!(await getK('aiOn', false));
  const zh = forceAi ? {} : { ...(song.zh || {}) };
  const need = [...new Set(song.lines.map(l => l.text.trim()).filter(t => t && !(t in zh)))];
  if (!need.length) return { note: '', done: true };
  let note = '', src = song.zhSrc || '', aiUsed = false;
  if (aiOn && (cfg.zhAi || forceAi)) {
    try {
      const r = await ai('/ai/translate', { lines: need, title: song.track || song.title || '', artist: song.artist || '' });
      if (!r || r.error) throw new Error((r && r.error) || '沒有回應');
      need.forEach((t, i) => { if (r.lines[i]) zh[t] = r.lines[i]; });
      note = `中文翻譯：AI（${r.model}${r.usage && r.usage.usd ? `，約 US$${r.usage.usd.toFixed(4)}` : ''}）。`;
      src = 'AI ' + r.model; aiUsed = true;
    } catch (err) { note = `AI 翻譯沒有成功（${err.message}），改用 Google 翻譯。`; }
  }
  const rest = need.filter(t => !(t in zh));
  if (rest.length) {
    const out = await KikiutaAPI.zhLines(rest);
    rest.forEach((t, i) => { if (out[i]) zh[t] = out[i]; });
    if (!aiUsed && (!src || forceAi)) src = 'Google';
    if (!note) note = '中文翻譯：Google 翻譯（僅供參考）。';
  }
  const now = await getK('song:' + id, null);           // 翻譯期間可能改過時間
  if (!now) return { note };
  await B.storage.local.set({ ['song:' + id]: { ...now, zh, zhSrc: src, saved: Date.now() } });
  const ov = await getK('ov:' + id, null);
  if (ov && Array.isArray(ov.lines)) {
    for (const l of ov.lines) l.z = (l.p && zh[l.p.trim()]) || '';
    await B.storage.local.set({ ['ov:' + id]: ov });
  }
  return { note };
}
// 時間微調（整首歌詞前後移動）
async function setOffset(id, delta, abs) {
  const song = await getK('song:' + id, null);
  if (!song) throw new Error('這首還沒有歌詞');
  const offset = Math.round((typeof abs === 'number' ? abs : (song.offset || 0) + delta) * 100) / 100;
  const ov = await getK('ov:' + id, null);
  const set = { ['song:' + id]: { ...song, offset, saved: Date.now() } };
  if (ov) set['ov:' + id] = { ...ov, offset };
  await B.storage.local.set(set);
  return { offset };
}
// 打開完整面板（側邊欄）。要在使用者按下按鈕的同一個動作裡呼叫，所以不能先 await
function openPanel(sender, tab) {
  const t = ['lyrics', 'find', 'vocab', 'settings'].includes(tab) ? tab : 'lyrics';
  B.storage.local.set({ panelTab: { tab: t, at: Date.now() } });
  const win = sender.tab && sender.tab.windowId, tid = sender.tab && sender.tab.id;
  const popup = () => B.windows.create({ url: B.runtime.getURL(`panel.html?tab=${tid}#${t}`), type: 'popup', width: 440, height: 780 });
  try {
    if (B.sidePanel && B.sidePanel.open) B.sidePanel.open({ windowId: win }).catch(popup);
    else if (B.sidebarAction && B.sidebarAction.open) B.sidebarAction.open().catch(popup);
    else popup();
  } catch { popup(); }
}
