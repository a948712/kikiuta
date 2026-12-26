/* Kikiuta 擴充功能：在 YouTube／YouTube Music 的影片頁上執行。
 * - 播放器工具列加一個「聴」按鈕，按下打開小選單（字幕、振假名、中文、JLPT、時間微調、字型、背景、換一份歌詞）
 * - 在影片上疊同步字幕（背景程式找好歌詞、做好的字幕存在 storage 'ov:<影片ID>'），點字幕上的單字查字典、加入單字本
 * - 有開「完整面板」（側邊欄）時回報播放時間給它
 * 不改動、不擋 YouTube 的廣告；廣告播放時字幕先藏起來。
 * YouTube 開了 Trusted Types，所以這裡不用 innerHTML，全部用 DOM 建。 */
import { B, DEF_CFG } from './config.ts';
import * as Dict from './dictview.ts';
import { brief } from './engine.ts';

declare const window: any;
if (!window.__kikiuta) { window.__kikiuta = true; start(); }   // 補注入時避免重複

function start() {
  const MUSIC = location.hostname === 'music.youtube.com';

  // ---------- 小工具 ----------
  function h(tag: string, props?: Record<string, any>, ...kids: any[]): any {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, ...kids) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    for (const c of kids) e.append(c);
    return e;
  }
  const ICONS = {
    clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7v5l3 2',
    size: 'M3 19l5-14l5 14 M5 14h6 M14 19l3.5-9l3.5 9 M15.3 16h4.4',
    bg: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M4 13l9-9 M4 20l16-16 M11 20l9-9',
    search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M20 20l-4-4',
    book: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z M5 19.5A1.5 1.5 0 0 0 6.5 21H19 M9 7h6',
    panel: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z M14 4v16 M16.5 8h1 M16.5 11h1',
    auto: 'M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z M18 15l.8 2.1L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.9z',
    chev: 'M9 6l6 6l-6 6', back: 'M15 6l-6 6l6 6', minus: 'M6 12h12', plus: 'M6 12h12 M12 6v12', close: 'M6 6l12 12 M18 6L6 18',
  };
  const icon = (name) => sv('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, sv('path', { d: ICONS[name] }));
  // 字幕的 HTML（背景程式做的：只有 span／ruby／rt 和 class、data-*）→ DOM
  const UNESC = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, x) => UNESC[x]);
  function frag(html) {
    const root = document.createDocumentFragment();
    const stack = [root];
    const re = /<(\/?)(span|ruby|rt)((?:\s+[\w-]+="[^"]*")*)\s*>|([^<]+)/g;
    let m;
    while ((m = re.exec(html || ''))) {
      const top = stack[stack.length - 1];
      if (m[4] !== undefined) { top.append(unesc(m[4])); continue; }
      if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
      const el = document.createElement(m[2]);
      m[3].replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { if (k === 'class' || k.startsWith('data-')) el.setAttribute(k, unesc(v)); return ''; });
      top.append(el); stack.push(el);
    }
    return root;
  }
  async function send(type: string, extra?: object) {
    const r = await B.runtime.sendMessage({ type, ...extra });
    if (!r) throw new Error('背景程式沒有回應');
    if (!r.ok) throw new Error(r.error);
    return r.res;
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const mmss = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---------- 影片資訊 ----------
  const videoEl = () => document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video, #movie_player video, video.html5-main-video');
  const playerEl = () => document.querySelector<HTMLElement>('#movie_player');
  const hostEl = () => (MUSIC ? document.querySelector<HTMLElement>('ytmusic-player#player') : null) || playerEl();
  // 每 100ms 會叫很多次：網址沒變就不重新解析
  let idHref = null, idVal = '';
  function currentId() {
    if (location.href !== idHref) {
      idHref = location.href;
      const v = new URL(idHref).searchParams.get('v');
      idVal = v && /^[\w-]{11}$/.test(v) ? v : '';
    }
    return idVal;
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
    return { id: currentId(), title, author, duration: v && Number.isFinite(v.duration) ? v.duration : 0, site: MUSIC ? 'music' : 'youtube', url: location.href };
  }
  const isAd = () => { const p = playerEl(); return !!(p && p.classList.contains('ad-showing')); };

  // ---------- 狀態 ----------
  let cfg = { ...DEF_CFG };
  let aiOn = false;           // 有填 AI 金鑰（金鑰本身這裡看不到）
  let ov = null;              // { title, artist, src, offset, lines:[{t, p, z, h}] }
  let vid = '';
  let state = 'idle';         // ok 有歌詞／busy 找歌詞中／none 沒找到／off 沒開自動找／error
  let vocabN = 0;
  let menuMsg = '';

  // ---------- 外觀 ----------
  const JP = '"Noto Sans JP","Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif';
  const UI = '"Roboto","Noto Sans TC","Microsoft JhengHei","PingFang TC","Noto Sans JP",sans-serif';
  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  @keyframes kfade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes kin { from { opacity: 0; transform: translateY(8px) scale(.98) } to { opacity: 1; transform: none } }
  /* 字幕 */
  .box { position: absolute; left: 0; right: 0; margin: 0 auto; width: fit-content; max-width: 88%; pointer-events: auto; text-align: center;
    font-family: ${JP}; color: #fff; cursor: default; user-select: text; line-height: 1.9;
    background: rgba(12, 12, 16, var(--bg, .55)); border-radius: .55em; padding: .42em .85em .22em;
    text-shadow: 0 0 2px rgba(0,0,0,.95), 0 1px 4px rgba(0,0,0,.8); box-shadow: 0 6px 28px rgba(0,0,0,calc(var(--bg, .55) * .45)); }
  .box.blur { backdrop-filter: blur(6px); }
  .box.in { animation: kfade .16s ease-out; }
  .jp { font-weight: 700; letter-spacing: .02em; }
  .zh { font-size: .6em; line-height: 1.45; color: #ffe6a6; font-weight: 500; font-family: ${UI}; margin: .05em 0 .15em; }
  .zh:empty { display: none; }
  rt { font-size: .46em; color: #c4e1ff; font-weight: 600; letter-spacing: 0; }
  .nofuri rt { display: none; }
  .w { cursor: pointer; border-radius: .2em; transition: background .1s; }
  .w:hover { background: rgba(255,255,255,.2); }
  .jl .jl5 { color: #8ff0a4 } .jl .jl4 { color: #86d4ff } .jl .jl3 { color: #ffe070 } .jl .jl2 { color: #ffae6b } .jl .jl1 { color: #ff8585 }
  .jl.m-n4 .jl5, .jl.m-n3 .jl5, .jl.m-n3 .jl4 { color: inherit; }
  .grip { position: absolute; left: -1.25em; top: 50%; transform: translateY(-50%); font-size: .5em; opacity: 0; cursor: ns-resize;
    padding: .4em .3em; border-radius: .4em; background: rgba(12,12,16,.7); letter-spacing: -.2em; transition: opacity .15s; }
  .box:hover .grip { opacity: .8; }
  /* 小提示 */
  .toast { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); max-width: 80%; padding: 7px 16px; border-radius: 999px;
    background: rgba(24,24,28,.9); color: #f3f3f5; font: 13px/1.4 ${UI}; box-shadow: 0 6px 20px rgba(0,0,0,.35); pointer-events: none;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; animation: kfade .2s ease-out; }
  /* 共用的面板 */
  .card { position: absolute; pointer-events: auto; color: #eceef3; background: rgba(28,28,32,.95); backdrop-filter: blur(16px) saturate(1.3);
    border: 1px solid rgba(255,255,255,.09); border-radius: 14px; box-shadow: 0 14px 44px rgba(0,0,0,.5); font: 13.5px/1.45 ${UI}; text-shadow: none; }
  button { font: inherit; color: inherit; }
  .card button.pill { font-size: 12.5px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.13); border-radius: 999px; padding: 3px 11px; cursor: pointer; white-space: nowrap; }
  .card button.pill:hover { background: rgba(255,255,255,.15); }
  .card button.pill.on { background: rgba(46,204,113,.2); border-color: rgba(46,204,113,.5); color: #93ebb6; }
  .ibtn { width: 28px; height: 28px; border: 0; border-radius: 8px; background: rgba(255,255,255,.08); display: grid; place-items: center; cursor: pointer; padding: 0; flex: none; }
  .ibtn:hover { background: rgba(255,255,255,.16); }
  .ibtn svg { width: 16px; height: 16px; }
  /* 選單 */
  .menu { width: 320px; overflow: hidden auto; overscroll-behavior: contain; animation: kin .14s ease-out; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.22) transparent; }
  .mh { display: flex; align-items: center; gap: 10px; padding: 12px 14px 6px; }
  .logo { width: 30px; height: 30px; flex: none; border-radius: 9px; background: linear-gradient(135deg, #ff86b0, #c64f9e); display: grid; place-items: center;
    font: 800 16px/1 ${JP}; color: #fff; box-shadow: 0 2px 8px rgba(228,89,154,.4); }
  .mt { flex: 1; min-width: 0; }
  .mt b { display: block; font-size: 14.5px; font-weight: 700; }
  .mt small { display: block; font-size: 11.5px; color: #9aa0ab; }
  .chip { font-size: 11.5px; padding: 2px 9px; border-radius: 999px; background: rgba(255,255,255,.09); color: #c9ced8; white-space: nowrap; flex: none; }
  .chip:empty { display: none; }
  .chip.ok { background: rgba(46,204,113,.16); color: #84e6ab; }
  .chip.busy { background: rgba(245,185,66,.16); color: #f6cb6e; }
  .chip.error { background: rgba(255,92,92,.16); color: #ff9494; }
  .song { margin: 2px 14px 8px; padding: 7px 10px; border-radius: 10px; background: rgba(255,255,255,.05); font-size: 12.5px; color: #c9ced8;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .song b { color: #fff; font-weight: 600; }
  .status { margin: 0 14px 6px; font-size: 12px; color: #f6cb6e; }
  .status:empty { display: none; }
  .row { display: flex; align-items: center; gap: 12px; padding: 0 14px; min-height: 38px; cursor: pointer; user-select: none; outline: none; }
  .row:hover, .row:focus-visible { background: rgba(255,255,255,.07); }
  .row.st { cursor: default; } .row.st:hover { background: none; }
  .row.dis { opacity: .4; pointer-events: none; }
  .ic { width: 26px; height: 26px; flex: none; border-radius: 8px; display: grid; place-items: center; background: rgba(255,255,255,.08); color: #e9eaee;
    font: 700 13px/1 ${JP}; }
  .ic svg { width: 15px; height: 15px; }
  .lb { flex: 1; min-width: 0; }
  .lb small { display: block; color: #8f96a3; font-size: 11px; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sw { width: 34px; height: 20px; border-radius: 999px; background: #4b4e57; position: relative; flex: none; transition: background .15s; }
  .sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .15s; box-shadow: 0 1px 3px rgba(0,0,0,.4); }
  .sw.on { background: #e4599a; } .sw.on::after { transform: translateX(14px); }
  .step { display: flex; align-items: center; gap: 2px; flex: none; }
  .step .ibtn { width: 26px; height: 26px; border-radius: 7px; }
  .step .ibtn svg { width: 13px; height: 13px; }
  .val { min-width: 58px; text-align: center; font-variant-numeric: tabular-nums; color: #e3e6ec; font-size: 12.5px; }
  .sep { height: 1px; background: rgba(255,255,255,.07); margin: 5px 0; }
  .chev { color: #8f96a3; display: flex; align-items: center; gap: 2px; font-size: 12px; flex: none; }
  .chev svg { width: 16px; height: 16px; }
  .foot { padding: 6px 14px 12px; font-size: 11px; color: #7f8692; }
  /* 換一份歌詞 */
  .fi { display: flex; gap: 6px; padding: 4px 14px 8px; }
  .fi input { flex: 1; min-width: 0; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12); border-radius: 8px; color: #fff;
    padding: 6px 9px; font: 12.5px ${UI}; outline: none; }
  .fi input:focus { border-color: #e4599a; }
  .pmsg { padding: 0 14px 6px; font-size: 12px; color: #a7adba; }
  .pmsg:empty { display: none; }
  .res { padding: 0 8px 4px; }
  .ri { padding: 8px 9px; border-radius: 10px; cursor: pointer; outline: none; }
  .ri:hover, .ri:focus-visible { background: rgba(255,255,255,.07); }
  .ri.on { background: rgba(228,89,154,.14); box-shadow: inset 0 0 0 1px rgba(228,89,154,.45); }
  .rt { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .rt b { font-size: 13.5px; font-weight: 600; margin-right: 2px; }
  .tg { font-size: 10.5px; padding: 0 7px; line-height: 17px; border-radius: 999px; background: rgba(255,255,255,.1); color: #cfd3dc; }
  .tg.sy { background: rgba(46,204,113,.18); color: #84e6ab; } .tg.ytm { background: rgba(255,68,68,.2); color: #ff9e9e; }
  .rm { font-size: 11.5px; color: #8f96a3; margin-top: 2px; }
  .rp { font-size: 12px; color: #c3c8d2; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: ${JP}; }
  /* 字典 */
  .pop { width: min(380px, 86%); max-height: 68%; overflow: auto; padding: 12px 14px; font-size: 14px; line-height: 1.6; animation: kin .14s ease-out; }
  .ph { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
  .ph b { font: 700 22px/1.3 ${JP}; } .ph .rd { color: #a9c4ff; font-family: ${JP}; }
  .ph .sp { flex: 1; }
  .morph { color: #9aa3b8; font-size: 12px; margin-bottom: 6px; }
  .morph:empty { display: none; }
  .kk-muted { color: #9aa3b8 } .kk-note { color: #ffd27a; margin: 4px 0 }
  .kk-zh { background: rgba(255,255,255,.06); border-radius: 10px; padding: 7px 10px; margin-bottom: 8px; }
  .kk-zht { font-size: 12px; color: #9aa3b8; }
  .kk-pos { display: inline-block; font-size: 11px; color: #a9c7ff; border: 1px solid rgba(120,160,255,.4); border-radius: 999px; padding: 0 6px; margin-right: 6px; }
  .kk-ent { margin-bottom: 6px; } .kk-h b { font-size: 16px; margin-right: 6px; font-family: ${JP}; } .kk-r { color: #a9c4ff; margin-right: 6px; }
  .kk-tag { font-size: 11px; background: rgba(255,255,255,.1); border-radius: 999px; padding: 0 6px; margin-right: 4px; }
  ol { margin: 4px 0 0; padding-left: 20px; } li { margin: 2px 0; }
  .kk-zhs { margin-right: 6px; } .kk-en { color: #8b94a8; font-size: 12px; }
  .kk-ai { border-left: 3px solid #a184ff; background: rgba(138,108,255,.12); border-radius: 8px; padding: 7px 10px; margin-bottom: 8px; }
  .kk-ait { font-size: 12px; color: #c2b3ff; } .kk-aim { font-size: 15px; margin: 2px 0; }
  .kk-ail { font-size: 12.5px; color: #c4cbe0; } .kk-aix { font-size: 13px; margin: 3px 0; } .kk-warn { color: #ffb070; font-size: 12.5px; }
  `;
  // 事件不要傳到 YouTube（以為點了影片、按了快捷鍵）
  const STOP = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'keydown', 'keyup', 'keypress', 'wheel', 'contextmenu'];
  function shadowHost(id, style) {
    const host = h('div', { id });
    host.style.cssText = style;
    const root = host.attachShadow({ mode: 'open' });
    root.append(h('style', { text: CSS }));
    for (const t of STOP) host.addEventListener(t, (e) => e.stopPropagation());
    return { host, root };
  }

  // ---------- 影片上的字幕 ----------
  const OV = shadowHost('kikiuta-overlay', 'position:absolute;inset:0;pointer-events:none;z-index:60;');
  const grip = h('span', { class: 'grip', title: '拖曳調整字幕高度' }, '⋮⋮');
  const jpEl = h('div', { class: 'jp', lang: 'ja' }), zhEl = h('div', { class: 'zh', lang: 'zh-Hant' });
  const box = h('div', { class: 'box', hidden: true }, grip, jpEl, zhEl);
  const toastEl = h('div', { class: 'toast', hidden: true });
  OV.root.append(box, toastEl);

  function attach() {
    const el = hostEl();
    if (!el) return false;
    if (OV.host.parentNode !== el) {
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.appendChild(OV.host);
    }
    return true;
  }
  let shownIdx = -2;
  let styledCfg = null, styledW = -1;      // 上次套用字幕樣式時的設定物件與播放器寬度（cfg 每次修改都會換成新物件）
  function lineIndex(t) {
    if (!ov || !ov.lines || !ov.lines.length) return -1;
    const x = t - (ov.offset || 0);
    let lo = 0, hi = ov.lines.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ov.lines[m].t <= x + 0.05) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function paint() {
    const v = videoEl();
    const show = cfg.overlay && ov && ov.lines && v && !isAd() && vid === currentId();
    if (!show) { if (!box.hidden) box.hidden = true; shownIdx = -2; return; }
    attach();
    const i = lineIndex(v.currentTime);
    if (i !== shownIdx) {
      shownIdx = i;
      const l = i >= 0 ? ov.lines[i] : null;
      if (!l || !l.h) box.hidden = true;
      else {
        jpEl.replaceChildren(frag(l.h));
        zhEl.textContent = cfg.ovZh ? (l.z || '') : '';
        box.hidden = false;
        box.classList.remove('in'); void box.offsetWidth; box.classList.add('in');
      }
    }
    const w = (hostEl() || {}).clientWidth || 900;
    if (cfg === styledCfg && w === styledW) return;     // 設定和播放器寬度都沒變：不用重設樣式
    styledCfg = cfg; styledW = w;
    box.style.fontSize = Math.round(cfg.subSize * clamp(w / 960, 0.55, 1.7)) + 'px';
    box.style.bottom = cfg.subY + '%';
    box.style.setProperty('--bg', String(clamp(cfg.subBg, 0, 95) / 100));
    box.classList.toggle('blur', cfg.subBg >= 10);
    box.classList.toggle('nofuri', !cfg.ovFuri);
    box.classList.toggle('jl', !!cfg.jlptSub);
    box.classList.toggle('m-n4', cfg.jlptMode === 'n4');
    box.classList.toggle('m-n3', cfg.jlptMode === 'n3');
  }
  let toastT = null;
  function toast(text, ms = 3500) {
    if (!attach()) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    toastEl.style.animation = 'none'; void toastEl.offsetWidth; toastEl.style.animation = '';
    clearTimeout(toastT);
    toastT = setTimeout(() => { toastEl.hidden = true; }, ms);
  }

  // 拖曳調整高度
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const el = hostEl(); if (!el) return;
    const r = el.getBoundingClientRect();
    const move = (ev) => { cfg = { ...cfg, subY: clamp(Math.round((r.bottom - ev.clientY) / r.height * 100), 2, 85) }; paint(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveCfg(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });

  // ---------- 查字典 ----------
  const popWd = h('b', { class: 'wd', lang: 'ja' }), popRd = h('span', { class: 'rd', lang: 'ja' });
  const addBtn = h('button', { class: 'pill add' }, '＋單字本');
  const xBtn = h('button', { class: 'ibtn', title: '關閉', 'aria-label': '關閉' }, icon('close'));
  const popMorph = h('div', { class: 'morph' }), aiBox = h('div', { class: 'kk-ai', hidden: true }), popBody = h('div', { class: 'body' });
  const pop = h('div', { class: 'card pop', hidden: true }, h('div', { class: 'ph' }, popWd, popRd, h('span', { class: 'sp' }), addBtn, xBtn), popMorph, aiBox, popBody);
  OV.root.append(pop);
  let popWord = null, resumeAfter = false;
  jpEl.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    if (!w) return;
    openPop({ basic: w.dataset.b, surface: w.dataset.s, reading: w.dataset.r || '', pos: w.dataset.p || '' }, w);
  });
  async function openPop(word, anchor) {
    const v = videoEl(), li = shownIdx, my = ov;   // 點的是哪一句：等字典的時候字幕會繼續往下跑、可能換影片
    word.from = my && my.lines[li] ? { l: my.lines[li], vid, title: my.title || meta().title, offset: my.offset || 0 } : null;
    if (cfg.pauseOnLookup && v && !v.paused) { v.pause(); resumeAfter = true; }
    popWord = word;
    popWd.textContent = word.basic;
    popRd.textContent = word.reading && word.basic === word.surface ? word.reading : '';
    popMorph.textContent = word.surface !== word.basic ? `字幕裡是「${word.surface}」` : '';
    Dict.render(popBody, null);
    Dict.renderAi(aiBox, null);
    const lineOf = (k) => (my && my.lines[k] && my.lines[k].p) || '';
    const { vocab = {} } = await B.storage.local.get('vocab');
    setAdd(!!vocab[word.basic]);
    pop.hidden = false;
    const hr = hostEl().getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    pop.style.left = clamp(a.left - hr.left + a.width / 2 - pw / 2, 8, hr.width - pw - 8) + 'px';
    pop.style.bottom = (hr.bottom - a.top + 12) + 'px';
    pop.style.top = 'auto';
    let res;
    try { res = await send('api:lookup', { word, zh: cfg.dictZh }); } catch (err) { res = { error: err.message }; }
    if (popWord !== word) return;
    popWord.res = res;
    Dict.render(popBody, res);
    // AI 依照這句字幕校驗（設定裡打開、有金鑰時）
    if (!cfg.dictAi || !aiOn || res.error) return;
    const line = lineOf(li);
    const key = word.surface + '|' + line;
    const cached = await Dict.cacheGet('aiDict', key);
    if (popWord !== word) return;
    if (cached) { res.ai = cached.ai; Dict.renderAi(aiBox, { ...cached, cached: true }, word); return; }
    Dict.renderAi(aiBox, { wait: true }, word);
    const near = (d) => { for (let k = li + d; li >= 0 && k >= 0 && my && k < my.lines.length; k += d) if (lineOf(k)) return lineOf(k); return ''; };
    let st;
    try {
      const r = await send('api:ai', { path: '/ai/dict', body: Dict.aiDictBody(word, res, line, near(-1), near(1)) });
      if (r && r.error) throw new Error(r.error);
      st = { ai: r.ai, model: r.model };
      await Dict.cacheSet('aiDict', key, st);
    } catch (err) { st = { error: err.message }; }
    if (popWord !== word) return;
    if (st.ai) res.ai = st.ai;
    Dict.renderAi(aiBox, st, word);
  }
  function closePop() {
    if (pop.hidden) return;
    pop.hidden = true; popWord = null;
    const v = videoEl();
    if (resumeAfter && v) v.play();
    resumeAfter = false;
  }
  function setAdd(on) { addBtn.classList.toggle('on', on); addBtn.textContent = on ? '✓ 已加入' : '＋單字本'; }
  xBtn.onclick = closePop;
  addBtn.onclick = async () => {
    if (!popWord) return;
    const { vocab = {} } = await B.storage.local.get('vocab');
    const w = popWord;
    if (vocab[w.basic]) delete vocab[w.basic];
    else {
      const f = w.from;
      vocab[w.basic] = {
        word: w.basic, reading: w.reading || '', meaning: Dict.summary(w.res),
        line: f ? f.l.p || '' : '', vid: f ? f.vid : vid, title: f ? f.title : meta().title, t: f ? Math.max(0, f.l.t + f.offset) : 0, added: Date.now(),
      };
    }
    await B.storage.local.set({ vocab });
    setAdd(!!vocab[w.basic]);
  };

  // ---------- 播放器工具列上的「聴」按鈕 ----------
  const btn = document.createElement('button');
  btn.className = MUSIC ? 'kikiuta-btn' : 'ytp-button kikiuta-btn';
  btn.setAttribute('aria-label', 'Kikiuta 聴き歌');
  btn.setAttribute('aria-haspopup', 'true');
  if (MUSIC) btn.style.cssText = 'width:40px;height:40px;padding:4px;margin:0 6px 0 0;background:none;border:0;cursor:pointer;flex:none;align-self:center;';
  const bRect = sv('rect', { x: '8.5', y: '8.5', width: '19', height: '19', rx: '5.5' });
  const bText = sv('text', { x: '18', y: '18.4', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': '12.5', 'font-weight': '700',
    'font-family': '"Yu Gothic UI","Meiryo","Hiragino Sans","Noto Sans JP",sans-serif' });
  bText.textContent = '聴';
  bText.setAttribute('lang', 'ja');
  const bDot = sv('circle', { cx: '27.5', cy: '9', r: '3.6', stroke: 'rgba(0,0,0,.55)', 'stroke-width': '1.3' });
  const bPulse = sv('animate', { attributeName: 'opacity', values: '1;.25;1', dur: '1.1s', repeatCount: 'indefinite' });
  const bSvg = sv('svg', { viewBox: '0 0 36 36', width: '100%', height: '100%', 'aria-hidden': 'true' }, bRect, bText, bDot);
  bSvg.style.cssText = 'pointer-events:none;display:block;';
  btn.append(bSvg);
  const STATE_TIP = { ok: '有歌詞', busy: '正在找歌詞…', none: '沒有找到歌詞', off: '還沒找歌詞', error: '找歌詞出錯了', idle: '' };
  function paintBtn() {
    const on = !!cfg.overlay;
    bRect.setAttribute('fill', on ? '#fff' : 'none');
    bRect.setAttribute('stroke', '#fff');
    bRect.setAttribute('stroke-width', on ? '0' : '1.8');
    bText.setAttribute('fill', on ? '#111' : '#fff');
    const col = { ok: '#2ecc71', busy: '#f5b942', error: '#ff5c5c' }[state];
    bDot.setAttribute('fill', col || 'none');
    bDot.style.display = col ? '' : 'none';
    if (state === 'busy') { if (!bPulse.parentNode) bDot.append(bPulse); } else bPulse.remove();
    const tip = 'Kikiuta 聴き歌' + (STATE_TIP[state] ? '：' + STATE_TIP[state] : '');
    btn.title = tip;
    btn.setAttribute('aria-pressed', String(menuOpen));
  }
  function placeBtn() {
    if (!currentId()) { if (btn.isConnected) btn.style.display = 'none'; return; }
    let parent = null, before = null;
    if (MUSIC) {
      parent = document.querySelector('ytmusic-player-bar .right-controls-buttons') || document.querySelector('ytmusic-player-bar #right-controls');
      before = parent && parent.firstElementChild;
    } else {
      const rc = document.querySelector('#movie_player .ytp-right-controls');
      if (!rc) return;
      const cc = rc.querySelector('.ytp-subtitles-button');
      if (cc && cc.parentNode) { parent = cc.parentNode; before = cc; } else { parent = rc; before = rc.firstElementChild; }
    }
    if (!parent) return;
    if (btn.parentNode !== parent) parent.insertBefore(btn, before === btn ? btn.nextSibling : before);
    if (btn.style.display === 'none') btn.style.display = '';
  }
  btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleMenu(); });

  // ---------- 選單 ----------
  // YouTube：選單放在播放器裡（全螢幕也看得到）；YouTube Music：按鈕在頁面底部，選單放在整頁上
  const MH = MUSIC ? shadowHost('kikiuta-menu', 'position:fixed;inset:0;pointer-events:none;z-index:2300;') : OV;
  const menu = h('div', { class: 'card menu', hidden: true, role: 'dialog', 'aria-label': 'Kikiuta 聴き歌' });
  MH.root.append(menu);
  let menuOpen = false, view = 'main';
  function toggleMenu(force?: boolean) {
    menuOpen = force === undefined ? !menuOpen : force;
    if (menuOpen) {
      view = 'main';
      if (MUSIC) { if (!MH.host.isConnected) document.body.append(MH.host); } else attach();
      renderMenu();
      menu.hidden = false;
      menu.style.animation = 'none'; void menu.offsetWidth; menu.style.animation = '';
      placeMenu();
      B.storage.local.get('vocab').then(({ vocab = {} }) => { vocabN = Object.keys(vocab).length; if (menuOpen && view === 'main') renderMenu(); });
    } else menu.hidden = true;
    paintBtn();
  }
  function placeMenu() {
    if (menu.hidden) return;
    const c = MUSIC ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight }
      : (playerEl() || document.body).getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const W = Math.min(320, c.width - 24);
    menu.style.width = W + 'px';
    const has = b.width > 0;
    const left = has ? clamp(b.left + b.width / 2 - W / 2 - c.left, 12, c.width - W - 12) : c.width - W - 12;
    const bottom = has ? Math.max(12, c.bottom - b.top + 8) : 60;
    menu.style.left = left + 'px';
    menu.style.bottom = bottom + 'px';
    menu.style.maxHeight = Math.max(160, c.height - bottom - 12) + 'px';
  }
  addEventListener('resize', placeMenu);
  document.addEventListener('fullscreenchange', () => setTimeout(placeMenu, 200));

  const icBox = (ic) => h('span', { class: 'ic' }, typeof ic === 'string' ? ic : ic);
  const lbBox = (label, sub?) => h('span', { class: 'lb' }, label, sub ? h('small', {}, sub) : null);
  const onKey = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
  function toggleRow(ic, label, sub, key, after?: (on: boolean) => void) {
    const fn = () => { setCfg(key, !cfg[key]); if (after) after(cfg[key]); };
    return h('div', { class: 'row', tabindex: '0', role: 'switch', 'aria-checked': String(!!cfg[key]), onclick: fn, onkeydown: onKey(fn) },
      icBox(ic), lbBox(label, sub), h('span', { class: 'sw' + (cfg[key] ? ' on' : '') }));
  }
  function stepRow(ic, label, val, dec, inc, tips, disabled = false) {
    return h('div', { class: 'row st' + (disabled ? ' dis' : '') }, icBox(ic), lbBox(label),
      h('div', { class: 'step' },
        h('button', { class: 'ibtn', title: tips[0], 'aria-label': tips[0], onclick: dec }, icon('minus')),
        h('span', { class: 'val' }, val),
        h('button', { class: 'ibtn', title: tips[1], 'aria-label': tips[1], onclick: inc }, icon('plus'))));
  }
  function linkRow(ic, label, sub, side, fn) {
    return h('div', { class: 'row', tabindex: '0', role: 'button', onclick: fn, onkeydown: onKey(fn) },
      icBox(ic), lbBox(label, sub), h('span', { class: 'chev' }, side || '', icon('chev')));
  }
  const CHIP = { ok: ['ok', '✓ 有歌詞'], busy: ['busy', '找歌詞中…'], none: ['', '沒有歌詞'], off: ['', '尚未找歌詞'], error: ['error', '出錯了'], idle: ['', ''] };
  function header(...extra) {
    const [cls, label] = CHIP[state] || CHIP.idle;
    return h('div', { class: 'mh' }, ...extra, h('div', { class: 'mt' }, h('b', {}, 'Kikiuta ', h('span', { lang: 'ja' }, '聴き歌')), h('small', {}, view === 'pick' ? '換一份歌詞' : '日文歌詞字幕')),
      h('span', { class: 'chip ' + cls }, label));
  }
  function renderMenu() {
    if (!menuOpen) return;
    if (view === 'pick') { updatePick(); return; }
    const has = !!(ov && ov.lines && ov.lines.length);
    const off = has ? (ov.offset || 0) : 0;
    const songLine = has ? h('div', { class: 'song', title: [ov.title, ov.artist, ov.src].filter(Boolean).join(' · ') },
      h('b', {}, ov.title || meta().title), ov.artist ? ' · ' + ov.artist : '', ov.src ? ` · ${ov.src}` : '')
      : h('div', { class: 'song' }, state === 'busy' ? '正在從 YouTube Music、LRCLIB 找這首的歌詞…' : state === 'off' ? '自動找歌詞已關閉，按下面「找歌詞」。' : '這部影片還沒有歌詞，按下面「找歌詞」。');
    menu.replaceChildren(
      header(h('div', { class: 'logo', lang: 'ja' }, '聴')),
      songLine,
      h('div', { class: 'status' }, menuMsg),
      toggleRow('字', '歌詞字幕', null, 'overlay'),
      toggleRow('あ', '振假名', null, 'ovFuri'),
      toggleRow('中', '中文翻譯', aiOn && cfg.zhAi ? '用 AI 翻譯（沒有才用 Google）' : 'Google 翻譯', 'ovZh', (on) => { if (on) needZh(); }),
      toggleRow('N', 'JLPT 顏色', 'N5 綠 · N4 藍 · N3 黃 · N2 橙 · N1 紅', 'jlptSub'),
      h('div', { class: 'sep' }),
      stepRow(icon('clock'), '時間微調', (off > 0 ? '+' : '') + off.toFixed(1) + ' 秒', () => nudge(-0.1), () => nudge(0.1), ['歌詞提早 0.1 秒', '歌詞延後 0.1 秒'], !has),
      stepRow(icon('size'), '字型大小', Math.round(cfg.subSize / 30 * 100) + '%', () => setCfg('subSize', clamp(cfg.subSize - 2, 16, 60)), () => setCfg('subSize', clamp(cfg.subSize + 2, 16, 60)), ['字小一點', '字大一點']),
      stepRow(icon('bg'), '字幕背景', cfg.subBg + '%', () => setCfg('subBg', clamp(cfg.subBg - 10, 0, 90)), () => setCfg('subBg', clamp(cfg.subBg + 10, 0, 90)), ['背景淡一點', '背景深一點']),
      h('div', { class: 'sep' }),
      linkRow(icon('search'), has ? '換一份歌詞' : '找歌詞', has ? '歌詞不對、時間對不上時' : '搜尋 YouTube Music、LRCLIB', '', openPick),
      toggleRow(icon('auto'), '換歌時自動找歌詞', null, 'autoFind', (on) => { if (on && !ov) runEnsure(meta(), true); }),
      linkRow(icon('book'), '單字本', '點字幕上的單字可以加入', vocabN ? vocabN + ' 個' : '', () => openPanel('vocab')),
      linkRow(icon('panel'), '完整面板', '歌詞串、AI 文法解說、設定', '', () => openPanel('lyrics')),
      h('div', { class: 'foot' }, '點字幕上的單字查字典 · 字幕左邊 ⋮⋮ 可以上下拖'),
    );
    placeMenu();
  }
  let pendingCfg = 0, pendingT = null;
  function saveCfg() {
    pendingCfg++;
    clearTimeout(pendingT); pendingT = setTimeout(() => { pendingCfg = 0; }, 1500);
    B.storage.local.set({ cfg });
  }
  function setCfg(k, v) {
    if (cfg[k] === v) return;
    cfg = { ...cfg, [k]: v };
    saveCfg();
    shownIdx = -2; paint(); paintBtn(); renderMenu();
  }
  function openPanel(tab) {
    B.runtime.sendMessage({ type: 'ui:open', tab }).catch(() => {});   // 要在按下的同一瞬間送出（瀏覽器規定）
    toggleMenu(false);
  }
  let offT = null;
  function nudge(d) {
    if (!ov) return;
    ov = { ...ov, offset: Math.round(((ov.offset || 0) + d) * 10) / 10 };
    shownIdx = -2; paint(); renderMenu();
    const id = vid, abs = ov.offset;
    clearTimeout(offT);
    offT = setTimeout(() => { send('eng:offset', { id, abs }).catch(() => {}); }, 250);
  }
  let msgT = null;
  function setMsg(s: string, ms = 0) {
    menuMsg = s; renderMenu();
    clearTimeout(msgT);
    if (ms) msgT = setTimeout(() => { menuMsg = ''; renderMenu(); }, ms);
  }
  async function needZh() {
    if (!ov || !ov.lines.some(l => l.p && !l.z)) return;
    const id = vid;
    setMsg(aiOn && cfg.zhAi ? '🤖 AI 正在翻譯整首（約 10～60 秒）…' : '翻譯中…');
    try { const r = await send('eng:zh', { id }); if (vid === id) setMsg(r && r.note ? r.note : '', 5000); }
    catch (err) { if (vid === id) setMsg('翻譯失敗：' + err.message, 6000); }
  }

  // ---- 換一份歌詞 ----
  const pick = { results: null, want: { track: '', artist: '', artistGuess: false }, applied: -1, msg: '', busy: false, id: '' };
  let pickEls = null;
  function openPick() {
    view = 'pick';
    const tIn = h('input', { placeholder: '歌名', 'aria-label': '歌名' });
    const aIn = h('input', { placeholder: '歌手（可空白）', 'aria-label': '歌手' });
    const msgEl = h('div', { class: 'pmsg' }), listEl = h('div', { class: 'res' }), chipBox = h('span');
    const form = h('form', { class: 'fi', onsubmit: (e) => {
      e.preventDefault();
      const track = tIn.value.trim(), artist = aIn.value.trim();
      // 歌手是自動找時猜的、使用者沒改過：搜尋時先只用歌名
      loadPick(true, track ? { track, artist, artistGuess: !!artist && !!pick.want.artistGuess && artist === pick.want.artist } : null);
    } }, tIn, aIn, h('button', { class: 'ibtn', type: 'submit', title: '搜尋', 'aria-label': '搜尋' }, icon('search')));
    pickEls = { tIn, aIn, msgEl, listEl, chipBox };
    const back = h('button', { class: 'ibtn', title: '返回', 'aria-label': '返回', onclick: () => { view = 'main'; renderMenu(); } }, icon('back'));
    menu.replaceChildren(header(back), form, msgEl, listEl,
      h('div', { class: 'sep' }),
      linkRow(icon('panel'), '在完整面板找', '自己貼上歌詞、純文字歌詞對時', '', () => openPanel('find')));
    if (pick.id !== vid) { pick.results = null; pick.applied = -1; pick.msg = ''; pick.want = { track: '', artist: '', artistGuess: false }; }
    updatePick();
    placeMenu();
    if (!pick.results) loadPick(false, null);
  }
  function updatePick() {
    if (!pickEls) return;
    const { tIn, aIn, msgEl, listEl } = pickEls;
    if (!tIn.value && pick.want.track) tIn.value = pick.want.track;
    if (!aIn.value && pick.want.artist) aIn.value = pick.want.artist;
    msgEl.textContent = pick.msg;
    listEl.replaceChildren(...(pick.results || []).slice(0, 15).map((r) => {
      const fn = () => applyPick(r);
      const diff = r.diff === null || r.diff === undefined ? '' : r.diff === 0 ? '（時長相同）' : `（差 ${r.diff} 秒）`;
      return h('div', { class: 'ri' + (r.i === pick.applied ? ' on' : ''), tabindex: '0', role: 'button', onclick: fn, onkeydown: onKey(fn) },
        h('div', { class: 'rt' }, h('b', {}, r.track || '?'), r.ytm ? h('span', { class: 'tg ytm' }, 'YT Music') : null,
          h('span', { class: 'tg' + (r.synced ? ' sy' : '') }, r.synced ? '同步' : '純文字'), r.ja ? null : h('span', { class: 'tg' }, '非日文?')),
        h('div', { class: 'rm' }, [r.artist, r.album, r.duration ? mmss(r.duration) + diff : ''].filter(Boolean).join(' · ')),
        r.prev ? h('div', { class: 'rp', lang: 'ja' }, r.prev) : null);
    }));
  }
  async function loadPick(force, args) {
    const id = vid;
    if (!id) return;
    pick.id = id;
    if (!force) {
      const { lastFound: lf } = await B.storage.local.get('lastFound');
      if (lf && lf.id === id && Array.isArray(lf.results)) {
        pick.results = lf.results.map(brief);
        pick.want = lf.want || pick.want;
        pick.applied = lf.applied ?? -1;
        pick.msg = pick.results.length ? `找到 ${pick.results.length} 份，點一份套用。綠色「同步」有時間軸。` : '沒找到。改一下歌名（日文原名）再搜尋。';
        updatePick();
        return;
      }
    }
    pick.busy = true;
    pick.msg = cfg.aiSong && aiOn && !args ? '🤖 AI 認歌名後搜尋 YouTube Music、LRCLIB…' : '搜尋 YouTube Music、LRCLIB…';
    updatePick();
    let r;
    try { r = await send('eng:find', { video: meta(), args }); }
    catch (err) { pick.busy = false; pick.msg = '搜尋失敗：' + err.message; updatePick(); return; }
    if (vid !== id) return;
    pick.busy = false;
    pick.results = r.results; pick.want = r.want; pick.applied = -1;
    if (pickEls && !args) { pickEls.tIn.value = r.want.track || ''; pickEls.aIn.value = r.want.artist || ''; }
    pick.msg = (r.note ? r.note + ' ' : '') + (r.error ? `LRCLIB 連不上（${r.error}）` : r.results.length
      ? `找到 ${r.results.length} 份，點一份套用。綠色「同步」有時間軸。` : '沒找到。試試只填歌名、改用日文原名。');
    updatePick();
  }
  async function applyPick(r) {
    const id = vid;
    pick.msg = '套用中…'; updatePick();
    try {
      await send('eng:apply', { id, index: r.i });
      if (vid !== id) return;
      pick.applied = r.i;
      pick.msg = r.synced ? `✓ 已套用：${r.track}${r.artist ? ' / ' + r.artist : ''}` : '✓ 已套用（這份沒有時間軸，要到完整面板用「⏱ 對時」）';
      state = 'ok'; paintBtn();
    } catch (err) { pick.msg = '套用失敗：' + err.message; }
    updatePick();
  }

  // 點選單、字典以外的地方就關起來
  document.addEventListener('click', (e) => {
    const path = e.composedPath();
    if (!path.includes(pop) && !path.includes(box)) closePop();
    if (menuOpen && !path.includes(menu) && !path.includes(btn)) toggleMenu(false);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePop(); if (menuOpen) toggleMenu(false); } }, true);

  // ---------- 換影片：請背景程式準備歌詞（已有就直接用，沒有就自動找） ----------
  let ensureTimer = null;
  async function onVideoChange(id, staleTitle) {
    vid = id; shownIdx = -2; ov = null; state = 'idle'; menuMsg = '';
    clearTimeout(ensureTimer);
    if (menuOpen && view === 'pick') view = 'main';
    if (!id) { paintBtn(); return; }
    const got = await B.storage.local.get('ov:' + id);
    if (vid !== id) return;
    ov = got['ov:' + id] || null;
    state = ov ? 'ok' : 'idle';
    paintBtn(); renderMenu();
    // 等影片時長、標題都換成這部的（廣告時長不算），最多等 3 秒
    let waited = 0;
    const wait = () => {
      if (vid !== id) return;
      if (isAd()) { ensureTimer = setTimeout(wait, 500); return; }
      const m = meta();
      if ((m.duration > 0 && m.title && m.title !== staleTitle) || waited >= 3000) runEnsure(m, false);
      else { waited += 250; ensureTimer = setTimeout(wait, 250); }
    };
    wait();
  }
  async function runEnsure(m, force) {
    const id = m.id;
    if (!id) return;
    const had = !!ov;
    if (!had) { state = 'busy'; paintBtn(); renderMenu(); }
    let r;
    try { r = await send('eng:ensure', { video: { ...m, force } }); }
    catch (err) { r = { state: 'error', error: err.message }; }
    if (vid !== id) return;
    if (r.state === 'ok' && !ov) { const got = await B.storage.local.get('ov:' + id); if (vid === id) ov = got['ov:' + id] || ov; shownIdx = -2; }
    state = r.state || 'none';
    if (r.applied) toast(`✓ 找到歌詞：${r.track}${r.artist ? ' / ' + r.artist : ''}`);
    else if (!had && r.state === 'none') toast(r.count ? `找到 ${r.count} 份可能的歌詞，按播放器右下的「聴」選一份` : '沒有自動找到歌詞，可以按播放器右下的「聴」→ 找歌詞', 5000);
    else if (!had && r.state === 'error') toast('找歌詞出錯了：' + r.error, 5000);
    paintBtn(); renderMenu();
  }

  // ---------- 讀取設定 ----------
  B.storage.local.get(['cfg', 'aiOn']).then(({ cfg: c, aiOn: a }) => { cfg = { ...DEF_CFG, ...(c || {}) }; aiOn = !!a; paintBtn(); });
  B.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.cfg) {
      if (pendingCfg > 0) pendingCfg--;               // 自己剛存的：畫面已經是新的，不要被中間值蓋回去
      if (!pendingCfg) {
        const was = cfg.autoFind;
        cfg = { ...DEF_CFG, ...(ch.cfg.newValue || {}) }; shownIdx = -2; paintBtn(); if (view === 'main') renderMenu();
        if (cfg.autoFind && !was && vid && !ov && state !== 'busy') runEnsure(meta(), true);   // 在完整面板打開「自動找歌詞」
      }
    }
    if (ch.aiOn) aiOn = !!ch.aiOn.newValue;
    if (ch.vocab) vocabN = Object.keys(ch.vocab.newValue || {}).length;
    if (vid && ch['ov:' + vid]) {
      ov = ch['ov:' + vid].newValue || null; shownIdx = -2;
      if (ov && state !== 'ok') state = 'ok';
      paintBtn(); if (view === 'main') renderMenu();
    }
  });

  // ---------- 完整面板（側邊欄）連線 ----------
  const ports = new Set<any>();
  const post = (m) => { for (const p of ports) { try { p.postMessage(m); } catch { ports.delete(p); } } };
  B.runtime.onConnect.addListener((port) => {
    if (port.name !== 'kikiuta') return;
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener((m) => {
      const v = videoEl();
      if (!m || !v) return;
      if (m.cmd === 'seek' && Number.isFinite(m.t)) { v.currentTime = Math.max(0, m.t); if (m.play) v.play(); }
      else if (m.cmd === 'toggle') { if (v.paused) v.play(); else v.pause(); }
      else if (m.cmd === 'rate' && m.r > 0) v.playbackRate = m.r;
      else if (m.cmd === 'hello') port.postMessage({ type: 'video', ...meta() });
    });
    port.postMessage({ type: 'video', ...meta() });
  });

  // ---------- 主迴圈 ----------
  let lastId = null, lastTitle = '', lastMetaKey = '', lastSent = 0, lastBtn = 0, offPage = false;
  function tick() {
    const id = currentId();
    if (id !== lastId) {
      const stale = lastId === null ? '' : lastTitle;
      lastId = id; lastTitle = '';
      onVideoChange(id, stale);
    }
    // 不在影片頁：收好按鈕和字幕一次就好，之後什麼都不做
    if (!id) {
      if (!offPage) { offPage = true; placeBtn(); paint(); }
      return;
    }
    offPage = false;
    const m = meta();
    if (m.id && m.title) lastTitle = m.title;
    const key = m.id + '|' + m.title + '|' + Math.round(m.duration);
    if (key !== lastMetaKey && m.id && m.title) { lastMetaKey = key; post({ type: 'video', ...m }); }
    const now = performance.now();
    if (now - lastBtn > 600) { lastBtn = now; placeBtn(); }
    paint();
    if (ports.size && now - lastSent > 200) {
      lastSent = now;
      const v = videoEl();
      if (v) post({ type: 'time', id, t: v.currentTime, paused: v.paused, ad: isAd(), rate: v.playbackRate });
    }
  }
  setInterval(tick, 100);
  document.addEventListener('yt-navigate-finish', () => { lastMetaKey = ''; tick(); });
  paintBtn();
}
