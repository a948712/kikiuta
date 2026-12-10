/* global LRC, LRCLIB, Furigana, kuromoji, YT, Dictation */
const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// 程式出錯時顯示在影片下方，方便回報問題
window.addEventListener('error', (e) => { try { showNotice(`程式錯誤：${e.message}（${(e.filename || '').split('/').pop()}:${e.lineno}）`); } catch {} });
window.addEventListener('unhandledrejection', (e) => { try { showNotice(`程式錯誤：${e.reason && e.reason.message || e.reason}`); } catch {} });
let player = null, playerReady = false, pendingId = null;
let videoId = null;
let lines = [];          // [{time, text}]
let offset = 0;          // 秒；正數 = 歌詞延後顯示
let currentIdx = -2;
let syncing = null;      // { lines, next }
let dict = null;        // { idx, blocks, pool:[{text,used}], answer:[poolIndex|null], locked:[bool], tries }
let segEnd = null, segStart = 0, segAt = 0;
let slow = false;
let speed = store.get('speed', 1);            // 播放速度（影片下方「速度」）
let singMode = store.get('sing', 'off');      // 跟唱模式：off／kana 只顯示讀音／hide 隱藏歌詞
function wantRate() { return slow && $('#dict').classList.contains('active') ? 0.75 : speed; }

// ---------- YouTube ----------
// 兩種播放方式：
//  embed：YouTube 內嵌播放器（預設）
//  page ：影片禁止內嵌（錯誤 101/150/152/153）時，改在 <webview> 開 YouTube 正常網頁，
//         只留播放器畫面，從網頁裡的 <video> 讀取時間。只有在桌面程式（Electron）裡可用。
const CAN_PAGE = /Electron\//.test(navigator.userAgent);
const EMBED_BLOCKED = [101, 150, 152, 153];
let mode = 'embed';
let webview = null;
let pageState = { t: 0, paused: true, rate: 1, at: 0 };

window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('player', {
    width: '100%', height: '100%',
    playerVars: { rel: 0, playsinline: 1, modestbranding: 1, cc_load_policy: 0, fs: 0 },
    events: {
      onReady: () => { playerReady = true; if (pendingId) loadVideo(pendingId); },
      // 5 = 已載入（cued）、1 = 播放中：這時拿得到標題和長度，自動找歌詞
      onStateChange: (e) => {
        if (mode !== 'embed') return;
        if (e.data === 5 || e.data === 1) autoFindFromEmbed();
        // 0 = 播完：回到開頭停住，不顯示 YouTube 的推薦影片畫面
        if (e.data === 0 && videoId) {
          segEnd = null;
          if (typeof onSongEnd === 'function' && onSongEnd()) return;   // 歌單連續播放：換下一首
          player.cueVideoById(videoId);
        }
      },
      onError: (e) => {
        if (mode !== 'embed' || !videoId) return;
        if (EMBED_BLOCKED.includes(e.data) && CAN_PAGE) return usePageMode(videoId);
        // 網頁版沒辦法改用 YouTube 網頁播放
        if (EMBED_BLOCKED.includes(e.data)) return showNotice(`這部影片的上傳者不允許在別的網站播放（錯誤 ${e.data}）。請搜尋同一首歌的其他版本（例如「歌名 歌手 Topic」或別人上傳的），或用電腦版。`);
        showNotice(`影片無法播放（錯誤 ${e.data}）。`);
      },
    },
  });
};

function showNotice(msg) { const n = $('#playerNotice'); n.textContent = msg || ''; n.style.display = msg ? '' : 'none'; }

function loadVideo(id) {
  if (info.id !== id) { info = { id }; renderInfo(); }
  videoId = id;
  $('#url').value = `https://www.youtube.com/watch?v=${id}`;
  $('#playerHint').style.display = 'none';
  useEmbedMode();
  if (!playerReady) { pendingId = id; return; }
  player.cueVideoById(id);
}

function useEmbedMode() {
  mode = 'embed';
  showNotice('');
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'visible';
  if (webview) { webview.remove(); webview = null; }
}

const PAGE_CSS = `
html, body { overflow: hidden !important; background: #000 !important; }
#masthead-container, #secondary, #below, #related, #comments, tp-yt-app-drawer, ytd-mini-guide-renderer { display: none !important; }
#movie_player { position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483647 !important; background: #000 !important; }
#movie_player .html5-video-container, #movie_player video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; }
#movie_player video { object-fit: contain !important; }
.ytp-fullscreen-button, .ytp-size-button { display: none !important; }`;

function usePageMode(id) {
  mode = 'page';
  if (playerReady) player.stopVideo();
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'hidden';
  if (webview) webview.remove();
  webview = document.createElement('webview');
  webview.id = 'pageView';
  webview.setAttribute('partition', 'persist:youtube');   // 保留 YouTube 登入狀態
  // 拿掉 UA 裡的 Electron 字樣，讓 YouTube 當成一般 Chrome
  webview.setAttribute('useragent', navigator.userAgent.replace(/ Electron\/\S+/, '').replace(/ (jp-lyrics-player|kikiuta|Kikiuta[^/]*)\/\S+/, ''));
  webview.src = `https://www.youtube.com/watch?v=${id}`;
  webview.addEventListener('page-title-updated', () => setTimeout(autoFindFromPage, 1500));
  webview.addEventListener('dom-ready', () => {
    webview.insertCSS(PAGE_CSS);
    // 讓播放器依新的大小重新排版
    for (const ms of [300, 1000, 2500]) setTimeout(() => webview && webview.executeJavaScript('window.dispatchEvent(new Event("resize"))').catch(() => {}), ms);
    // 關掉 YouTube 的「自動播放下一部」
    for (const ms of [2000, 5000, 10000]) setTimeout(() => webview && webview.executeJavaScript(AUTONAV_OFF).catch(() => {}), ms);
  });
  $('#playerWrap').appendChild(webview);
  pageState = { t: 0, paused: true, rate: 1, at: performance.now() };
  showNotice('');
}

const AUTONAV_OFF = `(() => {
  const b = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
  if (b) b.click();
})()`;
// 每次讀時間時順便檢查：快播完就先停在開頭，YouTube 就不會自動跳下一部
const PAGE_PROBE = `(() => {
  const p = document.querySelector('#movie_player'); const v = p && p.querySelector('video');
  if (!v) return null;
  const ad = p.classList.contains('ad-showing');
  if (!ad && !v.paused && isFinite(v.duration) && v.duration > 1 && v.currentTime >= v.duration - 0.4) {
    v.pause(); v.currentTime = 0;
    return { t: 0, paused: true, rate: v.playbackRate, d: v.duration, ad: false, end: true };
  }
  return { t: v.currentTime, paused: v.paused, rate: v.playbackRate, d: v.duration, ad: p.classList.contains('ad-showing') };
})()`;
setInterval(async () => {
  if (mode !== 'page' || !webview) return;
  try {
    const s = await webview.executeJavaScript(PAGE_PROBE);
    if (s && !s.ad) pageState = { t: s.t, paused: s.paused, rate: s.rate || 1, d: s.d, at: performance.now() };
    if (s && s.end && typeof onSongEnd === 'function') onSongEnd();   // 歌單連續播放
    else if (s && s.ad) pageState = { ...pageState, paused: true };
  } catch { /* 網頁還沒載好 */ }
}, 150);

function now() {
  if (mode === 'page') {
    const p = pageState;
    return p.paused ? p.t : p.t + (performance.now() - p.at) / 1000 * p.rate;
  }
  return playerReady && player.getCurrentTime ? player.getCurrentTime() : 0;
}
function seek(t) {
  t = Math.max(0, t);
  if (mode === 'page') {
    if (!webview) return;
    webview.executeJavaScript(`(() => { const v = document.querySelector('#movie_player video'); if (v) { v.currentTime = ${t}; v.play(); } })()`, true).catch(() => {});
    pageState = { ...pageState, t, at: performance.now() };
    return;
  }
  if (playerReady) { player.seekTo(t, true); player.playVideo(); }
}

function pause() {
  if (mode === 'page') {
    if (webview) webview.executeJavaScript(`(() => { const v = document.querySelector('#movie_player video'); if (v) v.pause(); })()`, true).catch(() => {});
    pageState = { ...pageState, t: now(), paused: true, at: performance.now() };
    return;
  }
  if (playerReady) player.pauseVideo();
}
function setRate(r) {
  if (mode === 'page') {
    if (webview) webview.executeJavaScript(`(() => { const v = document.querySelector('#movie_player video'); if (v) v.playbackRate = ${r}; })()`, true).catch(() => {});
    return;
  }
  if (playerReady && player.setPlaybackRate) player.setPlaybackRate(r);
}

