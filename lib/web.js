const https = require('https');
const { fetchBuf } = require('./ssrf');

function sendJson(res, code, obj) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// cache（lib/netcache.js）：有存過就直接回，不用連網路；keep(j)＝這個回應值不值得存
async function proxyCached(cache, keep, url, headers, fallbackBody, res) {
  const hit = cache && await cache.get(url);
  if (res.destroyed || res.writableEnded) return;
  if (hit) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(hit); return; }
  proxyGet(url, headers, fallbackBody, res, cache ? (body) => cache.put(url, body, keep) : null);
}

function proxyGet(url, headers, fallbackBody, res, onBody = null) {
  const req = https.get(url, { headers, timeout: 15000 }, (up) => {
    if (res.destroyed || res.writableEnded) { up.resume(); return; }
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json; charset=utf-8' });
    up.on('error', () => { if (!res.destroyed) res.destroy(); });
    if (onBody && up.statusCode === 200) {
      const parts = [];
      up.on('data', (d) => parts.push(d));
      up.on('end', () => { if (up.complete) onBody(Buffer.concat(parts)); });
    }
    up.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  // timeout 只管「多久沒資料」；再加一個整體期限，對方慢慢吐資料也不會一直拖著
  const total = setTimeout(() => req.destroy(new Error('timeout')), 30000);
  req.on('close', () => clearTimeout(total));
  // 前端已經不要了（換歌、取消）：外面的請求也停掉
  res.on('close', () => { if (!res.writableEnded) req.destroy(); });
  req.on('error', () => {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(fallbackBody);
  });
}

function proxyLrclib(kind, query, res) {
  proxyGet(
    `https://lrclib.net/api/${kind}?${query}`,
    { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    '{"message":"network error"}',
    res
  );
}

function proxyJisho(query, res, cache = null) {
  return proxyCached(
    cache, (j) => !!j && Array.isArray(j.data) && j.data.length > 0,
    `https://jisho.org/api/v1/search/words?${query}`,
    { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    '{"message":"network error"}',
    res
  );
}

function proxyZh(query, res, cache = null) {
  const q = new URLSearchParams(query);
  const sl = q.get('sl') === 'en' ? 'en' : 'ja';
  const params = new URLSearchParams({ client: 'gtx', sl, tl: 'zh-TW', hl: 'zh-TW', q: (q.get('q') || '').slice(0, 2000) });
  return proxyCached(
    cache, (j) => Array.isArray(j) && Array.isArray(j[0]) && j[0].length > 0,
    `https://translate.googleapis.com/translate_a/single?${params}&dt=t&dt=bd`,
    { 'User-Agent': 'Mozilla/5.0' },
    'null',
    res
  );
}

function decodeHtml(r) {
  const head = r.body.slice(0, 4000).toString('latin1');
  const cs = ((r.headers['content-type'] || '').match(/charset=["']?([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(cs.toLowerCase()).decode(r.body); } catch { return r.body.toString('utf8'); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
  hellip: '…', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
const unent = (s) => String(s || '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    // 0、超過 U+10FFFF、代理字元（D800–DFFF）不是合法字元：原樣保留（fromCodePoint 遇到太大的數字還會丟錯）
    return Number.isFinite(n) && n > 0 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : m;
  }
  return ENT[e.toLowerCase()] ?? m;
});

// 這些正則都寫成「不會回頭重掃」的樣子（[^<>]、[^<]），網頁裡有一堆沒關的 < 或標籤時才不會卡住整個程式
// （之前的寫法遇到 20 萬個「<」要 14 秒，而且是在主程式裡跑，整個視窗都會沒反應）。
function stripTagBlocks(html, tagNames) {
  // 迭代移除由內而外的同名標籤，並移除截斷未閉合的尾端 script/style
  let s = String(html || '')
    // 註解、script、style 的內容不是標籤，照瀏覽器的規則一次由前往後拿掉（沒關的就到結尾）。
    // 不能用下面「由內而外」的方式：script 裡常有 document.write('<script …><\/script>')，會被當成巢狀，後面的歌詞整段不見
    .replace(/<!--(?:-?>|[\s\S]*?(?:-->|$))|<(script|style|noscript)\b[^<>]*>[\s\S]*?(?:<\/\1\b[^<>]*>|$)/gi, '\n');
  const re = new RegExp(`<(${tagNames.join('|')})\\b[^<>]*>(?:(?!<\\1\\b)[\\s\\S])*?<\\/\\1>`, 'gi');
  for (let i = 0; i < 6; i++) {
    const next = s.replace(re, '\n');
    if (next === s) break;
    s = next;
  }
  s = s.replace(new RegExp(`<(script|style|noscript)\\b[\\s\\S]*$`, 'i'), '\n');
  return s;
}

const HTML_MAX = 2 * 1024 * 1024;   // 歌詞網頁通常不到 1 MB；太大的只看前 2 MB
function htmlToLines(html) {
  html = String(html || '');
  if (html.length > HTML_MAX) html = html.slice(0, HTML_MAX);
  const title = unent(((html.match(/<title\b[^<>]*>([^<]*)<\/title>/i) || [])[1] || '').trim());
  const cleaned = stripTagBlocks(html, ['script', 'style', 'noscript', 'svg', 'head', 'title', 'nav', 'footer'])
    .replace(/<(rt|rp)\b[^<>]*>(?:[^<]|<(?!\/?(?:rt|rp)\b))*?<\/\1>/gi, '')   // 振假名（裡面可以有 <span>）
    .replace(/<br\b[^<>]*>|<\/?(p|div|li|h\d|tr|td|section|article|blockquote|pre)\b[^<>]*>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/</g, ' ');   // 沒關起來的 <：當成空白
  const lines = unent(cleaned).split(/\r?\n/).map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean);
  return { title, lines: lines.slice(0, 3000) };
}

// 搜尋引擎的網頁是用正則解析的（沒有免費的官方 API）：改版時會抓不到。
// 「網頁有拿到、卻一筆都解析不出來」跟「真的沒結果」分開回報，畫面上才知道是程式要更新了。
// 一律由前往後掃一次（indexOf），不用跨標籤的正則：標籤沒關的壞網頁會讓正則一直回頭重掃，200 KB 就卡 7 秒。
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1] || '';
const parseBing = (html) => {
  const out = [];
  for (const part of html.split('<li class="b_algo').slice(1)) {   // 一段是一筆結果：標題是第一個 <h2><a href="…">
    for (let h = part.indexOf('<h2'), gt; h >= 0; h = part.indexOf('<h2', gt)) {
      gt = part.indexOf('>', h);
      if (gt < 0) break;
      const m = /\s*<a(?=\s)/y; m.lastIndex = gt + 1;
      if (!m.test(part)) continue;
      const from = m.lastIndex;
      gt = part.indexOf('>', from);
      if (gt < 0) break;
      let url = unent(attr(part.slice(from, gt), 'href'));
      if (!url) continue;
      const close = part.indexOf('</a>', gt);
      if (close < 0) break;
      const ck = url.match(/[?&]u=a1([^&]+)/);
      if (ck) { try { url = Buffer.from(ck[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {} }
      out.push([url, part.slice(gt + 1, close)]);
      break;
    }
  }
  return out;
};
const parseDdg = (html) => {
  const out = [];
  const a = /<a(?=\s)/g;
  while (a.test(html)) {
    const gt = html.indexOf('>', a.lastIndex);
    if (gt < 0) break;
    const tag = html.slice(a.lastIndex, gt);
    a.lastIndex = gt + 1;
    let url = attr(tag, 'class') === 'result__a' ? unent(attr(tag, 'href')) : '';
    if (!url) continue;
    const close = html.indexOf('</a>', gt);
    if (close < 0) break;
    a.lastIndex = close + 4;
    const ud = url.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { url = decodeURIComponent(ud[1]); } catch {} }
    if (url.startsWith('//')) url = 'https:' + url;
    out.push([url, html.slice(gt + 1, close)]);
  }
  return out;
};
// 拿到正常網頁（夠長、不是錯誤頁）卻一筆都抓不到：多半是改版
const looksLikeResultsPage = (r, html) => r.status === 200 && html.length > 20000 && !/captcha|unusual traffic/i.test(html);

// 不會有歌詞翻譯的網站。只比對主機名稱：以前比對整個網址，「x.com/」會連 marumaru-x.com（日文歌詞網站）一起擋掉
const NOT_LYRICS = /^https?:\/\/(?:[^/?#]+\.)?(?:(?:youtube|bing|duckduckgo|spotify|apple|facebook|instagram|twitter|x)\.com|youtu\.be)(?:[:/?#]|$)|^https?:\/\/[^/?#]*kkbox\.com\/.*\/song/i;

async function webSearch(q, res) {
  const query = (q.get('q') || '').slice(0, 200);
  const out = [];
  const broken = [];
  const add = (url, title) => {
    if (!/^https?:\/\//.test(url) || out.some(o => o.url === url)) return;
    if (NOT_LYRICS.test(url)) return;
    out.push({ url, title: unent(title.replace(/<[^<>]*>/g, '')).trim() });
  };
  try {
    const r = await fetchBuf(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hant&cc=TW&count=20`, { headers: { Cookie: 'SRCHHPGUSR=ADLT=OFF' } });
    const html = decodeHtml(r);
    const found = parseBing(html);
    if (!found.length && looksLikeResultsPage(r, html)) broken.push('Bing');
    for (const [url, title] of found) add(url, title);
  } catch { /* 換下一個搜尋引擎 */ }
  if (out.length < 3) {
    try {
      const r = await fetchBuf(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=tw-tzh`);
      const html = decodeHtml(r);
      const found = parseDdg(html);
      if (!found.length && looksLikeResultsPage(r, html)) broken.push('DuckDuckGo');
      for (const [url, title] of found) add(url, title);
    } catch { /* 都失敗就回空的 */ }
  }
  const why = !out.length && broken.length ? `${broken.join('、')} 的搜尋結果網頁看不懂（可能改版了，需要更新程式）` : '';
  sendJson(res, 200, { results: out.slice(0, 12), why });
}

async function webPage(q, res) {
  try {
    const r = await fetchBuf(q.get('url') || '');
    if (r.status >= 400) return sendJson(res, 200, { error: 'HTTP ' + r.status, lines: [] });
    sendJson(res, 200, { url: r.url, ...htmlToLines(decodeHtml(r)) });
  } catch (err) {
    sendJson(res, 200, { error: err.message, lines: [] });
  }
}

module.exports = {
  sendJson, proxyLrclib, proxyJisho, proxyZh,
  decodeHtml, unent, htmlToLines, webSearch, webPage, parseBing, parseDdg, NOT_LYRICS,
};
