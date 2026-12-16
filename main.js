// Electron 主程式：用本機 http 伺服器提供畫面，
// 因為 YouTube 內嵌播放器在 file:// 底下會拒絕播放（錯誤 152/153）。
const { app, BrowserWindow, shell, session, dialog, safeStorage } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { proxyLrclib, proxyJisho, proxyZh, webSearch, webPage } = require('./lib/web');
const { createAiService } = require('./lib/ai');
const { createYtService } = require('./lib/yt-auth');
const { createDataStore } = require('./lib/datastore');

const SRC = path.join(__dirname, 'src');
// 固定先用 47615：舊版的學習資料在這個網址的 localStorage 裡，第一次開新版時要從這裡搬到檔案。
// 搬完之後資料就跟連接埠無關，47615 被別的程式占用時可以改用後面幾個。
const PORT = 47615, PORT_TRIES = 10;
// 資料夾固定叫 jp-lyrics-player（舊名，保留相容性）
app.setPath('userData', path.join(app.getPath('appData'), 'jp-lyrics-player'));

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) {
  app.quit();
} else {
  let mainWin = null;
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const YOUTUBE = /^https:\/\/(www\.|m\.|music\.)?youtube\.com\//;
  const WEBVIEW_OK = /^https:\/\/((www\.|m\.|music\.)?youtube\.com|consent\.(youtube|google)\.com)\//;
  let OK_HOSTS = new Set(), OK_ORIGINS = new Set();
  const allowPort = (port) => {
    OK_HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    OK_ORIGINS = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  };

  let KUROMOJI = path.join(__dirname, 'node_modules', 'kuromoji');
  try { KUROMOJI = path.dirname(require.resolve('kuromoji/package.json')); } catch {}

  const aiSvc = createAiService({ getUserDataDir: () => app.getPath('userData'), safeStorage });
  const ytSvc = createYtService({ BrowserWindow, session, getMainWin: () => mainWin });
  const dataSvc = createDataStore({ getUserDataDir: () => app.getPath('userData') });

  const CSP = [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https://i.ytimg.com https://*.ytimg.com data:",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "connect-src 'self' https://www.youtube.com",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');

  function serveFile(file, res) {
    fs.readFile(file, (err, data) => {
      if (res.destroyed) return;
      if (err) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(file);
      const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream' };
      if (ext === '.html') headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      res.end(data);
    });
  }

  function isSameOriginReq(req) {
    if (req.headers['x-app'] !== 'lyrics-player') return false;
    const origin = req.headers.origin;
    if (origin && !OK_ORIGINS.has(String(origin).toLowerCase())) return false;
    return true;
  }

  async function startServer() {
    // 還沒把舊的 localStorage 搬到檔案前只能用 47615（不然讀不到舊資料）
    const tries = dataSvc.isMigrated() ? PORT_TRIES : 1;
    let lastErr;
    for (let i = 0; i < tries; i++) {
      try { const port = await listenOn(PORT + i); allowPort(port); return port; } catch (err) {
        lastErr = err;
        if (err.code !== 'EADDRINUSE') break;
      }
    }
    throw lastErr;
  }
  function listenOn(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        if (!OK_HOSTS.has(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end(); }
        let urlPath;
        try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
        const km = urlPath.match(/^\/kuromoji\/(build\/kuromoji\.js|dict\/[a-z_]+\.dat\.gz)$/);
        if (km) return serveFile(path.join(KUROMOJI, km[1]), res);

        const isApi = urlPath === '/jisho' || urlPath === '/zh' ||
          urlPath === '/web/search' || urlPath === '/web/page' ||
          /^\/lrclib\/(search|get)$/.test(urlPath) ||
          /^\/yt\/(search|account|login|loginmsg|logout)$/.test(urlPath) ||
          urlPath.startsWith('/ai/') || urlPath.startsWith('/data/');
        if (isApi && !isSameOriginReq(req)) { res.writeHead(403); return res.end(); }

        const lr = urlPath.match(/^\/lrclib\/(search|get)$/);
        if (lr) return proxyLrclib(lr[1], req.url.split('?')[1] || '', res);
        if (urlPath === '/jisho') return proxyJisho(req.url.split('?')[1] || '', res);
        if (urlPath === '/zh') return proxyZh(req.url.split('?')[1] || '', res);
        if (/^\/yt\/(search|account|login|loginmsg|logout)$/.test(urlPath)) return ytSvc.ytRoute(urlPath, req, res);
        if (urlPath === '/web/search') return webSearch(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath === '/web/page') return webPage(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath.startsWith('/ai/')) return aiSvc.aiRoute(urlPath, req, res);
        if (urlPath.startsWith('/data/')) return dataSvc.dataRoute(urlPath, req, res);

        const file = path.normalize(path.join(SRC, urlPath === '/' ? 'index.html' : urlPath));
        if (!file.startsWith(SRC + path.sep)) { res.writeHead(403); return res.end(); }
        serveFile(file, res);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve(server.address().port));
    });
  }

  app.on('second-instance', () => {
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });

  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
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
    }
  });

  async function createWindow() {
    ytSvc.hideHintsForLogin(session.defaultSession);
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
      // backgroundThrottling: false：視窗縮小時計時器不要被降速（網頁模式偵測播完、歌單換下一首、聽歌時間都靠它）
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, backgroundThrottling: false },
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (url.startsWith(home)) return;
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    });
    win.loadURL(home);
    win.on('closed', () => { mainWin = null; ytSvc.cleanup(); });
  }

  app.whenReady().then(() => { ytSvc.cleanLoginTemp(); return createWindow(); });
  app.on('will-quit', () => ytSvc.cleanup());
  app.on('window-all-closed', () => app.quit());
}