// ---------- 整理歌詞：拿掉附在日文後面的其他語言，中文存成這首的翻譯 ----------
// 跟 study.js 的翻譯共用：'zh:<影片ID>' = {日文: 中文}、'zhsrc:<影片ID>' = 來源、'zhlrc:<影片ID>' = 歌詞附的翻譯
const lyricSig = () => lines.length + ':' + lines.map(l => l.text || '').join('|').slice(0, 300);
function cleanLyrics(parsed, label) {
  const c = LyricClean.clean(parsed);
  setLines(c.lines);
  const n = Object.keys(c.zh).length;
  if (videoId && n) {
    // 歌詞附的中文是一行對一行的人工翻譯，直接當這首的中文翻譯；另存一份，在「找歌詞」換成別的來源後還能改回來
    const total = new Set(c.lines.map(l => (l.text || '').trim()).filter(Boolean)).size;
    const src = { type: 'lrclib', label: `${label}附的中文翻譯`, hit: n, total, sig: lyricSig() };
    store.set('zh:' + videoId, c.zh);
    store.set('zhsrc:' + videoId, src);
    store.set('zhlrc:' + videoId, { map: c.zh, src });
  } else if (videoId) store.set('zhlrc:' + videoId, null);
  return { removed: c.removed, zh: n };
}
const cleanNote = (c) => c.removed ? `已拿掉歌詞裡附帶的其他語言（${c.removed} 處）${c.zh ? `，其中 ${c.zh} 行中文存成中文翻譯` : ''}。` : '';

// ---------- 歌詞顯示 ----------
function setLines(newLines) {
  lines = newLines;
  currentIdx = -2;
  dict = null;
  const ol = $('#lyrics');
  ol.innerHTML = '';
  lines.forEach((l, i) => {
    const li = document.createElement('li');
    if (l.time !== null) {
      const t = document.createElement('span'); t.className = 't'; t.textContent = LRC.fmt(l.time).slice(1, -1);
      li.appendChild(t);
    }
    const txt = document.createElement('span'); txt.className = 'txt';
    paintText(txt, l.text || '♪');
    li.appendChild(txt);
    li.onclick = () => { if (l.time !== null) seek(l.time + offset); };
    ol.appendChild(li);
  });
  $('#emptyMsg').style.display = lines.length ? 'none' : '';
  $('#lrcText').value = LRC.stringify(lines);
  if (lines.length && lines[0].time === null) {
    $('#nowLine').textContent = '這份歌詞沒有時間軸，請用「設定 → 打拍對時」加上時間。';
  } else $('#nowLine').textContent = '';
}

