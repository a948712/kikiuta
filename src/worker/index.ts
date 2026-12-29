// Kikiuta 網頁版的雲端小幫手（Cloudflare Worker）
// 手機瀏覽器不能直接抓別的網站的資料（跨網域限制），所以歌詞、字典、翻譯、搜尋都經過這裡轉送。
// 畫面檔案（public/）由 Cloudflare 直接提供，只有下面這些網址會跑到這支程式。
// AI 跟電腦版用同一份程式（src/ai）；不同的是這裡不存任何東西：
// AI 金鑰存在使用者自己手機的瀏覽器裡，每次請求時一起送來，用完就丟。
import { claudeFetch } from '../ai/claude-fetch.ts';
import { PROVIDERS, isProvider } from '../ai/models.ts';
import { bodyLimit, describeAi, runAi, type AiConfig } from '../ai/service.ts';
import { googleTtsUrl, googleZhUrl } from '../shared/dictionary.ts';
import { netOf, tooMany, type Limiter } from './limit.ts';
import { isApi } from './routes.ts';
import { SECURITY } from './security.ts';
import { SyncRoom, syncRoute, type SyncEnv } from './sync.ts';

const UA = 'kikiuta/1.0 (personal web app)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|169\.254\.|\[?f[cd]|\[?fe80)/i;
const MAX_RAW = 2 * 1024 * 1024;
// /raw 只抓一般網頁（搜尋結果、翻譯文章）；圖片、壓縮檔、JSON 之類的都不轉送
const RAW_TYPES = /^\s*(text\/html|text\/plain|application\/xhtml\+xml)\s*(;|$)/i;
function withSecurity(res: Response) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) r.headers.set(k, v);
  return r;
}
interface Env extends SyncEnv { ASSETS?: { fetch(req: Request): Promise<Response> }; API_LIMIT?: Limiter; RAW_LIMIT?: Limiter }

export { SyncRoom };
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    const p = url.pathname;
    // 只服務自己的網頁：要有「同網域」的證據才轉送（Sec-Fetch-Site: same-origin；舊瀏覽器沒有這個標頭時要有同網域的 Origin）。
    // 這能擋住「別的網站」從瀏覽器借用這裡（瀏覽器不讓網頁偽造這兩個標頭），也擋掉沒帶標頭的簡單機器人。
    // 注意：curl 或程式可以自己填這兩個標頭，所以這不是密碼；下面另外限制每個網路每分鐘的次數。畫面檔案（public/）不受影響。
    if (!isApi(p)) return env.ASSETS ? withSecurity(await env.ASSETS.fetch(req)) : new Response('not found', { status: 404 });
    const site = req.headers.get('sec-fetch-site');
    const origin = req.headers.get('origin');
    // 同步：電腦版是主程式直接連過來，沒有這兩個標頭（瀏覽器一定會帶）。要有同步碼才拿得到東西，所以放行
    if (p === '/sync' && !site && !origin) return syncRoute(req, url, env).catch((err) => json({ error: err?.message || String(err) }, 500));
    const sameOrigin = site ? site === 'same-origin' : origin === url.origin;
    if (!sameOrigin || (origin && origin !== url.origin) || (req.method === 'POST' && origin !== url.origin)) return new Response('forbidden', { status: 403 });
    if (p === '/sync') return syncRoute(req, url, env).catch((err) => json({ error: err?.message || String(err) }, 500));
    // 每個功能分開算，查很多字典不會害歌詞找不到。/raw 什麼網頁都能抓，最容易被借去用，所以比較嚴
    if (await tooMany(p === '/raw' ? env.RAW_LIMIT : env.API_LIMIT, `${p}|${netOf(req)}`)) return json({ error: '用得太頻繁，等一分鐘再試' }, 429);
    try {
      if (p.startsWith('/lrclib/')) return await pass(`https://lrclib.net/api/${p.slice(8)}${url.search}`, { 'User-Agent': UA });
      if (p === '/jisho') return await pass(`https://jisho.org/api/v1/search/words${url.search}`, { 'User-Agent': UA });
      if (p === '/zh') return await pass(googleZhUrl(url.searchParams.get('q'), url.searchParams.get('sl')), { 'User-Agent': 'Mozilla/5.0' });
      if (p === '/tts') return await tts(url.searchParams.get('q'));
      if (p === '/raw') return await raw(url.searchParams.get('url') || '', url.searchParams.get('yt') === '1');
      if (p === '/ytcc') return await ytcc(url.searchParams.get('url') || '');
      if (req.method !== 'POST') return new Response('', { status: 405 });
      // content-length 可以亂填（或根本沒有），以實際讀到的大小為準
      const max = bodyLimit(p);
      if (+(req.headers.get('content-length') || 0) > max) return json({ error: '請求太大' }, 400);
      const buf = await req.arrayBuffer();
      if (buf.byteLength > max) return json({ error: '請求太大' }, 400);
      let body: any;
      try { body = JSON.parse(new TextDecoder().decode(buf)); } catch { return json({ error: '請求格式錯誤' }, 400); }
      if (p === '/ytm') return await ytm(body || {});
      const config = cleanConfig(body?._cfg);
      if (p === '/ai/config') return json(await describeAi({ config, claude: claudeFetch }));
      return slowJson((signal) => runAi(p, body, { config, claude: claudeFetch, signal }), req.signal);
    } catch (err: any) {
      return json({ error: err?.message || String(err) });
    }
  },
};

