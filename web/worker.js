// Kikiuta 網頁版的雲端小幫手（Cloudflare Worker）
// 手機瀏覽器不能直接抓別的網站的資料（跨網域限制），所以歌詞、字典、翻譯、搜尋都經過這裡轉送。
// 畫面檔案（public/）由 Cloudflare 直接提供，只有下面這些網址會跑到這支程式。
// AI 的部分大多照抄桌面版 main.js；不同的是這裡不存任何東西：
// AI 金鑰存在使用者自己手機的瀏覽器裡，每次請求時一起送來，用完就丟。

const UA = 'kikiuta/1.0 (personal web app)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|169\.254\.|\[?f[cd]|\[?fe80)/i;
const MAX_RAW = 2 * 1024 * 1024;
const MAX_BODY = 512 * 1024;
// /raw 只抓一般網頁（搜尋結果、翻譯文章）；圖片、壓縮檔、JSON 之類的都不轉送
const RAW_TYPES = /^\s*(text\/html|text\/plain|application\/xhtml\+xml)\s*(;|$)/i;
// 畫面檔案的安全標頭。網頁會直接連的外部網址：YouTube 播放器（iframe_api、嵌入影片）、縮圖（i.ytimg.com）、
// Google 翻譯和 Jotoba 字典（web.js 用手機自己的網路連）；其他都經過這支程式（同網域）
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://translate.googleapis.com https://jotoba.de",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');
function withSecurity(res) {
  const r = new Response(res.body, res);
  r.headers.set('Content-Security-Policy', CSP);
  r.headers.set('X-Content-Type-Options', 'nosniff');
  r.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return r;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    // 只服務自己的網頁：要有「同網域」的證據才轉送（Sec-Fetch-Site: same-origin；舊瀏覽器沒有這個標頭時要有同網域的 Origin）。
    // 這能擋住「別的網站」從瀏覽器借用這裡（瀏覽器不讓網頁偽造這兩個標頭），也擋掉沒帶標頭的簡單機器人。
    // 注意：curl 或程式可以自己填這兩個標頭，所以這不是密碼；要防止被大量濫用，請在 Cloudflare 加
    // 「速率限制規則」（做法見 web/README.md）。畫面檔案（public/）不受影響。
    const api = /^\/(lrclib\/(search|get)|jisho|zh|raw|ytm|ytcc|ai\/(config|translate|dict|grammar|title|explain|align))$/.test(p);
    if (!api) return env.ASSETS ? withSecurity(await env.ASSETS.fetch(req)) : new Response('not found', { status: 404 });
    const site = req.headers.get('sec-fetch-site');
    const origin = req.headers.get('origin');
    const sameOrigin = site ? site === 'same-origin' : origin === url.origin;
    if (!sameOrigin || (origin && origin !== url.origin) || (req.method === 'POST' && origin !== url.origin)) return new Response('forbidden', { status: 403 });
    try {
      if (p.startsWith('/lrclib/')) return await pass(`https://lrclib.net/api/${p.slice(8)}${url.search}`, { 'User-Agent': UA });
      if (p === '/jisho') return await pass(`https://jisho.org/api/v1/search/words${url.search}`, { 'User-Agent': UA });
      if (p === '/zh') {
        const q = url.searchParams;
        const sl = q.get('sl') === 'en' ? 'en' : 'ja';
        const params = new URLSearchParams({ client: 'gtx', sl, tl: 'zh-TW', hl: 'zh-TW', q: (q.get('q') || '').slice(0, 2000) });
        return await pass(`https://translate.googleapis.com/translate_a/single?${params}&dt=t&dt=bd`, { 'User-Agent': 'Mozilla/5.0' });
      }
      if (p === '/raw') return await raw(url.searchParams.get('url') || '', url.searchParams.get('yt') === '1');
      if (p === '/ytcc') return await ytcc(url.searchParams.get('url') || '');
      if (req.method !== 'POST') return new Response('', { status: 405 });
      // content-length 可以亂填（或根本沒有），以實際讀到的大小為準
      if (+(req.headers.get('content-length') || 0) > MAX_BODY) return json({ error: '請求太大' }, 400);
      const buf = await req.arrayBuffer();
      if (buf.byteLength > MAX_BODY) return json({ error: '請求太大' }, 400);
      let body;
      try { body = JSON.parse(new TextDecoder().decode(buf)); } catch { return json({ error: '請求格式錯誤' }, 400); }
      if (p === '/ytm') return await ytm(body || {});
      if (p === '/ai/align') return slowJson((signal) => aiAlign(cleanCfg((body || {})._cfg), body || {}, signal), req.signal);
      if (p === '/ai/config') return json(await aiRoute(p, body || {}));
      return slowJson((signal) => aiRoute(p, body || {}, signal), req.signal);   // 整首翻譯也可能超過一分鐘
    } catch (err) {
      return json({ error: err.message || String(err) });
    }
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// 要等好幾分鐘的回應（AI 對時、整首翻譯）：手機瀏覽器（尤其 iPhone）一分鐘沒收到資料就會斷線，
// 所以先開始回應、每 10 秒送一個空白（JSON 開頭的空白不影響解析），結果好了再送出。手機取消或斷線時，對 AI 的請求也一起停掉
function slowJson(run, reqSignal, beat = 10000) {
  const ac = new AbortController(), enc = new TextEncoder();
  if (reqSignal) reqSignal.addEventListener('abort', () => ac.abort());
  let timer;
  const body = new ReadableStream({
    async start(ctl) {
      const send = (t) => { try { ctl.enqueue(enc.encode(t)); } catch { /* 已經斷線 */ } };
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
async function pass(target, headers) {
  const r = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

// /raw 可以連的網址：只限一般網域名稱的 http(s)，預設埠；不接受 IP、內部網域、帳號密碼
function rawUrlOk(u) {
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  if (!['', '80', '443'].includes(u.port)) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.includes('[') || h.includes(':') || /^[\d.]+$/.test(h)) return false;      // IPv4／[IPv6]
  if (!h.includes('.') || h === 'localhost' || /\.(localhost|local|internal)$/.test(h)) return false;
  return !PRIVATE_HOST.test(h);
}

// 抓一個網頁原始內容，交給手機上的畫面自己解析（Bing／DuckDuckGo 搜尋結果、翻譯文章、YouTube 搜尋）
async function raw(target, yt) {
  let u;
  try { u = new URL(target); } catch { return json({ error: 'bad url' }, 400); }
  // 轉址自己跟：每一站都重新檢查，避免被轉到內部網址
  let r;
  for (let hop = 0; ; hop++) {
    if (!rawUrlOk(u)) return json({ error: 'blocked' }, 400);
    const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.5', Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' };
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
  const parts = []; let size = 0;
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

// YouTube Music 的內部介面（youtubei/v1）：手機上的 web.js 組好要送的內容（ytparse.js 的 musicPayload），
// 這裡只轉送、不解析。只開放 next／browse／search 三種，也不帶任何登入資料。
// 下載影片字幕（json3）。網址由手機從 player 的回應取出；這裡只准連 www.youtube.com/api/timedtext
async function ytcc(target) {
  let u;
  try { u = new URL(target); } catch { return json({ error: 'bad url' }, 400); }
  if (u.protocol !== 'https:' || u.hostname !== 'www.youtube.com' || u.pathname !== '/api/timedtext' || u.port || u.username || u.password) return json({ error: 'blocked' }, 400);
  const r = await fetch(u, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'ja,zh-TW;q=0.9' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  if (r.status !== 200 || +(r.headers.get('content-length') || 0) > 4 * 1024 * 1024) {
    if (r.body) r.body.cancel().catch(() => {});
    return json({ error: 'HTTP ' + r.status }, 502);
  }
  return new Response(r.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
}

async function ytm({ ep, payload }) {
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

// ============ AI（Claude / Gemini / DeepSeek，使用者自己的 API 金鑰） ============
// 金鑰只存在這台電腦的 ai.json（程式資料夾 userData 底下），不會傳給畫面、也不會送去 AI 服務以外的地方。
const PROVIDERS = ['gemini', 'deepseek', 'claude'];
const KNOWN_MODELS = {
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'],
};
// Google 已停用（新使用者呼叫會 404「no longer available」）的模型：清單不列、選了也改用自動（跟桌面版 lib/ai.js 的 GEMINI_GONE 一致）
const GEMINI_GONE = new Set(['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-4-argon', 'gemini-3.7-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);
// 價格：美元／每百萬 tokens（in 輸入、out 輸出）。2026-11 的公開價格，僅供估算，實際以各家官網為準。
// free：有免費額度；offpeak：離峰時段價格（DeepSeek 離峰半價）；next：到 until 那天（UTC）以後改用的價格（優惠期結束）
// 跟桌面版 lib/ai.js 的 PRICES 保持一致
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'gemini-4-argon': { in: 4, out: 20 },
  'gemini-3.8-flash': { in: 0.75, out: 3.75, free: true, until: '2027-01-01', next: { in: 1.50, out: 7.50 } },
  'gemini-3.6-flash': { in: 0.75, out: 3.75, free: true, until: '2027-01-01', next: { in: 1.50, out: 7.50 } },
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
function priceOf(model, d = new Date()) {
  let p = PRICES[model];
  if (!p) return null;
  if (p.until && p.next && d >= new Date(p.until + 'T00:00:00Z')) p = { ...p, ...p.next };
  const { until, next, offpeak, ...base } = p;
  return offpeak && !deepseekPeak(d) ? { ...base, in: offpeak.in, out: offpeak.out, now: '離峰' } : base;
}
// 「自動」模式的順序（跟桌面版 lib/ai.js 一樣）：不放 Opus，只有使用者自己選才用
const AUTO_ORDER = {
  claude: { full: ['claude-sonnet-5-5', 'claude-haiku-5-5'], quick: ['claude-haiku-5-5', 'claude-sonnet-5-5'] },
  deepseek: { full: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'], quick: ['deepseek-flash', 'deepseek-chat'] },
};
const costOf = (model, inTok, outTok, d) => { const p = priceOf(model, d); return p ? (inTok * p.in + outTok * p.out) / 1e6 : null; };

const keyHint = (k) => (k ? '…' + k.slice(-4) : '');
const keyOf = (c, p) => c[p + 'Key'];
async function aiPublic(c) {
  const provider = PROVIDERS.includes(c.provider) ? c.provider : (PROVIDERS.find(p => keyOf(c, p)) || 'gemini');
  const models = { ...KNOWN_MODELS };
  if (c.geminiKey) { try { models.gemini = await geminiModels(c.geminiKey); } catch { /* 用內建清單 */ } }
  const auto = { claude: AUTO_ORDER.claude.full[0], deepseek: AUTO_ORDER.deepseek.full[0], gemini: models.gemini[0] || '' };
  const out = { provider, models, prices: {}, peak: deepseekPeak(), last: c.last || {}, auto };
  for (const p of PROVIDERS) {
    out[p] = { has: !!keyOf(c, p), hint: keyHint(keyOf(c, p)), model: c[p + 'Model'] || 'auto' };
    for (const m of models[p]) out.prices[m] = priceOf(m);
  }
  return out;
}
// 設定由手機送來（body._cfg）；這裡只清理格式，不保存
function cleanCfg(raw) {
  const c = {};
  if (!raw || typeof raw !== 'object') return c;
  if (PROVIDERS.includes(raw.provider)) c.provider = raw.provider;
  for (const pv of PROVIDERS) {
    const k = raw[pv + 'Key'];
    if (typeof k === 'string' && k.trim() && k.length < 300) c[pv + 'Key'] = k.trim();
    const m = raw[pv + 'Model'];
    if (typeof m === 'string' && /^[\w.\-]{1,60}$/.test(m)) c[pv + 'Model'] = m;
  }
  if (raw.last && typeof raw.last === 'object') c.last = raw.last;
  return c;
}
async function aiRoute(p, body, signal) {
  const c = cleanCfg(body._cfg);
  c.signal = signal;   // 手機那邊按取消、關掉字典視窗：對 AI 的請求也停掉，不再計費
  if (p === '/ai/config') return aiPublic(c);
  if (p === '/ai/translate') {
    const lines = Array.isArray(body.lines) ? body.lines.map(x => String(x || '').slice(0, 300)).slice(0, 400) : [];
    if (!lines.length) return { error: '沒有歌詞' };
    return aiTranslate(c, lines, String(body.title || '').slice(0, 200), String(body.artist || '').slice(0, 200), body.provider);
  }
  if (p === '/ai/dict') return aiDict(c, body);
  if (p === '/ai/grammar') return aiGrammar(c, body);
  if (p === '/ai/title') return aiTitle(c, body);
  if (p === '/ai/explain') return aiExplain(c, body);
  return { error: 'not found' };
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
// 等 AI 回應的時間上限；使用者取消時也馬上停
const untilStop = (c, ms) => (c.signal ? AbortSignal.any([AbortSignal.timeout(ms), c.signal]) : AbortSignal.timeout(ms));
function aiError(msg, kind) { const e = new Error(msg); e.kind = kind; return e; }
// 等太久沒回應、送到之後才斷線：對方可能已經算完、照樣收錢，不要重送或換模型，要不要再試由使用者決定（跟桌面版一樣）
const slowError = (name) => aiError(`${name} 太久沒有回應，請稍後再試或換別的模型`, 'fatal');
const cutError = (name) => aiError(`和 ${name} 的連線中斷了，請再試一次`, 'fatal');
// fetch 失敗：馬上失敗是沒連上（可以再試一次），等了幾秒才斷是已經送到了
const fetchError = (name, err, t0) => (err.name === 'TimeoutError' ? slowError(name)
  : Date.now() - t0 > 3000 ? cutError(name) : aiError(`連不到 ${name}：${err.message}`, 'net'));
// 讀回應；讀到一半斷線的話，成功的回應不能當成「沒有內容」，錯誤的回應看狀態碼就好
async function readJson(name, r) {
  try { return await r.json(); } catch (err) {
    if (err.name === 'TimeoutError') throw slowError(name);
    if (r.ok) throw cutError(name);
    return {};
  }
}

// 依序試每個模型。busy＝伺服器忙：等一下再試一次，還是不行就換下一個；net＝沒連上：只再試一次（換模型也是同一台伺服器）；
// skip＝這個模型不能用（額度用完、沒有這個模型）：直接換下一個；其他＝停下來
async function tryModels(list, run, signal) {
  let lastErr;
  const tried = [];
  for (const model of list) {
    tried.push(model);
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await run(model); } catch (err) {
        if (signal && signal.aborted) throw aiError('已取消', 'fatal');
        lastErr = err;
        if ((err.kind === 'busy' || err.kind === 'net') && attempt === 0) { await wait(2500); continue; }
        if (err.kind === 'busy' || err.kind === 'skip') break;
        throw err;
      }
    }
  }
  // 錯誤訊息附上用過哪些模型，畫面上看得出換模型後是不是真的換了
  if (lastErr) throw aiError(`${lastErr.message}（用的模型：${tried.join('、')}）`, lastErr.kind);
  throw new Error('翻譯失敗');
}


// ---- Claude（直接呼叫 API；Worker 裡不用 SDK） ----
async function claudeChat(c, system, user, opt = {}) {
  const pick = c.claudeModel || 'auto';
  const list = pick === 'auto' ? AUTO_ORDER.claude[opt.quick ? 'quick' : 'full'] : [pick];
  return tryModels(list, async (model) => {
    const t0 = Date.now();
    const params = {
      model, max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: opt.quick || model.includes('haiku') ? 'low' : 'medium' },
    };
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': c.claudeKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: untilStop(c, 5 * 60 * 1000),
      });
    } catch (err) { throw fetchError('Claude', err, t0); }
    const j = await readJson('Claude', r);
    if (!r.ok) {
      const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
      if (r.status === 401) throw aiError('Claude 金鑰不正確', 'fatal');
      if (r.status === 403) throw aiError('這把 Claude 金鑰沒有權限（帳戶可能還沒儲值）', 'fatal');
      if (r.status === 404) throw aiError('Claude 沒有這個模型', 'skip');
      if (r.status === 429) throw aiError('Claude 使用量超過上限，請稍後再試', 'skip');
      if (r.status === 529 || r.status >= 500) throw aiError('Claude 現在太忙，請稍後再試', 'busy');
      if (/credit|balance/i.test(msg)) throw aiError('Claude 帳戶餘額不足，請先儲值', 'fatal');
      throw aiError('Claude：' + msg, 'fatal');
    }
    if (j.stop_reason === 'refusal') throw aiError('Claude 拒絕處理這段歌詞', 'skip');
    const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
    const u = j.usage || {};
    return { text, model: j.model || model, inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), outTok: u.output_tokens || 0 };
  }, c.signal);
}

// ---- Gemini（REST，有免費額度） ----
async function geminiCall(key, url, body, signal, ms = 5 * 60 * 1000) {
  const t0 = Date.now();
  // 沒有 body 是抓模型清單，不用錢：怎麼斷都當成沒連上，geminiModels 會改用內建的清單
  const lost = (err, e) => (body ? e : aiError('連不到 Gemini：' + err.message, 'net'));
  let r;
  try {
    r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms),
    });
  } catch (err) {
    if (signal && signal.aborted) throw aiError('已取消', 'fatal');
    throw lost(err, fetchError('Gemini', err, t0));
  }
  let j;
  try { j = await readJson('Gemini', r); } catch (err) {
    if (signal && signal.aborted) throw aiError('已取消', 'fatal');
    throw lost(err, err);
  }
  if (!r.ok) {
    const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
    if (r.status === 400 && /API key/i.test(msg)) throw aiError('Gemini 金鑰不正確', 'fatal');
    if (r.status === 429) throw aiError('Gemini 免費額度暫時用完了，請等一下再試（或明天再試）', 'skip');
    if (r.status === 404) throw aiError('Gemini 沒有這個模型：' + msg, 'skip');
    if (r.status >= 500 || /high demand|overloaded/i.test(msg)) throw aiError('Gemini 現在太多人用（伺服器忙碌），請稍後再試', 'busy');
    const e = aiError('Gemini：' + msg, 'fatal');
    e.httpStatus = r.status;
    throw e;
  }
  return j;
}
// 候選模型：最新的 Flash 排前面，接著較舊的 Flash，最後 Flash-Lite
// 每把金鑰各自記（不同使用者能用的模型不一樣）：用金鑰的 SHA-256 當索引，最多記 50 把、1 小時過期
const GEMINI_TTL = 60 * 60 * 1000;
const geminiCache = new Map();
async function geminiState(key) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key || ''));
  const h = [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  let st = geminiCache.get(h);
  if (st && Date.now() - st.at > GEMINI_TTL) { geminiCache.delete(h); st = null; }
  if (!st) {
    st = { list: null, good: null, at: Date.now() };
    geminiCache.set(h, st);
    while (geminiCache.size > 50) geminiCache.delete(geminiCache.keys().next().value);
  }
  return st;
}
const geminiVer = (n) => parseFloat((String(n).match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
async function geminiModels(key) {
  const st = await geminiState(key);
  if (st.list) return st.list;
  let names = [];
  try {
    const j = await geminiCall(key, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');
    names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => (m.name || '').replace(/^models\//, '')).filter(n => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  } catch (err) { if (err.kind === 'fatal') throw err; return KNOWN_MODELS.gemini; }
  const rank = (n) => (/-lite$/.test(n) ? 100 : 0) - geminiVer(n);
  names = names.filter(n => !GEMINI_GONE.has(n));
  if (!names.length) names = [...KNOWN_MODELS.gemini];
  return (st.list = [...new Set(names)].sort((a, b) => rank(a) - rank(b)));
}
async function geminiChat(c, system, user, opt = {}) {
  const pick = !c.geminiModel || GEMINI_GONE.has(c.geminiModel) ? 'auto' : c.geminiModel;
  const st = await geminiState(c.geminiKey);
  let list = pick === 'auto' ? (await geminiModels(c.geminiKey)).slice(0, 4) : [pick];
  if (pick === 'auto' && st.good) list = [st.good, ...list.filter(m => m !== st.good)];
  // 少思考（快、便宜）；有些模型不收這個設定（400），拿掉再送一次（跟桌面版一樣）
  const mkBody = (think, model) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 32000,
      ...(think ? { thinkingConfig: geminiVer(model) >= 3 ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 } } : {}) },
  });
  try {
    return await tryModels(list, async (model) => {
      const ep = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      let j;
      try { j = await geminiCall(c.geminiKey, ep, mkBody(true, model), c.signal); }
      catch (e) { if (e.httpStatus !== 400) throw e; j = await geminiCall(c.geminiKey, ep, mkBody(false, model), c.signal); }
      const cand = (j.candidates || [])[0];
      if (!cand) throw aiError('Gemini 拒絕處理這段歌詞' + (j.promptFeedback && j.promptFeedback.blockReason ? `（${j.promptFeedback.blockReason}）` : ''), 'skip');
      const text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (!text.trim()) throw aiError('Gemini 沒有回傳內容' + (cand.finishReason && cand.finishReason !== 'STOP' ? `（${cand.finishReason}）` : ''), 'skip');
      if (pick === 'auto') st.good = model;
      const u = j.usageMetadata || {};
      return { text, model, inTok: u.promptTokenCount || 0, outTok: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
    }, c.signal);
  } catch (err) { if (st.good && list[0] === st.good) st.good = null; throw err; }
}

// ---- DeepSeek（OpenAI 相容格式，很便宜） ----
async function deepseekChat(c, system, user, opt = {}) {
  const pick = c.deepseekModel || 'auto';
  const list = pick === 'auto' ? AUTO_ORDER.deepseek[opt.quick ? 'quick' : 'full'] : [pick];
  return tryModels(list, async (model) => {
    // DeepSeek 預設會先「深度思考」很久（整首歌要好幾分鐘），翻譯、查字典、文法解說都用不到，關掉
    const body = {
      model, stream: false, max_tokens: 16000,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    };
    body.thinking = { type: 'disabled' };
    if (opt.json) body.response_format = { type: 'json_object' };
    const send = async (b) => {
      const t0 = Date.now();
      try {
        return await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + c.deepseekKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(b),
          signal: untilStop(c, 3 * 60 * 1000),
        });
      } catch (err) { throw fetchError('DeepSeek', err, t0); }
    };
    let r = await send(body);
    let j = await readJson('DeepSeek', r);
    if (r.status === 400 && /thinking|response_format/i.test((j.error && j.error.message) || '')) {
      // 舊模型不認得這些選項：拿掉再送一次
      const { thinking, response_format, ...plain } = body;
      r = await send(plain); j = await readJson('DeepSeek', r);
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
  }, c.signal);
}

const RUN = { claude: claudeChat, gemini: geminiChat, deepseek: deepseekChat };
const NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
async function aiRun(c, system, user, opt = {}) {
  const provider = PROVIDERS.includes(opt.provider) ? opt.provider : (await aiPublic(c)).provider;
  if (!keyOf(c, provider)) throw new Error(`還沒填 ${NAME[provider]} 金鑰`);
  const r = await RUN[provider](c, system, user, opt);
  const usd = costOf(r.model, r.inTok, r.outTok);
  const free = !!(PRICES[r.model] && PRICES[r.model].free);
  return { text: r.text, provider, model: r.model, usage: { inTok: r.inTok, outTok: r.outTok, usd, free } };
}

async function aiTranslate(c, lines, title, artist, want) {
  const r = await aiRun(c, AI_SYSTEM, aiPrompt(lines, title, artist), { provider: want });
  const out = aiParse(r.text, lines.length);
  const hit = out.filter(Boolean).length;
  if (!hit) throw new Error('AI 回傳的格式看不懂，請再試一次');
  // 最近一次的實際用量：手機那邊收到後存起來，設定畫面拿來校正預估
  const last = { [r.provider]: { model: r.model, lines: lines.length, chars: lines.join('').length, inTok: r.usage.inTok, outTok: r.usage.outTok } };
  return { lines: out, hit, total: lines.length, provider: r.provider, model: r.model, usage: r.usage, _last: last };
}


// 從 AI 的回答裡取出 JSON（跟桌面版 lib/ai.js 一樣用平衡括號掃描，前後文含有 { } 也不會被截斷）
// 另外：最多看前 200k 字；整段本身就是 JSON 時直接解析；掃到結尾括號還沒關就停（不再從裡面的 { 重掃，避免很慢）
function pickJson(text) {
  const s = String(text || '').slice(0, 200000);
  const t = s.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (t.startsWith('{')) { try { const j = JSON.parse(t); if (j && typeof j === 'object') return j; } catch { /* 往下掃 */ } }
  for (let start = s.indexOf('{'); start >= 0; start = s.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false, closed = false;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          closed = true;
          try { return JSON.parse(s.slice(start, i + 1)); } catch { break; }
        }
      }
    }
    if (!closed) return null;
  }
  return null;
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
async function aiDict(c, b) {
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
  const r = await aiRun(c, DICT_SYSTEM, user, { quick: true, json: true });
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
async function aiGrammar(c, b) {
  const line = clip(b.line, 300).trim();
  if (!line) throw new Error('沒有歌詞');
  const user = [
    b.title ? `歌曲：${clip(b.title, 120)}` : '',
    b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '',
    `要講解的這句：${line}`,
  ].filter(Boolean).join('\n');
  const r = await aiRun(c, GRAMMAR_SYSTEM, user, { quick: true, json: true });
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

// ---- 聽寫的「AI 講解」：講解答錯（或要問）的字，再講整句（跟桌面版 lib/ai.js 一樣） ----
const EXPLAIN_SYSTEM = [
  '你是日語老師，學生剛做完一句日文歌詞的聽寫，有些字聽錯了。用繁體中文（台灣用語）講解，簡單好懂。',
  '先逐一講解要講的字：讀音、在這句裡的意思、詞性或活用；如果有學生的錯答案，說明錯答案是什麼意思（或不是一個詞）、跟正確答案聽起來哪裡像、怎麼分辨（清濁音、長音、促音、助詞等）。',
  '再講整句：自然的中文翻譯，拆開說明用到的文法句型和助詞。',
  '只輸出一個 JSON 物件，不要其他文字：',
  '{"words":[{"word":"正確的字（照歌詞原文）","kana":"讀音（平假名）","meaning":"在這句裡的意思","explain":"詞性、活用、用法（1～2 句）","mistake":"學生的錯答案為什麼不對、怎麼分辨；沒有錯答案就空字串"}],',
  '"zh":"整句自然的中文翻譯",',
  '"parts":[{"jp":"歌詞裡的一小段（依順序）","kana":"讀音","role":"這段的作用或意思（簡短）"}],',
  '"points":[{"pattern":"句型，例如 ～てしまう","jlpt":"大約的 JLPT 等級，例如 N4；不確定就空字串","explain":"在這句裡的意思和用法（1～2 句）"}],',
  '"tip":"下次聽這種音的小技巧（一句話）；沒有就空字串"}',
  'words 依照學生要問的字的順序；points 列 1～4 個真正用到的句型。',
].join('\n');
async function aiExplain(c, b) {
  const line = clip(b.line, 300).trim();
  if (!line) throw new Error('沒有歌詞');
  const words = (Array.isArray(b.words) ? b.words : []).slice(0, 12)
    .map(w => ({ word: clip(w && w.word, 40).trim(), wrong: (Array.isArray(w && w.wrong) ? w.wrong : []).slice(0, 4).map(x => clip(x, 40).trim()).filter(Boolean) }))
    .filter(w => w.word);
  const user = [
    b.title ? `歌曲：${clip(b.title, 120)}` : '',
    b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '',
    `這句歌詞：${line}`,
    words.length ? '要講解的字：\n' + words.map((w, i) => `${i + 1}. ${w.word}${w.wrong.length ? `（學生答成：${w.wrong.join('、')}）` : ''}`).join('\n') : '學生沒有答錯，請挑這句裡 1～3 個值得學的字講解。',
  ].filter(Boolean).join('\n');
  const r = await aiRun(c, EXPLAIN_SYSTEM, user, { quick: true, json: true });
  const j = pickJson(r.text);
  if (!j || (!Array.isArray(j.words) && !j.zh)) throw new Error('AI 回傳的格式看不懂，請再試一次');
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const out = {
    words: arr(j.words, 12).map(x => ({
      word: clip(x && x.word, 40), kana: clip(x && x.kana, 60), meaning: clip(x && x.meaning, 200),
      explain: clip(x && x.explain, 500), mistake: clip(x && x.mistake, 500),
    })).filter(x => x.word),
    zh: clip(j.zh, 400), tip: clip(j.tip, 300),
    parts: arr(j.parts, 20).map(x => ({ jp: clip(x && x.jp, 60), kana: clip(x && x.kana, 80), role: clip(x && x.role, 160) })).filter(x => x.jp),
    points: arr(j.points, 6).map(x => ({ pattern: clip(x && x.pattern, 60), jlpt: clip(x && x.jlpt, 8), explain: clip(x && x.explain, 500) })).filter(x => x.pattern || x.explain),
  };
  return { e: out, provider: r.provider, model: r.model, usage: r.usage };
}

// ---- 從 YouTube 影片標題判斷歌名、歌手（找歌詞用） ----
// 下面到 cleanTitleReply 為止跟桌面版 lib/ai.js 完全一樣（test/webworker.test.js 會檢查），改那邊時這裡也要改
const TITLE_SYSTEM = [
  '你幫一個日文歌詞搜尋程式整理 YouTube 影片標題。標題裡常混著歌名、歌手，還有沒用的字（MV、Official Video、中日字幕、TVアニメ名稱、OP/ED、歌ってみた、covered by、日期、頻道宣傳等）。',
  '請判斷哪些字是歌名、哪些是歌手，只輸出一個 JSON 物件，不要其他文字：',
  '{"track":"歌名（有日文原名就一定填日文；不要加引號、括號、MV 等字）","artist":"歌手（照原文；翻唱或歌ってみた填原唱歌手，不確定原唱就空字串）",',
  '"trackAlt":["歌名的其他寫法，例如官方英文名、羅馬拼音（拼音和英文譯名只能放這裡）、去掉副標的短名；沒有就空陣列"],"artistAlt":["歌手的其他寫法；沒有就空陣列"],',
  '"cover":是否為翻唱（true/false）,"singer":"翻唱時實際唱的人；不是翻唱就空字串","tie":"標題裡的動畫、電影、廣告等名稱；沒有就空字串","sure":判斷的把握（0～1）}',
  '注意：頻道名常常就是歌手（去掉 Official、公式、- Topic、VEVO）；「」『』裡可能是歌名也可能是動畫名，依上下文判斷；動畫名不是歌名。',
  '標題裡有日文歌名就照抄，不要改寫成羅馬拼音或英文，例如「OP『果てのない旅』」的 track 是「果てのない旅」，不是「Hate no Nai Tabi」。標題只有羅馬拼音或英文譯名時，確定知道日文原名才填日文，不確定就照標題寫，不要猜。正式歌名本來就是英文的（例如 Lemon）照英文寫。',
  '你知道這首歌的話，用正式的歌名和歌手名；不知道就只從標題裡挑，不要自己編。',
].join('\n');

// 整理 AI 回的歌名／歌手（拿掉多餘的引號、空白，限制長度）
function cleanTitleReply(j) {
  if (!j || typeof j !== 'object') return null;
  const one = (v) => clip(v, 120).replace(/^[\s「『"“'【\[]+|[\s」』"”'】\]]+$/g, '').replace(/\s+/g, ' ').trim();
  const many = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map(one).filter(Boolean).slice(0, 4);
  const out = {
    track: one(j.track), artist: one(j.artist), trackAlt: many(j.trackAlt), artistAlt: many(j.artistAlt),
    cover: j.cover === true || j.cover === 'true', singer: one(j.singer), tie: one(j.tie),
    sure: Math.max(0, Math.min(1, Number(j.sure) || 0)),
  };
  if (!out.track) return null;
  out.trackAlt = out.trackAlt.filter(x => x !== out.track);
  out.artistAlt = out.artistAlt.filter(x => x !== out.artist);
  return out;
}
async function aiTitle(c, b) {
  const title = clip(b.title, 300).trim();
  if (!title) throw new Error('沒有影片標題');
  const user = [
    `影片標題：${title}`,
    b.author ? `頻道名稱：${clip(b.author, 120)}` : '',
    b.duration ? `影片長度：${Math.round(Number(b.duration) || 0)} 秒` : '',
  ].filter(Boolean).join('\n');
  const r = await aiRun(c, TITLE_SYSTEM, user, { quick: true, json: true });
  const out = cleanTitleReply(pickJson(r.text));
  if (!out) throw new Error('AI 回傳的格式看不懂');
  return { t: out, provider: r.provider, model: r.model, usage: r.usage };
}

// ---- AI 對時：Gemini 直接聽 YouTube 影片，找每一行開始唱的時間 ----
// 下面到 alignParse 為止跟桌面版 lib/ai.js 完全一樣（test/webworker.test.js 會檢查），改那邊時這裡也要改
const ALIGN_SYSTEM = [
  '你是歌詞對時員。你會拿到一部 YouTube 音樂影片和這首歌的歌詞（已經照順序編號）。',
  '請仔細聽影片的歌聲，找出每一行歌詞「開始唱」的時間（以影片開頭為 0 秒）。',
  '規則：',
  '- 每一行都要回，編號照抄；副歌重複出現時，每次出現是不同的行，時間要照順序往後。',
  '- 時間用秒數（數字，精確到 0.1 秒），例如 83.4 表示 1 分 23.4 秒。',
  '- 時間要由小到大；不可以超過影片長度。',
  '- 前奏、間奏不要算進去：時間是那一行的第一個字唱出來的瞬間。',
  '- 聽不到、或影片裡沒有唱這一行（例如影片是短版），start 填 null，不要用猜的。',
  '- sure 是你對這一行時間的把握（0～1）：清楚聽到這一行的字才給高分。',
  '只輸出一個 JSON 物件，不要其他文字：{"lines":[{"n":1,"start":12.3,"sure":0.9}]}',
].join('\n');

function alignPrompt(lines, { title = '', duration = 0 } = {}) {
  return [
    title ? `影片標題：${title}` : '',
    duration ? `影片長度：${duration} 秒` : '',
    `歌詞（共 ${lines.length} 行，「編號|歌詞」，空白的行是間奏，start 填 null）：`,
    lines.map((l, i) => `${i + 1}|${l}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}

// "83.4"、83.4、"1:23.4"、"01:23"、"00:01:23.4" → 秒；看不懂 → null
function alignTime(v) {
  if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : null;
  const t = String(v == null ? '' : v).trim().normalize('NFKC').replace(/^(\d+),(\d+)/, '$1.$2');   // 83,4 → 83.4
  if (!t || /^null$/i.test(t)) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(s|sec|秒)?$/i);
  if (m) return +m[1];
  m = t.match(/^(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]);
  return null;
}

// AI 回的 JSON → times[i]（秒或 null）、sure[i]（0～1 或 null）
function alignParse(text, n, duration = 0) {
  const times = new Array(n).fill(null), sure = new Array(n).fill(null);
  let j = pickJson(text);
  let rows = j && Array.isArray(j.lines) ? j.lines : null;
  if (!rows && Array.isArray(j)) rows = j;
  if (!rows) {
    const t = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { const a = JSON.parse(t); if (Array.isArray(a)) rows = a; else if (a && Array.isArray(a.lines)) rows = a.lines; } catch {}
  }
  // 回應被截斷（超過輸出上限）或 JSON 壞掉：一筆一筆撈出看得懂的 {"n":…,"start":…}，不要整首重跑（重跑要再付一次整部影片的錢）
  if (!rows) {
    rows = [];
    const re = /\{\s*"(?:n|line)"\s*:\s*"?(\d+)"?\s*,\s*"(?:start|time)"\s*:\s*("[^"]*"|[\d.]+|null)(?:\s*,\s*"sure"\s*:\s*([\d.]+|null))?/g;
    for (const m of String(text || '').matchAll(re)) {
      rows.push({ n: +m[1], start: m[2] === 'null' ? null : m[2].replace(/"/g, ''), sure: m[3] == null || m[3] === 'null' ? null : +m[3] });
    }
  }
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const k = parseInt(row.n != null ? row.n : row.line, 10) - 1;
    if (!(k >= 0 && k < n) || times[k] !== null) continue;
    const t = alignTime(row.start != null ? row.start : row.time);
    if (t === null || (duration && t > duration + 2)) continue;
    times[k] = Math.round(t * 100) / 100;
    const s = row.sure == null || row.sure === '' ? NaN : Number(row.sure);   // null 不要變成 0（把握 0%）
    sure[k] = isFinite(s) ? Math.max(0, Math.min(1, s)) : null;
  }
  return { times, sure, hit: times.filter(t => t !== null).length, total: n };
}

async function aiAlign(c, b, signal) {
  const vid = String(b.videoId || '');
  if (!/^[\w-]{11}$/.test(vid)) throw new Error('影片 ID 不正確');
  const lines = Array.isArray(b.lines) ? b.lines.map(x => clip(x, 200).replace(/[\r\n]+/g, ' ').trim()).slice(0, 400) : [];
  if (!lines.some(Boolean)) throw new Error('沒有歌詞');
  if (!c.geminiKey) throw aiError('AI 對時要用 Gemini（只有它聽得到影片的聲音）：請先到「設定 → AI 翻譯服務」填 Gemini 金鑰', 'fatal');
  const duration = Math.max(0, Math.round(Number(b.duration) || 0));
  const pick = !c.geminiModel || GEMINI_GONE.has(c.geminiModel) ? 'auto' : c.geminiModel;
  // 自動：先用一般的 Flash（聽聲音比 Lite 準），清單已經把 Lite 排最後
  const list = pick === 'auto' ? (await geminiModels(c.geminiKey)).slice(0, 3) : [pick];
  if (signal && signal.aborted) throw aiError('已取消', 'fatal');
  const prompt = alignPrompt(lines, { title: clip(b.title, 200), duration });
  // 只要聽聲音：畫面用最低解析度、每 5 秒一張（省 token）。舊模型不支援這些設定就一步一步拿掉再送：
  // level 0 全部都有 → 1 拿掉每 5 秒一張和溫度（保留低解析度，不然畫面 token 會多好幾倍）→ 2 全部拿掉
  const mkBody = (level) => ({
    systemInstruction: { parts: [{ text: ALIGN_SYSTEM }] },
    contents: [{ role: 'user', parts: [
      level ? { fileData: { fileUri: `https://www.youtube.com/watch?v=${vid}` } }
        : { fileData: { fileUri: `https://www.youtube.com/watch?v=${vid}` }, videoMetadata: { fps: 0.2 } },
      { text: prompt },
    ] }],
    generationConfig: {
      ...(level ? {} : { temperature: 0.1 }),
      maxOutputTokens: 32000, responseMimeType: 'application/json',
      ...(level < 2 ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}),
    },
  });
  // 沒採用的那幾次（回應看不懂、換下一個模型）Google 一樣會收錢：加總起來一起算花費
  const wasted = { inTok: 0, outTok: 0, usd: 0 };
  const r = await tryModels(list, async (model) => {
    const ep = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let j;
    const send = (level) => geminiCall(c.geminiKey, ep, mkBody(level), signal, 6 * 60 * 1000);
    // 明確說影片不能看的才算影片的問題；其他 400（例如這個模型不支援 YouTube 網址）換下一個模型試
    const videoErr = (e) => e.httpStatus === 400 && /private|unavailable|permission|not (?:public|found|accessible)|\bage\b|restricted|region/i.test(e.message);
    for (let level = 0; ; level++) {
      try { j = await send(level); break; } catch (e) {
        if (e.httpStatus !== 400) throw e;
        if (level < 2 && !videoErr(e)) continue;   // 400 常常只寫「invalid argument」：拿掉一些設定再送
        if (videoErr(e)) throw aiError('Gemini 讀不到這部影片（可能是私人、不公開、有年齡限制或地區限制的影片）：' + e.message, 'fatal');
        throw aiError(e.message, 'skip');
      }
    }
    const cand = (j.candidates || [])[0];
    if (!cand) throw aiError('Gemini 拒絕處理這部影片' + (j.promptFeedback && j.promptFeedback.blockReason ? `（${j.promptFeedback.blockReason}）` : ''), 'skip');
    const text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const u = j.usageMetadata || {};
    const parsed = alignParse(text, lines.length, duration);
    const inTok = u.promptTokenCount || 0, outTok = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
    if (!parsed.hit) {
      wasted.inTok += inTok; wasted.outTok += outTok; wasted.usd += costOf(model, inTok, outTok) || 0;
      throw aiError('Gemini 回傳的時間看不懂', 'skip');
    }
    return { parsed, model, inTok, outTok };
  }, signal);
  const usd0 = costOf(r.model, r.inTok, r.outTok);
  const usd = usd0 == null ? null : usd0 + wasted.usd;
  const free = !!(PRICES[r.model] && PRICES[r.model].free);
  return { ...r.parsed, provider: 'gemini', model: r.model, usage: { inTok: r.inTok + wasted.inTok, outTok: r.outTok + wasted.outTok, usd, free } };
}