function tick() {
  dictTick();
  if (typeof studyTick === 'function') studyTick();
  if (!syncing && lines.length && lines[0].time !== null) {
    const idx = LRC.indexAt(lines, now() - offset);
    if (idx !== currentIdx) {
      currentIdx = idx;
      const items = $('#lyrics').children;
      for (let i = 0; i < items.length; i++) {
        items[i].classList.toggle('current', i === idx);
        items[i].classList.toggle('past', i < idx);
      }
      paintText($('#nowLine'), dictActive() ? '' : (idx >= 0 ? lines[idx].text : ''));
      if (idx >= 0 && $('#view').classList.contains('active')) {
        items[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// ---------- 振假名 ----------
let tokenizer = null;
let furiMode = store.get('furi', 'hira');
const furiCache = new Map();

// 普通文字片段：有 JLPT 等級的詞包成 <span class="jl3">（lv[i] = 'N:詞序' 或 ''）
function appendPlain(el, s, pos, lv) {
  if (!lv) { el.appendChild(document.createTextNode(s)); return; }
  let i = 0;
  while (i < s.length) {
    const key = lv[pos + i] || '';
    let j = i + 1;
    while (j < s.length && (lv[pos + j] || '') === key) j++;
    if (key) { const sp = document.createElement('span'); sp.className = 'jl jl' + key.split(':')[0]; sp.textContent = s.slice(i, j); el.appendChild(sp); }
    else el.appendChild(document.createTextNode(s.slice(i, j)));
    i = j;
  }
}
function paintText(el, text) {
  el.textContent = '';
  const kana = singMode === 'kana';
  const ruby = furiMode !== 'off' || kana;
  // JLPT 等級顏色（extra.js）：每個字屬於哪個等級的詞
  const lv = typeof jlptChars === 'function' && tokenizer && text ? jlptChars(text) : null;
  if ((!ruby && !lv) || !tokenizer || !text) { el.textContent = text; return; }
  let segs = furiCache.get(text);
  if (!segs) {
    try { segs = Furigana.annotate(tokenizer, text); } catch { segs = [{ text }]; }
    if (furiCache.size > 3000) furiCache.clear();      // 聽很多首歌時不要一直變大
    furiCache.set(text, segs);
  }
  const fixes = furiFixes();
  let pos = 0;
  for (const seg of segs) {
    const at = pos; pos += seg.text.length;
    if (!seg.ruby || !ruby) { appendPlain(el, seg.text, at, lv); continue; }
    const reading = fixes[seg.text] || seg.ruby;
    const jl = lv && lv[at] ? 'jl jl' + lv[at].split(':')[0] : '';
    if (kana) {   // 跟唱「只顯示讀音」：漢字直接換成讀音
      const k = document.createElement('span');
      k.className = 'kana' + (jl ? ' ' + jl : ''); k.dataset.base = seg.text;
      k.textContent = furiMode === 'kata' ? Furigana.toKata(reading) : reading;
      el.appendChild(k);
      continue;
    }
    const r = document.createElement('ruby');
    r.dataset.base = seg.text; r.dataset.orig = seg.ruby;
    if (jl) r.className = jl;
    if (fixes[seg.text]) r.classList.add('furi-fixed');
    r.title = '點一下可以改讀音';
    r.appendChild(document.createTextNode(seg.text));
    const rt = document.createElement('rt');
    rt.textContent = furiMode === 'kata' ? Furigana.toKata(reading) : reading;
    r.appendChild(rt);
    el.appendChild(r);
  }
}

// ---------- 手動改讀音 ----------
// 這首歌的修改存在 'furiFix:<影片ID>'，「所有歌曲」存在 'furiFix:*'；這首歌的優先
const FIX_ALL = 'furiFix:*';
const fixKey = () => 'furiFix:' + (videoId || '');
function furiFixes() { return { ...store.get(FIX_ALL, {}), ...(videoId ? store.get(fixKey(), {}) : {}) }; }
function setFix(key, base, reading) {
  const m = store.get(key, {});
  if (reading) m[base] = reading; else delete m[base];
  store.set(key, m);
}

let editing = null;   // { base, orig }
function openFuriEdit(ruby) {
  const box = $('#furiEdit');
  const base = ruby.dataset.base, orig = ruby.dataset.orig;
  editing = { base, orig };
  const song = videoId ? store.get(fixKey(), {})[base] : null;
  const all = store.get(FIX_ALL, {})[base];
  $('#feBase').textContent = base;
  $('#feOrig').textContent = `字典讀音：${orig}`;
  $('#feInput').value = song || all || orig;
  $('#feAll').checked = !song && !!all;
  box.hidden = false;
  const r = ruby.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (r.bottom + 8 + h > innerHeight ? r.top - h - 8 : r.bottom + 8) + 'px';
  $('#feInput').focus(); $('#feInput').select();
}
function closeFuriEdit() { $('#furiEdit').hidden = true; editing = null; }
function saveFuriEdit(reading) {
  if (!editing) return;
  const { base, orig } = editing;
  reading = Furigana.toHira((reading || '').trim());
  if (reading === orig) reading = '';            // 跟字典一樣就不用存
  if ($('#feAll').checked) {
    setFix(FIX_ALL, base, reading);
    if (videoId) setFix(fixKey(), base, '');
  } else if (videoId) {
    setFix(fixKey(), base, reading);
  } else {
    setFix(FIX_ALL, base, reading);
  }
  closeFuriEdit();
  repaintLyrics();
}
// 點歌詞串或字幕上的漢字（疊在影片上的字幕要拖動，所以不算）
document.addEventListener('click', (e) => {
  const ruby = e.target.closest && e.target.closest('ruby[data-base]');
  if (ruby && (ruby.closest('#lyrics') || (ruby.closest('#nowLine') && !document.body.classList.contains('sub-overlay')))) {
    e.stopPropagation(); e.preventDefault();
    return openFuriEdit(ruby);
  }
  if (editing && !e.target.closest('#furiEdit')) closeFuriEdit();
}, true);
$('#feSave').onclick = () => saveFuriEdit($('#feInput').value);
$('#feReset').onclick = () => {
  if (!editing) return;
  setFix(FIX_ALL, editing.base, ''); if (videoId) setFix(fixKey(), editing.base, '');
  closeFuriEdit(); repaintLyrics();
};
$('#feCancel').onclick = () => closeFuriEdit();
$('#feInput').onkeydown = (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') { e.preventDefault(); saveFuriEdit(e.target.value); }
  if (e.key === 'Escape') { e.preventDefault(); closeFuriEdit(); }
};
function repaintLyrics() {
  document.body.classList.toggle('furi', furiMode !== 'off' && singMode !== 'kana' && !!tokenizer);
  const items = $('#lyrics').children;
  for (let i = 0; i < items.length && i < lines.length; i++) {
    const t = items[i].querySelector('.txt'); if (t) paintText(t, lines[i].text || '♪');
  }
  currentIdx = -2;   // 讓目前這行也重畫
}
function loadTokenizer() {
  const state = $('#furiState');
  state.textContent = '（字典載入中…）';
  const sc = document.createElement('script');
  sc.src = '/kuromoji/build/kuromoji.js';
  sc.onerror = () => { state.textContent = '（找不到斷詞字典，請重新開啟程式）'; };
  sc.onload = () => {
    kuromoji.builder({ dicPath: '/kuromoji/dict/' }).build((err, tk) => {
      if (err) { state.textContent = '（字典載入失敗）'; return; }
      tokenizer = tk; state.textContent = '';
      repaintLyrics();
    });
  };
  document.head.appendChild(sc);
}
$('#furi').value = furiMode;
$('#furi').onchange = (e) => { furiMode = e.target.value; store.set('furi', furiMode); repaintLyrics(); };
loadTokenizer();

// ---------- 微調 ----------
function setOffset(v) {
  offset = Math.round(v * 10) / 10;
  $('#offsetVal').textContent = `${offset > 0 ? '+' : ''}${offset.toFixed(1)} 秒`;
  currentIdx = -2;
}
document.querySelectorAll('[data-off]').forEach(b => b.onclick = () => setOffset(offset + parseFloat(b.dataset.off)));
// ---------- 外觀自訂（存在 localStorage 'look'） ----------
// zh／zhList：中文字幕、歌詞串中文的大小；zhColor：中文字幕顏色；zhWhere：中文顯示在 both／sub（只在字幕）／list（只在歌詞串）
const LOOK_DEFAULT = { sub: 1, list: 1, rt: 1, color: '#ffffff', bg: 0.6, zh: 1, zhList: 1, zhColor: '#dfe3ea', zhWhere: 'both' };
let look = { ...LOOK_DEFAULT, ...(store.get('big', false) ? { sub: 1.4, list: 1.25 } : {}), ...store.get('look', {}) };
const LOOK_INPUTS = { sub: '#cSub', list: '#cList', rt: '#cRt', bg: '#cBg', zh: '#cZh', zhList: '#cZhList' };
function applyLook() {
  const st = document.body.style;
  st.setProperty('--sub', look.sub); st.setProperty('--list', look.list); st.setProperty('--rt', look.rt);
  st.setProperty('--subColor', look.color); st.setProperty('--subBg', look.bg);
  st.setProperty('--zh', look.zh); st.setProperty('--zhList', look.zhList); st.setProperty('--zhColor', look.zhColor);
  document.body.classList.toggle('zh-no-sub', look.zhWhere === 'list');
  document.body.classList.toggle('zh-no-list', look.zhWhere === 'sub');
  $('#cZhColor').value = look.zhColor; $('#zhWhere').value = look.zhWhere;
  for (const [k, sel] of Object.entries(LOOK_INPUTS)) {
    $(sel).value = look[k];
    $(sel + 'V').textContent = k === 'bg' ? Math.round(look[k] * 100) + '%' : Math.round(look[k] * 100) + '%';
  }
  $('#cColor').value = look.color;
  store.set('look', look);
}
for (const [k, sel] of Object.entries(LOOK_INPUTS)) $(sel).oninput = (e) => { look[k] = parseFloat(e.target.value); applyLook(); };
$('#cColor').oninput = (e) => { look.color = e.target.value; applyLook(); };
$('#cZhColor').oninput = (e) => { look.zhColor = e.target.value; applyLook(); };
$('#zhWhere').onchange = (e) => { look.zhWhere = e.target.value; applyLook(); };
$('#resetLook').onclick = () => { look = { ...LOOK_DEFAULT }; applyLook(); setSubXY(null); };
applyLook();

// ---------- 字幕位置 ----------
// below：影片下方一行大字＋右邊歌詞串；overlay：字幕疊在影片畫面上；list：只看右邊歌詞串
let subPos = 'below';
function setSubPos(v) {
  if (!['below', 'overlay', 'list'].includes(v)) v = 'below';
  subPos = v; $('#subPos').value = v; store.set('subPos', v);
  layoutSub();
}
// 全螢幕時一律把字幕疊在影片上
function layoutSub() {
  const v = document.fullscreenElement ? 'overlay' : subPos;
  const nl = $('#nowLine');
  if (v === 'overlay') $('#playerWrap').appendChild(nl);
  else $('#left').insertBefore(nl, $('#controls'));
  document.body.classList.remove('sub-below', 'sub-overlay', 'sub-list');
  document.body.classList.add('sub-' + v);
}
$('#subPos').onchange = (e) => setSubPos(e.target.value);
setSubPos(store.get('subPos', 'below'));

// ---------- 拖動字幕（疊在影片上時） ----------
// 位置用百分比存：x = 字幕中心距左邊、y = 字幕中心距上面（相對影片畫面）
function setSubXY(xy) {
  const nl = $('#nowLine');
  if (xy) {
    nl.style.left = xy.x + '%'; nl.style.top = xy.y + '%';
    nl.classList.add('moved');
  } else {
    nl.style.left = nl.style.top = '';
    nl.classList.remove('moved');
  }
  store.set('subXY', xy);
}
setSubXY(store.get('subXY', null));
$('#subReset').onclick = () => setSubXY(null);
(() => {
  const nl = $('#nowLine'); const wrap = $('#playerWrap');
  let drag = null, shield = null;
  nl.addEventListener('pointerdown', (e) => {
    if (nl.parentElement !== wrap || e.button !== 0) return;
    e.preventDefault();
    const w = wrap.getBoundingClientRect(), r = nl.getBoundingClientRect();
    drag = { dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2), w };
    // 蓋一層透明板子，不然滑鼠移到 YouTube 畫面上就收不到移動事件
    shield = document.createElement('div'); shield.className = 'dragShield'; wrap.appendChild(shield);
    nl.classList.add('dragging');
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { w } = drag;
    const x = Math.min(97, Math.max(3, (e.clientX - drag.dx - w.left) / w.width * 100));
    const y = Math.min(97, Math.max(3, (e.clientY - drag.dy - w.top) / w.height * 100));
    setSubXY({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  });
  window.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null; nl.classList.remove('dragging');
    if (shield) { shield.remove(); shield = null; }
  });
  nl.addEventListener('dblclick', () => setSubXY(null));   // 點兩下放回預設位置
})();

// ---------- 全螢幕 ----------
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else $('#playerWrap').requestFullscreen().catch(() => {});
}
$('#fsBtn').onclick = () => { toggleFullscreen(); $('#fsBtn').blur(); };
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('fs', !!document.fullscreenElement);
  $('#fsBtn').textContent = document.fullscreenElement ? '⛶ 離開全螢幕' : '⛶ 全螢幕';
  layoutSub();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'f' && e.key !== 'F') return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault(); toggleFullscreen();
});

// ---------- 分頁 ----------
// 「學習」分頁裡有 聽寫／單字本／紀錄 三個子頁；showTab('dict' | 'vocab' | 'stats') 直接切到那個子頁，showTab('study') 回到上次看的子頁
const STUDY_SUBS = ['dict', 'vocab', 'stats', 'plist'];
function showTab(name) {
  if (name === 'study') name = STUDY_SUBS.includes(store.get('studySub', 'dict')) ? store.get('studySub', 'dict') : 'dict';
  const sub = STUDY_SUBS.includes(name);
  if (sub) store.set('studySub', name);
  const panelName = sub ? 'study' : name;
  const tabName = ['edit', 'sync'].includes(name) ? 'settings' : panelName;   // 編輯／打拍對時 是設定裡的子頁
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === panelName));
  document.querySelectorAll('.subtab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.subpanel').forEach(p => p.classList.toggle('active', p.id === name));
  currentIdx = -2;
  if (name === 'dict') dictOpen();
  else segEnd = null;
  setRate(wantRate());
  if (name === 'vocab' && typeof renderVocab === 'function') renderVocab();
  if (name === 'stats' && typeof renderStats === 'function') renderStats();
  if (name === 'plist' && typeof renderPlist === 'function') renderPlist();
}
document.querySelectorAll('.tab, .subtab').forEach(t => t.onclick = () => showTab(t.dataset.tab));
document.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { showTab(b.dataset.goto); if (b.dataset.goto === 'sync') renderSync(); });

