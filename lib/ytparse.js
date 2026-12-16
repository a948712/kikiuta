// 解析 YouTube 網頁裡的資料（搜尋結果、登入的帳號）。純函式，main.js 用；也方便單獨測試。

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

module.exports = { text, initialData, searchResults, accountInfo, isPremium, parsesAsJson };
