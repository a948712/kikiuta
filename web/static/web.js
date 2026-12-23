/* Kikiuta 網頁版的轉接層：在其他程式之前載入。
 * 桌面版的畫面會呼叫 /yt/search、/web/search、/ai/... 這些「本機伺服器」網址；
 * 網頁版沒有本機伺服器，這裡把它們改成：
 *   - 歌詞、字典 → 交給雲端小幫手（worker.js）轉送；字典連不上時改用 Jotoba（手機直接連）
 *   - Google 翻譯 → 手機直接連（雲端的 IP 常被 Google 限流），失敗才走小幫手
 *   - YouTube 搜尋、網路翻譯文章 → 小幫手只抓原始網頁，這裡在手機上解析（省雲端 CPU）
 *   - AI 設定 → 存在這個瀏覽器的 localStorage，每次請求時一起送出
 * 另外補上手機需要的：長按查字典、iPhone 沒有的全螢幕、加入主畫面（PWA）。 */
(() => {
  'use strict';
  const realFetch = window.fetch.bind(window);
  const AI_KEY = 'webAiCfg';
  const jsonRes = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  const loadCfg = () => { try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch { return {}; } };
  const saveCfg = (c) => { try { localStorage.setItem(AI_KEY, JSON.stringify(c)); } catch {} };
  const PROVIDERS = ['gemini', 'deepseek', 'claude'];

  // ---- 透過小幫手抓原始網頁 ----
  async function getRaw(url, yt) {
    const r = await realFetch('/raw?' + new URLSearchParams({ url, ...(yt ? { yt: '1' } : {}) }));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    return {
      status: +(r.headers.get('X-Status') || 200),
      url: decodeURI(r.headers.get('X-Final-Url') || url),
      type: r.headers.get('X-Content-Type') || '',
      buf,
    };
  }
  function decodeHtml(r) {
    const head = new TextDecoder('latin1').decode(r.buf.subarray(0, 4000));
    const cs = ((r.type.match(/charset=["']?([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1]) || 'utf-8';
    try { return new TextDecoder(cs.toLowerCase()).decode(r.buf); } catch { return new TextDecoder().decode(r.buf); }
  }
  // 跟桌面版 lib/web.js 一樣（改那邊時這裡也要改）
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
    hellip: '…', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
  const unent = (s) => String(s || '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      // 0、超過 U+10FFFF、代理字元不是合法字元：原樣保留（fromCodePoint 遇到太大的數字會丟錯，整頁就讀不到）
      return Number.isFinite(n) && n > 0 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
  // 這些正則都寫成「不會回頭重掃」的樣子（[^<>]、[^<]），網頁裡有一堆沒關的 < 或標籤時才不會讓手機卡住
  function stripTagBlocks(html, tagNames) {
    let s = String(html || '')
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
  const HTML_MAX = 2 * 1024 * 1024;
  function htmlToLines(html) {
    html = String(html || '');
    if (html.length > HTML_MAX) html = html.slice(0, HTML_MAX);
    const title = unent(((html.match(/<title\b[^<>]*>([^<]*)<\/title>/i) || [])[1] || '').trim());
    const cleaned = stripTagBlocks(html, ['script', 'style', 'noscript', 'svg', 'head', 'title', 'nav', 'footer'])
      .replace(/<(rt|rp)\b[^<>]*>(?:[^<]|<(?!\/?(?:rt|rp)\b))*?<\/\1>/gi, '')
      .replace(/<br\b[^<>]*>|<\/?(p|div|li|h\d|tr|td|section|article|blockquote|pre)\b[^<>]*>/gi, '\n')
      .replace(/<[^<>]*>/g, '')
      .replace(/</g, ' ');
    const lines = unent(cleaned).split(/\r?\n/).map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean);
    return { title, lines: lines.slice(0, 3000) };
  }
  const b64utf8 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));

  const NOT_LYRICS = /^https?:\/\/(?:[^/?#]+\.)?(?:(?:youtube|bing|duckduckgo|spotify|apple|facebook|instagram|twitter|x)\.com|youtu\.be)(?:[:/?#]|$)|^https?:\/\/[^/?#]*kkbox\.com\/.*\/song/i;
  // 解析搜尋結果：跟桌面版 lib/web.js 一樣（改那邊時這裡也要改）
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
        if (ck) { try { url = b64utf8(ck[1].replace(/-/g, '+').replace(/_/g, '/')); } catch {} }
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
  // 搜尋網路上的翻譯文章：先用 Bing，沒結果再用 DuckDuckGo（跟桌面版一樣）
  async function webSearch(q) {
    const query = (q.get('q') || '').slice(0, 200);
    const out = [];
    const add = (url, title) => {
      if (!/^https?:\/\//.test(url) || out.some(o => o.url === url)) return;
      if (NOT_LYRICS.test(url)) return;
      out.push({ url, title: unent(title.replace(/<[^<>]*>/g, '')).trim() });
    };
    try {
      const html = decodeHtml(await getRaw(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hant&cc=TW&count=20`));
      for (const [url, title] of parseBing(html)) add(url, title);
    } catch { /* 換下一個搜尋引擎 */ }
    if (out.length < 3) {
      try {
        const html = decodeHtml(await getRaw(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=tw-tzh`));
        for (const [url, title] of parseDdg(html)) add(url, title);
      } catch { /* 都失敗就回空的 */ }
    }
    return { results: out.slice(0, 12) };
  }
  async function webPage(q) {
    try {
      const r = await getRaw(q.get('url') || '');
      if (r.status >= 400) return { error: 'HTTP ' + r.status, lines: [] };
      return { url: r.url, ...htmlToLines(decodeHtml(r)) };
    } catch (err) { return { error: err.message, lines: [] }; }
  }
  async function ytSearch(q) {
    q = String(q || '').trim().slice(0, 150);
    if (!q) return { items: [], why: '沒有關鍵字' };
    try {
      const r = await getRaw(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-TW&gl=TW`, true);
      const items = window.YTParse.searchResults(new TextDecoder().decode(r.buf));
      if (!items) return { items: [], why: '看不懂 YouTube 搜尋結果的網頁' };
      return { items, why: items.length ? '' : '沒有找到影片' };
    } catch (err) { return { items: [], why: '連不到 YouTube：' + err.message }; }
  }

  // ---- YouTube Music：雲端小幫手只轉送，看懂資料在手機上做（ytparse.js，跟桌面版同一份） ----
  async function ytmCall(ep, payload) {
    const r = await realFetch('/ytm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ep, payload }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function ytMusic(path, q) {
    const P = window.YTParse;
    if (path === '/yt/music/info') {
      const id = q.get('id') || '';
      if (!/^[\w-]{11}$/.test(id)) return { ok: false };
      return P.musicInfo(id, ytmCall).catch(err => ({ ok: false, id, error: err.message }));
    }
    if (path === '/yt/music/find') return (await P.musicFind(q.get('track'), q.get('artist'), ytmCall).catch(() => null)) || { ok: false };
    return P.musicPlaylist({ list: q.get('list'), browse: q.get('browse') }, ytmCall)
      .catch(err => ({ title: '', items: [], why: '連不到 YouTube Music：' + err.message }));
  }

  // ---- 影片字幕（同桌面版 lib/yt-auth.js 的 ytCaptions）：人工上傳的日文當歌詞、中文當翻譯，其他語言只拿時間 ----
  async function ytCaptions(id) {
    const P = window.YTParse;
    if (!/^[\w-]{11}$/.test(id)) return { ok: false, tracks: [] };
    const j = await ytmCall('player', P.playerPayload(id));
    const all = P.captionTracks(j);
    const got = await Promise.all(P.pickTracks(all).map(async (t) => {
      try {
        const r = await realFetch('/ytcc?url=' + encodeURIComponent(t.url));
        const cues = r.ok ? P.timedText(await r.json()) : [];
        return cues.length ? { lang: t.lang, name: t.name, asr: t.asr, cues } : null;
      } catch { return null; }   // 這個字幕下載不了就跳過
    }));
    // YouTube 有時會要雲端的連線登入驗證（LOGIN_REQUIRED）、不給字幕：算失敗，一分鐘後可以再試（app.js ytmGet）
    const st = (j && j.playabilityStatus) || {};
    return { ok: all.length > 0 || st.status !== 'LOGIN_REQUIRED', id, status: st.status || '', all: all.map(t => ({ lang: t.lang, name: t.name, asr: t.asr })), tracks: got.filter(Boolean) };
  }

  // ---- AI：設定存在這個瀏覽器 ----
  // 等 AI 對時的時候不要讓螢幕自動關掉（關掉的話連線會斷）；不支援的瀏覽器就算了
  async function keepAwake(run) {
    let lock = null, done = false;
    const get = async () => { try { const l = await navigator.wakeLock.request('screen'); if (done) l.release(); else lock = l; } catch { /* 不支援或電量太低 */ } };
    const again = () => { if (document.visibilityState === 'visible') get(); };   // 切出去再回來時系統會自動放掉
    get(); document.addEventListener('visibilitychange', again);
    try { return await run(); }
    finally { done = true; document.removeEventListener('visibilitychange', again); if (lock) lock.release().catch(() => {}); }
  }
  async function ai(path, body, signal) {
    const cfg = loadCfg();
    if (path === '/ai/config') {
      if (PROVIDERS.includes(body.provider)) cfg.provider = body.provider;
      for (const pv of PROVIDERS) {
        const k = body[pv + 'Key'];
        if (typeof k === 'string') { if (k.trim()) cfg[pv + 'Key'] = k.trim(); else delete cfg[pv + 'Key']; }
        const m = body[pv + 'Model'];
        if (typeof m === 'string' && /^[\w.\-]{1,60}$/.test(m)) cfg[pv + 'Model'] = m;
      }
      if (Object.keys(body).length) saveCfg(cfg);
    }
    const r = await realFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, _cfg: cfg }), signal });
    const j = await r.json().catch((err) => {
      if (signal && signal.aborted) throw err;   // 使用者按了取消
      return { error: r.ok ? '連線中斷了（可能切到別的 App、關了螢幕或網路不穩），請再試一次' : 'HTTP ' + r.status };
    });
    if (j && j._last) { const c = loadCfg(); c.last = { ...(c.last || {}), ...j._last }; saveCfg(c); delete j._last; }
    return jsonRes(j, r.ok ? 200 : r.status);
  }

  // ---- Google 翻譯：手機直接連（用自己的網路）；雲端小幫手的 IP 很多人共用，常被 Google 限流（429） ----
  async function zh(q) {
    const sl = q.get('sl') === 'en' ? 'en' : 'ja';
    const params = new URLSearchParams({ client: 'gtx', sl, tl: 'zh-TW', hl: 'zh-TW', q: (q.get('q') || '').slice(0, 2000) });
    try {
      const r = await realFetch(`https://translate.googleapis.com/translate_a/single?${params}&dt=t&dt=bd`);
      if (r.ok) return jsonRes(await r.json());
    } catch {}
    return realFetch('/zh?' + q);
  }

  // ---- 字典：先用小幫手轉送 Jisho；Jisho 連不上（例如雲端到 Jisho 的加密連線失敗）就改用 Jotoba（同樣是 JMdict，手機直接連） ----
  let jishoDownUntil = 0;
  async function jisho(q) {
    if (Date.now() > jishoDownUntil) {
      try {
        const r = await realFetch('/jisho?' + q);
        if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.data)) return jsonRes(j); }
      } catch {}
      jishoDownUntil = Date.now() + 10 * 60 * 1000;   // 10 分鐘內直接用備用字典，不再白等
    }
    try { return jsonRes(await jotoba(q.get('keyword') || '')); }
    catch (err) { return jsonRes({ error: err.message }, 502); }
  }
  // Jotoba 的詞性寫法換成 Jisho 的英文詞性（畫面再翻成中文）
  const POS_STR = { Adverb: 'Adverb', AdverbTo: 'Adverb', Particle: 'Particle', Expr: 'Expressions', Pronoun: 'Pronoun',
    Conjungation: 'Conjunction', Conjunction: 'Conjunction', Interjection: 'Interjection', Suffix: 'Suffix', Prefix: 'Prefix',
    Counter: 'Counter', Numeric: 'Numeric', Auxilary: 'Auxiliary', Auxiliary: 'Auxiliary', AuxilaryVerb: 'Auxiliary verb',
    AuxiliaryVerb: 'Auxiliary verb', AuxilaryAdj: 'Auxiliary adjective', AuxiliaryAdj: 'Auxiliary adjective', Copula: 'Auxiliary verb' };
  function jpos(p) {
    if (typeof p === 'string') return POS_STR[p] || p;
    const [k, v] = Object.entries(p || {})[0] || [''];
    const s = typeof v === 'string' ? v : (v && Object.keys(v)[0]) || '';
    if (k === 'Noun') return 'Noun';
    if (k === 'Verb') {
      if (s.startsWith('Godan')) return 'Godan verb';
      return { Ichidan: 'Ichidan verb', IchidanKureru: 'Ichidan verb', Intransitive: 'Intransitive verb', Transitive: 'Transitive verb',
        Kuru: 'Kuru verb', Irregular: 'Suru verb', Suru: 'Suru verb' }[s] || 'Verb';
    }
    if (k === 'Adjective') return { Keiyoushi: 'I-adjective', Ii: 'I-adjective', Na: 'Na-adjective', No: 'No-adjective',
      PreNoun: 'Pre-noun adjectival', PrenounAdjectival: 'Pre-noun adjectival' }[s] || 'Adjective';
    return POS_STR[k] || k;
  }
  async function jotoba(word) {
    const r = await realFetch('https://jotoba.de/api/search/words', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: word, language: 'English', no_english: false }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return {
      data: (j.words || []).slice(0, 8).map((w) => {
        const rd = w.reading || {};
        return {
          slug: rd.kanji || rd.kana || '',
          is_common: !!w.common,
          jlpt: [],
          japanese: [rd.kanji ? { word: rd.kanji, reading: rd.kana } : { reading: rd.kana }],
          senses: (w.senses || []).filter(s => !s.language || s.language === 'English')
            .map(s => ({ english_definitions: s.glosses || [], parts_of_speech: (s.pos || []).map(jpos) })),
        };
      }),
    };
  }

  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (typeof url !== 'string' || !url.startsWith('/')) return realFetch(input, init);
    const [path, qs = ''] = url.split('?');
    const q = new URLSearchParams(qs);
    if (path === '/version') return jsonRes({ version: '__APP_VERSION__' });   // build.js 填入
    if (path === '/zh') return zh(q);
    if (path === '/jisho') return jisho(q);
    if (path === '/yt/search') return jsonRes(await ytSearch(q.get('q')));
    if (path === '/yt/loginmsg') return jsonRes({ msg: '' });
    if (/^\/yt\/(music\/(info|find)|playlist)$/.test(path)) return jsonRes(await ytMusic(path, q));
    if (/^\/yt\/(account|login|logout)$/.test(path)) return jsonRes({ loggedIn: false, web: true });
    if (path === '/yt/captions') return jsonRes(await ytCaptions(q.get('id') || '').catch(err => ({ ok: false, error: err.message, tracks: [] })));
    if (path === '/web/search') return jsonRes(await webSearch(q));
    if (path === '/web/page') return jsonRes(await webPage(q));
    if (path.startsWith('/ai/')) {
      let body = {};
      try { body = JSON.parse(init.body || '{}'); } catch {}
      if (path === '/ai/align') return keepAwake(() => ai(path, body, init.signal));
      return ai(path, body, init.signal);
    }
    return realFetch(input, init);
  };

  // ---- 手機：換成手機專用介面（mobile.js），字幕預設疊在影片上（省空間） ----
  const PHONE = matchMedia('(max-width: 820px), (pointer: coarse) and (max-height: 600px)').matches;
  if (PHONE) {
    document.documentElement.classList.add('m');
    try { if (localStorage.getItem('subPos') === null) localStorage.setItem('subPos', '"overlay"'); } catch {}
  }

  // ---- 電腦瀏覽器（例如 Safari）不支援把一般元素全螢幕時：改成撐滿畫面。手機的全螢幕由 mobile.js 處理 ----
  const E = Element.prototype;
  if (!PHONE && !E.requestFullscreen) {
    let fsEl = null;
    const fire = () => document.dispatchEvent(new Event('fullscreenchange'));
    if (E.webkitRequestFullscreen) {           // iPad、舊版 Safari
      E.requestFullscreen = function () { this.webkitRequestFullscreen(); return Promise.resolve(); };
      Object.defineProperty(document, 'fullscreenElement', { get: () => document.webkitFullscreenElement || null, configurable: true });
      document.exitFullscreen = () => { document.webkitExitFullscreen(); return Promise.resolve(); };
      document.addEventListener('webkitfullscreenchange', fire);
    } else {
      E.requestFullscreen = function () { fsEl = this; this.classList.add('pseudo-fs'); document.body.classList.add('pseudo-fs-on'); fire(); return Promise.resolve(); };
      Object.defineProperty(document, 'fullscreenElement', { get: () => fsEl, configurable: true });
      document.exitFullscreen = () => { if (fsEl) fsEl.classList.remove('pseudo-fs'); fsEl = null; document.body.classList.remove('pseudo-fs-on'); fire(); return Promise.resolve(); };
    }
  }

  // ---- 長按歌詞 = 桌面版的右鍵（查字典／文法解說） ----
  // Android 的 Chrome 長按本來就會送出 contextmenu；iPhone 不會，所以自己補。
  let press = null, nativeCtx = false;
  const PRESS_SEL = '#lyrics li, #nowLine, #vLine';
  document.addEventListener('contextmenu', (e) => { if (e.isTrusted) nativeCtx = true; }, true);
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !e.target.closest || !e.target.closest(PRESS_SEL)) { press = null; return; }
    const t = e.touches[0];
    nativeCtx = false;
    const target = e.target;
    press = {
      x: t.clientX, y: t.clientY, fired: false,
      timer: setTimeout(() => {
        if (!press || nativeCtx) return;
        press.fired = true;
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: press.x, clientY: press.y, button: 2 }));
      }, 520),
    };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!press) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - press.x, t.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; }
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!press) return;
    clearTimeout(press.timer);
    if (press.fired) e.preventDefault();      // 長按完不要再算一次「點一下」（跳到那一行）
    press = null;
  });

  // ---- 畫面上跟桌面版不一樣的說明文字 ----
  document.documentElement.classList.add('web');
  window.addEventListener('DOMContentLoaded', () => {
    const acct = document.getElementById('ytAcct');
    const card = acct && acct.closest('.card');
    if (card) {
      const hint = card.querySelector('.hint');
      if (hint) hint.innerHTML = '網頁版直接用這個瀏覽器的 YouTube 播放器，不能在這裡登入。'
        + '想要沒有廣告，可以先在同一個瀏覽器打開 youtube.com 登入 <b>Premium</b> 帳號（有些手機瀏覽器會擋，這時還是會有廣告）。';
    }
    for (const el of document.querySelectorAll('.gnote')) el.innerHTML = el.innerHTML.replace('金鑰只存在這台電腦。', '金鑰只存在這支手機的瀏覽器裡（使用時經過你自己的雲端小幫手轉送給 AI 服務，不會保存）。');
  });

  // ---- 加入主畫面後可以像 App 一樣開（離線時至少畫面打得開） ----
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
})();