function json(obj: object, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// 要等好幾分鐘的回應（AI 對時、整首翻譯）：手機瀏覽器（尤其 iPhone）一分鐘沒收到資料就會斷線，
// 所以先開始回應、每 10 秒送一個空白（JSON 開頭的空白不影響解析），結果好了再送出。手機取消或斷線時，對 AI 的請求也一起停掉
function slowJson(run: (signal: AbortSignal) => Promise<object>, reqSignal?: AbortSignal, beat = 10000) {
  const ac = new AbortController(), enc = new TextEncoder();
  if (reqSignal) reqSignal.addEventListener('abort', () => ac.abort());
  let timer: ReturnType<typeof setInterval>;
  const body = new ReadableStream({
    async start(ctl) {
      const send = (t: string) => { try { ctl.enqueue(enc.encode(t)); } catch { /* 已經斷線 */ } };
      send(' ');
      timer = setInterval(() => send(' '), beat);
      run(ac.signal).catch(err => ({ error: err.message || String(err) })).then((r) => {
        clearInterval(timer); send(JSON.stringify(r));
        try { ctl.close(); } catch { /* 已經斷線 */ }
      });
    },
    cancel() { clearInterval(timer); ac.abort(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// 原樣轉送（不解析，省 CPU）
async function pass(target: string, headers: Record<string, string>) {
  const r = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

// 唸單字的聲音（MP3）；不是聲音（被限流時會回網頁）就當成失敗
async function tts(q: string | null) {
  const r = await fetch(googleTtsUrl(q), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok || !/^audio\//.test(r.headers.get('content-type') || '')) {
    if (r.body) r.body.cancel().catch(() => {});
    return json({ error: 'HTTP ' + r.status }, 502);
  }
  return new Response(r.body, { headers: { 'Content-Type': 'audio/mpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
}

// /raw 可以連的網址：只限一般網域名稱的 http(s)，預設埠；不接受 IP、內部網域、帳號密碼
function rawUrlOk(u: URL) {
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  if (!['', '80', '443'].includes(u.port)) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.includes('[') || h.includes(':') || /^[\d.]+$/.test(h)) return false;      // IPv4／[IPv6]
  if (!h.includes('.') || h === 'localhost' || /\.(localhost|local|internal)$/.test(h)) return false;
  return !PRIVATE_HOST.test(h);
}

// 抓一個網頁原始內容，交給手機上的畫面自己解析（Bing／DuckDuckGo 搜尋結果、翻譯文章、YouTube 搜尋）
async function raw(target: string, yt: boolean) {
  let u: URL;
  try { u = new URL(target); } catch { return json({ error: 'bad url' }, 400); }
  // 轉址自己跟：每一站都重新檢查，避免被轉到內部網址
  let r: Response;
  for (let hop = 0; ; hop++) {
    if (!rawUrlOk(u)) return json({ error: 'blocked' }, 400);
    const headers: Record<string, string> = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.5', Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' };
    if (/(^|\.)bing\.com$/.test(u.hostname)) headers.Cookie = 'SRCHHPGUSR=ADLT=OFF';
    if (yt && /(^|\.)youtube\.com$/.test(u.hostname)) headers.Cookie = 'CONSENT=YES+1; PREF=hl=zh-TW&gl=TW';
    r = await fetch(u, { headers, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const loc = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!loc) break;
    if (r.body) r.body.cancel().catch(() => {});
    if (hop >= 5) return json({ error: '轉址太多次' }, 400);
    try { u = new URL(loc, u); } catch { return json({ error: 'bad url' }, 400); }
  }
  const type = r.headers.get('content-type') || '';
  if (!RAW_TYPES.test(type)) {
    if (r.body) r.body.cancel().catch(() => {});
    return json({ error: '不支援的內容類型' }, 415);
  }
  // 太大的網頁只留前面一段
  const parts: Uint8Array<ArrayBuffer>[] = []; let size = 0;
  if (r.body) {
    const reader = r.body.getReader();
    while (size < MAX_RAW) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = size + value.length > MAX_RAW ? value.subarray(0, MAX_RAW - size) : value;
      parts.push(part); size += part.length;
    }
    if (size >= MAX_RAW) reader.cancel().catch(() => {});
  }
  return new Response(new Blob(parts), {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Status': String(r.status),
      'X-Final-Url': encodeURI(u.toString()),
      'X-Content-Type': type,
      'Cache-Control': 'no-store',
    },
  });
}

// YouTube Music 的內部介面（youtubei/v1）：手機上的 shim.ts 組好要送的內容（ytparse.ts 的 musicPayload），
// 這裡只轉送、不解析。只開放 next／browse／search 三種，也不帶任何登入資料。
// 下載影片字幕（json3）。網址由手機從 player 的回應取出；這裡只准連 www.youtube.com/api/timedtext
async function ytcc(target: string) {
  let u: URL;
  try { u = new URL(target); } catch { return json({ error: 'bad url' }, 400); }
  if (u.protocol !== 'https:' || u.hostname !== 'www.youtube.com' || u.pathname !== '/api/timedtext' || u.port || u.username || u.password) return json({ error: 'blocked' }, 400);
  const r = await fetch(u, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'ja,zh-TW;q=0.9' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  if (r.status !== 200 || +(r.headers.get('content-length') || 0) > 4 * 1024 * 1024) {
    if (r.body) r.body.cancel().catch(() => {});
    return json({ error: 'HTTP ' + r.status }, 502);
  }
  return new Response(r.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
}

async function ytm({ ep, payload }: { ep?: string; payload?: object }) {
  const player = ep === 'player';   // 影片字幕清單：跟桌面版一樣問 www.youtube.com 的 Android 介面
  if (!/^(next|browse|search|player)$/.test(ep || '') || !payload || typeof payload !== 'object') return json({ error: 'bad request' }, 400);
  const body = JSON.stringify(payload);
  if (body.length > 8000) return json({ error: '請求太大' }, 400);
  const r = await fetch(`https://${player ? 'www' : 'music'}.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
    method: 'POST', body,
    headers: {
      'User-Agent': player ? 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip' : BROWSER_UA, 'Content-Type': 'application/json',
      ...(player ? {} : { Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/' }),
      'Accept-Language': 'ja,zh-TW;q=0.9', Cookie: 'SOCS=CAI; CONSENT=YES+1',
    },
    signal: AbortSignal.timeout(15000),
  });
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** 設定由手機送來（body._cfg）；這裡只清理格式，不保存 */
function cleanConfig(raw: any): AiConfig {
  const c: AiConfig = {};
  if (!raw || typeof raw !== 'object') return c;
  if (isProvider(raw.provider)) c.provider = raw.provider;
  for (const p of PROVIDERS) {
    const k = raw[p + 'Key'], m = raw[p + 'Model'];
    if (typeof k === 'string' && k.trim() && k.length < 300) c[`${p}Key`] = k.trim();
    if (typeof m === 'string' && /^[\w.-]{1,60}$/.test(m)) c[`${p}Model`] = m;
  }
  if (raw.last && typeof raw.last === 'object') c.last = raw.last;
  return c;
}
