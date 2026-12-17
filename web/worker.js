// Kikiuta 網頁版的雲端小幫手（Cloudflare Worker）
// 手機瀏覽器不能直接抓別的網站的資料（跨網域限制），所以歌詞、字典、翻譯、搜尋都經過這裡轉送。
// 畫面檔案（public/）由 Cloudflare 直接提供，只有下面這些網址會跑到這支程式。
// AI 的部分大多照抄桌面版 main.js；不同的是這裡不存任何東西：
// AI 金鑰存在使用者自己手機的瀏覽器裡，每次請求時一起送來，用完就丟。

const UA = 'kikiuta/1.0 (personal web app)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|169\.254\.|\[?f[cd]|\[?fe80)/i;
const MAX_RAW = 6 * 1024 * 1024;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    // 只服務自己的網頁（瀏覽器一定會帶 Origin／Sec-Fetch-Site；別的網站借用會被擋）
    const api = /^\/(lrclib\/(search|get)|jisho|zh|raw|ytm|ai\/(config|translate|dict|grammar|song))$/.test(p);
    if (!api) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('not found', { status: 404 });
    const site = req.headers.get('sec-fetch-site');
    const origin = req.headers.get('origin');
    if ((site && site !== 'same-origin' && site !== 'none') || (origin && origin !== url.origin)) return new Response('forbidden', { status: 403 });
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
      if (req.method !== 'POST') return new Response('', { status: 405 });
      const len = +(req.headers.get('content-length') || 0);
      if (len > 512 * 1024) return json({ error: '請求太大' }, 400);
      let body;
      try { body = await req.json(); } catch { return json({ error: '請求格式錯誤' }, 400); }
      if (p === '/ytm') return await ytm(body || {});
      return json(await aiRoute(p, body || {}));
    } catch (err) {
      return json({ error: err.message || String(err) });
    }
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// 原樣轉送（不解析，省 CPU）
async function pass(target, headers) {
  const r = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

// 抓一個網頁原始內容，交給手機上的畫面自己解析（Bing／DuckDuckGo 搜尋結果、翻譯文章、YouTube 搜尋）
async function raw(target, yt) {
  let u;
  try { u = new URL(target); } catch { return json({ error: 'bad url' }, 400); }
  if (!/^https?:$/.test(u.protocol) || PRIVATE_HOST.test(u.hostname)) return json({ error: 'blocked' }, 400);
  const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.5', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' };
  if (/(^|\.)bing\.com$/.test(u.hostname)) headers.Cookie = 'SRCHHPGUSR=ADLT=OFF';
  if (yt && /(^|\.)youtube\.com$/.test(u.hostname)) headers.Cookie = 'CONSENT=YES+1; PREF=hl=zh-TW&gl=TW';
  const r = await fetch(u, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  // 太大的網頁只留前面一段
  const reader = r.body.getReader();
  const parts = []; let size = 0;
  while (size < MAX_RAW) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
  }
  if (size >= MAX_RAW) reader.cancel().catch(() => {});
  return new Response(new Blob(parts), {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Status': String(r.status),
      'X-Final-Url': encodeURI(r.url || u.toString()),
      'X-Content-Type': r.headers.get('content-type') || '',
      'Cache-Control': 'no-store',
    },
  });
}

// YouTube Music 的內部介面（youtubei/v1）：手機上的 web.js 組好要送的內容（ytparse.js 的 musicPayload），
// 這裡只轉送、不解析。只開放 next／browse／search 三種，也不帶任何登入資料。
async function ytm({ ep, payload }) {
  if (!/^(next|browse|search)$/.test(ep || '') || !payload || typeof payload !== 'object') return json({ error: 'bad request' }, 400);
  const body = JSON.stringify(payload);
  if (body.length > 8000) return json({ error: '請求太大' }, 400);
  const r = await fetch(`https://music.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
    method: 'POST', body,
    headers: {
      'User-Agent': BROWSER_UA, 'Content-Type': 'application/json',
      Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/',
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

const keyHint = (k) => (k ? '…' + k.slice(-4) : '');
const keyOf = (c, p) => c[p + 'Key'];
async function aiPublic(c) {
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
async function aiRoute(p, body) {
  const c = cleanCfg(body._cfg);
  if (p === '/ai/config') return aiPublic(c);
  if (p === '/ai/translate') {
    const lines = Array.isArray(body.lines) ? body.lines.map(x => String(x || '').slice(0, 300)).slice(0, 400) : [];
    if (!lines.length) return { error: '沒有歌詞' };
    return aiTranslate(c, lines, String(body.title || '').slice(0, 200), String(body.artist || '').slice(0, 200), body.provider);
  }
  if (p === '/ai/dict') return aiDict(c, body);
  if (p === '/ai/grammar') return aiGrammar(c, body);
  if (p === '/ai/song') return aiSong(c, body);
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


// ---- Claude（直接呼叫 API；Worker 裡不用 SDK） ----
async function claudeChat(c, system, user, opt = {}) {
  const pick = c.claudeModel || 'auto';
  const list = pick === 'auto' ? KNOWN_MODELS.claude : [pick];
  return tryModels(list, async (model) => {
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
        signal: AbortSignal.timeout(5 * 60 * 1000),
      });
    } catch (err) { throw aiError('連不到 Claude：' + err.message, 'busy'); }
    const j = await r.json().catch(() => ({}));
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
  });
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
async function aiSong(c, b) {
  const title = clip(b.title, 200).trim();
  if (!title) throw new Error('沒有影片標題');
  const user = `影片標題：${title}\n頻道名稱：${clip(b.author, 100).trim() || '（不知道）'}`;
  const r = await aiRun(c, SONG_SYSTEM, user, { quick: true, json: true });
  const j = pickJson(r.text);
  if (!j) throw new Error('AI 回傳的格式看不懂');
  return { song: songOut(j), provider: r.provider, model: r.model, usage: r.usage };
}
