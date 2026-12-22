// Electron 主程式：用本機 http 伺服器提供畫面，
// 因為 YouTube 內嵌播放器在 file:// 底下會拒絕播放（錯誤 152/153）。
const { app, BrowserWindow, shell, session, dialog, safeStorage, nativeTheme, webContents } = require('electron');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { proxyLrclib, proxyJisho, proxyZh, webSearch, webPage } = require('./lib/web');
const { createAiService } = require('./lib/ai');
const { createYtService } = require('./lib/yt-auth');
const { createDataStore } = require('./lib/datastore');
const { createLyricAlignService } = require('./lib/lyricalign');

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

  let KUROMOJI = path.join(__dirname, 'node_modules', 'kuromoji');
  try { KUROMOJI = path.dirname(require.resolve('kuromoji/package.json')); } catch {}

  const aiSvc = createAiService({ getUserDataDir: () => app.getPath('userData'), safeStorage });
  const ytSvc = createYtService({ BrowserWindow, session, getMainWin: () => mainWin });
  // 本機對時（lyric-align）：使用者自己安裝的 Python 程式，主程式只負責呼叫、回報進度、取消
  const laSvc = createLyricAlignService({ getUserDataDir: () => app.getPath('userData'), dialog, getMainWin: () => mainWin });
  const dataSvc = createDataStore({
    getUserDataDir: () => app.getPath('userData'),
    onChange: (k, raw) => { if (k === 'theme') applyTheme(raw); },   // 設定頁換了外觀：標題列、視窗底色馬上跟著換
  });

  // 外觀（設定 → 外觀）：system＝跟著 Windows、light／dark＝固定。
  // nativeTheme.themeSource 會一起改標題列顏色和畫面的 prefers-color-scheme，所以開視窗前就要設好，才不會閃一下別的顏色。
  const THEMES = new Set(['system', 'light', 'dark']);
  const winBg = () => (nativeTheme.shouldUseDarkColors ? '#161618' : '#f5f5f7');
  function applyTheme(raw) {
    let v = 'system';
    try { const p = raw == null ? null : JSON.parse(raw); if (THEMES.has(p)) v = p; } catch { /* 壞掉的值當成跟著系統 */ }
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
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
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
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        res.setHeader('X-Frame-Options', 'DENY');
        if (!OK_HOSTS.has(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end(); }
        let urlPath;
        try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
        // 路徑裡有 NUL（%00）時 fs.readFile 會直接丟例外，沒接住主程式就會跳錯誤視窗；任何網頁都能送出這種網址
        if (urlPath.includes('\0')) { res.writeHead(400); return res.end(); }
        const km = urlPath.match(/^\/kuromoji\/(build\/kuromoji\.js|dict\/[a-z_]+\.dat\.gz)$/);
        if (km) return serveFile(path.join(KUROMOJI, km[1]), res);

        const isApi = urlPath === '/jisho' || urlPath === '/zh' ||
          urlPath === '/web/search' || urlPath === '/web/page' ||
          /^\/lrclib\/(search|get)$/.test(urlPath) ||
          /^\/yt\/(search|account|login|loginmsg|logout|playlist|captions|music\/(info|find))$/.test(urlPath) ||
          urlPath.startsWith('/ai/') || urlPath.startsWith('/data/') || urlPath.startsWith('/la/');
        if (isApi && !isSameOriginReq(req)) { res.writeHead(403); return res.end(); }

        const lr = urlPath.match(/^\/lrclib\/(search|get)$/);
        if (lr) return proxyLrclib(lr[1], req.url.split('?')[1] || '', res);
        if (urlPath === '/jisho') return proxyJisho(req.url.split('?')[1] || '', res);
        if (urlPath === '/zh') return proxyZh(req.url.split('?')[1] || '', res);
        if (/^\/yt\/(search|account|login|loginmsg|logout|playlist|captions|music\/(info|find))$/.test(urlPath)) return ytSvc.ytRoute(urlPath, req, res);
        if (urlPath === '/web/search') return webSearch(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath === '/web/page') return webPage(new URLSearchParams(req.url.split('?')[1] || ''), res);
        if (urlPath.startsWith('/ai/')) return aiSvc.aiRoute(urlPath, req, res);
        if (urlPath.startsWith('/data/')) return dataSvc.dataRoute(urlPath, req, res);
        if (urlPath.startsWith('/la/')) return laSvc.route(urlPath, req, res);

        const file = path.normalize(path.join(SRC, urlPath === '/' ? 'index.html' : urlPath));
        if (!file.startsWith(SRC + path.sep)) { res.writeHead(403); return res.end(); }
        serveFile(file, res);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        // 啟動之後的錯誤（例如同時開太多檔案 EMFILE）只記下來，不要變成主程式沒接住的例外而整個當掉
        server.on('error', (err) => console.error('[server]', err));
        resolve(server.address().port);
      });
    });
  }

  app.on('second-instance', () => {
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });

  // 網頁要求的權限：Electron 預設全部允許（通知、麥克風、位置…），只開播放和複製用得到的
  const PERMS = new Set(['fullscreen', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access', 'mediaKeySystem']);
  // display-capture（錄下影片聲音給 lyric-align 用）只給主視窗；真正放行哪個聲音由下面的 setDisplayMediaRequestHandler 決定
  const isMainWc = (wc) => !!(wc && mainWin && !mainWin.isDestroyed() && wc.id === mainWin.webContents.id);
  const guardSession = (ses) => {
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(PERMS.has(perm) || (perm === 'display-capture' && isMainWc(wc))));
    ses.setPermissionCheckHandler((wc, perm) => PERMS.has(perm) || (perm === 'display-capture' && isMainWc(wc)));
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
    // 一個 session 只能有一個 onBeforeSendHeaders，登入視窗改成用自己的暫時 session（見 lib/yt-auth.js），不會互相蓋掉。
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1:*/*', 'http://localhost:*/*'] }, (d, cb) => {
      const id = mainWin && !mainWin.isDestroyed() ? mainWin.webContents.id : mainWcId;
      if (id < 0 || d.webContentsId !== id) return cb({});
      // 只加在送往自己這個本機伺服器（目前的連接埠）的請求，別的本機連接埠拿不到通行碼
      let host = '';
      try { host = new URL(d.url).host.toLowerCase(); } catch {}
      if (!OK_HOSTS.has(host)) return cb({});
      cb({ requestHeaders: { ...d.requestHeaders, 'X-KK-Token': API_TOKEN } });
    });
    // 錄下影片聲音（AI 對時頁的「本機對時」）：畫面先呼叫 /la/arm，10 秒內主視窗的 getDisplayMedia 才放行，
    // 而且只錄 Kikiuta 自己的聲音（內嵌播放器在主視窗裡；網頁模式在 webview 裡），不錄整個螢幕。
    // enableLocalEcho：錄音時喇叭照樣聽得到。Windows 可以選「電腦所有聲音」（loopback），給錄不到程式聲音時備用。
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const win = mainWin;
      let fromMain = false;
      try { fromMain = !!(win && !win.isDestroyed() && request.frame && webContents.fromFrame(request.frame) === win.webContents); } catch {}
      const arm = fromMain ? laSvc.takeArm() : null;
      if (!arm) return callback(null);   // null＝拒絕（傳 {} 會丟例外）
      const video = win.webContents.mainFrame;   // getDisplayMedia 一定要有畫面，畫面這邊會馬上停掉不用
      if (arm.source === 'system' && process.platform === 'win32') return callback({ video, audio: 'loopback' });
      let target = win.webContents;
      if (arm.target === 'page') {
        target = webContents.getAllWebContents().find(w => !w.isDestroyed() && w.getType() === 'webview' &&
          w.hostWebContents && w.hostWebContents.id === win.webContents.id) || null;
      }
      if (!target) return callback(null);   // null＝拒絕（傳 {} 會丟例外）
      callback({ video, audio: target.mainFrame, enableLocalEcho: true });
    }, { useSystemPicker: false });
    dataSvc.dailyBackup();   // 每天第一次開：先備份學習資料（保留 7 天）
    let port;
    try { port = await startServer(); } catch (err) {
      const range = dataSvc.isMigrated() ? `${PORT}～${PORT + PORT_TRIES - 1}` : `${PORT}`;
      dialog.showErrorBox('Kikiuta 聴き歌', err && err.code === 'EADDRINUSE'
        ? `程式需要的連接埠（${range}）都被占用了，可能另一個「聴き歌」（例如用 start.bat 開的舊版）還開著。請先關掉它再開一次。`
        : '程式啟動失敗：' + (err && err.message || err));
      app.quit();
      return;
    }
    const home = `http://127.0.0.1:${port}/`;
    applyTheme(dataSvc.load().get('theme'));
    const win = mainWin = new BrowserWindow({
      width: 1280, height: 800, minWidth: 900, minHeight: 600,
      title: 'Kikiuta 聴き歌',
      icon: path.join(__dirname, 'build', 'icon.png'),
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
          title: 'Kikiuta 聴き歌', message: '這首的歌詞或時間改過還沒儲存，要存進歌曲清單嗎？',
        });
        if (response === 2) { closing = false; return; }
        r = await runInPage(`window.__kkBeforeClose(${response === 0 ? '"save"' : '"discard"'})`, 15000);
      }
      // 'error'：存檔的程式自己出錯，也是沒存好（畫面已經當掉的話，沒有東西可以再存，照舊直接關）
      if (r === 'fail' || r === 'timeout' || (r === 'error' && !win.isDestroyed() && !win.webContents.isCrashed())) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', buttons: ['仍要關閉', '取消'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'Kikiuta 聴き歌', message: '有些資料還沒寫進檔案（可能是硬碟被鎖住或空間不足）。',
          detail: '按「取消」會繼續重試；仍要關閉的話，最後的修改可能會不見。',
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
        detail: '已經存好的資料不受影響；當掉前最後幾秒的修改可能沒有存到。',
      });
      if (win.isDestroyed()) return;
      if (response === 0) win.reload();
      else { allowClose = true; win.close(); }
    });
  }

  app.whenReady().then(() => { ytSvc.cleanLoginTemp(); return createWindow(); });
  app.on('will-quit', () => { ytSvc.cleanup(); laSvc.cleanup(); });
  app.on('window-all-closed', () => app.quit());
}
