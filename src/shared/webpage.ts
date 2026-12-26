// 網路上的翻譯文章：搜尋（Bing、DuckDuckGo）、把網頁變成一行一行的文字。
// 電腦版由主程式直接抓網頁，手機版經過雲端小幫手，差別只在 get；看懂網頁的部分是這一份。

export interface Page { status: number; url: string; type: string; body: Uint8Array }
export type GetPage = (url: string, headers?: Record<string, string>) => Promise<Page>;

export function decodeHtml(r: Page) {
  const head = new TextDecoder('latin1').decode(r.body.subarray(0, 4000));
  const cs = (r.type.match(/charset=["']?([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(cs.toLowerCase()).decode(r.body); } catch { return new TextDecoder().decode(r.body); }
}
const b64utf8 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
  hellip: '…', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
export const unent = (s: unknown) => String(s || '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    // 0、超過 U+10FFFF、代理字元（D800–DFFF）不是合法字元：原樣保留（fromCodePoint 遇到太大的數字還會丟錯）
    return Number.isFinite(n) && n > 0 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : m;
  }
  return ENT[e.toLowerCase()] ?? m;
});

// 這些正則都寫成「不會回頭重掃」的樣子（[^<>]、[^<]），網頁裡有一堆沒關的 < 或標籤時才不會卡住整個程式
// （之前的寫法遇到 20 萬個「<」要 14 秒，而且是在主程式裡跑，整個視窗都會沒反應）。
function stripTagBlocks(html: string, tagNames: string[]) {
  // 迭代移除由內而外的同名標籤，並移除截斷未閉合的尾端 script/style
  let s = html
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
/** 網頁 → 一行一行的文字（找網路上的歌詞翻譯用） */
export function htmlToLines(raw: unknown) {
  const html = String(raw || '').slice(0, HTML_MAX);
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
const attr = (tag: string, name: string) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1] || '';
/** 搜尋結果 → [網址, 標題的 HTML] */
export const parseBing = (html: string) => {
  const out: [string, string][] = [];
  for (const part of html.split('<li class="b_algo').slice(1)) {   // 一段是一筆結果：標題是第一個 <h2><a href="…">
    for (let h = part.indexOf('<h2'), gt = 0; h >= 0; h = part.indexOf('<h2', gt)) {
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
      if (ck) { try { url = b64utf8(ck[1]!.replace(/-/g, '+').replace(/_/g, '/')); } catch {} }
      out.push([url, part.slice(gt + 1, close)]);
      break;
    }
  }
  return out;
};
export const parseDdg = (html: string) => {
  const out: [string, string][] = [];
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
    if (ud) { try { url = decodeURIComponent(ud[1]!); } catch {} }
    if (url.startsWith('//')) url = 'https:' + url;
    out.push([url, html.slice(gt + 1, close)]);
  }
  return out;
};
// 拿到正常網頁（夠長、不是錯誤頁）卻一筆都抓不到：多半是改版
const looksLikeResultsPage = (r: Page, html: string) => r.status === 200 && html.length > 20000 && !/captcha|unusual traffic/i.test(html);

// 不會有歌詞翻譯的網站。只比對主機名稱：以前比對整個網址，「x.com/」會連 marumaru-x.com（日文歌詞網站）一起擋掉
export const NOT_LYRICS = /^https?:\/\/(?:[^/?#]+\.)?(?:(?:youtube|bing|duckduckgo|spotify|apple|facebook|instagram|twitter|x)\.com|youtu\.be)(?:[:/?#]|$)|^https?:\/\/[^/?#]*kkbox\.com\/.*\/song/i;

export interface WebHit { url: string; title: string }
/** 先用 Bing，結果太少再用 DuckDuckGo。why：抓不到時的原因（搜尋引擎改版） */
export async function searchWeb(q: string, get: GetPage): Promise<{ results: WebHit[]; why: string }> {
  const query = encodeURIComponent(q.slice(0, 200)), out: WebHit[] = [], broken: string[] = [];
  const run = async (name: string, url: string, parse: typeof parseBing, headers?: Record<string, string>) => {
    try {
      const r = await get(url, headers), html = decodeHtml(r), found = parse(html);
      if (!found.length && looksLikeResultsPage(r, html)) broken.push(name);
      for (const [link, title] of found) {
        if (!/^https?:\/\//.test(link) || NOT_LYRICS.test(link) || out.some((o) => o.url === link)) continue;
        out.push({ url: link, title: unent(title.replace(/<[^<>]*>/g, '')).trim() });
      }
    } catch { /* 換下一個搜尋引擎；都失敗就回空的 */ }
  };
  await run('Bing', `https://www.bing.com/search?q=${query}&setlang=zh-Hant&cc=TW&count=20`, parseBing, { Cookie: 'SRCHHPGUSR=ADLT=OFF' });
  if (out.length < 3) await run('DuckDuckGo', `https://html.duckduckgo.com/html/?q=${query}&kl=tw-tzh`, parseDdg);
  const why = !out.length && broken.length ? `${broken.join('、')} 的搜尋結果網頁看不懂（可能改版了，需要更新程式）` : '';
  return { results: out.slice(0, 12), why };
}

export async function readWebPage(url: string, get: GetPage): Promise<{ url?: string; title?: string; error?: string; lines: string[] }> {
  try {
    const r = await get(url);
    if (r.status >= 400) return { error: 'HTTP ' + r.status, lines: [] };
    return { url: r.url, ...htmlToLines(decodeHtml(r)) };
  } catch (err: any) { return { error: err.message, lines: [] }; }
}