// ---------- 載入 ----------
// 換成另一部影片
function pickVideo(id) {
  if (videoId && id !== videoId) { setLines([]); findResults = []; renderFound(); $('#fStatus').textContent = ''; }
  if (store.get('library', {})[id]) return openSaved(id);   // 已經存在清單裡：直接叫出存好的歌詞
  $('#library').value = '';                                  // 不在清單裡：清單選單不要還顯示上一首
  loadVideo(id);
}
// 搜尋框的字是不是網址／影片 ID（光是 11 個英文字母的單字，例如 Butterflies，當成要搜尋的歌名）
// 回傳 { id, list, browse, music }（見 lrc.js 的 ytLink），不是網址回 null。YouTube Music 的網址也可以。
function linkFromInput(text) {
  text = text.trim();
  if (/^[\w-]{11}$/.test(text)) return /[\d_-]|[A-Z].*[A-Z]/.test(text.slice(1)) ? { id: text } : null;
  if (!/youtu\.?be|^https?:|^(www\.|m\.|music\.)?youtube\.com\//i.test(text)) return null;
  const l = LRC.ytLink(text);
  return l.id || l.list || l.browse ? l : null;
}
$('#loadBtn').onclick = () => {
  const text = $('#url').value.trim();
  const link = linkFromInput(text);
  if (link && link.id) {
    closeSearch();
    pickVideo(link.id);
    // 從專輯／播放清單裡點開的歌（網址帶 list=）：順便列出整個清單，可以一首一首點或整個加入歌單
    // （不自動打開，免得蓋住影片；點一下搜尋框就會出現）
    if (LRC.listOk(link.list)) showPlaylist(link, link.id, text, true);
    return;
  }
  if (link && (link.browse || LRC.listOk(link.list))) return showPlaylist(link, null, text);
  if (link && link.list) return alert('這是 YouTube 自動產生的合輯（Mix）或個人清單（稍後觀看、喜歡的影片），沒辦法讀取。請貼單首歌、專輯或一般播放清單的網址。');
  if (/^https?:/i.test(text) || link) return alert('看不出這是哪部 YouTube 影片，請貼完整的影片網址。');
  if (!text) { $('#url').focus(); return; }
  searchYT(text);
};

// ---------- 播放清單／專輯（YouTube Music 或 YouTube 的 list= 網址）----------
// 用上方搜尋結果的同一個框列出歌曲：點一首就播放；「全部加入歌單」交給 extra.js 的 plImport
let sPlaylist = null;   // { title, items }：目前框裡顯示的播放清單
async function showPlaylist(link, cur, text, quiet) {
  const seq = ++sSeq;
  sLastQ = text; sResults = []; sSel = -1; sPlaylist = null;
  if (!quiet) $('#searchPop').hidden = false;
  $('#sStatus').textContent = link.browse || /^OLAK5uy_/.test(link.list || '') ? '讀取專輯中…' : '讀取播放清單中…';
  $('#sList').innerHTML = '';
  const qs = new URLSearchParams(link.browse ? { browse: link.browse } : { list: link.list });
  let r;
  try { r = await (await fetch('/yt/playlist?' + qs, { headers: { 'X-App': 'lyrics-player' } })).json(); }
  catch (err) { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sPlaylist = sResults.length ? { title: r.title || '', items: sResults } : null;
  sSel = sResults.length ? Math.max(0, sResults.findIndex(v => v.id === cur)) : -1;
  const st = $('#sStatus'); st.textContent = '';
  if (!sResults.length) st.textContent = `讀不到這個播放清單${r.why ? '：' + r.why : ''}。`;
  else {
    st.append(`${r.title ? `「${r.title}」` : '播放清單'}共 ${sResults.length} 首：點一首就播放。`);
    const b = document.createElement('button');
    b.className = 'sImport'; b.textContent = '＋ 全部加入歌單';
    b.title = '把這些歌建成一個歌單（在「學習 → 歌單」），可以連續播放；還沒有歌詞的歌，播到時會自動找歌詞';
    b.onclick = (e) => { e.stopPropagation(); if (typeof plImport === 'function') plImport(sPlaylist.title, sPlaylist.items); closeSearch(); };
    st.appendChild(b);
  }
  if (!cur) $('#url').focus();
  renderSearch();
  if (quiet && sResults.length) {
    sLastQ = $('#url').value.trim();   // 載入影片後網址框換成了影片網址：點搜尋框時叫出這個清單
    if (typeof toast === 'function') toast(`這首在${r.title ? `「${r.title}」` : '播放清單'}裡（共 ${sResults.length} 首）。點一下上方搜尋框可以看整個清單、全部加入歌單。`);
  }
}

// ---------- 搜尋 YouTube（上方搜尋框打歌名） ----------
let sResults = [], sSel = -1, sSeq = 0, sLastQ = '';
async function searchYT(q) {
  const seq = ++sSeq;
  sLastQ = q; sResults = []; sSel = -1; sPlaylist = null;
  $('#searchPop').hidden = false;
  $('#sStatus').textContent = `搜尋「${q}」中…`;
  $('#sList').innerHTML = '';
  let r;
  try { r = await (await fetch('/yt/search?q=' + encodeURIComponent(q), { headers: { 'X-App': 'lyrics-player' } })).json(); }
  catch (err) { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sSel = sResults.length ? 0 : -1;
  $('#sStatus').textContent = sResults.length
    ? `「${q}」的搜尋結果：點一部就播放${document.documentElement.classList.contains('m') ? '' : '（↑↓ 選擇、Enter 播放、Esc 關閉）'}`
    : `沒有找到影片${r.why || r.error ? '：' + (r.why || r.error) : ''}。也可以直接貼 YouTube 網址。`;
  renderSearch();
}
function renderSearch() {
  const ol = $('#sList'); ol.innerHTML = '';
  const lib = store.get('library', {});
  sResults.forEach((v, i) => {
    const li = document.createElement('li');
    const th = document.createElement('div'); th.className = 'sthumb';
    const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`;
    th.appendChild(img);
    if (v.length || v.live) { const d = document.createElement('span'); d.className = 'slen' + (v.live ? ' live' : ''); d.textContent = v.live ? '直播' : v.length; th.appendChild(d); }
    const box = document.createElement('div'); box.className = 'sinfo';
    const t = document.createElement('b'); t.textContent = v.title || v.id;
    const m = document.createElement('span'); m.className = 'smeta'; m.textContent = [v.channel, v.album, v.views, v.ago].filter(Boolean).join(' · ');
    box.append(t, m);
    if (lib[v.id]) { const tag = document.createElement('em'); tag.className = 'stag'; tag.textContent = '✓ 已存在歌曲清單（有存好的歌詞）'; box.appendChild(tag); }
    li.append(th, box);
    li.onmouseenter = () => { sSel = i; markSearch(); };
    li.onclick = () => pickResult(i);
    ol.appendChild(li);
  });
  markSearch();
}
function markSearch() {
  [...$('#sList').children].forEach((li, i) => li.classList.toggle('sel', i === sSel));
  const cur = $('#sList').children[sSel];
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}
function pickResult(i) {
  const v = sResults[i]; if (!v) return;
  closeSearch();
  $('#url').blur();
  pickVideo(v.id);
  if (sPlaylist) sLastQ = $('#url').value.trim();   // 播放清單：點回搜尋框還能叫出清單選下一首
}
function closeSearch() { $('#searchPop').hidden = true; }
$('#url').onkeydown = (e) => {
  const open = !$('#searchPop').hidden && sResults.length > 0;
  if (e.key === 'ArrowDown' && open) { e.preventDefault(); sSel = (sSel + 1) % sResults.length; markSearch(); }
  else if (e.key === 'ArrowUp' && open) { e.preventDefault(); sSel = (sSel - 1 + sResults.length) % sResults.length; markSearch(); }
  else if (e.key === 'Escape') closeSearch();
  else if (e.key === 'Enter') {
    if (open && sSel >= 0 && $('#url').value.trim() === sLastQ) return pickResult(sSel);   // 同樣的字已經搜過：播放選中的那部
    $('#loadBtn').click();
  }
};
// 點回搜尋框：還是同樣的字就把剛才的結果再叫出來
// （按 Esc 關掉後游標還在框裡，所以點一下也要能叫出來）
const reopenSearch = () => { if (sResults.length && $('#url').value.trim() === sLastQ) $('#searchPop').hidden = false; };
$('#url').onfocus = reopenSearch;
$('#url').onclick = reopenSearch;
document.addEventListener('mousedown', (e) => {
  if ($('#searchPop').hidden || !e.target.closest) return;
  if (!e.target.closest('#searchPop, #url, #loadBtn')) closeSearch();
});

// ---------- YouTube 帳號（Premium 會員登入後播放沒有廣告） ----------
// 登入／登出後重建播放器，讓它帶著新的登入狀態
function reloadPlayer() {
  if (mode === 'page' && webview) { webview.reload(); return; }
  if (typeof YT === 'undefined' || !YT.Player) return;
  try { if (player && player.destroy) player.destroy(); } catch { /* 已經壞了就重建 */ }
  player = null; playerReady = false;
  if (!document.getElementById('player')) {
    const d = document.createElement('div'); d.id = 'player';
    $('#playerWrap').prepend(d);
  }
  if (videoId) pendingId = videoId;
  window.onYouTubeIframeAPIReady();
}
const ytPost = async (p) => (await fetch(p, { method: 'POST', headers: { 'X-App': 'lyrics-player' } })).json();
function paintAcct(a) {
  const el = $('#ytAcct');
  $('#ytLogin').disabled = false;
  if (!a || a.error) {
    el.className = 'muted';
    el.textContent = a && a.error ? '讀不到登入狀態：' + a.error : '讀不到登入狀態，請重新開啟程式';
    $('#ytLogin').hidden = !(a && a.error); $('#ytLogout').hidden = true;     // 主程式是舊版（沒有登入功能）就不顯示按鈕
    return;
  }
  $('#ytLogin').hidden = a.loggedIn; $('#ytLogout').hidden = !a.loggedIn;
  el.className = a.loggedIn ? 'ok' : 'muted';
  el.textContent = !a.loggedIn ? '還沒登入（播放時可能會有廣告）'
    : `✓ 已登入${a.name ? '：' + a.name : ''}${a.handle ? '（' + a.handle + '）' : ''}` +
      (a.premium ? '｜YouTube Premium，播放不會有廣告' : '｜如果是 Premium 會員，播放就不會有廣告');
}
async function loadAcct(force) {
  try { paintAcct(await ytPost('/yt/account' + (force ? '?force=1' : ''))); } catch { paintAcct(null); }
}
$('#ytLogin').onclick = async () => {
  $('#ytLogin').disabled = true;
  $('#ytAcct').className = 'muted';
  $('#ytAcct').textContent = '請在跳出來的瀏覽器視窗（Chrome 或 Edge）登入 Google，登入完成視窗會自動關閉…';
  let a = null;
  // 登入途中主程式有話要說（例如 Google 擋了自動登入、要自己關視窗）就顯示出來
  let waiting = true;
  const poll = setInterval(async () => {
    try {
      const m = (await (await fetch('/yt/loginmsg', { headers: { 'X-App': 'lyrics-player' } })).json()).msg;
      if (m && waiting) $('#ytAcct').textContent = m;
    } catch { /* 沒關係 */ }
  }, 1500);
  try { a = await ytPost('/yt/login'); }
  catch { try { a = await ytPost('/yt/account?force=1'); } catch { /* 下面會顯示 */ } }   // 等太久連線斷了：重新讀一次狀態
  waiting = false; clearInterval(poll);
  paintAcct(a);
  if (a && a.loggedIn) { reloadPlayer(); if (typeof toast === 'function') toast('已登入 YouTube，播放器已重新載入。'); }
  else if (a && !a.error) {
    $('#ytAcct').textContent = '沒有登入：' + (a.why || '登入視窗關掉了') +
      (a.via === 'window' ? '。（電腦上找不到 Chrome 或 Edge，只能用程式內建的登入視窗，Google 可能會擋。）' : '。');
  }
};
$('#ytLogout').onclick = async () => {
  if (!confirm('要登出這個程式裡的 YouTube 帳號嗎？')) return;
  let a = null;
  try { a = await ytPost('/yt/logout'); } catch { /* 下面會顯示 */ }
  paintAcct(a);
  reloadPlayer();
};
loadAcct();

$('#applyBtn').onclick = () => { setInfo({ source: '自己貼上' }); const c = cleanLyrics(LRC.parse($('#lrcText').value), '貼上的歌詞'); if (c.removed) setTimeout(() => alert(cleanNote(c)), 0); showTab(lines.length && lines[0].time === null ? 'sync' : 'view'); if (lines.length && lines[0].time === null) renderSync(); };
$('#openFileBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $('#lrcText').value = await f.text(); e.target.value = '';
};
$('#saveFileBtn').onclick = () => {
  const blob = new Blob([$('#lrcText').value], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${videoId || 'lyrics'}.lrc`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);   // 馬上釋放的話，存檔有時會失敗
};

// ---------- 歌曲資訊（左下） ----------
var info = {};   // { id, title, track, artist, album, lyricDur, source }
function setInfo(patch) { info = { ...info, ...patch }; renderInfo(); }
function renderInfo() {
  const box = $('#songInfo'); if (!box) return;
  const rows = [['影片標題', info.title], ['歌手', info.artist], ['歌名', info.track]];
  const sig = JSON.stringify(rows) + !!info.id;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = '';
  box.hidden = !info.id;
  for (const [k, v] of rows) {
    if (!v) continue;
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    box.append(dt, dd);
  }
}
setInterval(() => { if (info.id) renderInfo(); }, 1000);

// ---------- 找歌詞（LRCLIB） ----------
let autoFoundFor = null;   // 已經自動找過的影片 ID
let findResults = [];
let appliedIdx = -1;

function pageTitle() {
  return webview ? webview.getTitle().replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '') : '';
}
function videoDuration() {
  if (mode === 'page') return isFinite(pageState.d) ? pageState.d || 0 : 0;
  return playerReady && player.getDuration ? player.getDuration() || 0 : 0;
}
function autoFindFromEmbed() {
  const d = player.getVideoData ? player.getVideoData() : {};
  if (!d || !d.title) return;
  autoFind(d.title, d.author, player.getDuration ? player.getDuration() : 0);
}
function autoFindFromPage() {
  const title = pageTitle();
  if (!title || title === 'YouTube') return;
  autoFind(title, '', isFinite(pageState.d) ? pageState.d : 0);
}

// ---------- YouTube Music：乾淨的歌名歌手、歌詞 ----------
// /yt/music/info?id= → { ok, title, artist, album, length(秒), type: ATV(歌曲)/OMV(官方 MV)/UGC(一般影片), lyrics: { synced, plain, source } }
// /yt/music/find?track=&artist= → 同樣格式：在 YouTube Music 找到的「歌曲」版本（MV、翻唱影片通常沒有時間軸歌詞）
// 結果放在記憶體裡（同一首不重複問）；連不上、看不懂都當作沒有（回 null），不影響 LRCLIB
const ytmCache = new Map();
function ytmGet(path) {
  if (!ytmCache.has(path)) {
    const p = Promise.race([
      fetch(path, { headers: { 'X-App': 'lyrics-player' } }).then(r => r.ok ? r.json() : null),
      new Promise(res => setTimeout(() => res(null), 15000)),
    ]).then(r => (r && r.ok ? r : null)).catch(() => null);
    ytmCache.set(path, p);
    p.then(r => { if (!r) setTimeout(() => ytmCache.delete(path), 60000); });   // 失敗的一分鐘後可以再試
  }
  return ytmCache.get(path);
}
const ytmInfo = (id) => ytmGet('/yt/music/info?id=' + encodeURIComponent(id));
const ytmFind = (track, artist) => ytmGet('/yt/music/find?' + new URLSearchParams({ track: track || '', artist: artist || '' }));
// YouTube Music 認得這首歌（歌曲或官方 MV），歌名歌手就不用從影片標題猜。
// 但官方上傳的動畫 OP、宣傳影片等，YouTube Music 給的「歌名」常常還是整串影片標題（括號、｜、「」很多）：這種還是交給 AI 認
const ytmClean = (m) => !!(m && m.title && m.artist && /^(ATV|OMV|OFFICIAL_SOURCE_MUSIC)$/.test(m.type || '') && !LRCLIB.isLong(m.title));
// 換成跟 LRCLIB 結果一樣的格式，才能放在同一個清單排序、套用
function ytmEntry(m) {
  const ly = m.lyrics || {};
  return {
    id: 'ytm:' + m.id, src: 'ytm', ytmType: m.type || '', ytmSource: ly.source || '',
    trackName: m.title || '', artistName: m.artist || '', albumName: m.album || '', duration: m.length || 0,
    syncedLyrics: ly.synced || null, plainLyrics: ly.plain || '', instrumental: false,
  };
}
// 給「找歌詞」用的 YouTube Music 候選：這部影片自己的歌詞；沒有時間軸的話，再用歌名歌手找歌曲版的
async function ytmCands(id, want) {
  const out = [];
  const own = id ? await ytmInfo(id) : null;
  if (own && own.lyrics) out.push(ytmEntry(own));
  if (!(own && own.lyrics && own.lyrics.synced) && want.track) {
    const f = await ytmFind(want.track, want.artist);
    if (f && f.lyrics && f.id !== id) out.push(ytmEntry(f));
  }
  return out;
}

let autoWant = null;       // { id, want, userPicked }：自動搜尋的條件，影片時長晚點才知道時用來重新排序
async function autoFind(title, author, duration) {
  const id = videoId;
  if (!id || autoFoundFor === id) return;
  autoFoundFor = id;
  const want = LRCLIB.parseTitle(title, author);
  want.duration = Math.round(duration) || 0;
  setInfo({ title, track: info.track || want.track, artist: info.artist || want.artist });
  if (store.get('library', {})[id]) return;          // 清單裡已經有這首的歌詞
  $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
  want.title = title; want.author = author || '';     // 原標題：長標題會拆成多組關鍵字去找
  autoWant = { id, want, userPicked: false };
  // 先問 YouTube Music：歌曲、官方 MV 的歌名歌手是乾淨的（不用從「【MV】歌手『歌名』Official…」去猜）
  $('#fStatus').textContent = '🎵 向 YouTube Music 查歌名、歌手…';
  const ym = await ytmInfo(id);
  if (id !== videoId) return;
  const clean = ytmClean(ym);
  if (clean) {
    want.track = ym.title; want.artist = ym.artist; want.title = ''; want.author = '';
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
    setInfo({ track: ym.title, artist: ym.artist, album: ym.album || info.album || '' });
  }
  // 有 AI 金鑰：先請 AI 從標題認出歌名、歌手（study.js），再用它來搜尋（YouTube Music 已經認得就不用）
  let song = null;
  if (!clean && typeof aiSongFor === 'function') {
    $('#fStatus').textContent = '🤖 AI 正在從影片標題認出歌名、歌手…';
    song = await aiSongFor(id, title, author);
    if (id !== videoId) return;
    if (song && song.track) {
      const guessed = info.track === want.track && info.artist === want.artist;
      want.track = song.track; want.artist = song.artist || '';
      $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
      if (guessed) setInfo({ track: want.track, artist: want.artist });
    }
  }
  const list = await runFind(want, song && song.track ? song : null);
  if (id !== videoId || !list) return;               // 中途換了影片
  if (list.want) {                                   // 改用找到最多／最匹配的那組關鍵字
    const guessed = info.track === want.track && info.artist === want.artist;
    want.track = list.want.track; want.artist = list.want.artist;
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
    if (guessed) setInfo({ track: want.track, artist: want.artist });
  }
  // AI 認出歌名歌手後，「只用歌名」找到的比較多（例如 LRCLIB 上歌手寫成羅馬拼音）：歌手欄留空，跟實際用的搜尋方式一樣
  if (list.ai && list.ai.used === 'title') $('#fArtist').value = '';
  const i = LRCLIB.pick(list, want);
  if (i >= 0) applyFound(i, true);
  else if (list.length) $('#nowLine').textContent = `找到 ${list.length} 筆可能的歌詞，到「找歌詞」分頁選一個。`;
}

// 影片時長一知道（開始播放後），就依時長重新排序；使用者還沒自己選的話，改套用時長最接近的
function refineByDuration() {
  const d = Math.round(videoDuration());
  if (!d || !autoWant || autoWant.id !== videoId || autoWant.want.duration || !findResults.length) return;
  autoWant.want.duration = d;
  const applied = findResults[appliedIdx];
  findResults = LRCLIB.rank(findResults, autoWant.want);
  appliedIdx = applied ? findResults.indexOf(findResults.find(r => r.id === applied.id)) : -1;
  renderFound(appliedIdx);
  if (autoWant.userPicked) return;
  const i = LRCLIB.pick(findResults, autoWant.want);
  if (i >= 0 && i !== appliedIdx) applyFound(i, true);
}
setInterval(refineByDuration, 1000);

async function runFind(want, song) {
  const status = $('#fStatus');
  if (!want.track) { status.textContent = '請輸入歌名。'; return null; }
  status.textContent = `搜尋中：${want.track}${want.artist ? ' / ' + want.artist : ''}…`;
  $('#fResults').innerHTML = '';
  let aiNote = '';
  const id = videoId;
  if (id) ytmInfo(id);                   // 這部影片自己的 YouTube Music 歌詞：跟 LRCLIB 同時問
  let lrcErr = null;
  try {
    findResults = song ? await LRCLIB.findAi(song, want) : await LRCLIB.find(want);
    if (song) {
      const a = findResults.ai;
      aiNote = a ? `🤖 AI 認出「${song.track}${song.artist ? ' / ' + song.artist : ''}」：歌名＋歌手找到 ${a.withArtist} 筆、只用歌名找到 ${a.titleOnly} 筆，` +
        (a.used === 'title' ? '只用歌名找到的比較多，改用歌名搜尋。' : '用歌名＋歌手的結果。') : '';
      // AI 認出的名字一筆都找不到：改回原本的方式（用影片標題拆關鍵字）
      if (!findResults.length) {
        aiNote = `🤖 AI 認出「${song.track}${song.artist ? ' / ' + song.artist : ''}」，但用它找不到歌詞，改用影片標題搜尋。`;
        findResults = await LRCLIB.find(want);
      }
    }
  } catch (err) {
    findResults = []; lrcErr = err;
  }
  // 加上 YouTube Music 的歌詞（放前面：排序條件都一樣時 YouTube Music 優先，因為它就是這部影片／這首歌的歌詞）
  // 找歌曲版用 LRCLIB 選中的那組歌名歌手（長標題拆出來最像的那組，或 AI 認出來的）
  if (id === videoId) status.textContent = '🎵 在 YouTube Music 找歌詞…';
  const w0 = findResults.want || want;
  const extra = await ytmCands(id, { track: w0.track, artist: w0.artist });
  if (id !== videoId) return null;
  if (extra.length) {
    const w = findResults.want || want;
    findResults = Object.assign(LRCLIB.rank([...extra, ...findResults], { ...w, duration: want.duration }),
      { want: findResults.want, tried: findResults.tried, ai: findResults.ai });
  }
  if (lrcErr && !findResults.length) {
    status.textContent = `連不到 LRCLIB（${lrcErr.message}）。檢查網路後再按一次搜尋。`;
    $('#findTab').textContent = '找歌詞';
    return null;
  }
  renderFound();
  const used = findResults.want && (findResults.want.track !== want.track || findResults.want.artist !== want.artist)
    ? `（標題拆成 ${findResults.tried} 組關鍵字搜尋，採用「${findResults.want.track}${findResults.want.artist ? ' / ' + findResults.want.artist : ''}」）` : '';
  const ytmN = findResults.filter(r => r.src === 'ytm').length;
  const ytmNote = ytmN ? `（其中 ${ytmN} 筆來自 YouTube Music）` : '';
  status.textContent = aiNote + (lrcErr ? `LRCLIB 連不上（${lrcErr.message}），只列出 YouTube Music 的歌詞。` : '') + (findResults.length
    ? `找到 ${findResults.length} 筆${ytmNote}${used}，${want.duration ? '依跟影片時長的接近程度排序，' : ''}點一筆套用（綠色「同步」代表有時間軸）。`
    : '沒找到。試試只填歌名、改用日文原名，或到「設定 → 編輯／貼上歌詞」自己貼。');
  return findResults;
}

function mmss(sec) { sec = Math.round(sec || 0); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }

function renderFound(applied = -1) {
  const ol = $('#fResults'); ol.innerHTML = '';
  $('#findTab').textContent = findResults.length ? `找歌詞 (${findResults.length})` : '找歌詞';
  findResults.slice(0, 30).forEach((r, i) => {
    const li = document.createElement('li');
    if (i === applied) li.classList.add('applied');
    const name = document.createElement('b'); name.textContent = r.trackName || '?';
    const meta = document.createElement('span'); meta.className = 'meta';
    const diff = r.diff === null || r.diff === undefined ? '' : r.diff === 0 ? '（時長相同）' : `（差 ${r.diff} 秒）`;
    meta.textContent = `${r.artistName || ''} · ${mmss(r.duration)}${diff}${r.albumName ? ' · ' + r.albumName : ''}`;
    const tag = document.createElement('span');
    tag.className = 'tag' + (r.syncedLyrics ? ' sync' : '');
    tag.textContent = r.instrumental ? '純音樂' : r.syncedLyrics ? '同步' : r.plainLyrics ? '純文字' : '無歌詞';
    const lang = document.createElement('span');
    if (!r.instrumental && (r.syncedLyrics || r.plainLyrics)) {
      if (!r.ja) { lang.className = 'tag nonja'; lang.textContent = '非日文'; }
      else if (LyricClean.clean(LRC.parse(r.syncedLyrics || r.plainLyrics)).removed) { lang.className = 'tag'; lang.textContent = '日文＋翻譯'; lang.title = '套用時會拿掉翻譯，中文翻譯另外存起來'; }
      else { lang.className = 'tag'; lang.textContent = '日文'; }
    }
    const src = document.createElement('span');
    if (r.src === 'ytm') {
      src.className = 'tag ytm'; src.textContent = 'YouTube Music';
      src.title = [r.ytmType === 'ATV' ? '歌曲版' : r.ytmType === 'OMV' ? '官方 MV' : '', r.ytmSource].filter(Boolean).join('・');
    }
    const peek = document.createElement('div'); peek.className = 'peek';
    peek.textContent = (r.plainLyrics || '').split('\n').filter(Boolean).slice(0, 2).join('\n');
    li.append(name, meta, src, tag, lang, peek);
    li.onclick = () => { if (autoWant) autoWant.userPicked = true; applyFound(i, false); };
    ol.appendChild(li);
  });
}

function applyFound(i, auto) {
  const r = findResults[i]; if (!r) return;
  const text = r.syncedLyrics || r.plainLyrics;
  if (!text) return alert('這筆沒有歌詞內容（可能是純音樂）。');
  const SRC = r.src === 'ytm' ? 'YouTube Music' : 'LRCLIB';
  const c = cleanLyrics(LRC.parse(text), SRC + ' 歌詞');
  setOffset(0);
  appliedIdx = i;
  renderFound(i);
  setInfo({ track: r.trackName, artist: r.artistName, album: r.albumName || '', lyricDur: r.duration || 0,
    source: `${SRC}（${r.syncedLyrics ? '有時間軸' : '純文字'}）` });
  const who = `${r.trackName} / ${r.artistName}`;
  if (!r.syncedLyrics) {
    $('#fStatus').textContent = `已套用「${who}」，但這筆沒有時間軸，請用「打拍對時」加上時間。${cleanNote(c)}`;
    showTab('sync'); renderSync();
    return;
  }
  const aiNote = auto && findResults.ai && r.src !== 'ytm' ? (findResults.ai.used === 'title' ? '（AI 認歌名後只用歌名搜尋）' : '（AI 認歌名後用歌名＋歌手搜尋）') : '';
  $('#fStatus').textContent = `已${auto ? '自動' : ''}套用「${who}」（來源：${SRC}${r.ytmSource ? '・' + r.ytmSource : ''}）${aiNote}。${cleanNote(c)}太早／太晚用影片下方的「歌詞時間微調」；不對就點別筆。`;
  if (auto) $('#nowLine').textContent = `已自動找到歌詞：${who}（${SRC}）`;
  if (!auto) showTab('view');
}

$('#fSearch').onclick = () => (autoWant && (autoWant.userPicked = true), runFind({
  track: $('#fTrack').value.trim(), artist: $('#fArtist').value.trim(),
  duration: Math.round(videoDuration()) || 0,
}));
for (const el of ['#fTrack', '#fArtist']) $(el).onkeydown = (e) => { if (e.key === 'Enter') $('#fSearch').click(); };

// ---------- 打拍對時 ----------
function renderSync() {
  const src = syncing ? syncing.lines : lines;
  const ol = $('#syncList'); ol.innerHTML = '';
  src.forEach((l, i) => {
    const li = document.createElement('li');
    if (l.time !== null) li.classList.add('done');
    if (syncing && i === syncing.next) li.classList.add('next');
    li.innerHTML = `<span class="t">${l.time !== null ? LRC.fmt(l.time).slice(1, -1) : '--:--.--'}</span>`;
    li.appendChild(document.createTextNode(l.text));
    ol.appendChild(li);
  });
  const nx = ol.querySelector('.next'); if (nx) nx.scrollIntoView({ block: 'center' });
}
$('#syncStart').onclick = () => {
  if (!lines.length) return alert('請先貼上歌詞並按「套用歌詞」。');
  if (!videoId) return alert('請先載入影片。');
  syncing = { lines: lines.map(l => ({ time: null, text: l.text })), next: 0 };
  renderSync();
  seek(0);
  document.activeElement.blur();
};
$('#syncDone').onclick = () => {
  if (!syncing) return;
  const done = syncing.lines.filter(l => l.time !== null);
  const rest = syncing.lines.filter(l => l.time === null);
  if (rest.length && !confirm(`還有 ${rest.length} 行沒打點，這些行會被丟掉。確定完成？`)) return;
  syncing = null;
  setLines(done);
  renderSync();
  showTab('view');
};
document.addEventListener('keydown', (e) => {
  if (dictActive()) return dictKey(e);
  if (!syncing || !$('#sync').classList.contains('active')) return;
  if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === ' ' || e.key === 'ArrowDown') {
    e.preventDefault();
    if (syncing.next < syncing.lines.length) { syncing.lines[syncing.next++].time = Math.round(now() * 100) / 100; renderSync(); }
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    if (syncing.next > 0) { syncing.lines[--syncing.next].time = null; renderSync(); }
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault(); seek(now() - 3);
  }
});

// ---------- 歌曲清單（存在本機） ----------
function refreshLibrary() {
  const lib = store.get('library', {});
  const sel = $('#library');
  sel.innerHTML = '<option value="">— 已儲存的歌曲 —</option>';
  Object.entries(lib).sort((a, b) => String(a[1].title || '').localeCompare(String(b[1].title || ''))).forEach(([id, s]) => {
    const o = document.createElement('option'); o.value = id;
    o.textContent = shortName(s); o.title = s.title;
    sel.appendChild(o);
  });
  if (videoId && lib[videoId]) sel.value = videoId;
}
$('#saveBtn').onclick = () => {
  if (!videoId) return alert('請先載入影片。');
  const lib = store.get('library', {});
  let title = mode === 'page' && webview
    ? webview.getTitle().replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '')
    : (playerReady && player.getVideoData && player.getVideoData().title);
  title = title || videoId;
  lib[videoId] = { title, lrc: LRC.stringify(lines), offset,
    info: { track: info.track || '', artist: info.artist || '', album: info.album || '', lyricDur: info.lyricDur || 0 } };
  store.set('library', lib); refreshLibrary();
};
$('#deleteBtn').onclick = () => {
  const id = $('#library').value; if (!id) return;
  const lib = store.get('library', {}); delete lib[id]; store.set('library', lib); refreshLibrary();
};
// 清單裡顯示的名稱：有歌名就用「歌名 / 歌手」，太長只留前段
const NAME_MAX = 26;
function shortName(s) {
  const i = s.info || {};
  const name = i.track ? `${i.track}${i.artist ? ' / ' + i.artist : ''}` : String(s.title || '');
  return name.length > NAME_MAX ? name.slice(0, NAME_MAX) + '…' : name;
}
function openSaved(id) {
  const s = store.get('library', {})[id]; if (!s) return;
  loadVideo(id); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0); showTab('view');
  setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
  $('#library').value = id;
}
$('#library').onchange = (e) => openSaved(e.target.value);

