// 字幕放在影片上還是影片下面，跟著影片的大小調整
import { App } from '../base/bus.ts';
import { $, panelOpen } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { layout } from '../layouts/switch.ts';
import { look } from './look.ts';
import { paintText } from './text.ts';
import { tokenCache } from './tokenizer.ts';

const subPosKey = () => (layout === 'b' ? 'subPosB' : 'subPos');   // 劇院另外記自己的
export let subPos = 'below';
export function setSubPos(v, save = true) {
  if (!['below', 'overlay', 'list'].includes(v)) v = 'below';
  subPos = v; $('#subPos').value = v; if (save) store.set(subPosKey(), v);
  layoutSub();
}
export function layoutSub() {
  if (typeof App.layoutSubHook === 'function') return App.layoutSubHook();   // 手機介面（web/mobile.ts）自己排字幕
  const v = document.fullscreenElement ? 'overlay' : subPos;
  const nl = $('#nowLine');
  if (v === 'overlay') $('#playerWrap').appendChild(nl);
  else $('#left').insertBefore(nl, $('#controls'));
  document.body.classList.remove('sub-below', 'sub-overlay', 'sub-list');
  document.body.classList.add('sub-' + v);
  if (layout !== 'b' || v !== 'below') keepNowHeight();
}
// 字幕在影片下方：每行歌詞高矮不同（折行、有沒有中文和羅馬拼音、間奏沒有字），下面的按鈕會跟著上下跳。
// 所以先量這首最長的一行要多高，整首都用這個高度（真的不夠才再變高）；換歌、改字級、改視窗大小才重算。
// 劇院的播放頁另外算（layouts/theater.ts 的 fitNow）
let nowKeep = 0, nowKeepFor = '';
const longText = (list) => list.reduce((a, x) => (String(x || '').length > a.length ? String(x) : a), '');
function tallestNow(nl) {
  const ja = longText(song.lines.map(l => l.text));
  if (!ja || song.lines[0].time === null || panelOpen('dict')) return 0;
  const c = nl.cloneNode(false);
  c.style.cssText = `position:absolute;visibility:hidden;width:${nl.offsetWidth}px`;
  paintText(c, ja);
  const zh = document.body.classList.contains('trans-on') && longText([...document.querySelectorAll('#lyrics .zh')].map(x => x.textContent));
  if (zh) { const z = document.createElement('div'); z.className = 'zhline'; z.textContent = zh; c.appendChild(z); }
  nl.after(c); const h = c.offsetHeight; c.remove();
  return h;
}
export function keepNowHeight() {
  const nl = $('#nowLine'), body = document.body;
  if (document.documentElement.classList.contains('m')) return;   // 手機網頁版自己排
  if (!body.classList.contains('sub-below') || !nl.offsetWidth) { nl.style.minHeight = ''; return; }
  const ja = longText(song.lines.map(l => l.text)), has = (c) => body.classList.contains(c);
  const k = [song.id, layout, ja, tokenCache.has(ja), nl.offsetWidth, getComputedStyle(nl).fontSize, look.rt, look.zh, body.dataset.subfx, has('furi'), has('trans-on') && !!$('#lyrics .zh'), has('zh-no-sub'), $('#roOn').checked, $('#roWhere').value].join('|');
  // 每換一行都會來：條件沒變時 min-height 不用先拿掉再量（那樣要多排版兩次），比它高才要改
  if (k !== nowKeepFor || !nl.style.minHeight) {
    nl.style.minHeight = '';
    if (k !== nowKeepFor) { nowKeepFor = k; nowKeep = tallestNow(nl); }
  } else if (nl.offsetHeight <= Math.ceil(nowKeep)) return;
  nowKeep = Math.max(nowKeep, nl.offsetHeight);
  nl.style.minHeight = nowKeep + 'px';
}
const keepNow = () => { if (layout !== 'b') keepNowHeight(); };
// ---- 拖動字幕 ----
export function setSubXY(xy, save = true) {
  const nl = $('#nowLine');
  if (xy) {
    nl.style.left = xy.x + '%'; nl.style.top = xy.y + '%';
    nl.classList.add('moved');
  } else {
    nl.style.left = nl.style.top = '';
    nl.classList.remove('moved');
  }
  if (save) store.set('subXY', xy);   // 拖曳中只改畫面，放開時才存
  keepSubInside();
}
// 拖到旁邊的字幕遇到長歌詞：往影片裡面推回來，不要被切掉（只改畫面，存的位置不變）
function keepSubInside() {
  const nl = $('#nowLine'), wrap = $('#playerWrap');
  let dx = 0;
  if (nl.parentElement === wrap && nl.classList.contains('moved')) {
    const W = wrap.clientWidth, half = nl.offsetWidth / 2, x = parseFloat(nl.style.left) / 100 * W;
    dx = Math.min(Math.max(x, half + 4), W - half - 4) - x;
  }
  nl.style.setProperty('--dx', dx.toFixed(1) + 'px');
}

export function initSubtitle() {
  $('#subPos').onchange = (e) => setSubPos(e.target.value);
  new MutationObserver(keepNow).observe($('#nowLine'), { childList: true });
  window.addEventListener('resize', keepNow);
  App.on('tabChange', () => requestAnimationFrame(keepNow));   // 深夜卡拉 OK 換頁時左欄的寬度會變
  const applyPos = () => setSubPos(store.get(subPosKey(), 'below'), false);
  applyPos();
  App.on('layoutChange', applyPos);
  App.on('lookChange', keepNow);
  App.on('subReset', () => setSubXY(null));
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(keepSubInside);
    ro.observe($('#nowLine')); ro.observe($('#playerWrap'));
  }
  setSubXY(store.get('subXY', null), false);
  $('#subReset').onclick = () => setSubXY(null);
  (() => {
    const nl = $('#nowLine'); const wrap = $('#playerWrap');
    let drag = null, shield = null;
    nl.addEventListener('pointerdown', (e) => {
      if (nl.parentElement !== wrap || e.button !== 0) return;
      e.preventDefault();
      const w = wrap.getBoundingClientRect(), r = nl.getBoundingClientRect();
      drag = { dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2), w };
      shield = document.createElement('div'); shield.className = 'dragShield'; wrap.appendChild(shield);
      nl.classList.add('dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const { w } = drag;
      const x = Math.min(97, Math.max(3, (e.clientX - drag.dx - w.left) / w.width * 100));
      const y = Math.min(97, Math.max(3, (e.clientY - drag.dy - w.top) / w.height * 100));
      drag.xy = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
      setSubXY(drag.xy, false);
    });
    window.addEventListener('pointerup', () => {
      if (!drag) return;
      if (drag.xy) store.set('subXY', drag.xy);
      drag = null; nl.classList.remove('dragging');
      if (shield) { shield.remove(); shield = null; }
    });
    nl.addEventListener('dblclick', () => setSubXY(null));
  })();
}
