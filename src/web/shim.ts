import { hit } from '../ui/base/dom.ts';
import * as YTParse from '../shared/ytparse.ts';
import { googleZhUrl, jotoba } from '../shared/dictionary.ts';
import { readWebPage, searchWeb } from '../shared/webpage.ts';
import { PROVIDERS } from '../ai/models.ts';
/* Kikiuta 網頁版的轉接層：在其他程式之前載入。
 * 桌面版的畫面會呼叫 /yt/search、/web/search、/ai/... 這些「本機伺服器」網址；
 * 網頁版沒有本機伺服器，這裡把它們改成：
 *   - 歌詞、字典 → 交給雲端小幫手（src/worker）轉送；字典連不上時改用 Jotoba（手機直接連）
 *   - Google 翻譯 → 手機直接連（雲端的 IP 常被 Google 限流），失敗才走小幫手
 *   - YouTube 搜尋、網路翻譯文章 → 小幫手只抓原始網頁，這裡在手機上解析（省雲端 CPU）
 *   - AI 設定 → 存在這個瀏覽器的 localStorage，每次請求時一起送出
 * 另外補上手機需要的：長按查字典、iPhone 沒有的全螢幕、加入主畫面（PWA）。 */
(() => {
  const realFetch = window.fetch.bind(window);
  const AI_KEY = 'webAiCfg';
  const jsonRes = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  const loadCfg = () => { try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch { return {}; } };
  const saveCfg = (c) => { try { localStorage.setItem(AI_KEY, JSON.stringify(c)); } catch {} };

  // ---- 透過小幫手抓原始網頁 ----
  async function getRaw(url, yt) {
    const r = await realFetch('/raw?' + new URLSearchParams({ url, ...(yt ? { yt: '1' } : {}) }));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    return {
      status: +(r.headers.get('X-Status') || 200),
      url: decodeURI(r.headers.get('X-Final-Url') || url),
      type: r.headers.get('X-Content-Type') || '',
      body: buf,
    };
  }
  async function ytSearch(q) {
    q = String(q || '').trim().slice(0, 150);
    if (!q) return { items: [], why: '沒有關鍵字' };
    try {
      const r = await getRaw(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-TW&gl=TW`, true);
      const items = YTParse.searchResults(new TextDecoder().decode(r.body));
      if (!items) return { items: [], why: '看不懂 YouTube 搜尋結果的網頁' };
      return { items, why: items.length ? '' : '沒有找到影片' };
    } catch (err) { return { items: [], why: '連不到 YouTube：' + err.message }; }
  }

  // ---- YouTube Music：雲端小幫手只轉送，看懂資料在手機上做（ytparse.ts，跟桌面版同一份） ----
  async function ytmCall(ep, payload) {
    const r = await realFetch('/ytm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ep, payload }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function ytMusic(path, q) {
    const P = YTParse;
    if (path === '/yt/music/info') {
      const id = q.get('id') || '';
      if (!/^[\w-]{11}$/.test(id)) return { ok: false };
      return P.musicInfo(id, ytmCall).catch(err => ({ ok: false, id, error: err.message }));
    }
    if (path === '/yt/music/find') return (await P.musicFind(q.get('track'), q.get('artist'), ytmCall).catch(() => null)) || { ok: false };
    return P.musicPlaylist({ list: q.get('list'), browse: q.get('browse') }, ytmCall)
      .catch(err => ({ title: '', items: [], why: '連不到 YouTube Music：' + err.message }));
  }

  // ---- 影片字幕（同桌面版 desktop/yt-auth.ts 的 ytCaptions）：人工上傳的日文當歌詞、中文當翻譯，其他語言只拿時間 ----
  async function ytCaptions(id) {
    const P = YTParse;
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
    // YouTube 有時會要雲端的連線登入驗證（LOGIN_REQUIRED）、不給字幕：算失敗，一分鐘後可以再試（find/ytmusic.ts）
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
    try {
      const r = await realFetch(googleZhUrl(q.get('q'), q.get('sl')));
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
    try { return jsonRes(await jotoba(q.get('keyword') || '', realFetch)); }
    catch (err) { return jsonRes({ error: err.message }, 502); }
  }
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : '';
    if (!url.startsWith('/')) return realFetch(input, init);
    const [path, qs = ''] = url.split('?');
    const q = new URLSearchParams(qs);
    if (path === '/version') return jsonRes({ version: __APP_VERSION__ });   // build.js 填入
    if (path === '/zh') return zh(q);
    if (path === '/jisho') return jisho(q);
    if (path === '/yt/search') return jsonRes(await ytSearch(q.get('q')));
    if (path === '/yt/loginmsg') return jsonRes({ msg: '' });
    if (/^\/yt\/(music\/(info|find)|playlist)$/.test(path)) return jsonRes(await ytMusic(path, q));
    if (/^\/yt\/(account|login|logout)$/.test(path)) return jsonRes({ loggedIn: false, web: true });
    if (path === '/yt/captions') return jsonRes(await ytCaptions(q.get('id') || '').catch(err => ({ ok: false, error: err.message, tracks: [] })));
    if (path === '/web/search') return jsonRes(await searchWeb(q.get('q') || '', getRaw));
    if (path === '/web/page') return jsonRes(await readWebPage(q.get('url') || '', getRaw));
    if (path.startsWith('/ai/')) {
      let body = {};
      try { body = JSON.parse(String(init.body || '{}')); } catch {}
      if (path === '/ai/align' || path === '/ai/words' || path === '/ai/hear') return keepAwake(() => ai(path, body, init.signal));
      return ai(path, body, init.signal);
    }
    return realFetch(input, init);
  };

  // ---- 手機：換成手機專用介面（mobile.ts），字幕預設疊在影片上（省空間） ----
  const PHONE = matchMedia('(max-width: 820px), (pointer: coarse) and (max-height: 600px)').matches;
  if (PHONE) {
    document.documentElement.classList.add('m');
    try { if (localStorage.getItem('subPos') === null) localStorage.setItem('subPos', '"overlay"'); } catch {}
  }

  // ---- 電腦瀏覽器（例如 Safari）不支援把一般元素全螢幕時：改成撐滿畫面。手機的全螢幕由 mobile.ts 處理 ----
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
    if (e.touches.length !== 1 || !hit(e, PRESS_SEL)) { press = null; return; }
    const t = e.touches[0];
    nativeCtx = false;
    const target = e.target as Element, from = target.getBoundingClientRect();
    press = {
      x: t.clientX, y: t.clientY, fired: false,
      timer: setTimeout(() => {
        if (!press || nativeCtx) return;
        press.fired = true;
        // 按住的時候歌詞可能移動（自動捲到下一行、上面多一行翻譯狀態）：跟著一開始按的那個字走
        const to = target.getBoundingClientRect(), x = press.x + to.x - from.x, y = press.y + to.y - from.y;
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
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
    for (const el of document.querySelectorAll('.gnote')) el.innerHTML = el.innerHTML.replace('金鑰只存在這台電腦。', '金鑰只存在這支手機的瀏覽器裡，沒有加密。請另外申請一把手機專用的金鑰，並設定花費上限（Gemini 在 <a href="https://aistudio.google.com/spend" target="_blank" rel="noopener">AI Studio 的 Spend 頁</a>）；手機不見了就把那把刪掉。');
  });

  // ---- 加入主畫面後可以像 App 一樣開（離線時至少畫面打得開） ----
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
})();
