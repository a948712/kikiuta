/* Kikiuta 擴充功能的背景程式。
 * Edge／Chrome：Manifest V3 service worker（用 importScripts 載入其他檔）。
 * Firefox：背景頁，其他檔由 manifest 的 background.scripts 先載入。 */
/* global KikiutaAPI, KikiutaAI */
'use strict';
if (typeof importScripts === 'function' && typeof KikiutaAPI === 'undefined') {
  importScripts('lib/lrclib.js', 'lib/ytparse.js', 'lib/ai.js', 'api.js');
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
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('api:')) return;
  if (sender.id !== B.runtime.id) return;
  const run = {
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
