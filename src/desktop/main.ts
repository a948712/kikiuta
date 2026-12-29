// Electron 主程式：用本機 http 伺服器提供畫面，
// 因為 YouTube 內嵌播放器在 file:// 底下會拒絕播放（錯誤 152/153）。
import { app, BrowserWindow, shell, session, dialog, safeStorage, nativeTheme } from 'electron';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { proxyLrclib, proxyJisho, proxyZh, proxyTts, webSearch, webPage } from './web.ts';
import { syncProxy } from './sync.ts';
import { createAiService } from './ai.ts';
import { createYtService } from './yt-auth.ts';
import { createDataStore } from './datastore.ts';
import { createDictPack } from './dictpack.ts';
import { createNetCache } from './netcache.ts';

const SRC = path.join(__dirname, 'app');   // scripts/build.js 建出來的畫面
declare const __KM_VERSION__: string;       // kuromoji 的版本，建置時填入
// 固定先用 47615：舊版的學習資料在這個網址的 localStorage 裡，第一次開新版時要從這裡搬到檔案。
// 搬完之後資料就跟連接埠無關，47615 被別的程式占用時可以改用後面幾個。
const PORT = 47615, PORT_TRIES = 10;
// 資料夾固定叫 jp-lyrics-player（舊名，保留相容性）
app.setPath('userData', path.join(app.getPath('appData'), 'jp-lyrics-player'));
// Windows 的通知要有這個代號（跟安裝檔建的捷徑一樣，package.json 的 appId）
app.setAppUserModelId('local.jp-lyrics-player');
// 全新安裝：沒有舊版的 localStorage 要搬。要在 Electron 開始動作之前看，它自己等一下就會建立這個資料夾
const FRESH = !fs.existsSync(path.join(app.getPath('userData'), 'Local Storage'));

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) {
  app.quit();
} else {
  let mainWin = null, mainWcId = -1;
  // 本機 API 的通行碼：每次啟動重新產生，只由主程式加在主視窗送出的請求上（見 createWindow 的 onBeforeSendHeaders）。
  // 只檢查 X-App 標頭的話，電腦上任何程式或網頁都能自己加上它，借用使用者的 AI 金鑰。
  const API_TOKEN = crypto.randomBytes(24).toString('hex');
  const API_TOKEN_BUF = Buffer.from(API_TOKEN);
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const YOUTUBE = /^https:\/\/(www\.|m\.|music\.)?youtube\.com\//;
  const WEBVIEW_OK = /^https:\/\/((www\.|m\.|music\.)?youtube\.com|consent\.(youtube|google)\.com)\//;
  let OK_HOSTS = new Set(), OK_ORIGINS = new Set();
  const allowPort = (port) => {
    OK_HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    OK_ORIGINS = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  };

  const KUROMOJI = path.join(__dirname, 'kuromoji');

  // 整理好的字典（dictpack.ts）；DICT 只是 serveFile 用的代號
  const DICT = 'dict:', dictPack = createDictPack({
    getUserDataDir: () => app.getPath('userData'), kuromojiDir: KUROMOJI, version: __KM_VERSION__,
  });

  const netCache = createNetCache({ getUserDataDir: () => app.getPath('userData') });
  const aiSvc = createAiService({ getUserDataDir: () => app.getPath('userData'), safeStorage });
  const ytSvc = createYtService({ BrowserWindow, session, getMainWin: () => mainWin });
  const dataSvc = createDataStore({
    getUserDataDir: () => app.getPath('userData'),
    onChange: (k, raw) => { if (k === 'theme') applyTheme(raw); },   // 設定頁換了外觀：標題列、視窗底色馬上跟著換
  });

  // 外觀（設定 → 外觀）：system＝跟著 Windows、light／dark＝固定。
  // nativeTheme.themeSource 會一起改標題列顏色和畫面的 prefers-color-scheme，所以開視窗前就要設好，才不會閃一下別的顏色。
  const THEMES = ['system', 'light', 'dark'] as const;
  const winBg = () => (nativeTheme.shouldUseDarkColors ? '#161618' : '#f5f5f7');
  function applyTheme(raw?: string | null) {
    let p: unknown = null;
    try { p = raw == null ? null : JSON.parse(raw); } catch { /* 壞掉的值當成跟著系統 */ }
    const v = THEMES.find(x => x === p) || 'system';
    if (nativeTheme.themeSource !== v) nativeTheme.themeSource = v;
    if (mainWin && !mainWin.isDestroyed()) mainWin.setBackgroundColor(winBg());
  }
  // 跟著系統時，Windows 換深淺色：視窗底色也跟著換
  nativeTheme.on('updated', () => { if (mainWin && !mainWin.isDestroyed()) mainWin.setBackgroundColor(winBg()); });

  const CSP = [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https://i.ytimg.com https://*.ytimg.com data:",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "connect-src 'self' https://www.youtube.com",
    "worker-src 'self'",
    "media-src 'self' blob:",   // 自己的錄音、單字發音
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  // 開程式一定會用到的檔案：趁 Electron 還在準備時先讀好，畫面第一次來拿就直接給。每個只給一次就丟掉，之後照舊從硬碟讀
  const warm = new Map();
  function warmUp() {
    const keep = (file, job) => { job.catch(() => {}); warm.set(file, job); };
    let names = [];
    try { names = fs.readdirSync(SRC); } catch {}
    for (const n of names) if (TYPES[path.extname(n)]) keep(path.join(SRC, n), fs.promises.readFile(path.join(SRC, n)));
    keep(DICT, dictPack.read());
    setTimeout(() => warm.clear(), 60000).unref();   // 沒人來拿就不要一直占著記憶體
  }
  function readOnce(file) {
    const job = warm.get(file), read = () => (file === DICT ? dictPack.read() : fs.promises.readFile(file));
    warm.delete(file);
    return job ? job.catch(read) : read();
  }
  function serveFile(file, res) {
    readOnce(file).then(data => ({ data, err: !data }), err => ({ err })).then(({ err, data }) => {
      if (res.destroyed) return;
      if (err) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(file);
      const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream' };
      if (ext === '.html') headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      res.end(data);
    });
  }

  function hasToken(req) {
    const t = Buffer.from(String(req.headers['x-kk-token'] || ''));
    return t.length === API_TOKEN_BUF.length && crypto.timingSafeEqual(t, API_TOKEN_BUF);
  }

  function isSameOriginReq(req) {
    if (req.headers['x-app'] !== 'lyrics-player') return false;
    if (!hasToken(req)) return false;
    const origin = req.headers.origin;
    if (origin && !OK_ORIGINS.has(String(origin).toLowerCase())) return false;
    return true;
  }

  async function startServer() {
    // 還沒把舊的 localStorage 搬到檔案前只能用 47615（不然讀不到舊資料）
    const tries = dataSvc.isMigrated() ? PORT_TRIES : 1;
    let lastErr, denied = false;
    for (let i = 0; i < tries; i++) {
      try { const port = await listenOn(PORT + i); allowPort(port); return port; } catch (err) {
        lastErr = err;
        // Windows 的 Hyper-V／WSL／Docker 會整段保留連接埠，保留到的連接埠回 EACCES（不是 EADDRINUSE）：一樣換下一個
        if (err.code === 'EACCES') denied = true;
        else if (err.code !== 'EADDRINUSE') break;
      }
    }
    // 保留的範圍通常一次 100 個，後面幾個可能都在裡面：讓系統給一個能用的
    if (denied && dataSvc.isMigrated()) { const port = await listenOn(0); allowPort(port); return port; }
    throw lastErr;
  }
  function listenOn(port) {
    return new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        res.setHeader('X-Frame-Options', 'DENY');
        if (!OK_HOSTS.has(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end(); }
        let urlPath;
        try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
        // 路徑裡有 NUL（%00）時 fs.readFile 會直接丟例外，沒接住主程式就會跳錯誤視窗；任何網頁都能送出這種網址
        if (urlPath.includes('\0')) { res.writeHead(400); return res.end(); }
        if (urlPath === '/kuromoji/pack') return serveFile(DICT, res);
        const km = urlPath.match(/^\/kuromoji\/(build\/kuromoji\.js|dict\/[a-z_]+\.dat\.gz)$/);
        if (km) return serveFile(path.join(KUROMOJI, km[1]), res);

        const isApi = urlPath === '/jisho' || urlPath === '/zh' || urlPath === '/tts' || urlPath === '/version' ||
          urlPath === '/sync' || urlPath === '/web/search' || urlPath === '/web/page' ||
          /^\/lrclib\/(search|get)$/.test(urlPath) ||
          /^\/yt\/(search|account|login|loginmsg|logout|playlist|captions|music\/(info|find))$/.test(urlPath) ||
          urlPath.startsWith('/ai/') || urlPath.startsWith('/data/');
        if (isApi && !isSameOriginReq(req)) { res.writeHead(403); return res.end(); }

        const lr = urlPath.match(/^\/lrclib\/(search|get)$/);
        if (lr) return proxyLrclib(lr[1], req.url.split('?')[1] || '', res);
        if (urlPath === '/jisho') return proxyJisho(req.url.split('?')[1] || '', res, netCache);
        if (urlPath === '/zh') return proxyZh(req.url.split('?')[1] || '', res, netCache);
        if (urlPath === '/tts') return proxyTts(req.url.split('?')[1] || '', res);
        if (/^\/yt\/(search|account|login|loginmsg|logout|playlist|captions|music\/(info|find))$/.test(urlPath)) return ytSvc.ytRoute(urlPath, req, res);
        if (urlPath === '/version') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify({ version: app.getVersion() }));
        }
        if (urlPath === '/sync') return syncProxy(req, res);
        if (urlPath === '/web/search') return webSearch(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath === '/web/page') return webPage(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath.startsWith('/ai/')) return aiSvc.aiRoute(urlPath, req, res);
        if (urlPath.startsWith('/data/')) return dataSvc.dataRoute(urlPath, req, res);

        const file = path.normalize(path.join(SRC, urlPath === '/' ? 'index.html' : urlPath));
        if (!file.startsWith(SRC + path.sep)) { res.writeHead(403); return res.end(); }
        serveFile(file, res);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        // 啟動之後的錯誤（例如同時開太多檔案 EMFILE）只記下來，不要變成主程式沒接住的例外而整個當掉
        server.on('error', (err) => console.error('[server]', err));
        resolve((server.address() as AddressInfo).port);
      });
    });
  }

  app.on('second-instance', () => {
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });

  // 網頁要求的權限：Electron 預設全部允許（通知、麥克風、位置…），只開播放和複製用得到的
  const PERMS = new Set(['fullscreen', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access', 'mediaKeySystem']);
  // 麥克風（跟唱錄音，不含鏡頭）和通知（每天提醒）只給主視窗自己的畫面：內嵌的 YouTube 也在這個視窗裡，要看是哪個網址要的
  const own = (wc, url) => {
    let origin = ''; try { origin = new URL(String(url)).origin; } catch { /* 沒有網址：不准 */ }
    return !!wc && !!mainWin && !mainWin.isDestroyed() && wc.id === mainWin.webContents.id && OK_ORIGINS.has(origin);
  };
  const guardSession = (ses) => {
    ses.setPermissionRequestHandler((wc, perm, cb, d: any) => cb(PERMS.has(perm)
      || (own(wc, d.requestingUrl) && (perm === 'notifications' || (perm === 'media' && (d.mediaTypes || []).join() === 'audio')))));
    ses.setPermissionCheckHandler((wc, perm, origin, d: any) => PERMS.has(perm)
      || (own(wc, origin) && (perm === 'notifications' || (perm === 'media' && d.mediaType === 'audio'))));
  };
  app.on('session-created', guardSession);

  // 網頁開新視窗：改用外部瀏覽器開，但 2 秒內最多一個（避免網頁自己一直跳視窗、打開一堆分頁）
  let lastExternal = 0;
  const openExternalLimited = (url) => {
    if (!/^https?:\/\//.test(url)) return;
    const t = Date.now();
    if (t - lastExternal < 2000) return;
    lastExternal = t;
    shell.openExternal(url);
  };

  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openExternalLimited(url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      if (!YOUTUBE.test(params.src)) event.preventDefault();
    });
    if (contents.getType() === 'webview') {
      contents.on('will-navigate', (e, url) => {
        if (!WEBVIEW_OK.test(url)) e.preventDefault();
      });
      // 伺服器重新導向到別的網站也要擋（will-navigate 管不到）
      contents.on('will-redirect', (e, url, _inPlace, isMainFrame) => {
        const u = (e && e.url) || url;
        const main = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : isMainFrame;
        if (main !== false && !WEBVIEW_OK.test(u)) e.preventDefault();
      });
    }
  });

  async function createWindow() {
    for (const ses of [session.defaultSession, session.fromPartition('persist:youtube')]) guardSession(ses);
    // 本機 API 的通行碼只加在主視窗自己的請求上（同步 XHR、keepalive fetch 也會經過這裡）；
    // 其他程式、瀏覽器分頁不經過這個 session，拿不到通行碼。
    // 一個 session 只能有一個 onBeforeSendHeaders，登入視窗改成用自己的暫時 session（見 yt-auth.ts），不會互相蓋掉。
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1:*/*', 'http://localhost:*/*'] }, (d, cb) => {
      const id = mainWin && !mainWin.isDestroyed() ? mainWin.webContents.id : mainWcId;
      if (id < 0 || d.webContentsId !== id) return cb({});
      // 只加在送往自己這個本機伺服器（目前的連接埠）的請求，別的本機連接埠拿不到通行碼
      let host = '';
      try { host = new URL(d.url).host.toLowerCase(); } catch {}
      if (!OK_HOSTS.has(host)) return cb({});
      cb({ requestHeaders: { ...d.requestHeaders, 'X-KK-Token': API_TOKEN } });
    });
    const { port, err } = await serverUp;
    if (err) {
      const range = dataSvc.isMigrated() ? `${PORT}～${PORT + PORT_TRIES - 1}` : `${PORT}`, code = err && err.code;
      dialog.showErrorBox('Kikiuta 聴き歌', code === 'EADDRINUSE'
        ? `連接埠（${range}）被占用了，可能另一個「聴き歌」還開著。請先關掉它再開一次。`
        : code === 'EACCES' ? `連接埠（${range}）被 Windows 保留了，通常是 Hyper-V、WSL 或 Docker 造成的。請重新開機；還是不行就先關掉那些程式。`
          : '程式啟動失敗：' + (err && err.message || err));
      app.quit();
      return;
    }
    const home = `http://127.0.0.1:${port}/`;
    applyTheme(dataSvc.first().get('theme'));
    const win = mainWin = new BrowserWindow({
      width: 1280, height: 800, minWidth: 900, minHeight: 600,
      title: 'Kikiuta 聴き歌',
      icon: path.join(__dirname, 'icon.png'),
      // 跟介面一樣的淺色／深色（applyTheme 已經先設好），開視窗那一瞬間才不會閃一下別的顏色
      backgroundColor: winBg(),
      autoHideMenuBar: true,
      // backgroundThrottling: false：視窗縮小時計時器不要被降速（網頁模式偵測播完、歌單換下一首、聽歌時間都靠它）
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, backgroundThrottling: false },
    });
    mainWcId = win.webContents.id;
    win.webContents.on('will-navigate', (e, url) => {
      if (url.startsWith(home)) return;
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    });
    win.loadURL(home);
    dataSvc.prepareFirst();
    ytSvc.cleanLoginTemp();
    // 每天第一次開：備份學習資料（保留 7 天）。等畫面出來才開始，才不會拖慢啟動
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => dataSvc.dailyBackup(), 1500);
      setTimeout(() => netCache.prune(), 20000);
      setTimeout(() => dictPack.make().catch(err => console.error('[dict]', err.message)), 10000);
    });
    win.on('closed', () => { mainWin = null; ytSvc.cleanup(); });

    // 關視窗前先讓畫面把還沒寫進檔案的資料送出來、等主程式寫完才真的關（不然最後幾秒的修改會不見）
    let allowClose = false, closing = false;
    const runInPage = (code, ms) => Promise.race([
      win.webContents.executeJavaScript(code, true).catch(() => 'error'),
      new Promise((r) => setTimeout(() => r('timeout'), ms)),
    ]);
    win.on('close', async (e) => {
      if (allowClose) return;
      e.preventDefault();
      if (closing) return;
      closing = true;
      // 硬碟慢或被鎖住時存檔可能要好幾秒：等久一點，真的等不到就當成「沒存好」讓使用者決定，不要默默關掉
      let r = await runInPage('window.__kkBeforeClose ? window.__kkBeforeClose() : "ok"', 15000);
      if (r === 'ask') {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', buttons: ['儲存', '不儲存', '取消'], defaultId: 0, cancelId: 2, noLink: true,
          title: 'Kikiuta 聴き歌', message: '這首的歌詞或時間改過，要存進歌曲清單嗎？',
        });
        if (response === 2) { closing = false; return; }
        r = await runInPage(`window.__kkBeforeClose(${response === 0 ? '"save"' : '"discard"'})`, 15000);
      }
      // 'error'：存檔的程式自己出錯，也是沒存好（畫面已經當掉的話，沒有東西可以再存，照舊直接關）
      if (r === 'fail' || r === 'timeout' || (r === 'error' && !win.isDestroyed() && !win.webContents.isCrashed())) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', buttons: ['仍要關閉', '取消'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'Kikiuta 聴き歌', message: '有些資料還沒寫進檔案（可能是硬碟被鎖住或空間不足）。',
          detail: '按「取消」會繼續重試；現在關閉，最後的修改可能會不見。',
        });
        if (response === 1) { closing = false; return; }
      }
      await dataSvc.idle().catch(() => {});
      allowClose = true;
      if (!win.isDestroyed()) win.close();
    });

    // Windows 關機／登出時不要擋（擋了會變成「這個程式阻止關機」）
    win.on('session-end', () => { allowClose = true; });

    // 畫面的程式當掉（不是正常關閉）：讓使用者選重新載入或關閉，不要留一個白畫面
    win.webContents.on('render-process-gone', async (_e, d) => {
      if (!d || d.reason === 'clean-exit' || win.isDestroyed()) return;
      console.error('[render-process-gone]', d);
      const { response } = await dialog.showMessageBox(win, {
        type: 'error', buttons: ['重新載入', '關閉程式'], defaultId: 0, cancelId: 1, noLink: true,
        title: 'Kikiuta 聴き歌', message: `畫面的程式停止了（${d.reason}）。`,
        detail: '存好的資料不受影響，但最後幾秒的修改可能沒存到。',
      });
      if (win.isDestroyed()) return;
      if (response === 0) win.reload();
      else { allowClose = true; win.close(); }
    });
  }

  // 不用等 Electron 準備好就能做的先做：讀設定和歌曲清單、開本機伺服器、讀好畫面的檔案
  warmUp();
  if (FRESH && !dataSvc.isMigrated()) { try { dataSvc.markMigrated(); } catch (err) { console.error('[datastore] 不能寫入資料夾', err); } }
  const serverUp: Promise<{ port?: number; err?: any }> = startServer().then(port => ({ port }), err => ({ err }));
  app.whenReady().then(createWindow);
  app.on('will-quit', () => { ytSvc.cleanup(); });
  app.on('window-all-closed', () => app.quit());
}
