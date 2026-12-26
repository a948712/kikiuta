import type { CookiesSetDetails } from 'electron';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import * as YT from '../shared/ytparse.ts';
import { fetchBuf, BROWSER_UA } from './ssrf.ts';
import { sendJson } from './web.ts';

const ACCT_DOMAIN = /(^|\.)(youtube\.com|youtube-nocookie\.com|google\.com(\.[a-z]{2})?|google\.[a-z]{2})$/i;
// 從瀏覽器帶回程式的只要 YouTube 自己的 cookie：google.com 的 cookie 等於整個 Google 帳號（Gmail、雲端硬碟）的登入，
// 播放、Premium 判斷都用不到。登出、清除時仍用上面範圍較大的 ACCT_DOMAIN，把以前版本存的一起清掉。
const IMPORT_DOMAIN = /(^|\.)(youtube\.com|youtube-nocookie\.com)$/i;
const LOGIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&hl=zh-TW&passive=true&continue=' +
  encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&hl=zh-TW&next=%2F');
const FIREFOX = 'rv:146.0) Gecko/20100101 Firefox/146.0';
const LOGIN_UA = 'Mozilla/5.0 (' + (process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15; '
  : process.platform === 'linux' ? 'X11; Linux x86_64; ' : 'Windows NT 10.0; Win64; x64; ') + FIREFOX;
const LOGIN_TMP = 'jplp-google-login-';
const BASE_ARGS = ['--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions',
  '--disable-features=EnableBoundSessionCredentials,DeviceBoundSessions', '--lang=zh-TW'];