refreshLibrary();
setLines([]);

// ---------- 聽寫 ----------
const DSTAT = { ok: '一次就對', retry: '重試後答對', shown: '看了答案' };

function dictActive() { return $('#dict').classList.contains('active'); }
// 可以聽寫的行（每點一個方塊都會用到，歌詞沒換就不重算）
let playCache = { src: null, list: [] };
function playable() {
  if (playCache.src !== lines) {
    playCache = { src: lines, list: lines.map((l, i) => i).filter(i => lines[i].time !== null && Dictation.split(lines[i].text).some(b => !b.fixed)) };
  }
  return playCache.list;
}
function dictStats() { return store.get('dict:' + (videoId || ''), {}); }
function saveStat(i, v) {
  if (!videoId) return;
  const s = dictStats();
  const key = lines[i].time.toFixed(2) + '|' + lines[i].text;
  if (!s[key] || v === 'ok' || (v === 'retry' && s[key] === 'shown')) s[key] = v;
  store.set('dict:' + videoId, s);
  if (typeof logDict === 'function') logDict(v, playable().length);
}

function dictOpen() {
  const list = playable();
  $('#dEmpty').style.display = list.length && videoId ? 'none' : '';
  if (!list.length || !videoId) { $('#dAnswer').innerHTML = $('#dPool').innerHTML = $('#dProgress').innerHTML = ''; return; }
  if (!dict || !list.includes(dict.idx)) {
    const cur = LRC.indexAt(lines, now() - offset);
    dictLoad(list.find(i => i >= cur) ?? list[0], false);
  } else dictRender();
}

