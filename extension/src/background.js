/* Kikiuta 擴充功能的背景程式。
 * Edge／Chrome：Manifest V3 service worker（用 importScripts 載入其他檔）。
 * Firefox：背景頁，其他檔由 manifest 的 background.scripts 先載入。 */
/* global KikiutaAPI */
'use strict';
if (typeof importScripts === 'function' && typeof KikiutaAPI === 'undefined') {
  importScripts('lib/lrclib.js', 'lib/ytparse.js', 'api.js');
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
  try { await B.declarativeNetRequest.updateSessionRules({ removeRuleIds: [1], addRules: [rule] }); }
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
    'api:find': () => KikiutaAPI.findLyrics(msg.args || {}),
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