const REJECTED = /^https:\/\/accounts\.google\.[a-z.]+\/[^?#]*rejected/i;
const SAME_SITE: Record<string, CookiesSetDetails['sameSite']> = { None: 'no_restriction', Lax: 'lax', Strict: 'strict' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostOf = (c) => String(c.domain || '').replace(/^\./, '');
const isYtLogin = (c) => /(^|\.)youtube\.com$/i.test(hostOf(c)) && (c.name === 'LOGIN_INFO' || c.name === '__Secure-3PSID');
const cookieUrl = (c) => `https://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;

/** YouTube 帳號；expired＝登入過期了，要重新登入 */
interface Account { loggedIn: boolean; name: string; handle: string; premium: boolean; expired?: boolean }
/** 為了登入開的 Chrome／Edge */
interface LoginBrowser {
  exited: boolean; spawnErr: Error | null;
  /** 使用者按了取消 */
  stop: boolean;
  cp?: cp.ChildProcess; exit?: Promise<void>;
  /** 對瀏覽器下指令（除錯管道） */
  cdp?: ((method: string, params?: object, ms?: number) => Promise<any>) | null;
}
/** got＝登入後的 cookie；rejected＝Google 不讓自動開的瀏覽器登入；launchFail＝根本開不了 */
interface LoginResult { got?: any[] | null; rejected?: boolean; why?: string; stopped?: boolean; launchFail?: boolean }
interface CallOptions {
  /** 整個工作的截止時間（musicFind 會連續呼叫很多次） */
  deadline?: number;
  /** 畫面取消時停止 */
  signal?: AbortSignal;
  /** 改連 www.youtube.com（只用來問影片的字幕清單） */
  www?: boolean;
}

function createYtService({ BrowserWindow, session, getMainWin }) {
  let loginWin = null, loginWcId = -1, loginWait = null, loginKill = null, acctCache = null, loginMsg = '';

  function hideHintsForLogin(ses) {
    ses.webRequest.onBeforeSendHeaders({ urls: ['*://*.google.com/*', '*://*.google.com.tw/*', '*://*.youtube.com/*', '*://*.gstatic.com/*'] }, (d, cb) => {
      if (d.webContentsId !== loginWcId) return cb({});
      const h = { ...d.requestHeaders };
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
      cb({ requestHeaders: h });
    });
  }

  const acctCookies = async (ses) => (await ses.cookies.get({})).filter(c => ACCT_DOMAIN.test(String(c.domain || '').replace(/^\./, '')));

  async function ytLoggedIn(ses = session.defaultSession) {
    const list = await ses.cookies.get({ domain: 'youtube.com' });
    return list.some(c => c.name === 'LOGIN_INFO' || c.name === 'SID' || c.name === '__Secure-3PSID');
  }

  async function copyAcctCookies(from, to) {
    for (const c of await acctCookies(to)) await to.cookies.remove(cookieUrl(c), c.name).catch(() => {});
    for (const c of await acctCookies(from)) {
      if (!IMPORT_DOMAIN.test(hostOf(c))) continue;
      const d: CookiesSetDetails = { url: cookieUrl(c), name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
      if (!c.hostOnly) d.domain = c.domain;
      if (c.sameSite && c.sameSite !== 'unspecified') d.sameSite = c.sameSite;
      if (c.expirationDate) d.expirationDate = c.expirationDate;
      await to.cookies.set(d).catch(() => {});
    }
    await to.cookies.flushStore().catch(() => {});
  }

  async function ytAccount(force) {
    if (acctCache && !force) return acctCache;
    const out: Account = { loggedIn: await ytLoggedIn(), name: '', handle: '', premium: false };
    if (out.loggedIn) {
      const ses = session.defaultSession;
      let noAcct = false;
      try {
        const r = await ses.fetch('https://www.youtube.com/getAccountSwitcherEndpoint', { credentials: 'include', signal: AbortSignal.timeout(8000) });
        const body = await r.text();
        const a = YT.accountInfo(body);
        if (a) Object.assign(out, a);
        else if (r.ok && YT.parsesAsJson(body)) noAcct = true;
      } catch {}
      try {
        const r = await ses.fetch('https://www.youtube.com/?hl=zh-TW', { credentials: 'include', signal: AbortSignal.timeout(10000) });
        const html = await r.text();
        out.premium = YT.isPremium(html);
        // cookie 還在，YouTube 卻讀不到帳號、首頁也說「沒登入」：登入多半已經過期（只帶回 youtube.com 的 cookie，
        // Google 換新登入憑證時可能接不上）。告訴使用者重新登入，不要顯示「已登入」卻一直有廣告。
        if (noAcct && /"LOGGED_IN"\s*:\s*false/.test(html)) out.expired = true;
      } catch {}
    }
    return (acctCache = out);
  }

  function findLoginBrowsers() {
    const list = [], want = process.env.JPLP_LOGIN_BROWSER;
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
      try { if (fs.statSync(p).isFile()) found.push({ name, path: p }); } catch {}
    }
    return found;
  }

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

  async function importCookies(list, ses) {
    for (const c of await acctCookies(ses)) await ses.cookies.remove(cookieUrl(c), c.name).catch(() => {});
    let n = 0;
    for (const c of list) {
      const host = hostOf(c);
      if (!IMPORT_DOMAIN.test(host) || c.partitionKey || c.partitionKeyOpaque) continue;
      const d: CookiesSetDetails = { url: `https://${host}${c.path || '/'}`, name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
      if (String(c.domain || '').startsWith('.')) d.domain = c.domain;
      if (SAME_SITE[c.sameSite]) d.sameSite = SAME_SITE[c.sameSite];
      if (!c.session && c.expires > 0) d.expirationDate = c.expires;
      try { await ses.cookies.set(d); n++; } catch {}
    }
    await ses.cookies.flushStore().catch(() => {});
    return n;
  }

  function openBrowser(br, dir, args, pipe) {
    const b: LoginBrowser = { exited: false, spawnErr: null, stop: false };
    try {
      b.cp = cp.spawn(br.path, ['--user-data-dir=' + dir, ...args], { stdio: pipe ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore' });
    } catch (e) {   // 有些錯誤（例如執行檔壞掉、被系統政策擋住）spawn 會直接丟出來：當成開不了，才會清掉暫存資料夾、換下一個瀏覽器
      b.spawnErr = e; b.exited = true; b.exit = Promise.resolve();
      b.cdp = () => Promise.reject(e);
      return b;
    }
    b.exit = new Promise<void>((r) => {
      b.cp.once('exit', () => { b.exited = true; r(); });
      b.cp.once('error', (e) => { b.spawnErr = e; b.exited = true; r(); });
    });
    b.cdp = pipe ? cdpPipe(b.cp) : null;
    loginKill = () => { b.stop = true; try { b.cp.kill(); } catch {} };
    return b;
  }

  async function closeBrowser(b, graceful) {
    if (!b.exited) {
      if (graceful && b.cdp) b.cdp('Browser.close', {}, 3000).catch(() => {});
      else { try { b.cp.kill(); } catch {} }
    }
    await Promise.race([b.exit, sleep(5000)]);
    if (!b.exited) { try { b.cp.kill(); } catch {} await Promise.race([b.exit, sleep(3000)]); }
  }

  const newLoginDir = () => fs.mkdtempSync(path.join(os.tmpdir(), LOGIN_TMP));
  const rmLoginDir = async (dir) => {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
    const t = setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 4000);
    if (t.unref) t.unref();
  };

  async function loginAuto(br): Promise<LoginResult> {
    const dir = newLoginDir();
    const b = openBrowser(br, dir, [...BASE_ARGS, '--remote-debugging-pipe', '--disable-blink-features=AutomationControlled', LOGIN_URL], true);
    let got = null, rejected = false, why = '', connected = false, noPage = 0;
    try {
      await b.cdp('Browser.getVersion', {}, 20000);
      connected = true;
      const end = Date.now() + 15 * 60 * 1000;
      while (!b.exited && !b.stop && Date.now() < end) {
        await sleep(1500);
        if (b.exited || b.stop) break;
        const { cookies = [] } = await b.cdp('Storage.getCookies').catch(() => ({}));
        if (cookies.some(isYtLogin)) {
          await sleep(2500);
          got = (await b.cdp('Storage.getCookies').catch(() => ({}))).cookies || cookies;
          break;
        }
        const { targetInfos } = await b.cdp('Target.getTargets').catch(() => ({}));
        if (!targetInfos) continue;
        const pages = targetInfos.filter(t => t.type === 'page');
        if (pages.some(t => REJECTED.test(t.url || ''))) { rejected = true; break; }
        noPage = pages.length ? 0 : noPage + 1;
        if (noPage >= 2) break;
      }
      if (!got && !rejected && !b.exited && !b.stop && !noPage) why = '等了 15 分鐘還沒登入，已經關掉登入視窗';
    } catch (err) {
      if (b.spawnErr) why = `開不了 ${br.name}：${b.spawnErr.message}`;
      else if (!b.exited) why = `沒辦法和 ${br.name} 連線（${err.message}）`;
    }
    await closeBrowser(b, connected);
    await rmLoginDir(dir);
    return { got, rejected, why, stopped: b.stop, launchFail: !connected && !b.stop };
  }

  async function loginManual(br): Promise<LoginResult> {
    const dir = newLoginDir();
    try {
      const b = openBrowser(br, dir, [...BASE_ARGS, LOGIN_URL], false);
      await Promise.race([b.exit, sleep(15 * 60 * 1000)]);
      if (b.spawnErr) return { why: `開不了 ${br.name}：${b.spawnErr.message}` };
      if (b.stop) return { stopped: true };
      await closeBrowser(b, false);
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

  async function ytLoginBrowser(br) {
    loginMsg = '';
    let r = await loginAuto(br);
    if (r.rejected && !r.stopped) {
      loginMsg = `Google 擋了自動登入，已重新開一個 ${br.name} 登入視窗。` +
        `登入完成、看到 YouTube 首頁後，請自己關掉那個視窗${process.platform === 'darwin' ? '（Mac 請按 ⌘Q 結束）' : ''}。`;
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

  function ytLoginWindow() {
    // 用只存在記憶體裡的暫時 session 登入：完整的 Google 帳號 cookie 只留在這裡，
    // 關掉視窗後只把 YouTube 的 cookie 複製到程式用的 session，然後清空這個暫時的。
    // 固定用同一個名字：每次登入都 new 一個會讓記憶體裡的 session 越積越多（關視窗後都會清空，重用沒有問題）
    const ses = session.fromPartition('kk-login-window');
    hideHintsForLogin(ses);
    loginWin = new BrowserWindow({
      width: 500, height: 720, title: '登入 YouTube', autoHideMenuBar: true, backgroundColor: '#ffffff',
      parent: getMainWin() || undefined,
      webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const wc = loginWin.webContents;
    loginWcId = wc.id;
    wc.setUserAgent(LOGIN_UA);
    wc.on('will-navigate', (e, url) => { if (!/^https:\/\//.test(url)) e.preventDefault(); });
    let done = false;
    const check = async () => {
      if (done || !loginWin || wc.isDestroyed()) return;
      const url = wc.getURL();
      if (!/^https:\/\/(www\.|m\.)?youtube\.com\//.test(url) || /\/signin/.test(url)) return;
      if (!(await ytLoggedIn(ses).catch(() => false))) return;
      done = true;
      setTimeout(() => { if (loginWin) loginWin.close(); }, 1200);
    };
    wc.on('did-navigate', check);
    wc.on('did-finish-load', check);
    const timer = setInterval(check, 1500);
    const done2 = new Promise((resolve) => {
      loginWin.on('closed', async () => {
        clearInterval(timer);
        loginWin = null; loginWcId = -1;
        try {
          if (await ytLoggedIn(ses)) {
            for (const to of [session.defaultSession, session.fromPartition('persist:youtube')]) await copyAcctCookies(ses, to);
          }
        } catch {}
        await ses.clearStorageData().catch(() => {});
        const a = await ytAccount(true);
        resolve({ ...a, via: 'window', why: a.loggedIn ? '' : '登入視窗關掉了，還沒登入' });
      });
    });
    loginWin.loadURL(LOGIN_URL);
    return done2;
  }

  function ytLogin() {
    if (loginWait) { if (loginWin) loginWin.focus(); return loginWait; }
    const list = findLoginBrowsers();
    loginWait = (async () => {
      if (!list.length) return ytLoginWindow();
      let r;
      for (const br of list) {
        r = await ytLoginBrowser(br);
        if (!r.launchFail) break;
      }
      delete r.launchFail;
      return r;
    })()
      .catch((err) => ({ loggedIn: false, why: err.message || String(err) }))
      .finally(() => {
        loginWait = null; loginKill = null;
        try {
          const mw = getMainWin();
          if (mw) { if (mw.isMinimized()) mw.restore(); mw.focus(); }
        } catch {}
      });
    return loginWait;
  }

  // 登出：cookie 之外，YouTube 網站存在瀏覽器裡的資料（localStorage、IndexedDB、快取）也一起清掉
  const YT_ORIGINS = ['https://www.youtube.com', 'https://m.youtube.com', 'https://music.youtube.com', 'https://www.youtube-nocookie.com'];
  async function ytLogout() {
    for (const ses of [session.defaultSession, session.fromPartition('persist:youtube')]) {
      for (const c of await acctCookies(ses)) await ses.cookies.remove(cookieUrl(c), c.name).catch(() => {});
      await ses.cookies.flushStore().catch(() => {});
      for (const origin of YT_ORIGINS) {
        await ses.clearStorageData({ origin, storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'websql'] }).catch(() => {});
      }
    }
    acctCache = null;
    return ytAccount(true);
  }

  async function ytSearch(q) {
    q = String(q).trim().slice(0, 150).replace(/[\uD800-\uDBFF]$/, '');   // 剛好切在表情符號中間的話，encodeURIComponent 會丟錯
    if (!q) return { items: [], why: '沒有關鍵字' };
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-TW&gl=TW`;
    let items = null, why = '';
    try {
      const r = await fetchBuf(url, { headers: { Cookie: 'CONSENT=YES+1; PREF=hl=zh-TW&gl=TW' }, max: 8 * 1024 * 1024 });
      items = YT.searchResults(r.body.toString('utf8'));
      if (!items) why = '看不懂 YouTube 搜尋結果的網頁';
    } catch (err) { why = '連不到 YouTube：' + err.message; }
    if (!items || !items.length) {
      try {
        const r = await session.defaultSession.fetch(url, {
          credentials: 'omit', headers: { 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8' }, signal: AbortSignal.timeout(15000),
        });
        const again = YT.searchResults(await r.text());
        if (again && again.length) { items = again; why = ''; }
      } catch (err) { why = why || '連不到 YouTube：' + err.message; }
    }
    items = items || [];
    return { items, why: items.length ? '' : (why || '沒有找到影片') };
  }

  // 呼叫 YouTube Music 網頁自己用的介面（youtubei/v1）。payload 由 ytparse.ts 的 musicPayload 組好。
  // 不帶任何登入資料（cookie），所以跟使用者的帳號無關。網址固定是 music.youtube.com，不會被拿去連別的地方。
  function ytmCall(ep: string, payload: unknown, opt: CallOptions = {}): Promise<any> {
    if (!(opt.www ? ep === 'player' : /^(next|browse|search)$/.test(ep))) return Promise.reject(new Error('bad endpoint'));
    const host = opt.www ? 'www.youtube.com' : 'music.youtube.com';
    if (opt.signal && opt.signal.aborted) return Promise.reject(new Error('aborted'));
    const left = opt.deadline ? opt.deadline - Date.now() : 30000;
    if (left <= 0) return Promise.reject(new Error('timeout'));
    const data = Buffer.from(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      const req = https.request(`https://${host}/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
        method: 'POST',
        headers: {
          'User-Agent': opt.www ? 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip' : BROWSER_UA,
          'Content-Type': 'application/json', 'Content-Length': data.length,
          ...(opt.www ? {} : { Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/' }),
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
      const total = setTimeout(() => req.destroy(new Error('timeout')), Math.min(left, 30000));
      const onAbort = () => req.destroy(new Error('aborted'));
      if (opt.signal) opt.signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => { clearTimeout(total); if (opt.signal) opt.signal.removeEventListener('abort', onAbort); });
      req.on('error', reject);
      req.end(data);
    });
  }

  // 影片字幕：{ ok, all: [{ lang, name, asr }]（這部影片有哪些字幕）, tracks: [{ lang, name, asr, cues }]（下載下來的） }
  // 有人工上傳的日文字幕只下載它；其他的只拿來對時間（歌詞文字另外從 LRCLIB 找）
  async function ytCaptions(id: string, opt: CallOptions) {
    const j = await ytmCall('player', YT.playerPayload(id), { ...opt, www: true });
    const all = YT.captionTracks(j);
    const tracks = [];
    for (const t of YT.pickTracks(all)) {
      if (opt.signal && opt.signal.aborted) break;
      try {
        const r = await fetchBuf(t.url, { max: 4 * 1024 * 1024, deadline: Math.min(opt.deadline, Date.now() + 15000) });
        if (r.status !== 200) continue;
        const cues = YT.timedText(JSON.parse(r.body.toString('utf8')));
        if (cues.length) tracks.push({ lang: t.lang, name: t.name, asr: t.asr, cues });
      } catch { /* 這個字幕下載不了就跳過 */ }
    }
    return { ok: true, id, all: all.map(t => ({ lang: t.lang, name: t.name, asr: t.asr })), tracks };
  }

  async function ytRoute(p, req, res) {
    try {
      if (p === '/yt/search') return sendJson(res, 200, await ytSearch(new URLSearchParams(req.url.split('?')[1] || '').get('q') || ''));
      if (p === '/yt/loginmsg') return sendJson(res, 200, { msg: loginMsg });
      // YouTube Music：歌名歌手、歌詞、播放清單（看不懂或連不上就回 ok:false，畫面當作沒有）
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      // 一個請求裡所有對 YouTube Music 的呼叫共用一個期限；前端關掉連線也一起停
      const ac = new AbortController();
      res.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const opt = { deadline: Date.now() + 45000, signal: ac.signal };
      const call = (ep, payload) => ytmCall(ep, payload, opt);
      if (p === '/yt/music/info') {
        const id = q.get('id') || '';
        if (!/^[\w-]{11}$/.test(id)) return sendJson(res, 400, { ok: false });
        return sendJson(res, 200, await YT.musicInfo(id, call).catch(err => ({ ok: false, id, error: err.message })));
      }
      if (p === '/yt/captions') {
        const id = q.get('id') || '';
        if (!/^[\w-]{11}$/.test(id)) return sendJson(res, 400, { ok: false });
        return sendJson(res, 200, await ytCaptions(id, opt).catch(err => ({ ok: false, id, error: err.message })));
      }
      if (p === '/yt/music/find') {
        return sendJson(res, 200, (await YT.musicFind(q.get('track'), q.get('artist'), call).catch(() => null)) || { ok: false });
      }
      if (p === '/yt/playlist') {
        return sendJson(res, 200, await YT.musicPlaylist({ list: q.get('list'), browse: q.get('browse') }, call)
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

  function cleanLoginTemp() {
    try {
      for (const n of fs.readdirSync(os.tmpdir())) {
        if (n.startsWith(LOGIN_TMP)) fs.rm(path.join(os.tmpdir(), n), { recursive: true, force: true }, () => {});
      }
    } catch {}
  }

  function cleanup() {
    if (loginWin) loginWin.close();
    if (loginKill) loginKill();
  }

  return { hideHintsForLogin, ytRoute, cleanLoginTemp, cleanup };
}

export { createYtService };