function dictLoad(i, play = true) {
  const blocks = Dictation.split(lines[i].text, $('#dMode').value);
  const pool = Dictation.shuffle(blocks.filter(b => !b.fixed).map(b => b.text)).map(text => ({ text, used: false }));
  const n = blocks.filter(b => !b.fixed).length;
  dict = { idx: i, blocks, pool, answer: Array(n).fill(null), locked: Array(n).fill(false), tries: 0, done: false };
  $('#dResult').textContent = ''; $('#dResult').className = '';
  dictRender();
  if (play) playSeg();
}

function playSeg() {
  if (!dict) return;
  const i = dict.idx;
  const nextT = lines.slice(i + 1).find(l => l.time !== null && l.time > lines[i].time);
  segStart = Math.max(0, lines[i].time + offset - 0.2);
  segEnd = (nextT ? nextT.time : lines[i].time + 8) + offset;
  segAt = performance.now();
  setRate(wantRate());
  seek(segStart);
}
function dictTick() {
  if (segEnd === null || !dictActive()) return;
  if (performance.now() - segAt < 500) return;          // 剛跳轉時播放器回報的時間可能還是舊的
  const t = now();
  if (t >= segEnd || t < segStart - 1) { pause(); segEnd = null; }
}

function dictRender() {
  if (!dict) return;
  const list = playable();
  const pos = list.indexOf(dict.idx);
  $('#dLineNo').textContent = `第 ${pos + 1} / ${list.length} 行`;

  const s = dictStats();
  const prog = $('#dProgress'); prog.innerHTML = '';
  list.forEach((i, k) => {
    const d = document.createElement('span');
    const st = s[lines[i].time.toFixed(2) + '|' + lines[i].text];
    d.className = 'dot' + (st ? ' ' + st : '') + (i === dict.idx ? ' cur' : '');
    d.title = `第 ${k + 1} 行${st ? '：' + DSTAT[st] : ''}`;
    d.onclick = () => dictLoad(i);
    prog.appendChild(d);
  });

  const ans = $('#dAnswer'); ans.innerHTML = '';
  let k = 0;
  for (const b of dict.blocks) {
    if (b.fixed) { const s = document.createElement('span'); s.className = 'fixed'; s.textContent = b.text; ans.appendChild(s); continue; }
    const slot = k++;
    const el = document.createElement('button');
    const p = dict.answer[slot];
    el.className = 'slot' + (p === null ? ' empty' : '') + (dict.locked[slot] ? ' good' : '') + (dict.wrong && dict.wrong[slot] ? ' bad' : '');
    el.textContent = p === null ? '' : dict.pool[p].text;
    el.onclick = () => { if (p === null || dict.locked[slot] || dict.done) return; dict.pool[p].used = false; dict.answer[slot] = null; dict.wrong = null; dictRender(); };
    ans.appendChild(el);
  }

  const pl = $('#dPool'); pl.innerHTML = '';
  dict.pool.forEach((p, pi) => {
    const el = document.createElement('button');
    el.className = 'block' + (p.used ? ' used' : '');
    el.textContent = p.text;
    el.disabled = p.used || dict.done;
    el.onclick = () => dictPick(pi);
    pl.appendChild(el);
  });

  const vals = list.map(i => s[lines[i].time.toFixed(2) + '|' + lines[i].text]);
  const ok = vals.filter(v => v === 'ok').length, retry = vals.filter(v => v === 'retry').length, shown = vals.filter(v => v === 'shown').length;
  $('#dScore').textContent = `這首歌：一次就對 ${ok} 行、重試後答對 ${retry} 行、看答案 ${shown} 行，還沒練 ${list.length - ok - retry - shown} 行。`;
}

