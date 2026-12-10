// Electron 主程式：用本機 http 伺服器提供畫面，
// 因為 YouTube 內嵌播放器在 file:// 底下會拒絕播放（錯誤 152/153）。
const { app, BrowserWindow, shell, session, dialog } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const YT = require('./ytparse');

const SRC = path.join(__dirname, 'src');
const PORT = 47615;
// 資料夾固定叫 jp-lyrics-player（舊名，改名 Kikiuta 後也不要動）：打包成安裝版後（程式名稱有日文），單字本、歌曲清單、AI 金鑰、YouTube 登入都還在原本的地方
app.setPath('userData', path.join(app.getPath('appData'), 'jp-lyrics-player'));
// 只允許開一個視窗（固定的連接埠只能給一個程式用）；再點一次捷徑就把原本的視窗叫到前面
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();
app.on('second-instance', () => {
  if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
});
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const YOUTUBE = /^https:\/\/(www\.|m\.|music\.)?youtube\.com\//;

// 振假名用的日文斷詞字典（npm 套件 kuromoji，離線可用）
let KUROMOJI = path.join(__dirname, 'node_modules', 'kuromoji');
try { KUROMOJI = path.dirname(require.resolve('kuromoji/package.json')); } catch { /* 還沒裝 */ }

// .gz 字典檔照原樣送出（不加 Content-Encoding），由 kuromoji 自己解壓
function serveFile(file, res) {
  fs.readFile(file, (err, data) => {
    if (res.destroyed) return;
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

// 只回應「程式自己的畫面」：網址必須是 127.0.0.1／localhost 這個埠
// （擋掉 DNS rebinding：別的網站把自己的網域指到 127.0.0.1，借用 AI 金鑰或登入狀態）
const OK_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (!OK_HOSTS.has(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end(); }
      let urlPath;
      try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
      const km = urlPath.match(/^\/kuromoji\/(build\/kuromoji\.js|dict\/[a-z_]+\.dat\.gz)$/);
      if (km) return serveFile(path.join(KUROMOJI, km[1]), res);
      const lr = urlPath.match(/^\/lrclib\/(search|get)$/);
      if (lr) return proxyLrclib(lr[1], req.url.split('?')[1] || '', res);
      if (urlPath === '/jisho') return proxyJisho(req.url.split('?')[1] || '', res);
      if (urlPath === '/zh') return proxyZh(req.url.split('?')[1] || '', res);
      if (/^\/yt\/(search|account|login|loginmsg|logout|playlist|music\/(info|find))$/.test(urlPath)) return ytRoute(urlPath, req, res);
      if (urlPath === '/web/search') return webSearch(new URLSearchParams(req.url.split('?')[1] || ''), res);
      if (urlPath === '/web/page') return webPage(new URLSearchParams(req.url.split('?')[1] || ''), res);
      if (urlPath.startsWith('/ai/')) return aiRoute(urlPath, req, res);
      const file = path.normalize(path.join(SRC, urlPath === '/' ? 'index.html' : urlPath));
      if (!file.startsWith(SRC + path.sep)) { res.writeHead(403); return res.end(); }
      serveFile(file, res);
    });
    // 固定埠號，localStorage 才會在每次啟動都保留（同一個 origin）
    server.once('error', reject);              // 例如埠號被占用（舊版程式還開著）
    server.listen(PORT, '127.0.0.1', () => resolve(server.address().port));
  });
}

// 轉送歌詞查詢到 LRCLIB（畫面直接連外站會被跨網域限制擋掉）
function proxyLrclib(kind, query, res) {
  const req = https.get(`https://lrclib.net/api/${kind}?${query}`, {
    headers: { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    timeout: 15000,
  }, (up) => {
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json; charset=utf-8' });
    up.on('error', () => res.destroy());
    up.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('{"message":"network error"}'); });
}

// 轉送查字典到 Jisho（日英字典，免費、免金鑰）
function proxyJisho(query, res) {
  const req = https.get(`https://jisho.org/api/v1/search/words?${query}`, {
    headers: { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    timeout: 15000,
  }, (up) => {
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json; charset=utf-8' });
    up.on('error', () => res.destroy());
    up.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('{"message":"network error"}'); });
}

// 中文意思：轉送到 Google 翻譯的免費網址（日文單字 → 繁體中文，含依詞性分類的辭典結果）
function proxyZh(query, res) {
  const q = new URLSearchParams(query);
  const sl = q.get('sl') === 'en' ? 'en' : 'ja';
  const params = new URLSearchParams({ client: 'gtx', sl, tl: 'zh-TW', hl: 'zh-TW', q: (q.get('q') || '').slice(0, 2000) });
  const url = `https://translate.googleapis.com/translate_a/single?${params}&dt=t&dt=bd`;
  const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 15000 }, (up) => {
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json; charset=utf-8' });
    up.on('error', () => res.destroy());
    up.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('null'); });
}

// ---------- 抓現成的人工翻譯 ----------
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
// 不讓畫面拿這個轉送去連本機或區網
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|169\.254\.)/i;

