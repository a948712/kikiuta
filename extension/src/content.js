/* Kikiuta 擴充功能：在 YouTube／YouTube Music 的影片頁上執行。
 * - 讀取影片的 ID、標題、播放時間，告訴側邊欄（側邊欄負責找歌詞、斷詞、振假名）
 * - 在影片上疊同步字幕（側邊欄做好的字幕存在 storage 'ov:<影片ID>'，沒開側邊欄也能顯示學過的歌）
 * - 點字幕上的單字查字典、加入單字本
 * 不改動、不擋 YouTube 的廣告；廣告播放時字幕先藏起來。 */
/* global KikiutaDict */
(() => {
  'use strict';
  if (window.__kikiuta) return;          // 側邊欄補注入時避免重複
  window.__kikiuta = true;
  const B = typeof browser !== 'undefined' ? browser : chrome;
  const MUSIC = location.hostname === 'music.youtube.com';

  // ---------- 影片資訊 ----------
  const videoEl = () => document.querySelector('#movie_player video.html5-main-video, #movie_player video, video.html5-main-video');
  const playerEl = () => document.querySelector('#movie_player');
  const hostEl = () => (MUSIC ? document.querySelector('ytmusic-player#player') : null) || playerEl();
  function currentId() {
    const u = new URL(location.href);
    const v = u.searchParams.get('v');
    return v && /^[\w-]{11}$/.test(v) ? v : '';
  }
  const txt = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.trim() : ''; };
  function meta() {
    let title = '', author = '';
    if (MUSIC) {
      title = txt('ytmusic-player-bar .title');
      author = txt('ytmusic-player-bar .byline a') || txt('ytmusic-player-bar .byline').split('•')[0].trim();
    } else {
      title = txt('ytd-watch-metadata h1') || document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
      author = txt('ytd-watch-metadata ytd-channel-name a') || txt('#owner ytd-channel-name a');
    }
    const v = videoEl();
    return { id: currentId(), title, author, duration: v && isFinite(v.duration) ? v.duration : 0, site: MUSIC ? 'music' : 'youtube', url: location.href };
  }
  const isAd = () => { const p = playerEl(); return !!(p && p.classList.contains('ad-showing')); };

  // ---------- 設定 ----------
  const DEF = { overlay: true, ovZh: false, ovFuri: true, subSize: 30, subY: 12, pauseOnLookup: true, dictZh: true, dictAi: true };
  let cfg = { ...DEF };
  let aiOn = false;          // 有填 AI 金鑰（金鑰本身這裡看不到）
  let ov = null;            // { lines:[{t, h, z}], offset }
  let vid = '';

  // ---------- 字幕（Shadow DOM，不受 YouTube 樣式影響） ----------
  const host = document.createElement('div');
  host.id = 'kikiuta-overlay';
  host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:60;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>
    :host { all: initial; }
    .box { position:absolute; left:50%; transform:translateX(-50%); max-width:92%; pointer-events:auto; text-align:center;
      font-family:"Noto Sans JP","Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif; color:#fff; cursor:default; user-select:text;
      background:rgba(0,0,0,.62); border-radius:10px; padding:.5em .7em .3em; line-height:1.85; text-shadow:0 1px 3px #000; }
    .box[hidden] { display:none; }
    .jp { font-weight:600; }
    .zh { font-size:.62em; line-height:1.4; color:#ffe9a8; margin-top:.1em; }
    .zh:empty { display:none; }
    rt { font-size:.48em; color:#cfe3ff; font-weight:500; }
    .nofuri rt { display:none; }
    .w { cursor:pointer; border-radius:4px; }
    .w:hover { background:rgba(255,255,255,.22); }
    .jl5 { color:#9ef0a6 } .jl4 { color:#8fd8ff } .jl3 { color:#ffe17a } .jl2 { color:#ffb070 } .jl1 { color:#ff8a8a }
    .grip { position:absolute; left:-1.1em; top:50%; transform:translateY(-50%); font-size:.55em; opacity:.0; cursor:ns-resize; padding:.3em; }
    .box:hover .grip { opacity:.7 }
    .pop { position:absolute; width:min(360px, 80%); max-height:70%; overflow:auto; pointer-events:auto; background:#1d2130; color:#e8ecf5;
      border:1px solid #3a4157; border-radius:10px; box-shadow:0 8px 30px rgba(0,0,0,.5); padding:10px 12px; font:14px/1.55 "Noto Sans TC","Microsoft JhengHei",sans-serif; text-shadow:none; }
    .pop[hidden] { display:none; }
    .ph { display:flex; align-items:baseline; gap:8px; margin-bottom:6px; }
    .ph b { font-size:20px; } .ph .rd { color:#9fb3d9; }
    .ph .sp { flex:1 }
    button { font:inherit; font-size:13px; background:#2c3347; color:#e8ecf5; border:1px solid #47506b; border-radius:6px; padding:2px 8px; cursor:pointer; }
    button:hover { background:#38415a; }
    button.on { background:#2f6f46; border-color:#3f9460; }
    .morph { color:#9aa3b8; font-size:12px; margin-bottom:6px; }
    .kk-muted { color:#9aa3b8 } .kk-note { color:#ffd27a; margin:4px 0 }
    .kk-zh { background:#252b3d; border-radius:8px; padding:6px 8px; margin-bottom:8px; }
    .kk-zht { font-size:12px; color:#9aa3b8; }
    .kk-pos { display:inline-block; font-size:11px; color:#a9c7ff; border:1px solid #3d5a8a; border-radius:4px; padding:0 4px; margin-right:6px; }
    .kk-ent { margin-bottom:6px; } .kk-h b { font-size:16px; margin-right:6px; } .kk-r { color:#9fb3d9; margin-right:6px; }
    .kk-tag { font-size:11px; background:#3a3f52; border-radius:4px; padding:0 4px; margin-right:4px; }
    ol { margin:4px 0 0; padding-left:20px; } li { margin:2px 0; }
    .kk-zhs { margin-right:6px; } .kk-en { color:#8b94a8; font-size:12px; }
    .kk-ai { border-left:3px solid #8a6cff; background:#241f38; border-radius:6px; padding:6px 8px; margin-bottom:8px; }
    .kk-ai[hidden] { display:none; }
    .kk-ait { font-size:12px; color:#b9a8ff; } .kk-aim { font-size:15px; margin:2px 0; }
    .kk-ail { font-size:12.5px; color:#c4cbe0; } .kk-aix { font-size:13px; margin:3px 0; } .kk-warn { color:#ffb070; font-size:12.5px; }
  </style>
  <div class="box" hidden><span class="grip" title="拖曳調整字幕高度">⇕</span><div class="jp"></div><div class="zh"></div></div>
  <div class="pop" hidden>
    <div class="ph"><b class="wd"></b><span class="rd"></span><span class="sp"></span><button class="add">＋單字本</button><button class="x" title="關閉">✕</button></div>
    <div class="morph"></div><div class="kk-ai" hidden></div><div class="body"></div>
  </div>`;
  const box = shadow.querySelector('.box'), jpEl = shadow.querySelector('.jp'), zhEl = shadow.querySelector('.zh');
  const pop = shadow.querySelector('.pop');
  // 點字幕時不要讓 YouTube 以為點了影片（暫停／全螢幕）
  for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'keydown', 'wheel']) {
    host.addEventListener(t, (e) => e.stopPropagation());
  }

  function attach() {
    const h = hostEl();
    if (!h) return false;
    if (host.parentNode !== h) {
      if (getComputedStyle(h).position === 'static') h.style.position = 'relative';
      h.appendChild(host);
    }
    return true;
  }

  let shownIdx = -2;
  function lineIndex(t) {
    if (!ov || !ov.lines || !ov.lines.length) return -1;
    const x = t - (ov.offset || 0);
    let lo = 0, hi = ov.lines.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ov.lines[m].t <= x + 0.05) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function paint() {
    const v = videoEl();
    const show = cfg.overlay && ov && v && !isAd() && vid === currentId();
    if (!show) { if (!box.hidden) box.hidden = true; shownIdx = -2; return; }
    attach();
    const i = lineIndex(v.currentTime);
    if (i !== shownIdx) {
      shownIdx = i;
      const l = i >= 0 ? ov.lines[i] : null;
      if (!l || !l.h) { box.hidden = true; return; }
      jpEl.innerHTML = l.h;             // 側邊欄產生的 HTML，文字都已經跳脫過
      zhEl.textContent = cfg.ovZh ? (l.z || '') : '';
      box.hidden = false;
    }
    const w = (hostEl() || {}).clientWidth || 900;
    box.style.fontSize = Math.round(cfg.subSize * Math.max(0.55, Math.min(1.7, w / 960))) + 'px';
    box.style.bottom = cfg.subY + '%';
    box.classList.toggle('nofuri', !cfg.ovFuri);
  }

  // 拖曳調整高度
  shadow.querySelector('.grip').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const h = hostEl(); if (!h) return;
    const r = h.getBoundingClientRect();
    const move = (ev) => { cfg.subY = Math.max(2, Math.min(85, Math.round((r.bottom - ev.clientY) / r.height * 100))); paint(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); B.storage.local.set({ cfg }); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });

  // ---------- 查字典 ----------
  let popWord = null, resumeAfter = false;
  jpEl.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    if (!w) return;
    openPop({ basic: w.dataset.b, surface: w.dataset.s, reading: w.dataset.r || '', pos: w.dataset.p || '' }, w);
  });
  async function openPop(word, anchor) {
    const v = videoEl();
    if (cfg.pauseOnLookup && v && !v.paused) { v.pause(); resumeAfter = true; }
    popWord = word;
    shadow.querySelector('.wd').textContent = word.basic;
    shadow.querySelector('.rd').textContent = word.reading && word.basic === word.surface ? word.reading : '';
    shadow.querySelector('.morph').textContent = word.surface !== word.basic ? `字幕裡是「${word.surface}」` : '';
    const body = shadow.querySelector('.body');
    const aiBox = shadow.querySelector('.kk-ai');
    KikiutaDict.render(body, null);
    KikiutaDict.renderAi(aiBox, null);
    const li = shownIdx, lineOf = (k) => (ov && ov.lines[k] && ov.lines[k].p) || '';
    const { vocab = {} } = await B.storage.local.get('vocab');
    setAdd(!!vocab[word.basic]);
    pop.hidden = false;
    const h = hostEl().getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    pop.style.left = Math.max(8, Math.min(h.width - pw - 8, a.left - h.left + a.width / 2 - pw / 2)) + 'px';
    pop.style.bottom = (h.bottom - a.top + 10) + 'px';
    pop.style.top = 'auto';
    let res;
    try {
      const r = await B.runtime.sendMessage({ type: 'api:lookup', word, zh: cfg.dictZh });
      res = r && r.ok ? r.res : { error: (r && r.error) || '沒有回應' };
    } catch (err) { res = { error: err.message }; }
    if (popWord !== word) return;
    popWord.res = res;
    KikiutaDict.render(body, res);
    // AI 依照這句字幕校驗（設定裡打開、有金鑰時）
    if (!cfg.dictAi || !aiOn || res.error) return;
    const line = lineOf(li);
    const key = word.surface + '|' + line;
    const cached = await KikiutaDict.cacheGet(B, 'aiDict', key);
    if (popWord !== word) return;
    if (cached) { res.ai = cached.ai; KikiutaDict.renderAi(aiBox, { ...cached, cached: true }, word); return; }
    KikiutaDict.renderAi(aiBox, { wait: true }, word);
    const near = (d) => { for (let k = li + d; li >= 0 && k >= 0 && ov && k < ov.lines.length; k += d) if (lineOf(k)) return lineOf(k); return ''; };
    let st;
    try {
      const r = await B.runtime.sendMessage({ type: 'api:ai', path: '/ai/dict', body: KikiutaDict.aiDictBody(word, res, line, near(-1), near(1)) });
      if (!r || !r.ok) throw new Error((r && r.error) || '沒有回應');
      if (r.res && r.res.error) throw new Error(r.res.error);
      st = { ai: r.res.ai, model: r.res.model };
      await KikiutaDict.cacheSet(B, 'aiDict', key, st);
    } catch (err) { st = { error: err.message }; }
    if (popWord !== word) return;
    if (st.ai) res.ai = st.ai;
    KikiutaDict.renderAi(aiBox, st, word);
  }
  function closePop() {
    if (pop.hidden) return;
    pop.hidden = true; popWord = null;
    const v = videoEl();
    if (resumeAfter && v) v.play();
    resumeAfter = false;
  }
  function setAdd(on) { const b = shadow.querySelector('.add'); b.classList.toggle('on', on); b.textContent = on ? '✓ 已加入' : '＋單字本'; }
  shadow.querySelector('.x').onclick = closePop;
  shadow.querySelector('.add').onclick = async () => {
    if (!popWord) return;
    const { vocab = {} } = await B.storage.local.get('vocab');
    const w = popWord;
    if (vocab[w.basic]) delete vocab[w.basic];
    else {
      const i = shownIdx, l = ov && ov.lines[i];
      vocab[w.basic] = {
        word: w.basic, reading: w.reading || '', meaning: KikiutaDict.summary(w.res),
        line: l ? l.p || '' : '', vid, title: (ov && ov.title) || meta().title, t: l ? Math.max(0, l.t + (ov.offset || 0)) : 0, added: Date.now(),
      };
    }
    await B.storage.local.set({ vocab });
    setAdd(!!vocab[w.basic]);
  };
  document.addEventListener('click', (e) => { if (!e.composedPath().includes(host)) closePop(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); }, true);

  // ---------- 讀取字幕與設定 ----------
  async function loadOv() {
    const id = currentId();
    vid = id;
    shownIdx = -2;
    if (!id) { ov = null; return; }
    const got = await B.storage.local.get('ov:' + id);
    if (vid === id) ov = got['ov:' + id] || null;
  }
  B.storage.local.get(['cfg', 'aiOn']).then(({ cfg: c, aiOn: a }) => { cfg = { ...DEF, ...(c || {}) }; aiOn = !!a; });
  B.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.cfg) { cfg = { ...DEF, ...(ch.cfg.newValue || {}) }; shownIdx = -2; }
    if (ch.aiOn) aiOn = !!ch.aiOn.newValue;
    if (vid && ch['ov:' + vid]) { ov = ch['ov:' + vid].newValue || null; shownIdx = -2; }
  });

  // ---------- 側邊欄連線 ----------
  const ports = new Set();
  const send = (m) => { for (const p of ports) { try { p.postMessage(m); } catch { ports.delete(p); } } };
  B.runtime.onConnect.addListener((port) => {
    if (port.name !== 'kikiuta') return;
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener((m) => {
      const v = videoEl();
      if (!m || !v) return;
      if (m.cmd === 'seek' && isFinite(m.t)) { v.currentTime = Math.max(0, m.t); if (m.play) v.play(); }
      else if (m.cmd === 'toggle') { if (v.paused) v.play(); else v.pause(); }
      else if (m.cmd === 'rate' && m.r > 0) v.playbackRate = m.r;
      else if (m.cmd === 'hello') port.postMessage({ type: 'video', ...meta() });
    });
    port.postMessage({ type: 'video', ...meta() });
  });

  // ---------- 主迴圈 ----------
  let lastId = null, lastMetaKey = '', lastSent = 0;
  async function tick() {
    const id = currentId();
    if (id !== lastId) { lastId = id; await loadOv(); }
    const m = meta();
    const key = m.id + '|' + m.title + '|' + Math.round(m.duration);
    if (key !== lastMetaKey && m.id && m.title) { lastMetaKey = key; send({ type: 'video', ...m }); }
    paint();
    const now = performance.now();
    if (ports.size && now - lastSent > 200) {
      lastSent = now;
      const v = videoEl();
      if (v) send({ type: 'time', id, t: v.currentTime, paused: v.paused, ad: isAd(), rate: v.playbackRate });
    }
  }
  setInterval(tick, 100);
  document.addEventListener('yt-navigate-finish', () => { lastMetaKey = ''; tick(); });
})();