function dictPick(pi) {
  if (!dict || dict.done || dict.pool[pi].used) return;
  const slot = dict.answer.indexOf(null);
  if (slot < 0) return;
  dict.pool[pi].used = true; dict.answer[slot] = pi; dict.wrong = null;
  dictRender();
  if (!dict.answer.includes(null)) dictCheck();      // 填滿自動對答案
}
function dictBack() {
  if (!dict || dict.done) return;
  for (let s = dict.answer.length - 1; s >= 0; s--) {
    if (dict.answer[s] !== null && !dict.locked[s]) { dict.pool[dict.answer[s]].used = false; dict.answer[s] = null; dict.wrong = null; break; }
  }
  dictRender();
}
function dictCheck() {
  if (!dict || dict.done) return;
  if (dict.answer.includes(null)) { $('#dResult').textContent = '還有空格沒填。'; $('#dResult').className = 'warn'; return; }
  dict.tries++;
  if (typeof logTry === 'function') logTry();
  const res = Dictation.check(dict.blocks, dict.answer.map(p => dict.pool[p].text));
  if (res.every(Boolean)) {
    dict.done = true; dict.locked = res; dict.wrong = null;
    saveStat(dict.idx, dict.tries === 1 ? 'ok' : 'retry');
    $('#dResult').textContent = dict.tries === 1 ? '◎ 一次就答對！' : `○ 答對了（第 ${dict.tries} 次）`;
    $('#dResult').className = 'good';
    dictRender();
    if ($('#dAuto').checked) setTimeout(() => { if (dict && dict.done && dictActive()) dictMove(1); }, 1300);
    return;
  }
  // 對的鎖住變綠，錯的標紅，稍後自動退回下面
  dict.locked = res.map((r, i) => r || dict.locked[i]);
  dict.wrong = res.map(r => !r);
  $('#dResult').textContent = `× 有 ${res.filter(r => !r).length} 格不對，紅色的會退回去，再聽一次試試。`;
  $('#dResult').className = 'bad';
  dictRender();
  const idx = dict.idx;
  setTimeout(() => {
    if (!dict || dict.idx !== idx || dict.done) return;
    dict.answer.forEach((p, s) => { if (p !== null && !dict.locked[s]) { dict.pool[p].used = false; dict.answer[s] = null; } });
    dict.wrong = null; dictRender();
  }, 900);
}
function dictReveal() {
  if (!dict || dict.done) return;
  const slots = dict.blocks.filter(b => !b.fixed);
  dict.pool.forEach(p => { p.used = false; });
  dict.answer = slots.map(b => { const pi = dict.pool.findIndex(p => !p.used && p.text === b.text); dict.pool[pi].used = true; return pi; });
  dict.locked = slots.map(() => true); dict.wrong = null; dict.done = true;
  saveStat(dict.idx, 'shown');
  $('#dResult').textContent = `答案：${lines[dict.idx].text}`; $('#dResult').className = 'warn';
  dictRender();
}
function dictMove(step) {
  if (!dict) return;
  const list = playable(); const pos = list.indexOf(dict.idx) + step;
  if (pos >= list.length) { $('#dResult').textContent = '🎉 整首練完了！可以點上面的小點重練某一行。'; $('#dResult').className = 'good'; segEnd = null; return; }
  if (pos >= 0) dictLoad(list[pos]);
}
function dictKey(e) {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  const k = e.key;
  if (k === 'r' || k === 'R' || k === ' ') { e.preventDefault(); playSeg(); }
  else if (k === 'Enter') { e.preventDefault(); dictCheck(); }
  else if (k === 'Backspace') { e.preventDefault(); dictBack(); }
  else if (k === 'ArrowRight') { e.preventDefault(); dictMove(1); }
  else if (k === 'ArrowLeft') { e.preventDefault(); dictMove(-1); }
}
$('#dReplay').onclick = () => playSeg();
$('#dCheck').onclick = () => dictCheck();
$('#dReveal').onclick = () => dictReveal();
$('#dPrev').onclick = () => dictMove(-1);
$('#dNext').onclick = () => dictMove(1);
$('#dSlow').onclick = () => { slow = !slow; $('#dSlow').classList.toggle('on', slow); setRate(wantRate()); };
$('#dMode').onchange = () => { if (dict) dictLoad(dict.idx, false); };
// 按鈕被點過後會拿走焦點，空白鍵會變成「再按一次那個按鈕」，所以點完就放掉焦點
$('#dict').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') e.target.blur(); });