function fetchBuf(url, { headers = {}, redirects = 4, max = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('bad url')); }
    if (!/^https?:$/.test(u.protocol) || PRIVATE_HOST.test(u.hostname)) return reject(new Error('blocked'));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.5', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', ...headers },
      timeout: 15000,
    }, (up) => {
      if (up.statusCode >= 300 && up.statusCode < 400 && up.headers.location && redirects > 0) {
        up.resume();
        return resolve(fetchBuf(new URL(up.headers.location, u).toString(), { headers, redirects: redirects - 1, max }));
      }
      const chunks = []; let size = 0, done = false;
      const finish = () => { if (!done) { done = true; resolve({ status: up.statusCode, headers: up.headers, body: Buffer.concat(chunks), url: u.toString() }); } };
      // 網頁太大：只留前面 max 個位元組（不然連線被切斷後會一直等不到結果）
      up.on('data', (c) => { if (done) return; size += c.length; chunks.push(c); if (size > max) { finish(); req.destroy(); } });
      up.on('end', finish);
      up.on('error', (e) => { if (!done) { done = true; reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
function decodeHtml(r) {
  const head = r.body.slice(0, 4000).toString('latin1');
  const cs = ((r.headers['content-type'] || '').match(/charset=([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(cs.toLowerCase()).decode(r.body); } catch { return r.body.toString('utf8'); }
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const unent = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
function htmlToLines(html) {
  const title = unent(((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim());
  const text = html
    .replace(/<(script|style|noscript|svg|head|nav|footer)[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<rt[\s\S]*?<\/rt>|<rp[\s\S]*?<\/rp>/gi, '')
    .replace(/<br\s*\/?>|<\/?(p|div|li|h\d|tr|td|section|article|blockquote|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const lines = unent(text).split(/\r?\n/).map(l => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean);
  return { title, lines: lines.slice(0, 3000) };
}
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// 搜尋網路上的翻譯文章：先用 Bing，沒結果再用 DuckDuckGo
async function webSearch(q, res) {
  const query = (q.get('q') || '').slice(0, 200);
  const out = [];
  const add = (url, title) => {
    if (!/^https?:\/\//.test(url) || out.some(o => o.url === url)) return;
    if (/youtube\.com|youtu\.be|bing\.com|duckduckgo\.com|spotify|apple\.com|kkbox\.com\/.*\/song|facebook\.com|instagram|twitter\.com|x\.com\//i.test(url)) return;
    out.push({ url, title: unent(title.replace(/<[^>]+>/g, '')).trim() });
  };
  try {
    const r = await fetchBuf(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hant&cc=TW&count=20`, { headers: { Cookie: 'SRCHHPGUSR=ADLT=OFF' } });
    const html = decodeHtml(r);
    for (const m of html.matchAll(/<li class="b_algo"[\s\S]*?<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      let url = unent(m[1]);
      const ck = url.match(/[?&]u=a1([^&]+)/);   // Bing 的轉址連結
      if (ck) { try { url = Buffer.from(ck[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {} }
      add(url, m[2]);
    }
  } catch { /* 換下一個搜尋引擎 */ }
  if (out.length < 3) {
    try {
      const r = await fetchBuf(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=tw-tzh`);
      const html = decodeHtml(r);
      for (const m of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        let url = unent(m[1]);
        const ud = url.match(/[?&]uddg=([^&]+)/);
        if (ud) url = decodeURIComponent(ud[1]);
        if (url.startsWith('//')) url = 'https:' + url;
        add(url, m[2]);
      }
    } catch { /* 都失敗就回空的 */ }
  }
  sendJson(res, 200, { results: out.slice(0, 12) });
}

// 抓一個網頁，轉成一行一行的文字
async function webPage(q, res) {
  try {
    const r = await fetchBuf(q.get('url') || '');
    if (r.status >= 400) return sendJson(res, 200, { error: 'HTTP ' + r.status, lines: [] });
    sendJson(res, 200, { url: r.url, ...htmlToLines(decodeHtml(r)) });
  } catch (err) {
    sendJson(res, 200, { error: err.message, lines: [] });
  }
}

// ============ YouTube 搜尋（上方搜尋框打歌名）與帳號登入 ============
// 只接受程式自己畫面的請求（帶 X-App 標頭；別的網站會被瀏覽器的跨網域規則擋下）
async function ytRoute(p, req, res) {
  if (req.headers['x-app'] !== 'lyrics-player') { res.writeHead(403); return res.end(); }
  try {
    if (p === '/yt/search') return sendJson(res, 200, await ytSearch(new URLSearchParams(req.url.split('?')[1] || '').get('q') || ''));
    if (p === '/yt/loginmsg') return sendJson(res, 200, { msg: loginMsg });
    // YouTube Music：歌名歌手、歌詞、播放清單（看不懂或連不上就回 ok:false，畫面當作沒有）
    const q = new URLSearchParams(req.url.split('?')[1] || '');
    if (p === '/yt/music/info') {
      const id = q.get('id') || '';
      if (!/^[\w-]{11}$/.test(id)) return sendJson(res, 400, { ok: false });
      return sendJson(res, 200, await YT.musicInfo(id, ytmCall).catch(err => ({ ok: false, id, error: err.message })));
    }
    if (p === '/yt/music/find') {
      return sendJson(res, 200, (await YT.musicFind(q.get('track'), q.get('artist'), ytmCall).catch(() => null)) || { ok: false });
    }
    if (p === '/yt/playlist') {
      return sendJson(res, 200, await YT.musicPlaylist({ list: q.get('list'), browse: q.get('browse') }, ytmCall)
        .catch(err => ({ title: '', items: [], why: '連不到 YouTube Music：' + err.message })));
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    if (p === '/yt/account') return sendJson(res, 200, await ytAccount(/force=1/.test(req.url)));
    if (p === '/yt/login') return sendJson(res, 200, await ytLogin());
    if (p === '/yt/logout') return sendJson(res, 200, await ytLogout());
  } catch (err) {
    sendJson(res, 200, { error: err.message || String(err) });
  }
}

// 呼叫 YouTube Music 網頁自己用的介面（youtubei/v1）。payload 由 ytparse.js 的 musicPayload 組好。
// 不帶任何登入資料（cookie），所以跟使用者的帳號無關。
function ytmCall(ep, payload) {
  if (!/^(next|browse|search)$/.test(ep)) return Promise.reject(new Error('bad endpoint'));
  const data = Buffer.from(JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    const req = https.request(`https://music.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA, 'Content-Type': 'application/json', 'Content-Length': data.length,
        Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/',
        'Accept-Language': 'ja,zh-TW;q=0.9', Cookie: 'SOCS=CAI; CONSENT=YES+1',
      },
      timeout: 15000,
    }, (up) => {
      const chunks = []; let size = 0;
      up.on('data', (c) => { size += c.length; if (size > 16 * 1024 * 1024) { req.destroy(new Error('too large')); return; } chunks.push(c); });
      up.on('end', () => {
        if (up.statusCode >= 400) return reject(new Error('HTTP ' + up.statusCode));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); }
      });
      up.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(data);
  });
}

// 抓 YouTube 搜尋結果網頁，取出影片清單（不含廣告、Shorts、播放清單）
async function ytSearch(q) {
  q = String(q).trim().slice(0, 150);
  if (!q) return { items: [], why: '沒有關鍵字' };
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-TW&gl=TW`;
  let items = null, why = '';
  try {
    const r = await fetchBuf(url, { headers: { Cookie: 'CONSENT=YES+1; PREF=hl=zh-TW&gl=TW' }, max: 8 * 1024 * 1024 });
    items = YT.searchResults(r.body.toString('utf8'));
    if (!items) why = '看不懂 YouTube 搜尋結果的網頁';
  } catch (err) { why = '連不到 YouTube：' + err.message; }
  // 抓不到的話，改用程式內建瀏覽器的連線再試一次（不帶登入資料）
  if (!items || !items.length) {
    try {
      const r = await session.defaultSession.fetch(url, { credentials: 'omit', headers: { 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8' } });
      const again = YT.searchResults(await r.text());
      if (again && again.length) { items = again; why = ''; }
    } catch (err) { why = why || '連不到 YouTube：' + err.message; }
  }
  items = items || [];
  return { items, why: items.length ? '' : (why || '沒有找到影片') };
}

// ---- 登入 YouTube（Premium 會員播放時就沒有廣告） ----
// 在 Google 官方的登入頁登入，程式不經手帳號密碼；登入狀態跟一般瀏覽器一樣存成 cookie（在程式資料夾）。
// 內嵌播放器用預設連線（defaultSession），網頁模式的 <webview> 用 persist:youtube，所以登入後把 cookie 複製過去。
const ACCT_DOMAIN = /(^|\.)(youtube\.com|youtube-nocookie\.com|google\.com(\.[a-z]{2})?|google\.[a-z]{2})$/i;
const LOGIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&hl=zh-TW&passive=true&continue=' +
  encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&hl=zh-TW&next=%2F');
// Google 不讓「內嵌在程式裡的瀏覽器」登入，所以登入視窗用一般 Firefox 的 UA（Firefox 不送 sec-ch-ua 標頭，一起拿掉）
const FIREFOX = 'rv:146.0) Gecko/20100101 Firefox/146.0';
const LOGIN_UA = 'Mozilla/5.0 (' + (process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15; '
  : process.platform === 'linux' ? 'X11; Linux x86_64; ' : 'Windows NT 10.0; Win64; x64; ') + FIREFOX;
let mainWin = null, loginWin = null, loginWcId = -1, loginWait = null, loginKill = null, acctCache = null;

function hideHintsForLogin(ses) {
  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*.google.com/*', '*://*.google.com.tw/*', '*://*.youtube.com/*', '*://*.gstatic.com/*'] }, (d, cb) => {
    if (d.webContentsId !== loginWcId) return cb({});
    const h = { ...d.requestHeaders };
    for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
    cb({ requestHeaders: h });
  });
}
const acctCookies = async (ses) => (await ses.cookies.get({})).filter(c => ACCT_DOMAIN.test(String(c.domain || '').replace(/^\./, '')));
const cookieUrl = (c) => `https://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
async function ytLoggedIn(ses = session.defaultSession) {
  const list = await ses.cookies.get({ domain: 'youtube.com' });
  return list.some(c => c.name === 'LOGIN_INFO' || c.name === 'SID' || c.name === '__Secure-3PSID');
}
// 把登入的 cookie 從 from 複製到 to（先清掉 to 原本的）
async function copyAcctCookies(from, to) {
  for (const c of await acctCookies(to)) await to.cookies.remove(cookieUrl(c), c.name).catch(() => {});
  for (const c of await acctCookies(from)) {
    const d = { url: cookieUrl(c), name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
    if (!c.hostOnly) d.domain = c.domain;
    if (c.sameSite && c.sameSite !== 'unspecified') d.sameSite = c.sameSite;
    if (c.expirationDate) d.expirationDate = c.expirationDate;
    await to.cookies.set(d).catch(() => { /* 個別設不進去就略過 */ });
  }
  await to.cookies.flushStore().catch(() => {});
}
async function ytAccount(force) {
  if (acctCache && !force) return acctCache;
  const out = { loggedIn: await ytLoggedIn(), name: '', handle: '', premium: false };
  if (out.loggedIn) {
    const ses = session.defaultSession;
    try {
      const r = await ses.fetch('https://www.youtube.com/getAccountSwitcherEndpoint', { credentials: 'include', signal: AbortSignal.timeout(8000) });
      const a = YT.accountInfo(await r.text());
      if (a) Object.assign(out, a);
    } catch { /* 讀不到名字也沒關係 */ }
    try {
      const r = await ses.fetch('https://www.youtube.com/?hl=zh-TW', { credentials: 'include', signal: AbortSignal.timeout(10000) });
      out.premium = YT.isPremium(await r.text());
    } catch { /* 看不出來就當不知道 */ }
  }
  return (acctCache = out);
}
// 登入：優先用電腦上的 Chrome／Edge（Google 會擋程式內建的視窗，出現「這個瀏覽器或應用程式可能有安全疑慮」）。
// 都沒有裝才退回程式內建的登入視窗。回傳帳號狀態（多一個 via：用哪個瀏覽器登入；沒登入時 why：原因）。
function ytLogin() {
  if (loginWait) { if (loginWin) loginWin.focus(); return loginWait; }
  const list = findLoginBrowsers();
  loginWait = (async () => {
    if (!list.length) return ytLoginWindow();
    let r;
    for (const br of list) {                             // Chrome 開不了／連不上就換 Edge
      r = await ytLoginBrowser(br);
      if (!r.launchFail) break;
    }
    delete r.launchFail;
    return r;
  })()
    .catch((err) => ({ loggedIn: false, why: err.message || String(err) }))
    .finally(() => {
      loginWait = null; loginKill = null;
      try { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } } catch { /* 視窗已關 */ }
    });
  return loginWait;
}

// ---- 用 Chrome／Edge 登入 ----
// 開一個用「全新暫存設定檔」的 Chrome／Edge 視窗（不會用到、也不會改到你平常的瀏覽器資料），在 Google 官方登入頁登入。
// 程式透過只有自己連得到的除錯管道（--remote-debugging-pipe，不開網路埠、不碰網頁內容）讀回 YouTube／Google 的登入 cookie，
// 複製進播放器，然後關掉視窗、刪除暫存設定檔。程式從頭到尾看不到密碼。
const LOGIN_TMP = 'jplp-google-login-';
function findLoginBrowsers() {
  const list = [], want = process.env.JPLP_LOGIN_BROWSER;      // 想指定別的瀏覽器時用；none＝用程式內建的視窗
  if (want === 'none') return [];
  if (want) list.push(['瀏覽器', want]);
  const env = process.env;
  if (process.platform === 'win32') {
    const bases = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    for (const [name, rel] of [['Chrome', 'Google\\Chrome\\Application\\chrome.exe'], ['Edge', 'Microsoft\\Edge\\Application\\msedge.exe']])
      for (const b of bases) list.push([name, path.join(b, rel)]);
  } else if (process.platform === 'darwin') {
    for (const [name, a] of [['Chrome', 'Google Chrome'], ['Edge', 'Microsoft Edge'], ['Brave', 'Brave Browser'], ['Chromium', 'Chromium']])
      for (const dir of ['/Applications', path.join(os.homedir(), 'Applications')]) list.push([name, `${dir}/${a}.app/Contents/MacOS/${a}`]);
  } else {
    for (const p of ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'chromium', 'chromium-browser']) list.push([p, '/usr/bin/' + p]);
    list.push(['chromium', '/snap/bin/chromium']);
  }
  const found = [];
  for (const [name, p] of list) {
    if (found.some(b => b.name === name)) continue;
    try { if (fs.statSync(p).isFile()) found.push({ name, path: p }); } catch { /* 沒裝 */ }
  }
  return found;
}
// Chrome 除錯管道：訊息是 JSON，用 \0 隔開。fd 3 寫給瀏覽器、fd 4 從瀏覽器讀。
function cdpPipe(cp) {
  const toB = cp.stdio[3], fromB = cp.stdio[4];
  const wait = new Map();
  let id = 0, part = [], closed = false;
  const failAll = (msg) => { for (const w of wait.values()) w.ko(new Error(msg)); wait.clear(); };
  if (!toB || !fromB) return () => Promise.reject(new Error('沒有除錯管道'));
  toB.on('error', () => {}); fromB.on('error', () => {});
  fromB.on('data', (d) => {
    let start = 0, i;
    while ((i = d.indexOf(0, start)) >= 0) {
      part.push(d.subarray(start, i)); start = i + 1;
      const text = Buffer.concat(part).toString('utf8'); part = [];
      let m; try { m = JSON.parse(text); } catch { continue; }
      const w = m.id && wait.get(m.id);
      if (w) { wait.delete(m.id); if (m.error) w.ko(new Error(m.error.message || '瀏覽器回報錯誤')); else w.ok(m.result || {}); }
    }
    if (start < d.length) part.push(d.subarray(start));
  });
  fromB.on('close', () => { closed = true; failAll('瀏覽器已關閉'); });
  return (method, params = {}, ms = 8000) => new Promise((ok, ko) => {
    if (closed) return ko(new Error('瀏覽器已關閉'));
    const n = ++id;
    const t = setTimeout(() => { wait.delete(n); ko(new Error('瀏覽器沒有回應')); }, ms);
    wait.set(n, { ok: (r) => { clearTimeout(t); ok(r); }, ko: (e) => { clearTimeout(t); ko(e); } });
    try { toB.write(JSON.stringify({ id: n, method, params }) + '\0'); } catch (e) { wait.delete(n); clearTimeout(t); ko(e); }
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostOf = (c) => String(c.domain || '').replace(/^\./, '');
// YouTube 登入完成的記號（LOGIN_INFO；有的帳號先出現 __Secure-3PSID，之後再等幾秒讓其他 cookie 寫好）
const isYtLogin = (c) => /(^|\.)youtube\.com$/i.test(hostOf(c)) && (c.name === 'LOGIN_INFO' || c.name === '__Secure-3PSID');
// Chrome 除錯管道的 cookie 格式 → 放進 Electron 的連線（先清掉舊的登入 cookie）
const SAME_SITE = { None: 'no_restriction', Lax: 'lax', Strict: 'strict' };
async function importCookies(list, ses) {
  for (const c of await acctCookies(ses)) await ses.cookies.remove(cookieUrl(c), c.name).catch(() => {});
  let n = 0;
  for (const c of list) {
    const host = hostOf(c);
    if (!ACCT_DOMAIN.test(host) || c.partitionKey || c.partitionKeyOpaque) continue;
    const d = { url: `https://${host}${c.path || '/'}`, name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
    if (String(c.domain || '').startsWith('.')) d.domain = c.domain;
    if (SAME_SITE[c.sameSite]) d.sameSite = SAME_SITE[c.sameSite];
    if (!c.session && c.expires > 0) d.expirationDate = c.expires;
    try { await ses.cookies.set(d); n++; } catch { /* 個別設不進去就略過 */ }
  }
  await ses.cookies.flushStore().catch(() => {});
  return n;
}
// 開一個用暫存設定檔 dir 的瀏覽器。pipe：開除錯管道（只用來讀 cookie、看有沒有被擋，不碰網頁內容）
function openBrowser(br, dir, args, pipe) {
  const b = { exited: false, spawnErr: null, stop: false };
  b.cp = spawn(br.path, ['--user-data-dir=' + dir, ...args], { stdio: pipe ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore' });
  b.exit = new Promise((r) => {
    b.cp.once('exit', () => { b.exited = true; r(); });
    b.cp.once('error', (e) => { b.spawnErr = e; b.exited = true; r(); });
  });
  b.cdp = pipe ? cdpPipe(b.cp) : null;
  loginKill = () => { b.stop = true; try { b.cp.kill(); } catch { /* 已經關了 */ } };
  return b;
}
async function closeBrowser(b, graceful) {
  if (!b.exited) {
    if (graceful && b.cdp) b.cdp('Browser.close', {}, 3000).catch(() => {});
    else { try { b.cp.kill(); } catch { /* 已經關了 */ } }
  }
  await Promise.race([b.exit, sleep(5000)]);
  if (!b.exited) { try { b.cp.kill(); } catch { /* 已經關了 */ } await Promise.race([b.exit, sleep(3000)]); }
}
const BASE_ARGS = ['--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions',
  // 不要把登入綁在這個暫存的瀏覽器上（Google 的「裝置綁定登入」），不然複製出來的登入很快就失效
  '--disable-features=EnableBoundSessionCredentials,DeviceBoundSessions', '--lang=zh-TW'];
// Google 擋下登入時的網頁（「目前無法登入帳戶／這個瀏覽器或應用程式可能有安全疑慮」）
const REJECTED = /^https:\/\/accounts\.google\.[a-z.]+\/[^?#]*rejected/i;
const newLoginDir = () => fs.mkdtempSync(path.join(os.tmpdir(), LOGIN_TMP));
const rmLoginDir = async (dir) => {
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
  setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 4000);   // 瀏覽器的背景程序晚一點才寫完的，再刪一次
};

// 第一種（自動）：開著除錯管道，登入完成就自動關掉視窗。
// 有除錯管道時 Chrome 預設會讓網頁看到「被程式控制」（navigator.webdriver），Google 會因此擋登入，
// 所以關掉這個標記（AutomationControlled）；程式不會操作網頁，登入是使用者自己在做。
async function loginAuto(br) {
  const dir = newLoginDir();
  const b = openBrowser(br, dir, [...BASE_ARGS, '--remote-debugging-pipe', '--disable-blink-features=AutomationControlled', LOGIN_URL], true);
  let got = null, rejected = false, why = '', connected = false, noPage = 0;
  try {
    await b.cdp('Browser.getVersion', {}, 20000);      // 連不上（例如公司電腦關掉了除錯功能）就不用等
    connected = true;
    const end = Date.now() + 15 * 60 * 1000;
    while (!b.exited && !b.stop && Date.now() < end) {
      await sleep(1500);
      if (b.exited || b.stop) break;
      const { cookies = [] } = await b.cdp('Storage.getCookies').catch(() => ({}));
      if (cookies.some(isYtLogin)) {
        await sleep(2500);                               // 等其他 cookie 也寫好
        got = (await b.cdp('Storage.getCookies').catch(() => ({}))).cookies || cookies;
        break;
      }
      const { targetInfos } = await b.cdp('Target.getTargets').catch(() => ({}));
      if (!targetInfos) continue;
      const pages = targetInfos.filter(t => t.type === 'page');
      if (pages.some(t => REJECTED.test(t.url || ''))) { rejected = true; break; }
      noPage = pages.length ? 0 : noPage + 1;             // 視窗都關了（Mac 關掉視窗 Chrome 還會開著）
      if (noPage >= 2) break;
    }
    if (!got && !rejected && !b.exited && !b.stop && !noPage) why = '等了 15 分鐘還沒登入，已經關掉登入視窗';
  } catch (err) {
    if (b.spawnErr) why = `開不了 ${br.name}：${b.spawnErr.message}`;
    else if (!b.exited) why = `沒辦法和 ${br.name} 連線（${err.message}）`;
  }
  await closeBrowser(b, connected);
  await rmLoginDir(dir);                                 // 暫存設定檔裡有登入資料，用完就刪；刪不掉的下次開程式再刪
  return { got, rejected, why, stopped: b.stop, launchFail: !connected && !b.stop };
}

// 第二種（Google 還是擋第一種時才用）：完全不開除錯管道，就是一般的瀏覽器視窗。
// 使用者登入後自己關掉視窗，程式再用同一個暫存設定檔開一次（會閃一下空白視窗），讀回登入狀態。
async function loginManual(br) {
  const dir = newLoginDir();
  try {
    const b = openBrowser(br, dir, [...BASE_ARGS, LOGIN_URL], false);
    await Promise.race([b.exit, sleep(15 * 60 * 1000)]);
    if (b.spawnErr) return { why: `開不了 ${br.name}：${b.spawnErr.message}` };
    if (b.stop) return { stopped: true };
    await closeBrowser(b, false);                        // 15 分鐘還沒關就關掉，一樣讀讀看有沒有登入
    // 再開一次同一個暫存設定檔（會閃一下空白視窗），讀回登入 cookie
    const h = openBrowser(br, dir, [...BASE_ARGS, '--remote-debugging-pipe', 'about:blank'], true);
    let got = null, why = '';
    try {
      await h.cdp('Browser.getVersion', {}, 20000);
      const { cookies = [] } = await h.cdp('Storage.getCookies');
      if (cookies.some(isYtLogin)) got = cookies;
    } catch (err) { why = `讀不到登入狀態（${err.message}）`; }
    await closeBrowser(h, true);
    return { got, why, stopped: h.stop };
  } finally { await rmLoginDir(dir); }
}

let loginMsg = '';                                       // 登入途中要顯示在畫面上的說明
async function ytLoginBrowser(br) {
  loginMsg = '';
  let r = await loginAuto(br);
  if (r.rejected && !r.stopped) {
    loginMsg = `Google 擋了自動登入，已經改用一般模式重新開 ${br.name} 的登入視窗。` +
      `登入完成、看到 YouTube 首頁後，請自己關掉那個 ${br.name} 視窗${process.platform === 'darwin' ? '（Mac 請按 ⌘Q 結束）' : ''}，程式就會讀回登入狀態。`;
    r = await loginManual(br);
  }
  loginMsg = '';
  let why = r.why || '';
  if (r.got) {
    try {
      for (const ses of [session.defaultSession, session.fromPartition('persist:youtube')]) await importCookies(r.got, ses);
    } catch (err) { why = '登入成功，但存不進程式：' + err.message; }
  }
  const a = await ytAccount(true);
  return { ...a, via: br.name, why: a.loggedIn ? '' : (why || '登入視窗關掉了，還沒登入'), launchFail: !a.loggedIn && !!r.launchFail };
}
// 上次登入到一半就關掉程式留下的暫存設定檔
function cleanLoginTemp() {
  try {
    for (const n of fs.readdirSync(os.tmpdir())) {
      if (n.startsWith(LOGIN_TMP)) fs.rm(path.join(os.tmpdir(), n), { recursive: true, force: true }, () => {});
    }
  } catch { /* 沒關係 */ }
}

// ---- 程式內建的登入視窗（沒有 Chrome／Edge 時才用；Google 可能會擋） ----
// 登入完成（回到 youtube.com 而且有登入 cookie）會自動關掉。視窗關掉後回傳帳號狀態。
function ytLoginWindow() {
  const ses = session.defaultSession;
  loginWin = new BrowserWindow({
    width: 500, height: 720, title: '登入 YouTube', autoHideMenuBar: true, backgroundColor: '#ffffff',
    parent: mainWin || undefined,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const wc = loginWin.webContents;
  loginWcId = wc.id;
  wc.setUserAgent(LOGIN_UA);
  wc.on('will-navigate', (e, url) => { if (!/^https:\/\//.test(url)) e.preventDefault(); });
  let done = false;
  const check = async () => {
    if (done || !loginWin) return;
    const url = wc.getURL();
    if (!/^https:\/\/(www\.|m\.)?youtube\.com\//.test(url) || /\/signin/.test(url)) return;
    if (!(await ytLoggedIn(ses))) return;
    done = true;
    setTimeout(() => { if (loginWin) loginWin.close(); }, 1200);     // 等其他 cookie 也寫好
  };
  wc.on('did-navigate', check);
  wc.on('did-finish-load', check);
  const timer = setInterval(check, 1500);
  const done2 = new Promise((resolve) => {
    loginWin.on('closed', async () => {
      clearInterval(timer);
      loginWin = null; loginWcId = -1;
      try {
        await ses.cookies.flushStore();
        if (await ytLoggedIn(ses)) await copyAcctCookies(ses, session.fromPartition('persist:youtube'));
      } catch { /* 複製失敗只影響網頁模式 */ }
      const a = await ytAccount(true);
      resolve({ ...a, via: 'window', why: a.loggedIn ? '' : '登入視窗關掉了，還沒登入' });
    });
  });
  loginWin.loadURL(LOGIN_URL);
  return done2;
}
// 登出：清掉兩個連線裡 YouTube／Google 的 cookie
async function ytLogout() {
  for (const ses of [session.defaultSession, session.fromPartition('persist:youtube')]) {
    for (const c of await acctCookies(ses)) await ses.cookies.remove(cookieUrl(c), c.name).catch(() => {});
    await ses.cookies.flushStore().catch(() => {});
  }
  acctCache = null;
  return ytAccount(true);
}

// 所有視窗與 webview：新視窗一律交給系統瀏覽器；webview 只能開 YouTube、不能帶 preload
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    if (!YOUTUBE.test(params.src)) event.preventDefault();
  });
});

// ============ AI 翻譯（Claude / Gemini / DeepSeek，使用者自己的 API 金鑰） ============
// 金鑰只存在這台電腦的 ai.json（程式資料夾 userData 底下），不會傳給畫面、也不會送去 AI 服務以外的地方。
const PROVIDERS = ['gemini', 'deepseek', 'claude'];
const KNOWN_MODELS = {
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro'],
};
// 價格：美元／每百萬 tokens（in 輸入、out 輸出）。2026-11 的公開價格，僅供估算，實際以各家官網為準。
// free：有免費額度；offpeak：離峰時段價格（DeepSeek 離峰半價）
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'gemini-4-argon': { in: 4, out: 20 },
  'gemini-3.8-flash': { in: 0.75, out: 3.75, free: true },
  'gemini-3.6-flash': { in: 0.75, out: 3.75, free: true },
  'gemini-3.5-flash-lite': { in: 0.30, out: 2.50, free: true },
  'gemini-3.1-flash-lite': { in: 0.25, out: 1.50, free: true },
  'gemini-3-flash-preview': { in: 0.50, out: 3.00, free: true },
  'gemini-2.5-pro': { in: 1.25, out: 10, free: true },
  'gemini-2.5-flash': { in: 0.30, out: 2.50, free: true },
  'gemini-2.5-flash-lite': { in: 0.10, out: 0.40, free: true },
  'deepseek-flash': { in: 0.30, out: 1.20, offpeak: { in: 0.15, out: 0.60 } },
  'deepseek-v4-pro': { in: 1.32, out: 3.96, offpeak: { in: 0.66, out: 1.98 } },
  'deepseek-chat': { in: 0.30, out: 1.20, offpeak: { in: 0.15, out: 0.60 } },
};
// DeepSeek 尖峰：週一～五 UTC 01:00-04:00、06:00-10:00
function deepseekPeak(d = new Date()) {
  const h = d.getUTCHours(), wd = d.getUTCDay();
  return wd >= 1 && wd <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}
function priceOf(model) {
  const p = PRICES[model];
  if (!p) return null;
  return p.offpeak && !deepseekPeak() ? { ...p, in: p.offpeak.in, out: p.offpeak.out, now: '離峰' } : p;
}
const costOf = (model, inTok, outTok) => { const p = priceOf(model); return p ? (inTok * p.in + outTok * p.out) / 1e6 : null; };

const aiFile = () => path.join(app.getPath('userData'), 'ai.json');
function aiLoad() {
  try { return JSON.parse(fs.readFileSync(aiFile(), 'utf8')); } catch { return {}; }
}
function aiSave(c) { fs.mkdirSync(path.dirname(aiFile()), { recursive: true }); fs.writeFileSync(aiFile(), JSON.stringify(c, null, 2)); }
const keyHint = (k) => (k ? '…' + k.slice(-4) : '');
const keyOf = (c, p) => c[p + 'Key'];
async function aiPublic(c = aiLoad()) {
  const provider = PROVIDERS.includes(c.provider) ? c.provider : (PROVIDERS.find(p => keyOf(c, p)) || 'gemini');
  const models = { ...KNOWN_MODELS };
  if (c.geminiKey) { try { models.gemini = await geminiModels(c.geminiKey); } catch { /* 用內建清單 */ } }
  const out = { provider, models, prices: {}, peak: deepseekPeak(), last: c.last || {} };
  for (const p of PROVIDERS) {
    out[p] = { has: !!keyOf(c, p), hint: keyHint(keyOf(c, p)), model: c[p + 'Model'] || 'auto' };
    for (const m of models[p]) out.prices[m] = priceOf(m);
  }
  return out;
}
function readBody(req, max = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
async function aiRoute(p, req, res) {
  // 只接受程式自己畫面的請求（別的網站不能借用你的金鑰）
  if (req.method !== 'POST' || req.headers['x-app'] !== 'lyrics-player') { res.writeHead(403); return res.end(); }
  let body;
  try { body = await readBody(req); } catch { return sendJson(res, 400, { error: '請求格式錯誤' }); }
  try {
    if (p === '/ai/config') {
      const c = aiLoad();
      if (PROVIDERS.includes(body.provider)) c.provider = body.provider;
      for (const pv of PROVIDERS) {
        const k = body[pv + 'Key'];
        if (typeof k === 'string') { if (k.trim()) c[pv + 'Key'] = k.trim(); else delete c[pv + 'Key']; }
        if (typeof k === 'string' && pv === 'gemini') { geminiList = null; geminiGood = null; }
        const m = body[pv + 'Model'];
        if (typeof m === 'string' && /^[\w.\-]{1,60}$/.test(m)) c[pv + 'Model'] = m;
      }
      if (Object.keys(body).length) aiSave(c);
      return sendJson(res, 200, await aiPublic(c));
    }
    if (p === '/ai/translate') {
      const lines = Array.isArray(body.lines) ? body.lines.map(x => String(x || '').slice(0, 300)).slice(0, 400) : [];
      if (!lines.length) return sendJson(res, 400, { error: '沒有歌詞' });
      const out = await aiTranslate(lines, String(body.title || '').slice(0, 200), String(body.artist || '').slice(0, 200), body.provider);
      return sendJson(res, 200, out);
    }
    if (p === '/ai/dict') return sendJson(res, 200, await aiDict(body));
    if (p === '/ai/grammar') return sendJson(res, 200, await aiGrammar(body));
    if (p === '/ai/song') return sendJson(res, 200, await aiSong(body));
    res.writeHead(404); res.end();
  } catch (err) {
    sendJson(res, 200, { error: err.message || String(err) });
  }
}

const AI_SYSTEM = [
  '你是專業的日文歌詞翻譯，要把日文歌詞翻成自然、通順、有歌詞味道的繁體中文（台灣用語）。',
  '請先讀完整首歌，掌握故事、人物關係和情緒，再逐行翻譯；同一首歌裡的人稱和用詞要前後一致。',
  '輸出規則（很重要）：',
  '- 每一行輸入對應輸出一行，格式是「編號|中文翻譯」，編號和輸入完全一樣。',
  '- 不可以合併、拆開、跳過或增加行；歌詞只是半句話也要照那一行翻。',
  '- 只有英文、擬聲詞或「ラララ」這類的行，可以保留原文或寫成中文音譯。',
  '- 不要加註解、說明、羅馬拼音或其他文字。',
].join('\n');
function aiPrompt(lines, title, artist) {
  const head = [title && `歌名：${title}`, artist && `歌手：${artist}`].filter(Boolean).join('\n');
  return `${head ? head + '\n\n' : ''}以下是整首歌詞（共 ${lines.length} 行，「編號|日文」）：\n\n` +
    lines.map((l, i) => `${i + 1}|${l}`).join('\n');
}
function aiParse(text, n) {
  const out = new Array(n).fill('');
  const clean = String(text || '').replace(/\*\*|`/g, '');
  for (const row of clean.split(/\r?\n/)) {
    const m = row.trim().match(/^\[?([0-9０-９]{1,3})\]?\s*[|｜:：.．、]\s*(.*)$/);
    if (m) { const i = +m[1].normalize('NFKC') - 1; if (i >= 0 && i < n && !out[i]) out[i] = m[2].trim(); }
  }
  return out;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
// 錯誤分類：busy＝伺服器忙/暫時錯誤（等一下或換模型），skip＝額度用完/沒有這個模型（換模型），其他＝直接停
function aiError(msg, kind) { const e = new Error(msg); e.kind = kind; return e; }

// 依序試每個模型；忙碌先等一下重試一次，還是不行就換下一個
async function tryModels(list, run) {
  let lastErr;
  const tried = [];
  for (const model of list) {
    tried.push(model);
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await run(model); } catch (err) {
        lastErr = err;
        if (err.kind === 'busy' && attempt === 0) { await wait(2500); continue; }
        if (err.kind === 'busy' || err.kind === 'skip') break;
        throw err;
      }
    }
  }
  // 錯誤訊息附上用過哪些模型，畫面上看得出換模型後是不是真的換了
  if (lastErr) throw aiError(`${lastErr.message}（用的模型：${tried.join('、')}）`, lastErr.kind);
  throw new Error('翻譯失敗');
}

// ---- Claude（官方 SDK） ----
let Anthropic = null;
async function claudeChat(c, system, user, opt = {}) {
  if (!Anthropic) {
    try { const m = require('@anthropic-ai/sdk'); Anthropic = m.default || m.Anthropic || m; }
    catch { throw new Error('找不到 Claude 套件：請重新安裝程式（或關掉後重新執行 start.bat）'); }
  }
  const client = new Anthropic({ apiKey: c.claudeKey, timeout: 5 * 60 * 1000 });
  const pick = c.claudeModel || 'auto';
  const list = pick === 'auto' ? KNOWN_MODELS.claude : [pick];
  return tryModels(list, async (model) => {
    const params = {
      model, max_tokens: 32000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: opt.quick || model.includes('haiku') ? 'low' : 'medium' },
    };
    let msg;
    try {
      if (model.includes('haiku')) msg = await client.messages.stream(params).finalMessage();
      // Claude 偶爾會誤判拒絕，這時由伺服器自動換另一個模型再翻一次
      else msg = await client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }).finalMessage();
    } catch (err) { throw claudeErr(err); }
    if (msg.stop_reason === 'refusal') throw aiError('Claude 拒絕處理這段歌詞', 'skip');
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
    const u = msg.usage || {};
    return { text, model: msg.model || model, inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), outTok: u.output_tokens || 0 };
  });
}
function claudeErr(err) {
  const A = Anthropic;
  if (err instanceof A.AuthenticationError) return aiError('Claude 金鑰不正確', 'fatal');
  if (err instanceof A.PermissionDeniedError) return aiError('這把 Claude 金鑰沒有權限（帳戶可能還沒儲值）', 'fatal');
  if (err instanceof A.NotFoundError) return aiError('Claude 沒有這個模型', 'skip');
  if (err instanceof A.RateLimitError) return aiError('Claude 使用量超過上限，請稍後再試', 'skip');
  if ((A.OverloadedError && err instanceof A.OverloadedError) || err instanceof A.InternalServerError) return aiError('Claude 現在太忙，請稍後再試', 'busy');
  if (err instanceof A.APIConnectionError) return aiError('連不到 Claude：' + err.message, 'busy');
  if (err instanceof A.BadRequestError && /credit|balance/i.test(err.message)) return aiError('Claude 帳戶餘額不足，請先儲值', 'fatal');
  return aiError('Claude：' + (err.message || err), 'fatal');
}

// ---- Gemini（REST，有免費額度） ----
async function geminiCall(key, url, body) {
  let r;
  try {
    r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5 * 60 * 1000),
    });
  } catch (err) { throw aiError('連不到 Gemini：' + err.message, 'busy'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
    if (r.status === 400 && /API key/i.test(msg)) throw aiError('Gemini 金鑰不正確', 'fatal');
    if (r.status === 429) throw aiError('Gemini 免費額度暫時用完了，請等一下再試（或明天再試）', 'skip');
    if (r.status === 404) throw aiError('Gemini 沒有這個模型：' + msg, 'skip');
    if (r.status >= 500 || /high demand|overloaded/i.test(msg)) throw aiError('Gemini 現在太多人用（伺服器忙碌），請稍後再試', 'busy');
    throw aiError('Gemini：' + msg, 'fatal');
  }
  return j;
}
// 候選模型：最新的 Flash 排前面，接著較舊的 Flash，最後 Flash-Lite
let geminiList = null, geminiGood = null;
async function geminiModels(key) {
  if (geminiList) return geminiList;
  let names = [];
  try {
    const j = await geminiCall(key, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');
    names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => (m.name || '').replace(/^models\//, '')).filter(n => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  } catch (err) { if (err.kind === 'fatal') throw err; return KNOWN_MODELS.gemini; }
  const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const rank = (n) => (/-lite$/.test(n) ? 100 : 0) - ver(n);
  if (!names.length) names = [...KNOWN_MODELS.gemini];
  return (geminiList = [...new Set(names)].sort((a, b) => rank(a) - rank(b)));
}
async function geminiChat(c, system, user, opt = {}) {
  const pick = c.geminiModel || 'auto';
  let list = pick === 'auto' ? (await geminiModels(c.geminiKey)).slice(0, 4) : [pick];
  if (pick === 'auto' && geminiGood) list = [geminiGood, ...list.filter(m => m !== geminiGood)];
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 32000 },
  };
  try {
    return await tryModels(list, async (model) => {
      const j = await geminiCall(c.geminiKey, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, body);
      const cand = (j.candidates || [])[0];
      if (!cand) throw aiError('Gemini 拒絕處理這段歌詞' + (j.promptFeedback && j.promptFeedback.blockReason ? `（${j.promptFeedback.blockReason}）` : ''), 'skip');
      const text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (pick === 'auto') geminiGood = model;
      const u = j.usageMetadata || {};
      return { text, model, inTok: u.promptTokenCount || 0, outTok: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
    });
  } catch (err) { if (geminiGood && list[0] === geminiGood) geminiGood = null; throw err; }
}

// ---- DeepSeek（OpenAI 相容格式，很便宜） ----
async function deepseekChat(c, system, user, opt = {}) {
  const pick = c.deepseekModel || 'auto';
  const list = pick === 'auto' ? ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'] : [pick];
  return tryModels(list, async (model) => {
    // DeepSeek 預設會先「深度思考」很久（整首歌要好幾分鐘），翻譯、查字典、文法解說都用不到，關掉
    const body = {
      model, stream: false, max_tokens: 16000,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    };
    body.thinking = { type: 'disabled' };
    if (opt.json) body.response_format = { type: 'json_object' };
    const send = async (b) => {
      try {
        return await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + c.deepseekKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(b),
          signal: AbortSignal.timeout(3 * 60 * 1000),
        });
      } catch (err) {
        if (err.name === 'TimeoutError') throw aiError('DeepSeek 超過 3 分鐘沒有回應，請稍後再試', 'fatal');
        throw aiError('連不到 DeepSeek：' + err.message, 'busy');
      }
    };
    let r = await send(body);
    let j = await r.json().catch(() => ({}));
    if (r.status === 400 && /thinking|response_format/i.test((j.error && j.error.message) || '')) {
      // 舊模型不認得這些選項：拿掉再送一次
      const { thinking, response_format, ...plain } = body;
      r = await send(plain); j = await r.json().catch(() => ({}));
    }
    if (!r.ok) {
      const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
      if (r.status === 401) throw aiError('DeepSeek 金鑰不正確', 'fatal');
      if (r.status === 402) throw aiError('DeepSeek 帳戶餘額不足，請先儲值', 'fatal');
      if (r.status === 429) throw aiError('DeepSeek 請求太頻繁，請稍後再試', 'busy');
      if (r.status >= 500) throw aiError('DeepSeek 現在太忙，請稍後再試', 'busy');
      if (/model/i.test(msg) && (r.status === 400 || r.status === 404)) throw aiError('DeepSeek 沒有這個模型：' + msg, 'skip');
      if (/max_tokens/i.test(msg)) throw aiError('DeepSeek：' + msg, 'skip');
      throw aiError('DeepSeek：' + msg, 'fatal');
    }
    const ch = (j.choices || [])[0];
    const text = ch && ch.message ? String(ch.message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '') : '';
    if (!text) throw aiError('DeepSeek 沒有回傳內容', 'skip');
    const u = j.usage || {};
    return { text, model: j.model || model, inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0 };
  });
}

const RUN = { claude: claudeChat, gemini: geminiChat, deepseek: deepseekChat };
const NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
// 用目前選的服務跑一次，回傳 { text, provider, model, usage }
async function aiRun(system, user, opt = {}) {
  const c = aiLoad();
  const provider = PROVIDERS.includes(opt.provider) ? opt.provider : (await aiPublic(c)).provider;
  if (!keyOf(c, provider)) throw new Error(`還沒填 ${NAME[provider]} 金鑰`);
  const r = await RUN[provider](c, system, user, opt);
  const usd = costOf(r.model, r.inTok, r.outTok);
  const free = !!(PRICES[r.model] && PRICES[r.model].free);
  return { c, text: r.text, provider, model: r.model, usage: { inTok: r.inTok, outTok: r.outTok, usd, free } };
}

async function aiTranslate(lines, title, artist, want) {
  const r = await aiRun(AI_SYSTEM, aiPrompt(lines, title, artist), { provider: want });
  const out = aiParse(r.text, lines.length);
  const hit = out.filter(Boolean).length;
  if (!hit) throw new Error('AI 回傳的格式看不懂，請再試一次');
  // 記下最近一次的實際用量，設定畫面拿來校正預估
  const c = aiLoad();
  c.last = { ...(c.last || {}), [r.provider]: { model: r.model, lines: lines.length, chars: lines.join('').length, inTok: r.usage.inTok, outTok: r.usage.outTok } };
  aiSave(c);
  return { lines: out, hit, total: lines.length, provider: r.provider, model: r.model, usage: r.usage };
}

// 從 AI 的回答裡取出 JSON
function pickJson(text) {
  const t = String(text || '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);

// ---- 查字典：依照這句歌詞校驗字典內容 ----
const DICT_SYSTEM = [
  '你是日語老師，幫台灣的日語學習者查字典。學習者在歌詞裡點了一個詞，程式用自動斷詞和字典查到了一些結果，但可能有錯（斷詞切錯、原形或讀音錯、字典第一筆不是這裡的意思）。',
  '請依照這句歌詞的上下文判斷，用繁體中文（台灣用語）回答，只輸出一個 JSON 物件，不要其他文字：',
  '{"word":"學習者點的詞在這句裡正確的切法（表記照歌詞）","base":"辭書形／原形","reading":"原形的讀音（平假名）","surfaceReading":"歌詞裡這個寫法的讀音（平假名）",',
  '"pos":"詞性（中文，如 動詞（五段）、名詞、形容詞、助詞）","meaning":"在這句裡的意思（簡短，像字典的中文解釋）",',
  '"explain":"為什麼是這個意思；有活用、文法、慣用說法、歌詞特殊用法的話簡短說明（1～2 句）","lineZh":"整句歌詞的中文翻譯",',
  '"check":"字典結果的檢查：全部正確就寫 ok；有錯就具體說哪裡錯（例如：斷詞把 ○○ 切錯、讀音應該是 ○○、字典第一筆不是這裡的意思）",',
  '"best":"Jisho 結果裡最符合這裡意思的編號，例如 1-2 表示第 1 筆的第 2 個解釋；都不符合就空字串"}',
].join('\n');
async function aiDict(b) {
  const w = b.word || {};
  const jisho = Array.isArray(b.jisho) ? b.jisho.slice(0, 3) : [];
  const user = [
    `歌詞這一句：${clip(b.line, 200) || '（沒有上下文）'}`,
    b.prev || b.next ? `前後句：${clip(b.prev, 120)}／${clip(b.next, 120)}` : '',
    `學習者點的詞：${clip(w.surface, 40)}`,
    `自動斷詞結果：原形 ${clip(w.basic, 40)}、讀音 ${clip(w.reading, 40)}、詞性 ${clip(w.pos, 20)}${w.detail ? '（' + clip(w.detail, 20) + '）' : ''}${w.form ? '、活用 ' + clip(w.form, 20) : ''}`,
    b.lookWord && b.lookWord !== w.basic ? `字典改查：${clip(b.lookWord, 40)}` : '',
    'Jisho 字典結果：',
    jisho.length ? jisho.map((e, i) => `${i + 1}. ${clip(e.word, 30)}【${clip(e.reading, 30)}】 ` +
      (e.senses || []).slice(0, 4).map((x, k) => `(${k + 1}) ${clip(x, 120)}`).join(' ')).join('\n') : '（查不到）',
    b.zh ? `Google 辭典的中文：${clip(b.zh, 200)}` : '',
  ].filter(Boolean).join('\n');
  const r = await aiRun(DICT_SYSTEM, user, { quick: true, json: true });
  const j = pickJson(r.text);
  if (!j || !j.meaning) throw new Error('AI 回傳的格式看不懂');
  const out = {};
  for (const k of ['word', 'base', 'reading', 'surfaceReading', 'pos', 'meaning', 'explain', 'lineZh', 'check', 'best']) out[k] = clip(j[k], 400);
  return { ai: out, provider: r.provider, model: r.model, usage: r.usage };
}

// ---- 解釋一句歌詞的文法句型 ----
const GRAMMAR_SYSTEM = [
  '你是日語老師，替台灣的日語學習者講解一句日文歌詞的文法。用繁體中文（台灣用語），簡單好懂，像在上課。',
  '要把這句拆開講：用到的文法句型（例如 ～ても、～ように、～てしまう、使役、被動、可能形、條件形、古語或歌詞特有的說法）、活用變化、助詞的作用。',
  '只輸出一個 JSON 物件，不要其他文字：',
  '{"zh":"整句自然的中文翻譯",',
  '"parts":[{"jp":"歌詞裡的一小段（照歌詞原文，依順序，接起來大致是整句）","kana":"讀音（平假名，有漢字才需要）","role":"這段的作用或意思（簡短）"}],',
  '"points":[{"pattern":"句型，例如 ～てしまう","jlpt":"大約的 JLPT 等級，例如 N4；不確定就空字串","explain":"在這句裡的意思和用法（1～3 句）","example":"另一個簡單例句（日文）＋（中文）"}],',
  '"note":"歌詞特殊用法、省略、倒裝、口語或古語的說明；沒有就空字串"}',
  'points 列出 1～5 個這句真正用到、值得學的句型，最重要的放前面；不要列太基本的（例如 です、名詞＋の）除非整句只有這些。',
].join('\n');
async function aiGrammar(b) {
  const line = clip(b.line, 300).trim();
  if (!line) throw new Error('沒有歌詞');
  const user = [
    b.title ? `歌曲：${clip(b.title, 120)}` : '',
    b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '',
    `要講解的這句：${line}`,
  ].filter(Boolean).join('\n');
  const r = await aiRun(GRAMMAR_SYSTEM, user, { quick: true, json: true });
  const j = pickJson(r.text);
  if (!j || (!j.zh && !Array.isArray(j.points))) throw new Error('AI 回傳的格式看不懂，請再試一次');
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const out = {
    zh: clip(j.zh, 400), note: clip(j.note, 600),
    parts: arr(j.parts, 20).map(x => ({ jp: clip(x && x.jp, 60), kana: clip(x && x.kana, 80), role: clip(x && x.role, 160) })).filter(x => x.jp),
    points: arr(j.points, 6).map(x => ({ pattern: clip(x && x.pattern, 60), jlpt: clip(x && x.jlpt, 8), explain: clip(x && x.explain, 500), example: clip(x && x.example, 300) })).filter(x => x.pattern || x.explain),
  };
  return { g: out, provider: r.provider, model: r.model, usage: r.usage };
}

// ---- 從 YouTube 影片標題判斷歌名、歌手（找歌詞用） ----
const SONG_SYSTEM = [
  '你是音樂資料專家。使用者給你一部 YouTube 影片的標題和頻道名稱，請判斷影片裡是哪一首歌。',
  '只輸出一個 JSON 物件，不要其他文字：',
  '{"track":"歌名：用這首歌官方的原文寫法（日文歌寫日文原名），不要加 MV、Official、Cover、歌ってみた、動畫名、括號說明",',
  '"artist":"原唱的歌手或團體：官方原文寫法（例如 米津玄師、YOASOBI、Ado）",',
  '"altTracks":["歌名的其他常見寫法，例如英文名、羅馬拼音、去掉副標題的寫法；最多 3 個，沒有就空陣列"],',
  '"altArtists":["歌手的其他常見寫法，例如英文或羅馬拼音；最多 2 個"],',
  '"cover":"影片是翻唱的話寫翻唱者，不是就空字串",',
  '"confident":true}',
  '看不出是哪一首歌時，track 寫空字串、confident 寫 false。',
].join('\n');
function songOut(j) {
  const s = (v, n) => clip(v, n).trim();
  const arr = (v, n) => (Array.isArray(v) ? v : []).map(x => s(x, 120)).filter(Boolean).slice(0, n);
  return { track: s(j.track, 120), artist: s(j.artist, 120), altTracks: arr(j.altTracks, 3), altArtists: arr(j.altArtists, 2), cover: s(j.cover, 120), confident: j.confident !== false };
}
async function aiSong(b) {
  const title = clip(b.title, 200).trim();
  if (!title) throw new Error('沒有影片標題');
  const user = `影片標題：${title}\n頻道名稱：${clip(b.author, 100).trim() || '（不知道）'}`;
  const r = await aiRun(SONG_SYSTEM, user, { quick: true, json: true });
  const j = pickJson(r.text);
  if (!j) throw new Error('AI 回傳的格式看不懂');
  return { song: songOut(j), provider: r.provider, model: r.model, usage: r.usage };
}

async function createWindow() {
  hideHintsForLogin(session.defaultSession);
  let port;
  try { port = await startServer(); } catch (err) {
    dialog.showErrorBox('Kikiuta 聴き歌', err && err.code === 'EADDRINUSE'
      ? `程式需要的連接埠 ${PORT} 被占用了，可能另一個「聴き歌」（例如用 start.bat 開的舊版）還開著。請先關掉它再開一次。`
      : '程式啟動失敗：' + (err && err.message || err));
    app.quit();
    return;
  }
  const home = `http://127.0.0.1:${port}/`;
  const win = mainWin = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    title: 'Kikiuta 聴き歌',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#14161c',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true },
  });
  // 主畫面不離開程式本身（例如把檔案或連結拖進視窗）；外部網址交給系統瀏覽器
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(home)) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  win.loadURL(home);
  win.on('closed', () => { mainWin = null; if (loginWin) loginWin.close(); if (loginKill) loginKill(); });
}

if (firstInstance) app.whenReady().then(() => { cleanLoginTemp(); return createWindow(); });
app.on('will-quit', () => { if (loginKill) loginKill(); });
app.on('window-all-closed', () => app.quit());
