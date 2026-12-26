import * as LRC from '../core/lrc.ts';
import * as Lyricsfile from '../core/lyricsfile.ts';
import * as LRCLIB from '../core/lrclib.ts';
import * as Furigana from '../core/furigana.ts';
import * as LyricClean from '../core/lyricclean.ts';
import * as ZhTw from '../core/zhtw.ts';
import * as CCAlign from '../core/ccalign.ts';
import * as Dictation from '../core/dictation.ts';
import * as Romaji from '../core/romaji.ts';
export const $ = (s) => document.querySelector(s);

export function showToast(msg, ms = 3500) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(showToast.timer); showToast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- 資料儲存 ----------
// 學習資料存在主程式的檔案裡（/data/*），不再用 localStorage（有 5～10 MB 上限、而且綁連接埠）。
// 開程式時一次讀進記憶體，之後 get 是同步的；set 先改記憶體，馬上送去主程式寫檔（同一輪的多次 set 合併成一次）。
// 每首歌一份的翻譯和聽寫成績（later：主程式說的 key 開頭）可能有幾千筆，畫面出來之後才在背景讀；
// 還沒讀到就要用的話，當場同步讀進來，所以對其他程式來說跟一次全部讀好是一樣的。
// 第一次開新版：把舊的 localStorage 全部搬過去（localStorage 原封不動留著當備份）。
export const API_HEADERS_APP = { 'X-App': 'lyrics-player' };
export const DATA = new Map();
export let dataOk = false;
// 讀不到資料（主程式有回應但出錯）：不要默默改用 localStorage（那次的修改下次開程式會看不到），
// 改成「唯讀」並在畫面上提示重新開啟。只有主程式根本沒有 /data（例如用很舊的方式開）才退回 localStorage。
export let dataBroken = '';
let videoLoadedAt = 0;   // 影片載入的時間（lyricsPending 用）
let migrateRetry = null;   // 搬移舊資料時沒寫成功的 key：等下面的存檔機制準備好再重送
let dataRepaired = [];     // 內容壞掉、主程式已經用自動備份補回來的資料 [{ name, from }]
let canEdit = false;       // 主程式收得下「只改一小段」（/data/set 的 edit）
let laterKeys = null;      // 還沒讀的那些 key 的開頭；null＝全部都讀好了
// 同步讀一次，失敗再試兩次
function syncGet(url) {
  let x = null, lastErr = null;
  for (let i = 0; i < 3 && !(x && x.status === 200); i++) {
    try {
      x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.setRequestHeader('X-App', 'lyrics-player');
      x.setRequestHeader('X-Part', 'first');
      x.send();
    } catch (err) { lastErr = err; x = null; }
  }
  if (!x) throw lastErr || new Error('沒有回應');
  return x;
}
// 有資料檔讀不到（例如被防毒軟體鎖住）：不能當成「沒有這筆」，不然之後存檔會把檔案裡的資料蓋掉
const checkBroken = (j) => { if (Array.isArray(j.broken) && j.broken.length) throw new Error(`有 ${j.broken.length} 個資料檔讀不到（${j.broken.slice(0, 3).join('、')}）`); };
function readFailed(err) {
  console.error('[store]', err);
  dataBroken = (err && err.message) || String(err);
}
// 還沒讀到就要用：同步讀進來。先只讀那一首的（剛開程式就點歌），要很多首就全部讀
const laterGot = new Set();   // 已經單獨讀過的歌
function takeLater(j) {
  if (!laterKeys) return;   // 已經用同步的方式讀過了
  const was = laterKeys;
  laterKeys = null;
  for (const [k, v] of Object.entries(j.data || {})) if (!laterGot.has(songOf(k, was))) DATA.set(k, v);   // 單獨讀過的可能已經改過了
  checkBroken(j);
}
const songOf = (k, list) => { const p = list.find(x => k.startsWith(x)); return p ? k.slice(p.length) : null; };
function laterNow(key) {
  const id = key == null ? null : songOf(String(key), laterKeys);
  if (key != null && (id === null || laterGot.has(id))) return;
  try {
    const one = id && laterGot.size < 8, x = syncGet('/data/later' + (one ? '?id=' + encodeURIComponent(id) : ''));
    if (x.status !== 200) throw new Error('HTTP ' + x.status);
    const j = JSON.parse(x.responseText);
    if (!one) return takeLater(j);
    laterGot.add(id);
    for (const [k, v] of Object.entries(j.data)) DATA.set(k, v);
    checkBroken(j);
  } catch (err) { laterKeys = null; readFailed(err); setTimeout(showBroken); }
}
async function laterSoon() {
  if (!laterKeys) return;
  try {
    const r = await fetch('/data/later', { headers: API_HEADERS_APP });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    takeLater(await r.json());
    App.emit('dataReady');
  } catch (err) {
    if (laterKeys) laterNow();   // 沒讀到：再用同步的方式試，還是不行就改成唯讀並提示
    else { readFailed(err); showBroken(); }
  }
}
(() => {
  try {
    const x = syncGet('/data/all');   // 同步：後面所有程式一開始就要讀設定
    if (x.status === 404) { console.warn('[store] 主程式沒有 /data，改用 localStorage'); return; }
    if (x.status !== 200) throw new Error('HTTP ' + x.status);
    const j = JSON.parse(x.responseText);
    for (const [k, v] of Object.entries(j.data || {})) DATA.set(k, v);
    dataOk = true;
    canEdit = !!j.edit;
    if (Array.isArray(j.repaired)) dataRepaired = j.repaired;
    if (Array.isArray(j.later)) laterKeys = j.later;
    checkBroken(j);
    if (!j.migrated) {
      const set = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !DATA.has(k)) { const v = localStorage.getItem(k); DATA.set(k, v); set[k] = v; }
      }
      const y = new XMLHttpRequest();
      y.open('POST', '/data/set', false);
      y.setRequestHeader('X-App', 'lyrics-player');
      y.setRequestHeader('Content-Type', 'application/json');
      y.send(JSON.stringify({ set, migrated: true }));
      if (y.status !== 200) throw new Error('搬移舊資料失敗 HTTP ' + y.status);
      let r = null;
      try { r = JSON.parse(y.responseText); } catch { /* 舊版主程式沒有回 JSON */ }
      // 有些沒寫進檔案：主程式不會標記「已搬移」，下次開啟會再搬一次；這次先放進待寫清單重送
      if (r && (r.ok === false || (Array.isArray(r.failed) && r.failed.length))) {
        migrateRetry = {};
        for (const k of (r.failed || Object.keys(set))) if (k in set) migrateRetry[k] = set[k];
      }
    }
  } catch (err) {
    readFailed(err);
    dataOk = true;   // 用記憶體裡的資料繼續（可能是空的），但不寫檔，避免蓋掉檔案裡的資料
  }
})();
// 只改了一小段的（store.put）：只送那一段給主程式，不用整份歌曲清單（好幾 MB）重送。key → { at, was, now }
const edits = new Map();
export let pendingSet = {}, pendingDel = new Set(), flushTimer = 0, saveFailShown = false, frozen = false;
let inflight = null, retryDelay = 3000, lastFlushOk = true, paused = false;
const schedule = (ms) => { if (!flushTimer) flushTimer = setTimeout(flushData, ms); };
if (migrateRetry) { Object.assign(pendingSet, migrateRetry); migrateRetry = null; setTimeout(() => schedule(0)); }
// 把待寫的資料送去主程式寫檔。回傳 Promise<true|false>：這一批有沒有全部寫成功。
// 寫失敗的 key 放回待寫清單（只重送失敗的那幾個），隔一段時間再試（3 秒起、最長 1 分鐘）。
export function flushData() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; }
  if (dataBroken) return Promise.resolve(false);
  if (frozen) return Promise.resolve(true);
  if (paused) return Promise.resolve(false);   // 主程式正在還原備份：先留在待寫清單，還原完再說
  if (inflight) return inflight.then(() => flushData());   // 上一批還在寫：寫完再送這一批
  const set = pendingSet, del = [...pendingDel], part = new Map(edits);
  pendingSet = {}; pendingDel = new Set(); edits.clear();
  if (!Object.keys(set).length && !del.length) return Promise.resolve(lastFlushOk);
  let stale = false;   // 有一小段對不起來：馬上改送整份
  const body = JSON.stringify({ set: Object.fromEntries(Object.entries(set).filter(([k]) => !part.has(k))), del, edit: Object.fromEntries(part) });
  // keepalive（關視窗時也送得出去）最多 64 KiB，算的是 UTF-8 位元組：日文、中文一個字 3 位元組，
  // 用字數判斷會讓 2 萬多字的歌曲清單永遠送不出去（Failed to fetch）
  const keepalive = body.length < 60000 && new TextEncoder().encode(body).length < 60000;
  const requeue = (keys) => {
    for (const k of keys) {
      if (k in pendingSet || pendingDel.has(k)) continue;   // 之後又改過了：用新的
      if (k in set) pendingSet[k] = set[k]; else if (del.includes(k)) pendingDel.add(k);
    }
  };
  inflight = fetch('/data/set', {
    method: 'POST', headers: { ...API_HEADERS_APP, 'Content-Type': 'application/json' },
    body, keepalive,
  }).then(async (r) => {
    let j = null;
    try { j = await r.json(); } catch { /* 不是 JSON */ }
    if (r.status === 409 && j && j.restoring) { const e = new Error('restoring'); e.quiet = true; throw e; }   // 主程式正在還原：等一下再送
    if (!r.ok && !(j && Array.isArray(j.failed))) throw new Error((j && j.error) || 'HTTP ' + r.status);
    if (j && Array.isArray(j.bad) && j.bad.length) console.warn('[store] 不會儲存的資料：', j.bad);
    const failed = j && Array.isArray(j.failed) ? j.failed.filter(k => k !== '.migrated') : [];
    if (failed.length) {
      requeue(failed);
      const why = j.errors && j.errors[failed[0]] ? `（${j.errors[failed[0]]}）` : '';
      const e = new Error(`${failed.length} 項沒寫進檔案${why}`);
      e.partial = true;   // 已經只把失敗的放回去了
      stale = failed.every(k => part.has(k) && j.errors && j.errors[k] === 'STALE');
      throw e;
    }
    return true;
  }).catch((err) => {
    if (!(err && err.partial)) requeue([...Object.keys(set), ...del]);
    if (stale) return false;
    if (err && err.quiet) { schedule(1000); return false; }
    schedule(retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
    if (!saveFailShown) { saveFailShown = true; showToast('資料存檔失敗，稍後會再試：' + err.message); }
    return false;
  }).then((ok) => {
    inflight = null;
    if (stale) return flushData();
    lastFlushOk = ok;
    if (ok) {
      retryDelay = 3000;
      if (saveFailShown) { saveFailShown = false; showToast('資料已經存好了。'); }
    }
    return ok;
  });
  return inflight;
}
// 解析過的值的快取：只給「讀了不會改」的地方用（store.peek）。原始字串變了就重新解析。
const parsedCache = new Map();
export const store = {
  get(k, d) {
    try {
      const raw = store.raw(k);
      return raw == null ? d : (JSON.parse(raw) ?? d);
    } catch { return d; }
  },
  // 跟 get 一樣，但回傳共用的物件（不要改它！要改請用 get 拿一份新的再 set）
  peek(k, d) {
    const raw = store.raw(k);
    if (raw == null) { parsedCache.delete(k); return d; }
    const c = parsedCache.get(k);
    if (c && c.raw === raw) return c.val ?? d;
    let val;
    try { val = JSON.parse(raw); } catch { return d; }
    parsedCache.set(k, { raw, val });
    return val ?? d;
  },
  set(k, v) { return store.write(k, JSON.stringify(v)); },
  // 只改其中一筆（歌曲清單、單字本：{ 鍵: 值 }，幾百幾千筆）：結果跟 get → 改 → set 一樣，
  // 但不用整份解析再整份轉成文字，直接在存檔的文字裡換掉那一段。v 存進去之後不要再改它
  put(k, id, v) {
    const all = store.peek(k, {}), raw = store.raw(k), next = { ...all, [id]: v };
    let out, cut = null;
    if (raw && raw.length > 2 && raw[0] === '{' && raw.endsWith('}') && !Array.isArray(all)) {
      const key = JSON.stringify(id) + ':', piece = key + JSON.stringify(v);
      if (!Object.hasOwn(all, id)) cut = { at: raw.length - 1, was: '', now: ',' + piece };
      else {
        const was = key + JSON.stringify(all[id]), at = raw.indexOf(was);
        // 只有一個地方對得上，而且真的是最外層的一筆，才直接換
        if ((at === 1 || raw[at - 1] === ',') && raw.indexOf(was, at + 1) < 0) cut = { at, was, now: piece };
      }
    }
    out = cut ? raw.slice(0, cut.at) + cut.now + raw.slice(cut.at + cut.was.length) : JSON.stringify(next);
    // 主程式手上的跟 raw 一樣（沒有還沒送、正在送的）才能只送改的那一段；對不起來時主程式會要整份
    const part = canEdit && cut && raw !== out && !(k in pendingSet) && !pendingDel.has(k) && !inflight ? { len: raw.length, ...cut } : null;
    const ok = store.write(k, out);
    if (ok && part && pendingSet[k] === out) edits.set(k, part);
    if (ok && dataOk && DATA.get(k) === out) parsedCache.set(k, { raw: out, val: next });
    return ok;
  },
  write(k, raw) {
    if (!dataOk) {
      try { localStorage.setItem(k, raw); return true; } catch {
        showToast('儲存空間已滿，部分資料沒存到。請先「備份到檔案」，再刪除舊歌曲。');
        return false;
      }
    }
    if (raw === undefined) return store.remove(k);
    if (frozen) return true;
    if (laterKeys) laterNow(k);
    if (DATA.get(k) === raw && !pendingDel.has(k)) return true;   // 沒變：不用再寫一次檔
    DATA.set(k, raw);
    if (dataBroken) return false;
    pendingDel.delete(k); pendingSet[k] = raw; edits.delete(k);
    schedule(0);
    return true;
  },
  remove(k) {
    if (!dataOk) { try { localStorage.removeItem(k); } catch {} return true; }
    if (frozen) return true;
    if (laterKeys) laterNow(k);
    if (!DATA.has(k) && !(k in pendingSet)) return true;
    DATA.delete(k);
    if (dataBroken) return false;
    delete pendingSet[k]; pendingDel.add(k); edits.delete(k);
    schedule(0);
    return true;
  },
  keys() {
    if (laterKeys) laterNow();
    if (dataOk) return [...DATA.keys()];
    const out = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out.push(k); }
    return out;
  },
  raw(k) {
    if (!dataOk) return localStorage.getItem(k);
    if (laterKeys) laterNow(k);
    return DATA.has(k) ? DATA.get(k) : null;
  },
  // 回傳 Promise<true|false>：待寫的資料是不是全部寫進檔案了
  flush: () => flushData(),
  pending: () => Object.keys(pendingSet).length + pendingDel.size + (inflight ? 1 : 0),
  // 主程式已經整個換掉資料（從自動備份還原）：畫面重新整理前不要再寫任何東西回去
  freeze() { frozen = true; paused = false; pendingSet = {}; pendingDel = new Set(); edits.clear(); if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; } },
  // 還原自動備份前：暫停送出（待寫的資料留著），並等正在送的那一批寫完。還原成功改用 freeze，失敗用 resume
  async pause() { paused = true; if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; } if (inflight) await inflight.catch(() => {}); },
  resume() { paused = false; if (Object.keys(pendingSet).length || pendingDel.size) schedule(0); },
};
// pagehide 在所有 beforeunload（例如 study.js 存學習紀錄）之後才觸發：最後再送一次
window.addEventListener('pagehide', () => { if (Object.keys(pendingSet).length || pendingDel.size) flushData(); });

// ---------- 外觀（設定 → 外觀：跟著系統／淺色／深色） ----------
// 深色的顏色在 dark.css，這裡只改它什麼時候生效；主程式收到 'theme' 存檔時會一起換視窗標題列（main.js applyTheme）。
const THEME_MEDIA = { system: '(prefers-color-scheme: dark)', light: 'not all', dark: 'all' };
export function setTheme(v, save = true) {
  if (!(v in THEME_MEDIA)) v = 'system';
  const link = $('#darkCss');
  if (link && link.media !== THEME_MEDIA[v]) link.media = THEME_MEDIA[v];
  if (v === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
  const sel = $('#theme');
  if (sel) sel.value = v;
  if (save) store.set('theme', v);
}
setTheme(store.get('theme', 'system'), false);
$('#theme').onchange = (e) => setTheme(e.target.value);

// ---------- 版面（設定 → 外觀 → 版面：classic 原版／b 劇院／k 深夜卡拉 OK） ----------
//  - 劇院：<html data-layout="b">，樣式在 layouts.css，主選單、播放列在 layout.js
//  - 深夜卡拉 OK：<html data-ui="v2">，樣式在 redesign.css、redesign-dark.css，左邊選單在 ui-v2.js
//  - 原版兩個屬性都沒有。手機網頁版固定用自己的版面
export let layout = 'classic';
export function setLayout(v, save = true) {
  if (save) store.set('layout', v);
  const root = document.documentElement;
  if (!['b', 'k'].includes(v) || root.classList.contains('m')) v = 'classic';   // 刪掉的版面也回到原版
  layout = v;
  if (v === 'b') root.dataset.layout = v; else delete root.dataset.layout;
  if (v === 'k') root.dataset.ui = 'v2'; else delete root.dataset.ui;
  $('#layout').value = v;
  if (save) { setSubPos(store.get(subPosKey(), 'below'), false); applySubFx(); App.emit('layoutChange', v); }
}
setLayout(store.get('layout', 'classic'), false);
$('#layout').onchange = (e) => setLayout(e.target.value);

// 程式內的對話框（取代會卡住整個畫面的 alert／confirm）：
// askDialog('訊息', ['確定', '取消']) → Promise<按了第幾個按鈕>（按 Esc 或點外面 = 最後一個）
let askSeq = 0;
const dialogStack = [];   // 同時開了好幾個對話框：只有最上面那個接鍵盤
// ---------- 圖示：index.html 最上面的 <symbol>，24×24 細線，顏色跟著文字 ----------
export const icoHtml = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// 換掉按鈕（或一行狀態文字）的內容：圖示＋文字；text 空的就只有圖示
export function setIcon(el, name, text = '') {
  el.innerHTML = icoHtml(name);
  if (text) { const s = document.createElement('span'); s.className = 'lb'; s.textContent = text; el.append(s); }
}
export function askDialog(msg, buttons = ['確定']) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const wrap = document.createElement('div'); wrap.className = 'askWrap';
    const box = document.createElement('div'); box.className = 'askBox';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    const p = document.createElement('p'); p.className = 'askMsg'; p.textContent = msg;
    p.id = 'askMsg' + (++askSeq); box.setAttribute('aria-describedby', p.id);   // 螢幕報讀軟體打開時會唸出訊息，不只唸按鈕
    const row = document.createElement('div'); row.className = 'askBtns';
    const done = (i) => {
      wrap.remove(); document.removeEventListener('keydown', onKey, true);
      const at = dialogStack.indexOf(onKey); if (at >= 0) dialogStack.splice(at, 1);
      if (prev && prev.focus) try { prev.focus(); } catch {}
      resolve(i);
    };
    buttons.forEach((t, i) => {
      const b = document.createElement('button'); b.textContent = t;
      if (i === 0) b.className = 'primary';
      b.onclick = () => done(i);
      row.appendChild(b);
    });
    const onKey = (e) => {
      if (dialogStack[dialogStack.length - 1] !== onKey) return;   // 不是最上面的對話框：交給上面那個
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(buttons.length - 1); }
      else if (e.key === 'Tab') {   // 焦點留在對話框的按鈕裡，不要跑到後面的畫面（會按到被蓋住的按鈕）
        e.preventDefault(); e.stopImmediatePropagation();
        const bs = [...row.children], at = bs.indexOf(document.activeElement);
        bs[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
      }
      else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopImmediatePropagation(); done(0); }
      else e.stopImmediatePropagation();
    };
    dialogStack.push(onKey);
    document.addEventListener('keydown', onKey, true);
    wrap.onclick = (e) => { if (e.target === wrap) done(buttons.length - 1); };
    box.append(p, row); wrap.appendChild(box); document.body.appendChild(wrap);
    row.firstChild.focus();
  });
}
export const notify = (msg) => askDialog(msg, ['知道了']);
export const confirmAsk = async (msg, ok = '確定') => (await askDialog(msg, [ok, '取消'])) === 0;

// 跨模組事件匯流排與明確掛鉤（取代全域覆寫與輪詢 setInterval）
export const listeners = new Map();
export const App = window.App = {
  on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
  },
  off(ev, fn) {
    const arr = listeners.get(ev);
    if (arr) { const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1); }
  },
  emit(ev, payload) {
    for (const fn of [...(listeners.get(ev) || [])]) {
      try { fn(payload); } catch (err) {
        // 不要默默吞掉：上次 study.js／extra.js 斷線就是因為看不到錯誤
        console.error(`[App.emit ${ev}]`, err);
        if (!App._errShown) { App._errShown = true; try { showNotice(`程式錯誤（${ev}）：${err && err.message || err}`); } catch {} }
      }
    }
  },
  toast: showToast,
  ask: askDialog,
  onSongEnd: null,
  jlptChars: null,
  famChars: null,
  romajiOf: null,
  logDict: null,
  logTry: null,
  onDictOpen: null,
  setPlayStop: null,
  openGrammar: null,
  isPlaying: null,
  wordClick: false,   // 版面「劇院」：每一行的字都可以點來查字典（點時間才跳到那一行）
  dictDock: false,    // 字典固定在畫面上（不是浮出的小視窗）：點別的地方不用關掉
};

// 輸入法選字中按的鍵（Enter 選字、方向鍵、Esc 取消）不是快捷鍵，也不要當成送出：最早攔下來，所有輸入框一次處理
window.addEventListener('keydown', (e) => { if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation(); }, true);

// 快捷鍵都先問這個：按鍵要不要留給焦點所在的元件。打字、拉滑桿的欄位都要；按鈕、選單、勾選框只有用 Tab 移過去的才要
// （用滑鼠點過之後焦點也會留在上面，但那時按空白鍵、R、方向鍵是快捷鍵，不是再按一次那個按鈕、換掉選好的項目）
let tabbed = false;
window.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbed = true; }, true);
window.addEventListener('pointerdown', () => { tabbed = false; }, true);
window.addEventListener('change', (e) => { if (!tabbed && e.target.tagName === 'SELECT') e.target.blur(); });   // 不然接著按字母鍵會跳到別的項目（換成別首歌）
export function keyTaken(e) {
  const at = e.target.closest ? e.target : document.body;
  if (at.closest('textarea, input:not([type=checkbox]):not([type=radio])') || at.isContentEditable) return true;
  return tabbed && !!at.closest(e.key === ' ' || e.key === 'Enter' ? 'select, input, button, a, summary' : 'select, input');
}

// 程式出錯時顯示在影片下方，方便回報問題。只顯示自己的程式：YouTube 播放器的錯誤沒有內容（只有「Script error.」），也不影響使用
window.addEventListener('error', (e) => {
  if (!e.lineno || !String(e.filename).startsWith(location.origin)) { console.warn('[外部程式]', e.message, e.filename); return; }
  try { showNotice(`程式錯誤：${e.message}（${e.filename.split('/').pop()}:${e.lineno}）`); } catch {}
});
window.addEventListener('unhandledrejection', (e) => { try { showNotice(`程式錯誤：${e.reason && e.reason.message || e.reason}`); } catch {} });
// 讀不到學習資料：畫面最上面一直顯示（不會被換影片的提示蓋掉）
function showBroken() {
  if (!dataBroken || $('#dataWarn')) return;
  const w = document.createElement('div'); w.id = 'dataWarn'; w.setAttribute('role', 'alert');
  setIcon(w, 'warn', `讀不到學習資料（${dataBroken}）。為了保護原本的資料，這次的修改都不會儲存。請重開程式；還是不行就到「設定 → 匯出與備份」從自動備份還原。`);
  document.body.prepend(w);
}
showBroken();
// 畫面和振假名字典都準備好之後，再讀剩下的資料
if (laterKeys) { App.on('tokenizerReady', () => requestIdleCallback(laterSoon, { timeout: 1000 })); setTimeout(laterSoon, 3000); }
if (dataRepaired.length) {
  const say = dataRepaired.map(x => (x.from ? `「${x.name}」的資料檔壞了，已經改用 ${x.from} 的自動備份，之後新增的可能不見了。`
    : `「${x.name}」的資料檔壞了，也沒有可以用的自動備份，只能從空的開始。有備份檔的話，可以到「設定 → 匯出與備份」還原。`));
  setTimeout(() => askDialog(`${say.join('\n\n')}\n\n壞掉的檔案還留在資料夾裡（檔名最後是 .corrupt）。`, ['知道了']), 500);
}

export let player = null, playerReady = false, pendingId = null;
export let videoId = null;
export let lines = [];          // [{time, text}]
export let offset = 0;          // 秒；正數 = 歌詞延後顯示
export let currentIdx = -2;
export let syncing = null;      // { lines, next }
export let dict = null;        // { idx, blocks, pool:[{text,used}], answer:[poolIndex|null], locked:[bool], tries }
export let segEnd = null, segStart = 0, segAt = 0, segStarted = false;
let dictTimer = 0;   // 聽寫答對後自動跳下一行的計時器
// 這首有沒有使用者自己改過、還沒存進歌曲清單的歌詞／時間（自動找到的歌詞不算，下次會再自動找）
export let songDirty = false;
export function markDirty() { if (videoId && lines.length) songDirty = true; if (autoWant) autoWant.userPicked = true; }
App.markDirty = markDirty;
export let slow = false;
export let speed = store.get('speed', 1);
export let singMode = store.get('sing', 'off');
// 別的檔案要改這兩個設定時走這裡（不要直接指定 app.js 的變數）
App.setSpeed = (v) => { speed = v; };
App.setSingMode = (v) => { singMode = v; };
export function wantRate() { return slow && $('#dict').classList.contains('active') ? 0.75 : speed; }

// ---------- YouTube ----------
export const CAN_PAGE = /Electron\//.test(navigator.userAgent);
export const EMBED_BLOCKED = [101, 150, 152, 153];
export let mode = 'embed';
export let webview = null;
export let pageState = { t: 0, paused: true, rate: 1, at: 0 };
export let bareIdTried = false;

let ytLate = false;   // YouTube 很慢或連不到，畫面上正在說明
const YT_LATE = '連不到 YouTube 播放器，請檢查網路。連上後會自動載入。';
window.onYouTubeIframeAPIReady = () => {
  if (player) return;
  player = new YT.Player('player', {
    width: '100%', height: '100%',
    playerVars: { rel: 0, playsinline: 1, modestbranding: 1, cc_load_policy: 0, fs: 0 },
    events: {
      onReady: () => {
        playerReady = true;
        if (ytLate) { ytLate = false; showNotice(''); }
        if (pendingId) { const pid = pendingId; pendingId = null; loadVideo(pid); }
      },
      onStateChange: (e) => {
        if (mode !== 'embed') return;
        scheduleTick();
        // 連續換歌時，上一部影片的狀態可能晚一步才到：不要當成這部的（autoFindFromEmbed 會等這部的資料好了再找歌詞）
        if (!embedData()) return autoFindFromEmbed();
        App.emit('playerState', e.data);
        if (e.data === 5 || e.data === 1) {
          autoFindFromEmbed();
          refineByDuration();
        }
        if (e.data === 0 && videoId) {
          if (songEnded()) return;
          player.cueVideoById(videoId);
        }
      },
      onError: (e) => {
        if (mode !== 'embed' || !videoId) return;
        if (EMBED_BLOCKED.includes(e.data) && CAN_PAGE) return usePageMode(videoId);
        songError(`錯誤 ${e.data}`);   // 正在播歌單：等一下自動跳下一首
        // 網頁版沒辦法改用 YouTube 網頁播放
        if (EMBED_BLOCKED.includes(e.data)) return showNotice(`這部影片不允許在別的網站播放（錯誤 ${e.data}）。請換同一首歌的其他版本（例如搜尋「歌名 歌手 Topic」），或用電腦版。`);
        if (bareIdTried && (e.data === 2 || e.data === 100)) {
          showNotice(`找不到影片（錯誤 ${e.data}）。輸入的是歌名的話，請改用搜尋。`);
          return;
        }
        showNotice(`影片無法播放（錯誤 ${e.data}）。`);
      },
    },
  });
};

// 播放器的程式從 YouTube 下載（iframe_api，它再去下載第二個檔案）。跟其他程式分開載入：YouTube 很慢或連不到時，其他功能照樣能用。
// 20 秒還沒好就重新下載，連上網路後不用重開程式
(function loadYT() {
  if (typeof YT !== 'undefined') { if (YT.loaded) return; YT.loading = 0; }   // 第二個檔案沒下載到：讓它重來
  const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(s);
  setTimeout(loadYT, 20000);
})();
setTimeout(() => { if (!player) { ytLate = true; showNotice(YT_LATE); } }, 8000);

// 一首播完。回傳 true＝已經從頭再播，或歌單已經換下一首
function songEnded() {
  const inSeg = segEnd !== null && dictActive();   // 聽寫最後一行：片段播到影片結尾，不是把歌聽完
  segEnd = null;
  // 打拍對時中、聽寫片段播完：不要換下一首，不然打好的點會不見
  if (syncing || inSeg) return false;
  if (typeof App.loopSong === 'function' && App.loopSong()) return true;   // 單首重播（study.js）
  return typeof App.onSongEnd === 'function' && App.onSongEnd();
}

// 這部影片不能播（已刪除、不公開、地區限制…）：正在連續播放歌單的話，1.5 秒後跳下一首（extra.js 的 App.onSongError）
let songErrTimer = 0;
function songError(why) {
  const id = videoId;
  clearTimeout(songErrTimer);
  songErrTimer = setTimeout(() => {
    if (id !== videoId || syncing || typeof App.onSongError !== 'function') return;
    // 錯誤可能是上一部影片晚到的：這部其實已經在播（1）或緩衝（3）就不要跳
    if (mode === 'embed' && playerReady && player.getPlayerState && [1, 3].includes(player.getPlayerState())) return;
    App.onSongError(id, why);
  }, 1500);
}

export function showNotice(msg) { const n = $('#playerNotice'); n.textContent = msg || ''; n.hidden = !msg; }

export function loadVideo(id, { fromBareId = false } = {}) {
  bareIdTried = fromBareId;
  const changed = videoId !== id;
  if (info.id !== id) { info = { id }; renderInfo(); }
  videoId = id;
  if (changed) {
    findResults = []; appliedIdx = -1; autoFoundFor = null; autoWant = null;
    videoLoadedAt = Date.now();
    segEnd = null; segStarted = false; aim = null;
    setOffset(0);   // 換歌：上一首的時間微調不要帶過來（openSaved／applyFound 之後會再設定）
    renderFound();
    $('#fStatus').textContent = '';
    App.emit('videoChange', id);
    // 新的歌等一下一定要找歌詞（autoFindRun）：不用等 YouTube 播放器準備好，現在就先問歌名歌手和字幕
    if (!fromBareId && !store.peek('library', {})[id]) { ytmInfo(id); ccInfo(id); }
  }
  $('#url').value = `https://www.youtube.com/watch?v=${id}`;
  // 播放清單裡的歌：網址框換成了這首的網址，點回搜尋框還能叫出清單選下一首
  if (sPlaylist && sPlaylist.items.some(v => v.id === id)) sLastQ = $('#url').value;
  $('#playerHint').style.display = 'none';
  renderEmpty();
  useEmbedMode();
  if (!playerReady) { pendingId = id; if (ytLate) showNotice(YT_LATE); return; }
  player.cueVideoById(id);
  scheduleTick();
}

export function useEmbedMode() {
  mode = 'embed';
  showNotice('');
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'visible';
  if (webview) { webview.remove(); webview = null; }
}

export const PAGE_CSS = `
html, body { overflow: hidden !important; background: #000 !important; }
#masthead-container, #secondary, #below, #related, #comments, tp-yt-app-drawer, ytd-mini-guide-renderer { display: none !important; }
#movie_player { position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483647 !important; background: #000 !important; }
#movie_player .html5-video-container, #movie_player video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; }
#movie_player video { object-fit: contain !important; }
.ytp-fullscreen-button, .ytp-size-button { display: none !important; }`;

export function usePageMode(id) {
  mode = 'page';
  if (playerReady) player.stopVideo();
  const iframe = document.getElementById('player'); if (iframe) iframe.style.visibility = 'hidden';
  if (webview) webview.remove();
  const wv = webview = document.createElement('webview');   // 下面延後執行的動作只管這一個，換歌後不要動到新的網頁
  webview.id = 'pageView';
  webview.setAttribute('partition', 'persist:youtube');
  webview.setAttribute('useragent', navigator.userAgent.replace(/ Electron\/\S+/, '').replace(/ (jp-lyrics-player|kikiuta|Kikiuta[^/]*)\/\S+/, ''));
  webview.src = `https://www.youtube.com/watch?v=${id}`;
  webview.addEventListener('page-title-updated', () => setTimeout(() => { if (webview === wv) autoFindFromPage(); }, 1500));
  webview.addEventListener('dom-ready', () => {
    webview.insertCSS(PAGE_CSS);
    for (const ms of [300, 1000, 2500]) setTimeout(() => webview === wv && wv.executeJavaScript('window.dispatchEvent(new Event("resize"))').catch(() => {}), ms);
    for (const ms of [2000, 5000, 10000]) setTimeout(() => webview === wv && wv.executeJavaScript(AUTONAV_OFF).catch(() => {}), ms);
  });
  $('#playerWrap').appendChild(webview);
  pageState = { t: 0, paused: true, rate: 1, at: performance.now() };
  showNotice('');
  scheduleTick();
}

export const AUTONAV_OFF = `(() => {
  const b = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
  if (b) b.click();
})()`;
export const PAGE_PROBE = `(() => {
  const p = document.querySelector('#movie_player'); const v = p && p.querySelector('video');
  const ad = !!p && p.classList.contains('ad-showing');
  // 影片不能播（已刪除、私人、地區限制…）：YouTube 自己的播放狀態不是 OK，而且影片長度一直出不來
  if (!ad && !(v && v.duration > 0)) {
    let st = '';
    try { const r = p && p.getPlayerResponse ? p.getPlayerResponse() : window.ytInitialPlayerResponse; st = (r && r.playabilityStatus && r.playabilityStatus.status) || ''; } catch (e) {}
    if (st && st !== 'OK') return { bad: st };
  }
  if (!v) return null;
  // 快播完（還在播），或兩次偵測之間已經播完停住（ended）：都算播完
  if (!ad && isFinite(v.duration) && v.duration > 1 && ((!v.paused && v.currentTime >= v.duration - 0.4) || v.ended)) {
    v.pause(); v.currentTime = 0;
    return { t: 0, paused: true, rate: v.playbackRate, d: v.duration, ad: false, end: true };
  }
  return { t: v.currentTime, paused: v.paused, rate: v.playbackRate, d: v.duration, ad };
})()`;
let probing = null;   // 還沒回來的那次偵測 { wv, at }
// 播放中每 0.15 秒問一次（歌詞要跟得上）；暫停時放慢（0.4 秒，視窗縮小時 1.5 秒），不要一直耗 CPU
const probeDelay = () => (mode !== 'page' || !webview ? 500 : !pageState.paused ? 150 : document.hidden ? 1500 : 400);
(function probeLoop() { setTimeout(() => { probePage(); probeLoop(); }, probeDelay()); })();
async function probePage() {
  if (mode !== 'page' || !webview) return;
  // 上一次還沒回來就不要再送，避免堆積。但網頁還在載入時就換歌（webview 被拿掉）或重新整理，那一次可能永遠不會回來：
  // 換了 webview、或等超過 5 秒就重新問，不然之後的歌詞都不會跟著走
  if (probing && probing.wv === webview && performance.now() - probing.at < 5000) return;
  const me = probing = { wv: webview, at: performance.now() };
  try {
    const s = await me.wv.executeJavaScript(PAGE_PROBE);
    if (webview !== me.wv || mode !== 'page') return;   // 等的時候換歌了：這是上一首的狀態
    // 連續 4 秒都說不能播才算（剛載入時狀態可能一下子不對）；同一個網頁只處理一次
    if (s && s.bad) {
      me.wv._badAt = me.wv._badAt || performance.now();
      if (!me.wv._badDone && performance.now() - me.wv._badAt > 4000) { me.wv._badDone = true; songError(`YouTube：${s.bad}`); }
      return;
    }
    me.wv._badAt = 0;
    if (s && !s.ad) {
      pageState = { t: s.t, paused: s.paused, rate: s.rate || 1, d: s.d, at: performance.now() };
      if (isFinite(s.d) && s.d > 0) refineByDuration();
      if (!s.paused) scheduleTick();
    }
    if (s && s.end) songEnded();
    else if (s && s.ad) pageState = { ...pageState, paused: true };
  } catch {} finally { if (probing === me) probing = null; }
}

export function now() {
  if (mode === 'page') {
    const p = pageState;
    return p.paused ? p.t : p.t + (performance.now() - p.at) / 1000 * p.rate;
  }
  return playerReady && player.getCurrentTime ? player.getCurrentTime() : 0;
}
// 網頁模式：對 YouTube 網頁裡的影片（v）做一件事。
// webview 剛放進畫面、還沒接好時會直接丟錯（不是回傳失敗的 Promise），不要讓後面的動作（例如切換分頁）跟著中斷
function pageVideo(js) {
  try { if (webview) webview.executeJavaScript(`(() => { const v = document.querySelector('#movie_player video'); if (v) { ${js} } })()`, true).catch(() => {}); } catch {}
}
let aim = null;   // 上一次要跳去的地方 { t, at }
export function seek(t) {
  t = Math.max(0, t);
  aim = { t, at: performance.now() };
  if (mode === 'page') {
    if (!webview) return;
    pageVideo(`v.currentTime = ${t}; v.play();`);
    pageState = { ...pageState, t, paused: false, at: performance.now() };
    scheduleTick();
    return;
  }
  if (playerReady) { player.seekTo(t, true); player.playVideo(); scheduleTick(); }
}
// 倒退（負數）／快轉 d 秒：跟 seek 不同，暫停中就停在新的位置，不會開始播。
// 連按時播放器回報的還是舊時間，要從上一次跳去的地方接著算；最多跳到結尾前一點點，讓它自己播完
export function jump(d) {
  if (mode === 'page' ? !webview : !(playerReady && [1, 2, 3].includes(player.getPlayerState()))) return;   // 還沒開始播
  const cur = aimed(700) ? aim.t : now(), end = videoDuration();
  let t = Math.max(0, cur + d);
  if (end) t = Math.min(t, Math.max(cur, end - 0.5));
  aim = { t, at: performance.now() };
  if (mode === 'page') {
    pageVideo(`if (!document.querySelector('#movie_player.ad-showing')) v.currentTime = ${t};`);
    pageState = { ...pageState, t, at: performance.now() };
  } else player.seekTo(t, true);
  scheduleTick();
}
const aimed = (ms) => aim !== null && performance.now() - aim.at < ms;

export function pause() {
  if (mode === 'page') {
    pageVideo('v.pause();');
    pageState = { ...pageState, t: now(), paused: true, at: performance.now() };
    return;
  }
  if (playerReady) player.pauseVideo();
}
export function play() {
  if (mode === 'page') {
    pageVideo('v.play();');
    pageState = { ...pageState, t: now(), paused: false, at: performance.now() };
    scheduleTick();
    return;
  }
  if (playerReady) { player.playVideo(); scheduleTick(); }
}
export function togglePlay() {
  const on = mode === 'page' ? !pageState.paused : playerReady && [1, 3].includes(player.getPlayerState());   // 3＝緩衝中，也算在播
  if (on) pause(); else play();
}
export function setRate(r) {
  if (mode === 'page') return pageVideo(`v.playbackRate = ${r};`);
  if (playerReady && player.setPlaybackRate) player.setPlaybackRate(r);
}

// ---------- 整理歌詞：拿掉附在日文後面的其他語言，中文存成這首的翻譯 ----------
export const CN_NOTE = '（簡體已轉成繁體）';
export const lyricSig = () => lines.length + ':' + lines.map(l => l.text || '').join('|').slice(0, 300);
export function cleanLyrics(parsed, label) {
  const c = LyricClean.clean(parsed);
  setLines(c.lines);
  const zh = ZhTw.map(c.zh);   // 附的是簡體就轉成繁體
  const n = Object.keys(zh).length;
  if (videoId && n) {
    const total = new Set(c.lines.map(l => (l.text || '').trim()).filter(Boolean)).size;
    const src = { type: 'lrclib', label: `${label}附的中文翻譯${zh === c.zh ? '' : CN_NOTE}`, hit: n, total, sig: lyricSig() };
    store.set('zhlrc:' + videoId, { map: zh, src });
    // 只附了少數幾行：不當成整首的翻譯，照平常的順序用 AI 或 Google 翻（study.js 的 autoTranslate）
    if (LyricClean.enough(c.lines.map(l => l.text), zh)) { store.set('zh:' + videoId, zh); store.set('zhsrc:' + videoId, src); }
  } else if (videoId) store.set('zhlrc:' + videoId, null);
  return { removed: c.removed, zh: n };
}
export const cleanNote = (c) => c.removed ? `已拿掉歌詞裡附帶的其他語言（${c.removed} 處）${c.zh ? `，其中 ${c.zh} 行中文存成中文翻譯` : ''}。` : '';

// ---------- 歌詞顯示與動畫排程 ----------
// 沒有歌詞時的說明：還沒選歌、選了歌但沒有歌詞，要做的事不一樣
export function renderEmpty() {
  $('#emptyMsg').style.display = lines.length ? 'none' : '';
  $('#emptyTitle').textContent = videoId ? '這首歌還沒有歌詞' : '歌詞會顯示在這裡';
  $('#emptyText').textContent = videoId ? '搜尋歌詞，或貼上自己找到的。' : '載入歌曲後會自動找歌詞，跟著影片捲動。';
  $('#emptyActs').hidden = !videoId;
}
// 歌詞前面的時間。小數另外包起來：版面「劇院」平常不顯示（layouts.css）
export function paintStamp(box, time) {
  const s = LRC.fmt(time).slice(1, -1), cs = document.createElement('span');
  cs.className = 'cs'; cs.textContent = s.slice(-3);
  box.replaceChildren(s.slice(0, -3), cs);
}
export function setLines(newLines) {
  lines = newLines;
  currentIdx = -2;
  dict = null;
  segEnd = null; segStarted = false;   // 上一首的聽寫片段不要帶到新歌
  if (dictTimer) { clearTimeout(dictTimer); dictTimer = 0; }
  const ol = $('#lyrics');
  ol.innerHTML = '';
  const uniqTexts = [];
  const seenText = new Set();
  lines.forEach((l) => {
    const tStr = l.text || '♪';
    if (l.text && !seenText.has(l.text)) { seenText.add(l.text); uniqTexts.push(l.text); }
    const li = document.createElement('li');
    if (l.time !== null) {
      const t = document.createElement('span'); t.className = 't'; paintStamp(t, l.time);
      li.appendChild(t);
    }
    const txt = document.createElement('span'); txt.className = 'txt';
    paintText(txt, tStr);
    li.appendChild(txt);
    li.onclick = () => { if (l.time !== null) seek(l.time + offset); };
    if (l.time !== null) {
      li.tabIndex = 0; li.setAttribute('role', 'button');
      li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); li.click(); } };
    }
    ol.appendChild(li);
  });
  ol.classList.toggle('long', lines.length >= 30);   // redesign.css：固定留捲軸的位置
  renderEmpty();
  $('#lrcText').value = LRC.stringify(lines);
  if (lines.length && lines[0].time === null) {
    $('#nowLine').textContent = '這份歌詞沒有時間軸，請用「設定 → 打拍對時」加上時間。';
  } else $('#nowLine').textContent = '';

  preTokenize(uniqTexts);
  App.emit('linesChange', lines);
  scheduleTick();
}

export // 使用者自己捲動歌詞串時，8 秒內不要自動捲回目前這行（不然會一直被拉回來），並顯示「回到目前這行」
let userScrollUntil = 0;
(() => {
  const view = $('#view'), btn = $('#backToNow');
  const mark = () => { userScrollUntil = performance.now() + 8000; btn.hidden = false; clearTimeout(mark.t); mark.t = setTimeout(() => { btn.hidden = true; }, 8000); };
  view.addEventListener('wheel', mark, { passive: true });
  view.addEventListener('touchmove', mark, { passive: true });
  view.addEventListener('keydown', (e) => { if (['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) mark(); });
  btn.onclick = () => { userScrollUntil = 0; btn.hidden = true; currentIdx = -2; scheduleTick(); };
})();

// 用滑鼠點過歌詞後，焦點不要留在那一行：不然「每行暫停」時按空白鍵會變成跳回那一行，而不是繼續播
window.addEventListener('mouseup', () => { const a = document.activeElement; if (a && a.matches('#lyrics li')) a.blur(); }, true);

let tickRaf = 0;
export function shouldKeepTicking() {
  // 聽寫片段：剛開始播的幾秒（播放器狀態還沒變成播放）繼續看；暫停了就不用一直跑
  if (segEnd !== null && performance.now() - segAt < 3000) return true;
  if (aimed(1500)) return true;   // 暫停中按 ← →：播放器晚一點才回報新的時間，歌詞要跟過去
  if (mode === 'page') return !pageState.paused;
  if (playerReady && player.getPlayerState) {
    const st = player.getPlayerState();
    if (st === 1 || st === 3) return true; // playing or buffering
  }
  return false;
}
export function scheduleTick() {
  if (!tickRaf) tickRaf = requestAnimationFrame(tick);
}

export function tick() {
  tickRaf = 0;
  dictTick();
  App.emit('tick');
  if (syncing && progEl) { clearKaraoke($('#nowLine')); clearKaraoke(progEl); progEl = null; }   // 點行對時中：不要留著上一次亮的字
  if (!syncing && lines.length && lines[0].time !== null) {
    const idx = LRC.indexAt(lines, now() - offset);
    if (idx !== currentIdx) {
      const was = currentIdx, items = $('#lyrics').children;
      currentIdx = idx; nowSpan = null;
      // 只有前後兩行之間的樣子會變；-2＝歌詞重畫過，全部重新標
      const from = was === -2 ? 0 : Math.max(0, Math.min(was, idx)), to = was === -2 ? items.length : Math.min(items.length, Math.max(was, idx) + 1);
      for (let i = from; i < to; i++) {
        items[i].classList.toggle('current', i === idx);
        items[i].classList.toggle('past', i < idx);
      }
      paintText($('#nowLine'), dictActive() ? '' : (idx >= 0 ? lines[idx].text : ''));
      if (idx >= 0 && $('#view').classList.contains('active') && performance.now() > userScrollUntil) {
        items[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
    paintProgress(idx, now() - offset);
  }
  // 要用 scheduleTick：上面的事件（例如 AB 重複跳回起點的 seek）可能已經排了下一次，再排就會變成兩條一起跑、越跑越多
  if (shouldKeepTicking()) scheduleTick();
}
scheduleTick();

// ---------- 演唱進度（測試功能，卡拉 OK 效果）：唱到哪個字就標示那個字（樣子看「字幕樣式」） ----------
// 這行從自己的時間開始，到下一行的時間結束；中間空很久（間奏）時，用字數估計這行大概唱多久。
// 這行裡每個字分到的時間依「拍數」分配：漢字看振假名有幾個假名、拗音小字（ゃゅょ）和標點不佔時間。
export let progOn = store.get('progOn', true);
let progEl = null;   // 上一次畫進度的歌詞串那一行
let nowSpan = null;  // 正在唱的這行：{ idx, start, dur }，換行、歌詞重畫才重算
const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/;
const NO_BEAT = /[\s、。，．,.!?！？「」『』（）()\[\]・…〜~―ー\-♪☆★"'“”‘’]/;
function beats(str) {
  let n = 0;
  for (const c of String(str || '')) if (!SMALL_KANA.test(c) && !NO_BEAT.test(c)) n++;
  return n;
}
export function lineSpan(idx) {
  const start = lines[idx].time;
  let end = null;
  for (let j = idx + 1; j < lines.length; j++) if (lines[j].time !== null && lines[j].time > start) { end = lines[j].time; break; }
  if (end === null) { const d = videoDuration(); end = d > start ? d : start + 8; }
  const guess = Math.min(12, Math.max(3, beats(lines[idx].text) * 0.3 + 1));
  let dur = end - start;
  if (dur > 12) dur = Math.min(dur, guess);   // 間奏前的最後一句：不要讓字慢慢亮到間奏結束
  return { start, dur: Math.max(0.3, dur) };
}
// 把一行拆成會亮的單位：振假名整組（ruby）、只顯示讀音的假名、其他每個字各包一個 span.kc
// （walkLine 查字典時照樣讀得到文字，因為 span 裡還是原本的文字）
function karaokeUnits(el) {
  if (el._ku && el._kuFirst === el.firstChild && el._kuLen === el.childNodes.length) return el._ku;
  const units = [];
  let pos = 0;   // 每個單位對應到這行文字的第幾個字（逐字時間要用）
  const add = (u, len) => { u.a = pos; pos += len; u.b = pos; units.push(u); };
  (function walk(n) {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const ch of c.nodeValue) {
          const sp = document.createElement('span'); sp.className = 'kc'; sp.textContent = ch;
          frag.appendChild(sp); add({ el: sp, w: beats(ch) }, ch.length);
        }
        c.replaceWith(frag);
      } else if (c.nodeType === 1) {
        if (c.tagName === 'RT' || c.classList.contains('zhline') || c.classList.contains('roline')) continue;
        if (c.tagName === 'RUBY') {
          // 底下的小線畫在包住漢字的 span.kb 上：直接在 ruby 加 ::after 會讓 Chrome 重排振假名，字會變寬、後面的字跳動
          const base = [...c.childNodes].find(x => x.nodeType === 3);
          const kbOld = c.querySelector('.kb');
          const baseLen = (c.dataset.base || (base ? base.nodeValue : kbOld ? kbOld.textContent : '')).length;
          if (base) { const kb = document.createElement('span'); kb.className = 'kb'; base.replaceWith(kb); kb.appendChild(base); }
          const rt = c.querySelector('rt');
          add({ el: c, w: Math.max(1, beats(rt ? rt.textContent : c.textContent)) }, baseLen);
          continue;
        }
        if (c.classList.contains('kana')) { add({ el: c, w: Math.max(1, beats(c.textContent)) }, (c.dataset.base || c.textContent).length); continue; }
        // 已經包過的字（之後這行又加了中文翻譯／羅馬拼音、要重新整理一次）：照樣算進去
        if (c.classList.contains('kc')) { add({ el: c, w: beats(c.textContent) }, c.textContent.length); continue; }
        walk(c);
      }
    }
  })(el);
  el._ku = units; el._kuFirst = el.firstChild; el._kuLen = el.childNodes.length;
  return units;
}
// 一個單位的樣子：唱過了（1）、正在唱（kp＝唱到幾成）、還沒唱（0）。每一格畫面都會叫，沒變就不要動 DOM
function setUnit(u, s, kp) {
  if (u.s !== s) {
    u.s = s;
    u.el.classList.toggle('k-done', s === 1);
    u.el.classList.toggle('k-now', s === 2);
    if (s !== 2 && u.el.style.length) u.el.style.removeProperty('--kp');
    u.kp = '';
  }
  if (s === 2 && u.kp !== (kp = kp.toFixed(3))) u.el.style.setProperty('--kp', u.kp = kp);
}
function paintKaraoke(el, p, c) {
  if (!el) return;
  const units = karaokeUnits(el);
  el._kOn = true;
  if (c !== null && c !== undefined) {   // 有逐字時間：c＝唱到這行文字的第幾個字（可以是小數）
    for (const u of units) {
      const done = u.b <= c, nowOn = !done && u.a <= c && u.b > u.a;
      setUnit(u, done ? 1 : nowOn ? 2 : 0, nowOn ? (c - u.a) / (u.b - u.a) : 0);
    }
    return;
  }
  let total = 0; for (const u of units) total += u.w;
  if (!total) return;
  const sung = p * total;
  let acc = 0;
  for (const u of units) {
    const a = acc; acc += u.w;
    const done = u.w > 0 ? acc <= sung : a < sung;
    const nowOn = !done && u.w > 0 && a <= sung && sung < acc;
    setUnit(u, done ? 1 : nowOn ? 2 : 0, nowOn ? (sung - a) / u.w : 0);
  }
}
function clearKaraoke(el) {
  if (!el || !el._kOn) return;   // 沒亮過字：不用找
  el._kOn = false;
  for (const u of el._ku || []) u.s = undefined;
  for (const x of el.querySelectorAll('.k-done, .k-now')) { x.classList.remove('k-done', 'k-now'); x.style.removeProperty('--kp'); }
}
export function paintProgress(idx, t) {
  const nl = $('#nowLine');
  const li = idx >= 0 ? $('#lyrics').children[idx] : null;
  const txt = li ? (li.querySelector('.txt') || li) : null;
  if (progEl && progEl !== txt) clearKaraoke(progEl);
  progEl = txt;
  if (!progOn || idx < 0 || !lines[idx] || lines[idx].time === null || !String(lines[idx].text || '').trim()) {
    clearKaraoke(nl); clearKaraoke(txt);
    return;
  }
  if (!nowSpan || nowSpan.idx !== idx || !lines[idx + 1]) nowSpan = { idx, ...lineSpan(idx) };   // 最後一行要看影片多長，長度可能晚一點才知道
  const { start, dur } = nowSpan;
  const c = wordPos(lines[idx], t - start, dur);
  const p = Math.min(1, Math.max(0, (t - start) / dur));
  paintKaraoke(nl, p, c);
  paintKaraoke(txt, p, c);
}
// 逐字時間（Lyricsfile、Enhanced LRC 帶來的）：rel 秒時唱到這行文字的第幾個字；沒有逐字時間傳回 null（改用依拍數估計）
export function wordPos(line, rel, dur) {
  if (!LRC.wordsOk(line)) return null;
  const ws = line.words;
  let k = -1;
  for (let j = 0; j < ws.length; j++) if (ws[j].t <= rel) k = j; else break;
  if (k < 0) return 0;
  let a = 0;
  for (let j = 0; j < k; j++) a += ws[j].text.length;
  const w = ws[k], b = a + w.text.length;
  let end = w.e !== null && w.e !== undefined ? w.e : ws[k + 1] ? ws[k + 1].t : Math.max(w.t + 0.3, dur);
  if (end <= w.t) end = w.t + 0.05;
  if (rel >= end) return b;
  return a + (b - a) * ((rel - w.t) / (end - w.t));
}
export function setProgOn(v) {
  progOn = !!v; store.set('progOn', progOn);
  document.body.classList.toggle('prog-on', progOn);
  const cb = $('#progOn'); if (cb) cb.checked = progOn;
  if (!progOn) { clearKaraoke($('#nowLine')); clearKaraoke(progEl); }
  currentIdx = -2; scheduleTick();
}
document.body.classList.toggle('prog-on', progOn);
{ const cb = $('#progOn'); if (cb) { cb.checked = progOn; cb.onchange = (e) => setProgOn(e.target.checked); } }

// ---------- 振假名（Web Worker 背景斷詞 + 同步快取） ----------
export let tokenizer = null;       // { tokenize(text) -> Token[] }
export let tkReady = false;
export let furiMode = store.get('furi', 'hira');
export const furiCache = new Map();
export const tokenCache = new Map();
export let kmWorker = null, kmSeq = 0;
export const kmWait = new Map();
export let pendingTokenTexts = new Set(), batchTimer = 0;

// 快取滿了只丟最舊的一批（不要整個清空：畫面上的歌詞會失去斷詞、振假名閃一下）
export function trimCache(map, max) {
  if (map.size <= max) return;
  let n = map.size - Math.floor(max * 0.8);
  for (const k of map.keys()) { if (n-- <= 0) break; map.delete(k); }
}
export function trimTokenCache() { trimCache(tokenCache, 3000); }
// 一次斷很多行，結果直接給（Map 文字 → 詞），不放進 tokenCache：整個歌曲清單一起算時才不會把正在看的歌擠掉
export function tokenizeMany(texts) {
  const out = new Map(), todo = [];
  for (const t of new Set(texts)) if (tokenCache.has(t)) out.set(t, tokenCache.get(t)); else if (t) todo.push(t);
  if (!todo.length) return Promise.resolve(out);
  if (!tkReady) return Promise.resolve(null);
  if (!kmWorker) { for (const t of todo) out.set(t, tokenizer.tokenize(t)); return Promise.resolve(out); }
  return new Promise((resolve) => {
    const id = ++kmSeq;
    kmWait.set(id, (r) => { if (!r) return resolve(null); for (const t of todo) out.set(t, r[t] || []); resolve(out); });
    kmWait.get(id).direct = true;
    kmWorker.postMessage({ type: 'tokenize', id, texts: todo });
  });
}
App.trimCache = trimCache;

export function preTokenize(texts) {
  if (!tkReady || !kmWorker) return;
  const todo = texts.filter(t => t && !tokenCache.has(t));
  if (!todo.length) return;
  const id = ++kmSeq;
  kmWorker.postMessage({ type: 'tokenize', id, texts: todo });
  kmWait.set(id, () => { repaintLyrics(); });
}

export function tokenizeAsync(text) {
  if (!text) return Promise.resolve([]);
  if (tokenCache.has(text)) return Promise.resolve(tokenCache.get(text));
  if (!tkReady) return Promise.resolve(null);
  if (kmWorker) {
    return new Promise((resolve) => {
      const id = ++kmSeq;
      kmWait.set(id, () => resolve(tokenCache.get(text) || (tokenizer && !kmWorker && tkReady ? tokenizer.tokenize(text) : [])));
      kmWorker.postMessage({ type: 'tokenize', id, texts: [text] });
    });
  }
  return Promise.resolve(tokenizer ? tokenizer.tokenize(text) : null);
}

export function queueTokenize(text) {
  if (!tkReady || !kmWorker || !text || tokenCache.has(text)) return;
  pendingTokenTexts.add(text);
  if (batchTimer) return;
  batchTimer = setTimeout(() => {
    batchTimer = 0;
    const texts = [...pendingTokenTexts];
    pendingTokenTexts.clear();
    if (texts.length) preTokenize(texts);
  }, 16);
}

// 每個字要加的 class：JLPT 等級（extra.js）＋單字熟悉度（learn.js）。回傳 ['class|第幾個詞', …]，沒有標示的字是 ''
export function charMarks(text) {
  const lv = typeof App.jlptChars === 'function' ? App.jlptChars(text) : null;
  const fm = typeof App.famChars === 'function' ? App.famChars(text) : null;
  if (!lv && !fm) return null;
  const out = new Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const a = lv && lv[i] ? lv[i].split(':') : null, b = fm && fm[i] ? fm[i].split(':') : null;
    const cls = [a ? 'jl jl' + a[0] : '', b ? b[0] : ''].filter(Boolean).join(' ');
    out[i] = cls ? cls + '|' + (a ? a[1] : '') + '/' + (b ? b[1] : '') : '';
  }
  return out;
}
const markCls = (m) => (m ? m.split('|')[0] : '');
export function appendPlain(el, s, pos, marks) {
  if (!marks) { el.appendChild(document.createTextNode(s)); return; }
  let i = 0;
  while (i < s.length) {
    const key = marks[pos + i] || '';
    let j = i + 1;
    while (j < s.length && (marks[pos + j] || '') === key) j++;
    if (key) { const sp = document.createElement('span'); sp.className = markCls(key); sp.textContent = s.slice(i, j); el.appendChild(sp); }
    else el.appendChild(document.createTextNode(s.slice(i, j)));
    i = j;
  }
}
// 羅馬拼音（learn.js 掛 App.romajiOf）：畫在這行文字下面
function appendRomaji(el, text) {
  const r = typeof App.romajiOf === 'function' ? App.romajiOf(text) : '';
  if (!r) return;
  const d = document.createElement('span'); d.className = 'roline'; d.textContent = r;
  el.appendChild(d);
}

export function paintText(el, text) {
  el.textContent = '';
  const kana = singMode === 'kana';
  const ruby = furiMode !== 'off' || kana;
  if (!tkReady || !tokenizer || !text) { el.textContent = text; return; }
  if (!tokenCache.has(text) && kmWorker) {
    el.textContent = text;
    queueTokenize(text);
    return;
  }
  const lv = charMarks(text);
  if (!ruby && !lv) { el.textContent = text; appendRomaji(el, text); return; }
  let segs = furiCache.get(text);
  if (!segs) {
    try { segs = Furigana.annotate(tokenizer, text); } catch { segs = [{ text }]; }
    trimCache(furiCache, 3000);
    furiCache.set(text, segs);
  }
  const fixes = furiFixes();
  let pos = 0;
  for (const seg of segs) {
    const at = pos; pos += seg.text.length;
    if (!seg.ruby || !ruby) { appendPlain(el, seg.text, at, lv); continue; }
    const reading = fixes[seg.text] || seg.ruby;
    const jl = lv ? markCls(lv[at]) : '';
    if (kana) {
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
  appendRomaji(el, text);
}

// ---------- 手動改讀音 ----------
export const FIX_ALL = 'furiFix:*';
export const fixKey = () => 'furiFix:' + (videoId || '');
// 畫每一行都會用到：兩份資料都沒變就用上次合併好的（不要每行重新解析）
let fixMemo = null;
export function furiFixes() {
  const a = store.raw(FIX_ALL), b = videoId ? store.raw(fixKey()) : null;
  if (!fixMemo || fixMemo.a !== a || fixMemo.b !== b) {
    fixMemo = { a, b, v: { ...store.peek(FIX_ALL, {}), ...(videoId ? store.peek(fixKey(), {}) : {}) } };
  }
  return fixMemo.v;
}
export function setFix(key, base, reading) {
  const m = store.get(key, {});
  if (reading) m[base] = reading; else delete m[base];
  store.set(key, m);
}

export let editing = null;
export function openFuriEdit(ruby, at = ruby) {   // at：小視窗要放在哪個元件旁邊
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
  const r = at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (r.bottom + 8 + h > innerHeight ? r.top - h - 8 : r.bottom + 8) + 'px';
  $('#feInput').focus(); $('#feInput').select();
}
export function closeFuriEdit() { $('#furiEdit').hidden = true; editing = null; }
export function saveFuriEdit(reading) {
  if (!editing) return;
  const { base, orig } = editing;
  reading = Furigana.toHira((reading || '').trim());
  if (reading === orig) reading = '';
  if ($('#feAll').checked) {
    setFix(FIX_ALL, base, reading);
    if (videoId) setFix(fixKey(), base, '');
  } else if (videoId) {
    // 「所有歌曲」已經改過這個字，但這首要唸字典原本的讀音：要存下來，不然會一直套用全部歌曲的那個
    setFix(fixKey(), base, reading || (store.peek(FIX_ALL, {})[base] ? orig : ''));
  } else {
    setFix(FIX_ALL, base, reading);
  }
  closeFuriEdit();
  repaintLyrics();
}
document.addEventListener('click', (e) => {
  const ruby = e.target.closest && e.target.closest('ruby[data-base]');
  // 版面「劇院」：點字是查字典（study.js），改讀音在字典裡（layout.js）
  if (ruby && !App.wordClick && (ruby.closest('#lyrics') || (ruby.closest('#nowLine') && !document.body.classList.contains('sub-overlay')))) {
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
// 讓目前這行在下一個畫面重畫（給 extra.js 改時間後用，取代直接改全域變數）
App.refreshCurrent = () => { currentIdx = -2; scheduleTick(); };
export function repaintLyrics() {
  document.body.classList.toggle('furi', furiMode !== 'off' && singMode !== 'kana' && tkReady);
  const items = $('#lyrics').children;
  for (let i = 0; i < items.length && i < lines.length; i++) {
    const t = items[i].querySelector('.txt'); if (t) paintText(t, lines[i].text || '♪');
  }
  currentIdx = -2;
  App.emit('repaint');
  scheduleTick();
}

export function loadTokenizerMainThread() {
  const state = $('#furiState');
  const sc = document.createElement('script');
  sc.src = '/kuromoji/build/kuromoji.js';
  sc.onerror = () => { state.textContent = '（找不到斷詞字典，請重新開啟程式）'; };
  sc.onload = () => {
    kuromoji.builder({ dicPath: '/kuromoji/dict/' }).build((err, tk) => {
      if (err) { state.textContent = '（字典載入失敗）'; return; }
      tokenizer = {
        tokenize(text) {
          if (tokenCache.has(text)) return tokenCache.get(text);
          const res = Furigana.tokenize(tk, text);
          trimTokenCache();
          tokenCache.set(text, res);
          return res;
        },
      };
      tkReady = true; state.textContent = '';
      repaintLyrics();
      App.emit('tokenizerReady');
    });
  };
  document.head.appendChild(sc);
}

// Worker 壞掉改用主執行緒時：等待中的斷詞請求全部結束掉（不然查字典會一直等）
export function workerFailed() {
  if (kmWorker) { try { kmWorker.terminate(); } catch {} kmWorker = null; }
  clearTimeout(kmLoadTimer);
  const waits = [...kmWait.values()]; kmWait.clear();
  tkReady = false;
  loadTokenizerMainThread();
  for (const cb of waits) { try { cb(); } catch {} }
}
export let kmLoadTimer = 0;
export function loadTokenizer() {
  const state = $('#furiState');
  state.textContent = '（字典載入中…）';
  if (typeof Worker === 'undefined') return loadTokenizerMainThread();
  try {
    kmWorker = window.__kmWorker || new Worker('kuromoji-worker.js');   // 電腦版：boot.js 已經先開始載入了
  } catch {
    kmWorker = null;
    return loadTokenizerMainThread();
  }
  kmLoadTimer = setTimeout(() => { if (!tkReady && kmWorker) workerFailed(); }, 30000);   // 30 秒還沒載好就改用主執行緒
  kmWorker.onmessage = (e) => {
    const msg = e.data || {};
    if (msg.type === 'ready') {
      clearTimeout(kmLoadTimer);
      tkReady = true;
      state.textContent = '';
      tokenizer = {
        tokenize(text) {
          if (!text) return [];
          if (tokenCache.has(text)) return tokenCache.get(text);
          queueTokenize(text);
          return [];
        },
      };
      const uniq = [...new Set(lines.map(l => l.text).filter(Boolean))];
      if (uniq.length) preTokenize(uniq);
      else repaintLyrics();
      App.emit('tokenizerReady');
    } else if (msg.type === 'tokens') {
      const cb = kmWait.get(msg.id);
      kmWait.delete(msg.id);
      if (cb && cb.direct) return cb(msg.results || {});
      trimTokenCache();
      for (const [text, toks] of Object.entries(msg.results || {})) tokenCache.set(text, toks);
      if (cb) cb();
    } else if (msg.type === 'error') {
      workerFailed();
    }
  };
  kmWorker.onerror = () => workerFailed();
  if (window.__kmWorker) addEventListener('load', () => kmWorker && kmWorker.postMessage({ type: 'go' }));
  if (kmWorker.early) setTimeout(() => kmWorker && kmWorker.onmessage(kmWorker.early));
}
$('#furi').value = furiMode;
$('#furi').onchange = (e) => { furiMode = e.target.value; store.set('furi', furiMode); repaintLyrics(); };
loadTokenizer();

// ---------- 微調 ----------
export function setOffset(v) {
  offset = Math.round(v * 10) / 10;
  $('#offsetVal').textContent = `${offset > 0 ? '+' : ''}${offset.toFixed(1)} 秒`;
  currentIdx = -2;
  scheduleTick();
}
document.querySelectorAll('[data-off]').forEach(b => b.onclick = (e) => { setOffset(offset + parseFloat(b.dataset.off)); markDirty(); if (e.detail) b.blur(); });   // 用滑鼠按的：焦點不要留著，不然接著按空白鍵會再調一次

// ---------- 外觀自訂 ----------
export const LOOK_DEFAULT = { sub: 1, list: 1, rt: 1, color: '#ffffff', bg: 0.6, zh: 1, zhList: 1, zhColor: '#dfe3ea', zhWhere: 'both', fx: 'auto' };
export let look = { ...LOOK_DEFAULT, ...(store.get('big', false) ? { sub: 1.4, list: 1.25 } : {}), ...store.get('look', {}) };
export const LOOK_INPUTS = { sub: '#cSub', list: '#cList', rt: '#cRt', bg: '#cBg', zh: '#cZh', zhList: '#cZhList' };
// 字幕樣式（唱到的字怎麼標示）：mark 螢光筆、color 文字變色。選了就不管版面、字幕位置都用同一種；
// auto（跟著版面）：劇院是螢光筆，其他是文字變色。樣式在 style.css 的 [data-subfx]
export function applySubFx() {
  const v = ['mark', 'color'].includes(look.fx) ? look.fx : 'auto';
  $('#subFx').value = v;
  document.body.dataset.subfx = v === 'auto' ? (layout === 'b' ? 'mark' : 'color') : v;
}
export function applyLook(save = true) {
  const st = document.body.style;
  st.setProperty('--sub', look.sub); st.setProperty('--list', look.list); st.setProperty('--rt', look.rt);
  st.setProperty('--subBg', look.bg); st.setProperty('--zh', look.zh); st.setProperty('--zhList', look.zhList);
  // 顏色沒改過就不寫：用字幕樣式自己的顏色
  for (const [k, name] of [['color', '--subColor'], ['zhColor', '--zhColor']]) {
    if (String(look[k]).toLowerCase() === LOOK_DEFAULT[k]) st.removeProperty(name); else st.setProperty(name, look[k]);
  }
  applySubFx();
  document.body.classList.toggle('zh-no-sub', look.zhWhere === 'list');
  document.body.classList.toggle('zh-no-list', look.zhWhere === 'sub');
  $('#cZhColor').value = look.zhColor; $('#zhWhere').value = look.zhWhere;
  for (const [k, sel] of Object.entries(LOOK_INPUTS)) {
    $(sel).value = look[k];
    $(sel + 'V').textContent = Math.round(look[k] * 100) + '%';
  }
  $('#cColor').value = look.color;
  if (!save) return;
  if (layout !== 'b') keepNowHeight();
  // 拉滑桿時每一下都會呼叫：延後一點再存，不要每次都寫檔
  clearTimeout(applyLook.t); applyLook.t = setTimeout(saveLook, 400);
}
// 還沒存的外觀（改完不到 0.4 秒就關程式）：關之前先存
function saveLook() { if (!applyLook.t) return; clearTimeout(applyLook.t); applyLook.t = 0; store.set('look', look); }
App.on('beforeClose', saveLook);
window.addEventListener('beforeunload', saveLook);
for (const [k, sel] of Object.entries(LOOK_INPUTS)) $(sel).oninput = (e) => { look[k] = parseFloat(e.target.value); applyLook(); };
$('#cColor').oninput = (e) => { look.color = e.target.value; applyLook(); };
$('#cZhColor').oninput = (e) => { look.zhColor = e.target.value; applyLook(); };
$('#zhWhere').onchange = (e) => { look.zhWhere = e.target.value; applyLook(); };
$('#subFx').onchange = (e) => { look.fx = e.target.value; applyLook(); };
$('#resetLook').onclick = () => { look = { ...LOOK_DEFAULT }; applyLook(); setSubXY(null); };
applyLook(false);   // 開程式時只套用、不存：沒改過就不要留下「自己選的」紀錄，從備份檔還原才會用備份裡的

// ---------- 字幕位置 ----------
const subPosKey = () => (layout === 'b' ? 'subPosB' : 'subPos');   // 劇院另外記自己的
export let subPos = 'below';
export function setSubPos(v, save = true) {
  if (!['below', 'overlay', 'list'].includes(v)) v = 'below';
  subPos = v; $('#subPos').value = v; if (save) store.set(subPosKey(), v);
  layoutSub();
}
export function layoutSub() {
  if (typeof App.layoutSubHook === 'function') return App.layoutSubHook();   // 網頁版手機介面（web/static/mobile.js）自己排字幕
  const v = document.fullscreenElement ? 'overlay' : subPos;
  const nl = $('#nowLine');
  if (v === 'overlay') $('#playerWrap').appendChild(nl);
  else $('#left').insertBefore(nl, $('#controls'));
  document.body.classList.remove('sub-below', 'sub-overlay', 'sub-list');
  document.body.classList.add('sub-' + v);
  if (layout !== 'b' || v !== 'below') keepNowHeight();
}
$('#subPos').onchange = (e) => setSubPos(e.target.value);
// 字幕在影片下方：每行歌詞高矮不同（折行、有沒有中文和羅馬拼音、間奏沒有字），下面的按鈕會跟著上下跳。
// 所以先量這首最長的一行要多高，整首都用這個高度（真的不夠才再變高）；換歌、改字級、改視窗大小才重算。
// 劇院的播放頁另外算（layout.js 的 fitNow）
let nowKeep = 0, nowKeepFor = '';
const longText = (list) => list.reduce((a, x) => (String(x || '').length > a.length ? String(x) : a), '');
function tallestNow(nl) {
  const ja = longText(lines.map(l => l.text));
  if (!ja || lines[0].time === null || dictActive()) return 0;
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
  const ja = longText(lines.map(l => l.text)), has = (c) => body.classList.contains(c);
  const k = [videoId, layout, ja, tokenCache.has(ja), nl.offsetWidth, getComputedStyle(nl).fontSize, look.rt, look.zh, body.dataset.subfx, has('furi'), has('trans-on') && !!$('#lyrics .zh'), has('zh-no-sub'), $('#roOn').checked, $('#roWhere').value].join('|');
  // 每換一行都會來：條件沒變時 min-height 不用先拿掉再量（那樣要多排版兩次），比它高才要改
  if (k !== nowKeepFor || !nl.style.minHeight) {
    nl.style.minHeight = '';
    if (k !== nowKeepFor) { nowKeepFor = k; nowKeep = tallestNow(nl); }
  } else if (nl.offsetHeight <= Math.ceil(nowKeep)) return;
  nowKeep = Math.max(nowKeep, nl.offsetHeight);
  nl.style.minHeight = nowKeep + 'px';
}
const keepNow = () => { if (layout !== 'b') keepNowHeight(); };
new MutationObserver(keepNow).observe($('#nowLine'), { childList: true });
window.addEventListener('resize', keepNow);
App.on('tabChange', () => requestAnimationFrame(keepNow));   // 深夜卡拉 OK 換頁時左欄的寬度會變
setSubPos(store.get(subPosKey(), 'below'), false);

// ---------- 拖動字幕 ----------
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

// ---------- 全螢幕 ----------
export function toggleFullscreen() {
  if (typeof App.fullscreenHook === 'function') return App.fullscreenHook();   // 網頁版手機介面自己做全螢幕
  if (document.fullscreenElement) document.exitFullscreen();
  else $('#playerWrap').requestFullscreen().catch(() => {});
}
$('#hintSearch').onclick = () => $('#url').focus();
$('#fsBtn').onclick = () => { toggleFullscreen(); $('#fsBtn').blur(); };
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('fs', !!document.fullscreenElement);
  setIcon($('#fsBtn'), document.fullscreenElement ? 'shrink' : 'expand', document.fullscreenElement ? '離開全螢幕' : '全螢幕');
  layoutSub();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'f' && e.key !== 'F') return;
  if (keyTaken(e) || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault(); toggleFullscreen();
});

// ---------- 快捷鍵說明（按 ?） ----------
const SHORTCUTS = [
  '全部頁面：空白鍵 播放／暫停、← → 倒退／快轉 5 秒、F 全螢幕、? 這個說明',
  '歌詞：右鍵點詞 查字典（目前這行左鍵也可以）、右鍵點詞以外 AI 文法解說、點振假名 改讀音',
  '每行暫停停住時：空白鍵 繼續、R 重聽這一行',
  '聽寫：空白鍵／R 重播這句、Enter 對答案、Backspace 退回一格、← → 上一句／下一句',
  '單字本複習：空白鍵／Enter 看答案、1～4 評分、P 聽例句',
  '打拍對時：空白鍵／↓ 這一行開始、Backspace 退一行、← 倒退 3 秒',
  '點行對時、字典、文法：Esc 關閉',
];
document.addEventListener('keydown', (e) => {
  if (e.key !== '?' || keyTaken(e)) return;
  e.preventDefault();
  askDialog('快捷鍵\n\n' + SHORTCUTS.map(x => '• ' + x).join('\n'), ['知道了']);
});
App.on('linesChange', (ls) => {
  if (!ls || !ls.length || store.get('hintShown', false)) return;
  if (document.documentElement.classList.contains('m')) return;   // 手機網頁版有自己的「長按」提示
  store.set('hintShown', true);
  setTimeout(() => showToast('在歌詞上按右鍵可以查字典、看文法；按 ? 看快捷鍵。'), 1500);
});

// ---------- 分頁 ----------
export const STUDY_SUBS = ['dict', 'vocab', 'stats', 'plist'];
App.currentTab = 'view';
export function showTab(name) {
  if (name === 'study') name = STUDY_SUBS.includes(store.get('studySub', 'dict')) ? store.get('studySub', 'dict') : 'dict';
  const sub = STUDY_SUBS.includes(name);
  if (sub) store.set('studySub', name);
  const panelName = sub ? 'study' : name;
  const tabName = ['edit', 'sync', 'aialign'].includes(name) ? 'settings' : panelName;
  const at = sub ? $('#study').scrollTop : 0;
  if (name !== App.currentTab) trimLists();
  document.querySelectorAll('.tab').forEach(t => { t.classList.toggle('active', t.dataset.tab === tabName); t.setAttribute('aria-selected', String(t.dataset.tab === tabName)); });
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === panelName));
  document.querySelectorAll('.subtab').forEach(t => { t.classList.toggle('active', t.dataset.tab === name); t.setAttribute('aria-selected', String(t.dataset.tab === name)); });
  document.querySelectorAll('.subpanel').forEach(p => p.classList.toggle('active', p.id === name));
  currentIdx = -2;
  if (name === 'dict') dictOpen();
  else segEnd = null;
  setRate(wantRate());
  App.currentTab = name;
  App.emit('panelChange', name);   // 先讓版面換好欄寬（ui-v2.js），下面畫清單時才不會先用舊的欄寬排一次
  App.emit('tabChange', name);
  if (at) fillTo($('#study'), at);
  scheduleTick();
}
document.querySelectorAll('.tab, .subtab').forEach(t => t.onclick = () => showTab(t.dataset.tab));
document.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { showTab(b.dataset.goto); if (b.dataset.goto === 'sync') renderSync(); });

// ---------- 載入 ----------
let pickSeq = 0;
export async function pickVideo(id, opts) {
  const seq = ++pickSeq;
  if (videoId && id !== videoId) {
    await saveIfDirty();
    if (seq !== pickSeq) return;   // 等存檔對話框時又選了別首：以最後選的為準
    setLines([]);
  } else if (songDirty) {   // 又點了同一首：openSaved 會重新載入存好的那份，改過的先存起來
    if (store.peek('library', {})[id]) await saveIfDirty();
    if (seq !== pickSeq) return;
  }
  App.emit('pickVideo', !!(opts && opts.searched));   // layout.js：從搜尋選的歌，換到播放頁
  if (store.peek('library', {})[id]) return openSaved(id);
  const pasted = !videoId && hasLyrics();   // 還沒載入影片就先貼好的歌詞：算是這首還沒儲存的歌詞
  $('#library').value = '';
  loadVideo(id, opts);
  if (pasted) songDirty = true;
}

// 搜尋框的字是不是網址／影片 ID（避免把帶連字號的 11 字元歌名當成影片 ID）
export function idFromInput(text) {
  text = text.trim();
  if (/^[\w-]{11}$/.test(text)) {
    const hasDigit = /\d/.test(text);
    const hasMixedCase = /[a-z]/.test(text) && /[A-Z]/.test(text);
    if (hasMixedCase || (hasDigit && (/[A-Z_-]/.test(text) || !/^\d{4}-\d{4}/.test(text)))) {
      return { id: text, bare: true };
    }
    return null;
  }
  const l = linkFromInput(text);
  return l && l.id ? { id: l.id, bare: false } : null;
}
// 網址（YouTube／YouTube Music 都可以）→ { id（影片）, list（播放清單）, browse（專輯頁）, music }（見 lrc.js 的 ytLink），不是網址回 null
export function linkFromInput(text) {
  text = text.trim();
  if (!/youtu\.?be|^https?:|^(www\.|m\.|music\.)?youtube\.com\//i.test(text)) return null;
  const l = LRC.ytLink(text);
  return l.id || l.list || l.browse ? l : null;
}

$('#loadBtn').onclick = () => {
  const text = $('#url').value.trim();
  const res = idFromInput(text);
  const link = res && res.bare ? null : linkFromInput(text);
  if (res) {
    closeSearch();
    $('#url').blur();   // 接著按空白鍵是播放，不是在網址後面打一個空格
    pickVideo(res.id, { fromBareId: res.bare, searched: true });
    // 從專輯／播放清單裡點開的歌（網址帶 list=）：順便列出整個清單，可以一首一首點或整個加入歌單
    // （不自動打開，免得蓋住影片；點一下搜尋框就會出現）
    if (link && LRC.listOk(link.list)) showPlaylist(link, res.id, text, true);
    return;
  }
  if (link && (link.browse || LRC.listOk(link.list))) return showPlaylist(link, null, text);
  if (link && link.list) return notify('讀不到自動合輯（Mix）和個人清單（稍後觀看、喜歡的影片）。請貼單首歌、專輯或一般播放清單的網址。');
  if (/^https?:/i.test(text) || link) return notify('看不懂這個網址，請貼完整的 YouTube 影片網址。');
  if (!text) { $('#url').focus(); return; }
  searchYT(text);
};

// ---------- 播放清單／專輯（YouTube Music 或 YouTube 的 list= 網址）----------
// 用上方搜尋結果的同一個框列出歌曲：點一首就播放；「全部加入歌單」交給 extra.js 的 App.plImport
export let sPlaylist = null;   // { title, items }：目前框裡顯示的播放清單
export async function showPlaylist(link, cur, text, quiet) {
  const seq = ++sSeq;
  sLastQ = text; sResults = []; sSel = -1; sPlaylist = null;
  if (!quiet) $('#searchPop').hidden = false;
  $('#sStatus').textContent = link.browse || /^OLAK5uy_/.test(link.list || '') ? '讀取專輯中…' : '讀取播放清單中…';
  $('#sList').innerHTML = '';
  const qs = new URLSearchParams(link.browse ? { browse: link.browse } : { list: link.list });
  let r;
  try { r = await (await fetch('/yt/playlist?' + qs, { headers: { 'X-App': 'lyrics-player' } })).json(); }
  catch { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sPlaylist = sResults.length ? { title: r.title || '', items: sResults } : null;
  sSel = sResults.length ? Math.max(0, sResults.findIndex(v => v.id === cur)) : -1;
  const st = $('#sStatus'); st.textContent = '';
  if (!sResults.length) st.textContent = `讀不到這個播放清單${r.why ? '：' + r.why : ''}。`;
  else {
    st.append(`${r.title ? `「${r.title}」` : '播放清單'}${r.more ? `只讀到前 ${sResults.length} 首（後面的這次沒讀到）` : `共 ${sResults.length} 首`}：點一首就播放。`);
    const b = document.createElement('button');
    b.className = 'sImport'; setIcon(b, 'plus', '全部加入歌單');
    b.title = '在「學習 → 歌單」建立歌單，可以連續播放';
    b.onclick = (e) => { e.stopPropagation(); if (typeof App.plImport === 'function') App.plImport(sPlaylist.title, sPlaylist.items); closeSearch(); };
    st.appendChild(b);
  }
  if (!cur) $('#url').focus();
  renderSearch();
  if (quiet && sResults.length) {
    sLastQ = $('#url').value.trim();   // 載入影片後網址框換成了影片網址：點搜尋框時叫出這個清單
    App.toast(`這首在${r.title ? `「${r.title}」` : '播放清單'}裡（共 ${sResults.length} 首）。點搜尋框可以看整個清單。`);
  }
}

// ---------- 搜尋 YouTube ----------
export let sResults = [], sSel = -1, sSeq = 0, sLastQ = '';
export async function searchYT(q) {
  const seq = ++sSeq;
  sLastQ = q; sResults = []; sSel = -1; sPlaylist = null;
  $('#searchPop').hidden = false;
  $('#sStatus').textContent = `搜尋「${q}」中…`;
  $('#sList').innerHTML = '';
  let r;
  try { r = await (await fetch('/yt/search?q=' + encodeURIComponent(q), { headers: { 'X-App': 'lyrics-player' } })).json(); }
  catch { r = { items: [], why: '連不到程式本身（請重新開啟程式）' }; }
  if (seq !== sSeq) return;
  sResults = r.items || [];
  sSel = sResults.length ? 0 : -1;
  $('#sStatus').textContent = sResults.length
    ? `「${q}」的搜尋結果：點一部就播放${document.documentElement.classList.contains('m') ? '' : '（↑↓ 選擇、Enter 播放、Esc 關閉）'}`
    : `沒有找到影片${r.why || r.error ? '：' + (r.why || r.error) : ''}。也可以直接貼 YouTube 網址。`;
  if (document.activeElement === $('#loadBtn') && !document.documentElement.classList.contains('m')) $('#url').focus();   // 用按鈕搜尋的：↑↓、Enter、Esc 也要能用
  renderSearch();
}
export function renderSearch() {
  const ol = $('#sList'); ol.innerHTML = '';
  const lib = store.peek('library', {});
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
    if (lib[v.id]) { const tag = document.createElement('em'); tag.className = 'stag'; setIcon(tag, 'check', '已存在歌曲清單（有存好的歌詞）'); box.appendChild(tag); }
    li.append(th, box);
    li.onmouseenter = () => { sSel = i; markSearch(); };
    li.onclick = () => pickResult(i);
    ol.appendChild(li);
  });
  markSearch();
}
export function markSearch() {
  [...$('#sList').children].forEach((li, i) => li.classList.toggle('sel', i === sSel));
  const cur = $('#sList').children[sSel];
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}
export function pickResult(i) {
  const v = sResults[i]; if (!v) return;
  closeSearch();
  $('#url').blur();
  pickVideo(v.id, { searched: true });
}
export function closeSearch() { $('#searchPop').hidden = true; }
$('#url').onkeydown = (e) => {
  const open = !$('#searchPop').hidden && sResults.length > 0;
  if (e.key === 'ArrowDown' && open) { e.preventDefault(); sSel = (sSel + 1) % sResults.length; markSearch(); }
  else if (e.key === 'ArrowUp' && open) { e.preventDefault(); sSel = (sSel - 1 + sResults.length) % sResults.length; markSearch(); }
  else if (e.key === 'Escape') closeSearch();
  else if (e.key === 'Enter') {
    if (open && sSel >= 0 && $('#url').value.trim() === sLastQ) return pickResult(sSel);
    $('#loadBtn').click();
  }
};
export const reopenSearch = () => { if (sResults.length && $('#url').value.trim() === sLastQ) $('#searchPop').hidden = false; };
$('#url').onfocus = reopenSearch;
$('#url').onclick = reopenSearch;
document.addEventListener('mousedown', (e) => {
  if ($('#searchPop').hidden || !e.target.closest) return;
  if (!e.target.closest('#searchPop, #url, #loadBtn')) closeSearch();
});

// ---------- YouTube 帳號 ----------
export function reloadPlayer() {
  if (mode === 'page' && webview) { webview.reload(); return; }
  if (typeof YT === 'undefined' || !YT.Player) return;
  try { if (player && player.destroy) player.destroy(); } catch {}
  player = null; playerReady = false;
  if (!document.getElementById('player')) {
    const d = document.createElement('div'); d.id = 'player';
    $('#playerWrap').prepend(d);
  }
  if (videoId) pendingId = videoId;
  window.onYouTubeIframeAPIReady();
}
export const ytPost = async (p) => (await fetch(p, { method: 'POST', headers: { 'X-App': 'lyrics-player' } })).json();
export function paintAcct(a) {
  const el = $('#ytAcct');
  $('#ytLogin').disabled = false;
  if (!a || a.error) {
    el.className = 'muted';
    el.textContent = a && a.error ? '讀不到登入狀態：' + a.error : '讀不到登入狀態，請重新開啟程式';
    $('#ytLogin').hidden = !(a && a.error); $('#ytLogout').hidden = true;
    return;
  }
  if (a.loggedIn && a.expired) {
    $('#ytLogin').hidden = false; $('#ytLogout').hidden = false;
    el.className = 'bad';
    setIcon(el, 'warn', 'YouTube 登入過期了，請重新登入。');
    return;
  }
  $('#ytLogin').hidden = a.loggedIn; $('#ytLogout').hidden = !a.loggedIn;
  el.className = a.loggedIn ? 'ok' : 'muted';
  if (!a.loggedIn) el.textContent = '還沒登入（播放時可能會有廣告）';
  else setIcon(el, 'check', `已登入${a.name ? '：' + a.name : ''}${a.handle ? '（' + a.handle + '）' : ''}` +
      (a.premium ? '｜YouTube Premium，播放不會有廣告' : '｜如果是 Premium 會員，播放就不會有廣告'));
}
export async function loadAcct(force) {
  try { paintAcct(await ytPost('/yt/account' + (force ? '?force=1' : ''))); } catch { paintAcct(null); }
}
$('#ytLogin').onclick = async () => {
  $('#ytLogin').disabled = true;
  $('#ytAcct').className = 'muted';
  $('#ytAcct').textContent = '請在跳出來的視窗登入 Google，完成後會自動關閉…';
  let a = null;
  let waiting = true;
  const poll = setInterval(async () => {
    try {
      const m = (await (await fetch('/yt/loginmsg', { headers: { 'X-App': 'lyrics-player' } })).json()).msg;
      if (m && waiting) $('#ytAcct').textContent = m;
    } catch {}
  }, 1500);
  try { a = await ytPost('/yt/login'); }
  catch { try { a = await ytPost('/yt/account?force=1'); } catch {} }
  waiting = false; clearInterval(poll);
  paintAcct(a);
  if (a && a.loggedIn) { reloadPlayer(); App.toast('已登入 YouTube，播放器已重新載入。'); }
  else if (a && !a.error) {
    $('#ytAcct').textContent = '沒有登入：' + (a.why || '登入視窗關掉了') +
      (a.via === 'window' ? '。（找不到 Chrome 或 Edge，改用內建視窗，Google 可能會擋。）' : '。');
  }
};
$('#ytLogout').onclick = async () => {
  if (!await confirmAsk('要登出這個程式裡的 YouTube 帳號嗎？', '登出')) return;
  let a = null;
  try { a = await ytPost('/yt/logout'); } catch {}
  paintAcct(a);
  reloadPlayer();
};
loadAcct();

// 在「編輯／貼上歌詞」打字或貼上：還在自動找的歌詞就不要再蓋掉這裡的內容
$('#lrcText').addEventListener('input', () => { if (autoWant) autoWant.userPicked = true; });
// 貼上／開啟的歌詞：Lyricsfile（YAML）或 LRC／純文字都可以
export function parseLyricsText(text) {
  if (typeof Lyricsfile !== 'undefined' && Lyricsfile.looksLike(text)) {
    const r = Lyricsfile.parse(text);
    return { lines: r.lines, lf: r };
  }
  return { lines: LRC.parse(text), lf: null };
}
$('#applyBtn').onclick = () => {
  let parsed;
  try { parsed = parseLyricsText($('#lrcText').value); }
  catch (e) { return notify(String(e && e.message || e)); }
  const lf = parsed.lf;
  if (lf && lf.instrumental && !lf.lines.some(l => l.text)) return notify('這份 Lyricsfile 標成純音樂（instrumental），沒有歌詞。');
  if (lf && !lf.lines.length) return notify('這份 Lyricsfile 裡沒有歌詞。');
  setInfo(lf ? { source: `Lyricsfile${lf.wordLines ? '（逐字時間）' : ''}`, ...(lf.meta.title ? { track: String(lf.meta.title) } : {}), ...(lf.meta.artist ? { artist: String(lf.meta.artist) } : {}), ...(lf.meta.album ? { album: String(lf.meta.album) } : {}) } : { source: '自己貼上' });
  const before = lines;
  const c = cleanLyrics(parsed.lines, lf ? 'Lyricsfile ' : '貼上的歌詞');
  remapDictKeys(before, lines);
  markDirty();
  if (lf) {
    const n = lines.filter(l => LRC.wordsOk(l)).length;
    const msg = `已套用 Lyricsfile（${lines.length} 行${n ? `，其中 ${n} 行有逐字時間，演唱進度會照實際唱的時間一個字一個字亮` : '，沒有逐字時間，演唱進度用估計的'}）。${cleanNote(c)}`;
    setTimeout(() => notify(msg), 0);
  } else if (c.removed) setTimeout(() => notify(cleanNote(c)), 0);
  showTab(lines.length && lines[0].time === null ? 'sync' : 'view');
  if (lines.length && lines[0].time === null) { renderSync(); App.emit('needTiming', 'paste'); }   // aialign.js：可以自動用 AI 對時
};
$('#openFileBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $('#lrcText').value = LRC.decode(await f.arrayBuffer()); e.target.value = '';
  if (autoWant) autoWant.userPicked = true;   // 跟自己打字一樣：還在自動找的歌詞不要再蓋掉
};
function downloadText(text, name, type) {
  const blob = new Blob([text], { type: (type || 'text/plain') + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#saveFileBtn').onclick = () => downloadText($('#lrcText').value, `${videoId || 'lyrics'}.lrc`);
// 另存 Lyricsfile：用目前套用中的歌詞（含逐字時間），「歌詞時間微調」直接算進時間裡
$('#saveLfBtn').onclick = () => {
  if (!lines.length || !lines.some(l => l.text)) return notify('還沒有歌詞可以匯出。');
  if (lines[0].time === null) return notify('這份歌詞沒有時間軸，請先用「打拍對時」加上時間。');
  const title = info.track || info.title || '';
  const text = Lyricsfile.stringify(lines, {
    title, artist: info.artist || '', album: info.album || '',
    durationSec: videoDuration() || info.lyricDur || 0, offsetSec: offset, language: 'ja',
  });
  // 檔名跟「另存 .lrc 檔」一樣用影片 ID（中文／日文檔名在下載時可能被換成「download」），存檔視窗裡可以再改名
  downloadText(text, `${videoId || 'lyrics'}.lyricsfile.yaml`, 'application/yaml');
};

// ---------- 歌曲資訊（左下） ----------
export var info = {};
export function setInfo(patch) { info = { ...info, ...patch }; renderInfo(); }
export function renderInfo() {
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

// ---------- 找歌詞（LRCLIB） ----------
export let autoFoundFor = null;
export let findResults = [];
export let appliedIdx = -1;

export function pageTitle() {
  let t = '';
  try { t = webview ? webview.getTitle() : ''; } catch { /* webview 還沒接好時 getTitle 會丟錯 */ }
  t = String(t || '').replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
  return t === 'YouTube' || /^(https?:\/\/)?(www\.)?youtube\.com\//.test(t) ? '' : t;   // 還沒載入完：標題是網站名或網址
}
// 內嵌播放器目前的影片資料；剛換歌時播放器給的可能還是上一部的，這時回 null
export function embedData() {
  const d = (playerReady && player.getVideoData && player.getVideoData()) || {};
  return d.video_id && d.video_id !== videoId ? null : d;
}
export function videoDuration() {
  if (mode === 'page') return isFinite(pageState.d) ? pageState.d || 0 : 0;
  return playerReady && player.getDuration ? player.getDuration() || 0 : 0;
}
export function autoFindFromEmbed(tries = 0) {
  const d = embedData(), id = videoId;
  // 還是上一部的資料：等一下再看（最多 10 秒），不要拿上一首的標題去找歌詞
  if (!d) { if (tries < 20) setTimeout(() => { if (id === videoId && mode === 'embed') autoFindFromEmbed(tries + 1); }, 500); return; }
  if (!d.title) return;
  autoFind(d.title, d.author, player.getDuration ? player.getDuration() : 0);
}
export function autoFindFromPage() {
  const title = pageTitle();
  if (!title) return;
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
export const ytmInfo = (id) => ytmGet('/yt/music/info?id=' + encodeURIComponent(id));
export const ytmFind = (track, artist) => ytmGet('/yt/music/find?' + new URLSearchParams({ track: track || '', artist: artist || '' }));
// YouTube Music 認得這首歌（歌曲或官方 MV），歌名歌手就不用從影片標題猜。
// 但官方上傳的動畫 OP、宣傳影片等，YouTube Music 給的「歌名」常常還是整串影片標題：這種還是照原本的方式（AI／拆標題）
export const ytmClean = (m) => !!(m && m.title && m.artist && /^(ATV|OMV|OFFICIAL_SOURCE_MUSIC)$/.test(m.type || '') && !LRCLIB.isLong(m.title));
// 換成跟 LRCLIB 結果一樣的格式，才能放在同一個清單排序、套用
export function ytmEntry(m) {
  const ly = m.lyrics || {};
  return {
    id: 'ytm:' + m.id, src: 'ytm', ytmType: m.type || '', ytmSource: ly.source || '',
    trackName: m.title || '', artistName: m.artist || '', albumName: m.album || '', duration: m.length || 0,
    syncedLyrics: ly.synced || null, plainLyrics: ly.plain || '', instrumental: false,
  };
}
// 給 LRCLIB.find 用：某個歌名在 YouTube Music 的歌曲版。這部影片自己就有時間軸歌詞時不用另外找
const ytmSong = (id) => async (track, artist) => {
  const own = id ? await ytmInfo(id) : null;
  if (own && own.lyrics && own.lyrics.synced) return null;
  const f = await ytmFind(track, artist);
  return f && f.lyrics && f.id !== id ? ytmEntry(f) : null;
};

// ---------- 影片字幕（有時間的字幕）→ 歌詞 ----------
// /yt/captions?id= → { ok, all: [{ lang, name, asr }], tracks: [{ lang, name, asr, cues: [{ s, e, text, segs }] }] }
// 人工上傳的日文字幕：直接當歌詞。其他語言的人工字幕：只用時間（自動產生、自動翻譯的字幕都不用），歌詞文字用 LRCLIB／YouTube Music 找到的那份
// （跟「不用影片字幕做中文翻譯」不衝突：這裡只拿來當歌詞來源和時間）
export const ccInfo = (id) => ytmGet('/yt/captions?id=' + encodeURIComponent(id));
const ccJa = (cc) => (cc && cc.tracks || []).find(t => !t.asr && /^ja/i.test(t.lang));
const ccLangName = (t) => (t.name || t.lang || '') + (t.asr ? '（自動產生）' : '');
// 人工上傳的中文字幕 → 中文翻譯（自動翻譯的字幕不在清單裡；自動產生的字幕不算）。照時間對到目前的歌詞
// → { map, src } 或 null。src.type 'ytcc'，sig 記住是哪份歌詞（換了歌詞就不適用）
const zhPref = (l) => { const i = ['zh-tw', 'zh-hant', 'zh-hk', 'zh', 'zh-cn', 'zh-hans', 'zh-sg'].indexOf(String(l).toLowerCase()); return i < 0 ? 99 : i; };
export async function ccZh(id) {
  if (!id || typeof CCAlign === 'undefined' || !lines.length) return null;
  const cc = await ccInfo(id);
  if (id !== videoId || !cc || !cc.tracks) return null;
  const zh = cc.tracks.filter(t => !t.asr && /^zh/i.test(t.lang)).sort((a, b) => zhPref(a.lang) - zhPref(b.lang))[0];
  if (!zh) return null;
  const r = CCAlign.zhFromCues(lines, zh.cues, offset);
  if (!r) return null;
  return { map: r.map, src: { type: 'ytcc', label: `影片的中文字幕「${ZhTw.text(zh.name || zh.lang)}」（上傳者附的）`, hit: r.hit, total: r.total, sig: lyricSig() } };
}

// 這部影片的字幕做成的候選（放在清單最前面）
async function ccCands(id, want, list) {
  if (!id || typeof CCAlign === 'undefined') return [];
  const cc = await ccInfo(id);
  if (!cc || !cc.tracks || !cc.tracks.length) return [];
  const dur = want.duration || 0;
  const ja = ccJa(cc);
  const jaLines = ja ? CCAlign.fromJaCues(ja.cues) : null;
  if (jaLines) {
    const last = jaLines[jaLines.length - 1].time;
    return [{
      id: 'cc:ja:' + id, src: 'cc', ccKind: 'ja', ccTrack: ccLangName(ja), pin: true,
      trackName: want.track || info.track || '', artistName: want.artist || info.artist || '', albumName: '',
      duration: dur || Math.round(last + 5), syncedLyrics: LRC.stringify(jaLines),
      plainLyrics: jaLines.map(l => l.text).join('\n'), instrumental: false,
    }];
  }
  // 只拿時間：對上 LRCLIB／YouTube Music 找到的那份歌詞
  const bi = LRCLIB.basePick(list, want);
  const base = list[bi];
  if (!base) return [];
  const text = base.syncedLyrics || base.plainLyrics;
  if (!text || foundWordLines(base)) return [];   // 有逐字時間的就不動它
  const tracks = cc.tracks.filter(t => t !== ja && !t.asr);   // 自動產生的字幕時間不準，不用
  const baseLines = LRC.parse(text);
  if (baseLines.some(l => LRC.wordsOk(l))) return [];   // Enhanced LRC 的逐字時間也一樣不動
  const r = CCAlign.align(baseLines, tracks);
  if (!r) return [];
  return [{
    ...base, id: 'cc:' + base.id, src: 'cc', ccKind: 'time', baseSrc: base.src || 'lrclib', pin: true,
    ccTrack: ccLangName(r.track), ccHow: r.how,
    syncedLyrics: LRC.stringify(r.lines), plainLyrics: base.plainLyrics || r.lines.map(l => l.text).join('\n'),
  }];
}

export let autoWant = null;
export const autoFails = new Map();   // 影片 ID → 自動找歌詞連線失敗幾次（失敗可以再試，但最多 3 次）
export let autoAppliedSig = null;     // 自動套用的那份歌詞（使用者改過就不要再自動換）
let guessArtist = null;               // 歌手欄現在的值是程式從標題猜的（不是使用者填的、YouTube Music 或 AI 認的）：搜尋時先只用歌名
export async function autoFind(title, author, duration) {
  const id = videoId;
  if (!id || autoFoundFor === id) return;
  autoFoundFor = id;
  findBusy++;
  try { await autoFindRun(id, title, author, duration); }
  finally { findBusy--; }
}
async function autoFindRun(id, title, author, duration) {
  const sig0 = lyricSig(), seq0 = findSeq;
  const want = LRCLIB.parseTitle(title, author);
  want.duration = Math.round(duration) || 0;
  if (store.peek('library', {})[id]) return;
  setInfo({ title, track: info.track || want.track, artist: info.artist || want.artist });
  $('#fTrack').value = want.track; $('#fArtist').value = guessArtist = want.artist;
  want.title = title; want.author = author || '';
  // 開始找之前就有使用者自己的歌詞（先貼歌詞才載入影片、或連線失敗後自己貼了再重試）：只列出結果，不要套用
  autoWant = { id, want, author: author || '', userPicked: hasLyrics() || !!(autoWant && autoWant.id === id && autoWant.userPicked) };
  // 先問 YouTube Music：歌曲、官方 MV 的歌名歌手是乾淨的（不用從「【MV】歌手『歌名』Official…」去猜）
  $('#fStatus').textContent = '向 YouTube Music 查歌名、歌手…';
  ccInfo(id);   // 影片的字幕等一下也要用（runFind）：現在就一起問，不要一個等一個
  const ym = await ytmInfo(id);
  if (id !== videoId) return;
  const clean = ytmClean(ym);
  if (clean) {
    want.track = ym.title; want.artist = ym.artist; want.title = ''; want.author = '';
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist; guessArtist = null;
    setInfo({ track: ym.title, artist: ym.artist, album: ym.album || info.album || '' });
  }
  // 長標題：先請 AI 分出歌名和歌手（沒設定 AI、關掉、失敗或逾時就照原本的規則拆；YouTube Music 已經認得就不用）
  if (!clean && LRCLIB.isLong(title)) {
    const t = await askAiSongName(title, author, want.duration);
    if (id !== videoId) return;
    if (t) {
      const guessed = info.track === want.track && info.artist === want.artist;
      const plan = await LRCLIB.aiPlan(t, title, author, romaOf);
      if (id !== videoId) return;
      Object.assign(want, plan);
      $('#fTrack').value = want.track; $('#fArtist').value = want.artist; guessArtist = null;
      if (guessed) setInfo({ track: want.track, artist: want.artist });
    }
  }
  if (findSeq !== seq0) return;   // 這段時間使用者自己按了搜尋：以自己搜尋的為準，不要蓋掉
  const mine = findSeq + 1;
  const list = await runFind(want);
  if (findSeq !== mine) return;
  if (!list && id === videoId) {   // 連線失敗：之後播放狀態改變時再試（最多 3 次）
    const n = (autoFails.get(id) || 0) + 1; autoFails.set(id, n);
    if (n < 3) autoFoundFor = null;
  }
  if (id !== videoId || !list) return;
  if (list.want) {
    const guessed = info.track === want.track && info.artist === want.artist;
    want.track = list.want.track; want.artist = list.want.artist;
    $('#fTrack').value = want.track; $('#fArtist').value = want.artist;
    guessArtist = clean || want.hints ? null : want.artist;
    if (guessed) setInfo({ track: want.track, artist: want.artist });
  }
  const i = LRCLIB.pick(list, want);
  // 搜尋的這幾秒內使用者自己貼了歌詞、調了時間：不要蓋掉
  const untouched = !autoWant.userPicked && lyricSig() === sig0;
  if (i >= 0 && untouched) applyFound(i, true);
  else if (list.length && untouched) $('#nowLine').textContent = `找到 ${list.length} 筆可能的歌詞，到「找歌詞」分頁選一個。`;
}

// 問 AI（最多等 20 秒）；換歌時取消
let aiNameAbort = null;
export async function askAiSongName(title, author, duration) {
  if (typeof App.aiSongName !== 'function') return null;
  if (aiNameAbort) aiNameAbort.abort();
  const ac = aiNameAbort = new AbortController();
  const stop = () => ac.abort();
  const timer = setTimeout(stop, 20000);
  App.on('videoChange', stop);
  const status = $('#fStatus');
  try { return await App.aiSongName(title, author, duration, ac.signal); }
  catch { return null; }
  finally {
    clearTimeout(timer);
    if (App.off) App.off('videoChange', stop);
    if (aiNameAbort === ac) aiNameAbort = null;
    if (status.textContent.startsWith('AI 正在')) status.textContent = '';
  }
}

export function refineByDuration() {
  const d = Math.round(videoDuration());
  if (!d || !autoWant || autoWant.id !== videoId || autoWant.want.duration || !findResults.length) return;
  autoWant.want.duration = d;
  const applied = findResults[appliedIdx];
  findResults = LRCLIB.rank(findResults, autoWant.want);
  appliedIdx = applied ? findResults.indexOf(findResults.find(r => r.id === applied.id)) : -1;
  renderFound(appliedIdx);
  if (autoWant.userPicked || songDirty || (lines.length && lyricSig() !== autoAppliedSig)) return;
  const i = LRCLIB.pick(findResults, autoWant.want);
  if (i >= 0 && i !== appliedIdx) applyFound(i, true);
}

// 歌名、歌手 → 羅馬拼音（夜に駆ける → yoru ni kakeru），給找歌詞用。振假名字典還沒載好就等一下（最多 8 秒），還是沒有就不用拼音找
export async function romaOf(text) {
  if (typeof Romaji === 'undefined' || !text) return '';
  for (let i = 0; i < 160 && !tkReady; i++) await new Promise(r => setTimeout(r, 50));
  try { const toks = await tokenizeAsync(text); return toks && toks.length ? Romaji.fromTokens(toks) : ''; } catch { return ''; }
}

let findSeq = 0;   // 自動找和手動搜尋可能同時在跑：以最後開始的那次為準
export async function runFind(want) {
  const seq = ++findSeq;
  const status = $('#fStatus');
  if (!want.track) { status.textContent = '請輸入歌名。'; return null; }
  status.textContent = `搜尋中：${want.track}${want.artist ? ' / ' + want.artist : ''}…`;
  $('#fResults').innerHTML = '';
  const id = videoId;
  if (id) { ytmInfo(id); ccInfo(id); }   // 這部影片自己的 YouTube Music 歌詞、字幕：跟 LRCLIB 同時問
  let lrcErr = null;
  // 先放在區域變數：搜尋還沒回來就換歌時，不能把上一首的結果蓋到 findResults（refineByDuration 會拿去套用）
  let found;
  try {
    found = await LRCLIB.find({ ...want, roma: romaOf, ytm: ytmSong(id) });
    lrcErr = found.error || null;   // LRCLIB 連不上，但 YouTube Music 有找到
  } catch (err) {
    found = []; lrcErr = err;
  }
  if (id !== videoId || seq !== findSeq) return null;
  findResults = found;
  // 這部影片自己的 YouTube Music 歌詞放前面：排序條件都一樣時優先
  const keep = { want: found.want, tried: found.tried, names: found.names, roma: found.roma };
  const w0 = found.want || want;
  const own = id ? await ytmInfo(id) : null;
  if (id !== videoId || seq !== findSeq) return null;
  if (own && own.lyrics) findResults = Object.assign(LRCLIB.rank([ytmEntry(own), ...findResults], { ...w0, duration: want.duration }), keep);
  // 影片本身的字幕（日文字幕直接當歌詞；其他字幕拿時間對上面找到的歌詞）
  if (id) {
    status.textContent = '看看影片有沒有字幕…';
    const ccE = await ccCands(id, { ...w0, title: want.title, author: want.author, duration: want.duration }, findResults).catch(() => []);
    if (id !== videoId || seq !== findSeq) return null;
    if (ccE.length) {
      findResults = Object.assign(LRCLIB.rank([...ccE, ...findResults], { ...w0, duration: want.duration }), keep);
    }
  }
  if (lrcErr && !findResults.length) {
    status.textContent = `連不到 LRCLIB（${lrcErr.message}）。檢查網路後再按一次搜尋。`;
    $('#findTab').textContent = '找歌詞';
    return null;
  }
  renderFound();
  const fw = findResults.want;
  const used = fw && fw.byAi
    ? `（AI 從影片標題認出「${fw.track}${fw.artist ? ' / ' + fw.artist : ''}」）`
    : fw && (fw.track !== want.track || fw.artist !== want.artist || (want.hints && want.hints.length))
      ? `（用「${fw.track}${fw.artist ? ' / ' + fw.artist : ''}」找到的結果最好）` : '';
  const romaNote = findResults.roma ? `（也用拼音「${findResults.roma}」搜尋）` : '';
  const ytmN = findResults.filter(r => r.src === 'ytm').length;
  const ccR = findResults.find(r => r.src === 'cc');
  const ytmNote = (ytmN ? `（其中 ${ytmN} 筆來自 YouTube Music）` : '') +
    (ccR ? (ccR.ccKind === 'ja' ? '（第一筆是這部影片的日文字幕）' : `（第一筆用了這部影片的字幕「${ccR.ccTrack}」的時間）`) : '');
  const from = [ytmN && 'YouTube Music', ccR && '影片字幕'].filter(Boolean).join('和');
  status.textContent = (lrcErr ? `LRCLIB 連不上（${lrcErr.message}）${from ? `，只列出${from}的歌詞` : ''}。` : '') + (findResults.length
    ? `找到 ${findResults.length} 筆${ytmNote}${used}${romaNote}，點一筆套用（綠色「同步」＝有時間軸）。`
    : `沒找到${romaNote}。試試只填歌名、用日文原名，或到「設定 → 編輯／貼上歌詞」貼上。`);
  return findResults;
}

export function mmss(sec) { sec = Math.round(sec || 0); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }

export function renderFound(applied = -1) {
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
    tag.textContent = r.instrumental ? '純音樂' : foundWordLines(r) ? '逐字同步' : r.syncedLyrics ? '同步' : r.plainLyrics ? '純文字' : '無歌詞';
    const lang = document.createElement('span');
    if (!r.instrumental && (r.syncedLyrics || r.plainLyrics)) {
      if (!r.ja) { lang.className = 'tag nonja'; lang.textContent = '非日文'; }
      else if (r._mixed ?? (r._mixed = !!LyricClean.clean(LRC.parse(r.syncedLyrics || r.plainLyrics)).removed)) { lang.className = 'tag'; lang.textContent = '日文＋翻譯'; lang.title = '套用時會拿掉翻譯，中文翻譯另外存起來'; }
      else { lang.className = 'tag'; lang.textContent = '日文'; }
    }
    const src = document.createElement('span');
    if (r.src === 'cc') {
      src.className = 'tag ytm'; src.textContent = r.ccKind === 'ja' ? 'YouTube 日文字幕' : 'YouTube 字幕時間';
      src.title = r.ccKind === 'ja' ? '影片上傳者附的日文字幕，直接當歌詞'
        : `歌詞文字來自 ${r.baseSrc === 'ytm' ? 'YouTube Music' : 'LRCLIB'}，時間用影片字幕「${r.ccTrack}」對上`;
    } else if (r.src === 'ytm') {
      src.className = 'tag ytm'; src.textContent = 'YouTube Music';
      src.title = [r.ytmType === 'ATV' ? '歌曲版' : r.ytmType === 'OMV' ? '官方 MV' : '', r.ytmSource].filter(Boolean).join('・');
    }
    const peek = document.createElement('div'); peek.className = 'peek';
    peek.textContent = (r.plainLyrics || '').split('\n').filter(Boolean).slice(0, 2).join('\n');
    li.append(name, meta, src, tag, lang, peek);
    li.tabIndex = 0; li.setAttribute('role', 'button');
    li.onclick = async () => {
      if (!await replaceSavedOk(r)) return;
      if (autoWant) autoWant.userPicked = true; applyFound(findResults.indexOf(r), false);
    };
    li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); li.click(); } };
    ol.appendChild(li);
  });
}

// 已存進歌曲清單的歌：點別筆歌詞會蓋掉存好的歌詞和時間微調，內容不一樣時先問
export async function replaceSavedOk(r) {
  const s = videoId && store.peek('library', {})[videoId];
  const text = r.syncedLyrics || r.plainLyrics;
  const wl = foundWordLines(r);
  if (!s || (!text && !wl)) return true;
  const lrc = LRC.stringify(LyricClean.clean(wl ? copyLines(wl) : LRC.parse(text)).lines);
  if (lrc === s.lrc && !(s.offset || 0)) return true;
  const id = videoId;
  const ok = await confirmAsk('要用這筆歌詞取代已儲存的歌詞和時間嗎？', '取代');
  return ok && id === videoId;
}

// LRCLIB 的結果如果附了 Lyricsfile 而且有逐字時間，就用它（演唱進度可以一個字一個字照實際時間亮）
export function foundWordLines(r) {
  if (!r || typeof r.lyricsfile !== 'string' || !r.lyricsfile.trim() || r.lyricsfile.length > 2e6 || typeof Lyricsfile === 'undefined') return null;
  if (r._lfLines !== undefined) return r._lfLines;
  let out = null;
  try { const p = Lyricsfile.parse(r.lyricsfile); if (p.wordLines && p.lines.length) out = p.lines; } catch { /* 讀不懂就照舊用 LRC */ }
  Object.defineProperty(r, '_lfLines', { value: out, enumerable: false, writable: true });
  return out;
}
const copyLines = (ls) => ls.map(l => (l.words ? { ...l, words: l.words.map(w => ({ ...w })) } : { ...l }));
export function applyFound(i, auto) {
  const r = findResults[i]; if (!r) return;
  const text = r.syncedLyrics || r.plainLyrics;
  const wl = foundWordLines(r);
  if (!text && !wl) return notify('這筆沒有歌詞內容（可能是純音樂）。');
  const SRC = r.src === 'cc' ? (r.ccKind === 'ja' ? 'YouTube 日文字幕' : `${r.baseSrc === 'ytm' ? 'YouTube Music' : 'LRCLIB'} 歌詞＋影片字幕時間`)
    : r.src === 'ytm' ? 'YouTube Music' : 'LRCLIB';
  const before = lines;
  const c = cleanLyrics(wl ? copyLines(wl) : LRC.parse(text), r.src === 'cc' ? SRC : SRC + ' 歌詞');
  setOffset(0);
  appliedIdx = i;
  if (auto) autoAppliedSig = lyricSig(); else { remapDictKeys(before, lines); markDirty(); }   // 換成別的版本：聽寫成績跟著搬到新時間
  renderFound(i);
  // 自動套用、但歌手對不上：多半是翻唱，照樣套用，也不用提醒（使用者 2026-12-24 要求）；只用來決定歌手名稱要不要換。
  // 這部影片自己的日文字幕、YouTube Music 歌詞不用比
  const otherArtist = auto && autoWant && r.artistName && r.ccKind !== 'ja' && !String(r.id).endsWith('ytm:' + videoId)
    && !LRCLIB.artistOk(r, { artist: autoWant.want.artist, title: info.title, author: autoWant.author });
  // 原本的歌手可靠（YouTube Music 或 AI 認的，或寫在影片標題裡）就不要換掉；只是拿頻道名猜的，用歌詞庫的
  const sure = otherArtist && info.artist && (guessArtist === null || LRCLIB.norm(info.title).includes(LRCLIB.norm(info.artist)));
  // 用拼音找到的：歌名原本是日文就留著，不要換成拼音
  const jp = /[\u3040-\u30ff\u3400-\u9fff]/, keepName = r.roma && jp.test(info.track || '') && !jp.test(r.trackName || '');
  setInfo({ track: keepName ? info.track : r.trackName, artist: (keepName || sure) && info.artist ? info.artist : r.artistName, album: r.albumName || '', lyricDur: r.duration || 0,
    source: `${SRC}（${wl ? '逐字時間' : r.syncedLyrics ? '有時間軸' : '純文字'}）` });
  const who = `${r.trackName} / ${r.artistName}`;
  if (!r.syncedLyrics && !wl) {
    $('#fStatus').textContent = `已套用「${who}」，但沒有時間軸，請用「打拍對時」加上時間。${cleanNote(c)}`;
    showTab('sync'); renderSync();
    App.emit('needTiming', 'found');   // aialign.js：可以自動用 AI 對時
    return;
  }
  const ccNote = r.src !== 'cc' ? '' : r.ccKind === 'ja' ? `字幕：${r.ccTrack}。`
    : `時間來自影片字幕「${r.ccTrack}」${r.ccHow === 'lines' ? '（大致對上，可能要微調）' : ''}。`;
  $('#fStatus').textContent = `已${auto ? '自動' : ''}套用「${who}」（來源：${SRC}${r.ytmSource ? '・' + r.ytmSource : ''}）。${ccNote}${cleanNote(c)}時間不準用「歌詞時間微調」，歌詞不對就點別筆。`;
  if (auto) $('#nowLine').textContent = `已自動找到歌詞：${who}（${SRC}）`;
  if (!auto) showTab('view');
}

$('#fSearch').onclick = async () => {
  findBusy++;
  try { return await manualFind(); }
  finally { findBusy--; }
};
async function manualFind() {
  if (autoWant) autoWant.userPicked = true;
  const want = { track: $('#fTrack').value.trim(), artist: $('#fArtist').value.trim(), duration: Math.round(videoDuration()) || 0 };
  // 正在播的影片標題：同名的歌很多、又沒填歌手時，用標題裡的歌手來分
  if (videoId && info.title) want.video = { title: info.title, author: autoWant && autoWant.id === videoId ? autoWant.author : '' };
  if (want.artist && want.artist === guessArtist) want.artistGuess = true;
  // 歌名欄貼的是整串長標題：也先請 AI 分出歌名和歌手
  if (want.track && LRCLIB.isLong(want.track)) {
    const id = videoId;
    const t = await askAiSongName(want.track, want.artist, want.duration);
    if (id !== videoId) return;
    if (t) {
      const title = want.track, author = want.artist;
      const plan = await LRCLIB.aiPlan(t, title, author, romaOf);
      if (id !== videoId) return;
      Object.assign(want, plan, { title, author, artistKnown: want.artistGuess ? '' : author });
      $('#fTrack').value = want.track; $('#fArtist').value = want.artist; guessArtist = null;
      const list = await runFind(want);
      // 最後用的是別的歌名（例如標題裡的日文歌名）：欄位跟著換；這段時間使用者自己改過就不動
      if (list && list.want && id === videoId && $('#fTrack').value === want.track && $('#fArtist').value === want.artist) {
        $('#fTrack').value = list.want.track; $('#fArtist').value = list.want.artist;
      }
      return list;
    }
  }
  return runFind(want);
}
$('#fArtist').addEventListener('input', () => { guessArtist = null; });
for (const el of ['#fTrack', '#fArtist']) $(el).onkeydown = (e) => { if (e.key === 'Enter') $('#fSearch').click(); };

// ---------- 打拍對時 ----------
export function renderSync() {
  const src = syncing ? syncing.lines : lines;
  const ol = $('#syncList'); ol.innerHTML = '';
  src.forEach((l, i) => {
    const li = document.createElement('li');
    if (l.time !== null) li.classList.add('done');
    if (syncing && i === syncing.next) li.classList.add('next');
    const sp = document.createElement('span'); sp.className = 't';
    sp.textContent = l.time !== null ? LRC.fmt(l.time).slice(1, -1) : '--:--.--';
    li.appendChild(sp);
    li.appendChild(document.createTextNode(l.text));
    ol.appendChild(li);
  });
  const nx = ol.querySelector('.next'); if (nx) nx.scrollIntoView({ block: 'center' });
}
$('#syncStart').onclick = () => {
  if (!lines.length) return notify('請先貼上歌詞並按「套用歌詞」。');
  if (!videoId) return notify('請先載入影片。');
  syncing = { lines: lines.map(l => ({ time: null, text: l.text })), next: 0, offset };
  if (autoWant) autoWant.userPicked = true;   // 對時途中不要被自動找到的歌詞換掉
  setOffset(0);   // 重新打點記的是影片的原始時間，舊的微調不能再疊上去
  renderSync();
  seek(0);
  document.activeElement.blur();
};
$('#syncDone').onclick = async () => {
  if (!syncing) return;
  const cur = syncing;
  const done = syncing.lines.filter(l => l.time !== null);
  if (!done.length) { setOffset(syncing.offset); syncing = null; renderSync(); showTab('view'); showToast('一行都沒有打點，保留原本的歌詞。'); return; }
  const rest = syncing.lines.filter(l => l.time === null);
  if (rest.length && !await confirmAsk(`還有 ${rest.length} 行沒打點，這些行會被丟掉。確定完成？`, '完成')) return;
  if (syncing !== cur) return;   // 等對話框時換歌了（歌單自動播下一首）：不要把這份歌詞套到別首
  syncing = null;
  const before = lines;
  setLines(done);
  remapDictKeys(before, lines);
  markDirty();
  renderSync();
  showTab('view');
};
// 換歌、或對時到一半換了別份歌詞：這次對時作廢（不然歌詞會停住不跟著播，按「完成」還會換回舊的歌詞）
for (const ev of ['videoChange', 'linesChange']) App.on(ev, () => { if (syncing) { syncing = null; renderSync(); } });
document.addEventListener('keydown', (e) => {
  if (dictActive()) return dictKey(e);
  if (!syncing || !$('#sync').classList.contains('active') || keyTaken(e)) return;
  if (e.key === ' ' || e.key === 'ArrowDown') {
    e.preventDefault();
    if (e.repeat) return;   // 按住不放的自動重複不算，不然後面好幾行會被一次打完
    if (syncing.next < syncing.lines.length) { syncing.lines[syncing.next++].time = Math.round(now() * 100) / 100; renderSync(); }
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    if (syncing.next > 0) { syncing.lines[--syncing.next].time = null; renderSync(); }
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault(); seek(now() - 3);
  }
});

// 換歌前：改過的歌詞／時間還沒存。已在歌曲清單的直接更新；不在清單的問一次
export async function saveIfDirty() {
  if (!songDirty || !videoId || !hasLyrics()) { songDirty = false; return; }
  const inLib = !!store.peek('library', {})[videoId];
  if (inLib || await confirmAsk('這首的歌詞或時間改過，要存進歌曲清單嗎？', '儲存')) saveSong();
  songDirty = false;
}
App.saveIfDirty = saveIfDirty;
window.addEventListener('beforeunload', () => {
  if (songDirty && videoId && hasLyrics() && store.peek('library', {})[videoId]) saveSong();
});
// 關視窗前主程式會先呼叫這個（main.js 的 close），等資料真的寫進檔案才關：
//  - 改過、但不在歌曲清單的歌：回傳 'ask'，主程式問要不要存，再用 'save'／'discard' 呼叫一次
//  - 回傳 'ok'（都寫好了）或 'fail'（有資料沒寫成功，主程式會問要不要照樣關）
window.__kkBeforeClose = async (choice) => {
  const unsaved = songDirty && videoId && hasLyrics();
  if (!choice && unsaved && !store.peek('library', {})[videoId]) return 'ask';
  if (unsaved && (choice === 'save' || store.peek('library', {})[videoId])) saveSong();
  if (choice === 'discard') songDirty = false;
  App.emit('beforeClose');   // 例如 study.js 存學習紀錄
  if (!dataOk || dataBroken) return 'ok';
  return (await flushData()) ? 'ok' : 'fail';
};

// ---------- 很長的清單（單字本、歌單、學習紀錄） ----------
// items：[{ key, sig, make, update }]，照順序放進 box。畫面看得到的（前 first 個）馬上畫，其他的分批趁空檔補上，
// 所以打開幾千個單字的單字本不會卡住；重畫時 sig 沒變的那一列沿用原本的元素（捲動位置、焦點都不會跑掉）。
//   make()：做一列新的；update(元素)：每次重畫都叫（只有會隨時間變的部分）
// first：馬上畫幾個；rest：之後每一批最多做幾毫秒（表格每次加列都要整張重新排版，剩下的一次加完）
const LISTS = new Map();   // box → { rows: Map key → { el, sig }, job, first }
export function fillList(box, items, first = 40, rest = 6) {
  let L = LISTS.get(box);
  if (!L) LISTS.set(box, L = { rows: new Map(), job: 0 });
  L.first = first;
  const job = ++L.job, keep = new Set(), used = new Set();
  items.forEach((it, k) => {
    if (used.has(it.key)) it.key += '\0' + k;   // 重複的鍵（匯入的資料）：各自一列
    used.add(it.key);
    const r = L.rows.get(it.key);
    if (r && r.sig === it.sig && !r.el.classList.contains('editing')) keep.add(r.el);
  });
  const drop = [...box.childNodes].filter(n => !keep.has(n));
  if (drop.length > 50 && drop.length > box.childNodes.length / 2) {
    // 大部分都不要了：先藏起來再全部清掉、放回要留的，比一個一個拿掉快很多（只重算樣式，不會動到捲動位置）
    const was = box.style.display;
    box.style.display = 'none'; void getComputedStyle(box).display;
    box.replaceChildren(); box.style.display = was;
  } else for (const n of drop) n.remove();
  if (L.rows.size > items.length + 8000) for (const k of [...L.rows.keys()]) if (!used.has(k)) L.rows.delete(k);   // 用不到的列不要一直留著
  let i = 0, at = box.firstChild;
  // 最多做 ms 毫秒、放進 max 列（本來就在原位的不算），全部做完回傳 true
  const run = (ms, max) => {
    const t = performance.now();
    for (let put = 0; i < items.length; i++) {
      if (put >= max || (put && i % 8 === 0 && performance.now() - t > ms)) return false;
      const it = items[i];
      let r = L.rows.get(it.key);
      if (!r || r.sig !== it.sig || (!keep.has(r.el) && r.el.classList.contains('editing'))) L.rows.set(it.key, r = { el: it.make(), sig: it.sig });
      if (it.update) it.update(r.el);
      if (r.el === at) at = at.nextSibling; else { box.insertBefore(r.el, at); put++; }
    }
    return true;
  };
  L.step = (max) => L.job !== job || run(Infinity, max);
  const more = () => { if (L.job === job && !run(rest, Infinity)) soon(more); };
  if (!run(Infinity, first)) soon(more);
}
// 幾個分頁共用同一個捲軸（原版的「學習」）：換分頁後要停在原本的位置，先把清單補到那麼長
function fillTo(scroller, top) {
  for (const [box, L] of LISTS) if (box.offsetParent && scroller.contains(box)) while (scroller.scrollHeight - scroller.clientHeight < top && !L.step(100));
  scroller.scrollTop = top;
}
// 離開分頁：沒有捲動過的長清單只留前面幾列（其他的留在記憶體），下次打開才不用整串重新排版
function trimLists() {
  for (const [box, L] of LISTS) {
    if (!box.offsetParent || box.childNodes.length <= L.first) continue;
    let up = box; while (up && !up.scrollTop) up = up.parentElement;
    if (up) continue;   // 捲到一半：全部留著，回來時還在原位
    const job = ++L.job;
    soon(() => { if (L.job === job && !box.offsetParent) while (box.childNodes.length > L.first) box.lastChild.remove(); });
  }
}
// 讓瀏覽器先把畫面更新、處理完點按再繼續
const soon = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 60 }) : setTimeout(fn, 8));

// ---------- 歌曲清單（存在本機） ----------
// 畫面上顯示的歌名（歌名 / 歌手；沒有的話用影片標題），歌曲清單和歌單頁都照這個排序
export const libName = (s, id) => { const i = (s && s.info) || {}; return i.track ? `${i.track}${i.artist ? ' / ' + i.artist : ''}` : String((s && s.title) || id || ''); };
const byName = new Intl.Collator();   // 跟 localeCompare 的順序一樣，但快很多
let libMemo = null;   // { lib, ids }：清單沒變就不用重排
export function libIds(lib) {
  if (libMemo && libMemo.lib === lib) return [...libMemo.ids];
  const ids = Object.keys(lib).map(id => [id, libName(lib[id], id)]).sort((a, b) => byName.compare(a[1], b[1])).map(x => x[0]);
  libMemo = { lib, ids };
  return [...ids];
}
let optSig = null;
export function refreshLibrary() {
  const lib = store.peek('library', {});
  const sel = $('#library'), ids = libIds(lib);
  const sig = ids.map(id => `${id}\0${shortName(lib[id])}\0${lib[id].title}`).join('\n');
  if (sig !== optSig) {
    optSig = sig;
    const all = document.createDocumentFragment();
    for (const id of ids) {
      const o = document.createElement('option'); o.value = id;
      o.textContent = shortName(lib[id]); o.title = lib[id].title;
      all.appendChild(o);
    }
    sel.innerHTML = '<option value="">— 歌曲清單 —</option>';
    sel.appendChild(all);
    sel.style.contain = ''; measureSoon();
  }
  pickOption(videoId && lib[videoId] ? videoId : '');
}
// 選單的寬度由最長的歌名決定，幾百首時每選一首瀏覽器就把全部歌名重量一次（20 毫秒）：先量好、直接告訴它
let measureTimer = 0;
function measureSoon() { clearTimeout(measureTimer); measureTimer = setTimeout(() => soon(measureLib), 1200); }
function measureLib() {
  const sel = $('#library'), st = sel.style;
  st.contain = '';
  if (sel.options.length < 50 || !sel.offsetParent) return;   // 劇院沒有這個選單
  const was = st.cssText;
  st.cssText = 'position:absolute;visibility:hidden;width:max-content;max-width:none';
  const cs = getComputedStyle(sel), w = parseFloat(cs.width) - (cs.boxSizing === 'border-box' ? ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + parseFloat(cs[k]), 0) : 0);
  st.cssText = was;
  if (w > 0) { st.containIntrinsicInlineSize = w + 'px'; st.contain = 'inline-size'; }
}
App.on('layoutChange', measureSoon);
// 選的跟原本一樣就不要再選一次（一樣會重算）
function pickOption(id) { const sel = $('#library'); if (sel.value !== id) sel.value = id; }
// 有沒有真正的歌詞（不是空陣列、也不是只有空白行）
export const hasLyrics = () => lines.some(l => (l.text || '').trim());
App.hasLyrics = hasLyrics;
// 這首的歌詞還在找嗎：自動找歌詞還沒開始（影片剛載入）或正在找、或「找歌詞」分頁正在搜尋
export let findBusy = 0;
// 「自動找歌詞還沒開始」只在影片剛載入的 10 秒內算在找（沒有標題、網路失敗時自動找歌詞不會開始，不要讓儲存白等 30 秒）
export const lyricsPending = () => !!videoId && (findBusy > 0 ||
  (autoFoundFor !== videoId && !store.peek('library', {})[videoId] && Date.now() - videoLoadedAt < 10000));
// 等這首的歌詞：有歌詞 → true；換歌、找完了還是沒有、或逾時 → false
export function waitForLyrics(id, ms = 30000) {
  const t0 = Date.now();
  return new Promise((res) => {
    const check = () => {
      if (id !== videoId) return res(false);
      if (hasLyrics()) return res(true);
      if (!lyricsPending() || Date.now() - t0 > ms) return res(false);
      setTimeout(check, 300);
    };
    check();
  });
}
let saveWaiting = false;
$('#saveBtn').onclick = async () => {
  if (!videoId) return notify('請先載入影片。');
  if (hasLyrics()) { saveSong(); return; }
  // 剛按搜尋／載入就按儲存：歌詞還沒找到，等找完再存（不要存一首空的歌詞）
  if (saveWaiting) return;
  const btn = $('#saveBtn'), label = btn.textContent, id = videoId;
  if (lyricsPending()) {
    saveWaiting = true; btn.disabled = true; btn.textContent = '等歌詞…';
    showToast('歌詞還在找，找到後會自動儲存。');
    let ok;
    try { ok = await waitForLyrics(id); }
    finally { saveWaiting = false; btn.disabled = false; btn.textContent = label; }
    if (id !== videoId) return;
    if (ok) { if (saveSong()) showToast('已儲存（含歌詞）。'); return; }
  }
  notify('還沒有歌詞，所以沒有儲存。請先到「找歌詞」選一筆，或到「設定 → 編輯／貼上歌詞」貼上。');
};
export function saveSong() {
  if (!videoId) return false;
  if (!hasLyrics()) return false;   // 沒有歌詞不存（也不會把清單裡存好的歌詞蓋成空的）
  let title = mode === 'page' && webview ? pageTitle() : (embedData() || {}).title;
  title = title || info.title || videoId;
  const song = { title, lrc: LRC.stringify(lines), offset, upd: Date.now(),
    info: { track: info.track || '', artist: info.artist || '', album: info.album || '', lyricDur: info.lyricDur || 0 } };
  if (store.put('library', videoId, song)) {
    songDirty = false;
    refreshLibrary();
    App.emit('save', videoId);
    return true;
  }
  return false;
}
$('#deleteBtn').onclick = async () => {
  const id = $('#library').value; if (!id) return;
  const s0 = store.peek('library', {})[id]; if (!s0) return;
  const extra = ['zhai:', 'dict:', 'furiFix:'].some(p => store.raw(p + id) != null);
  const pick = await askDialog(`從歌曲清單刪除「${shortName(s0)}」？\n\n` +
    (extra ? '「刪除歌曲」會保留 AI 翻譯、聽寫成績和改過的讀音；「全部刪除」會一起刪掉，不能復原。' : '刪除後不能復原。'),
  extra ? ['刪除歌曲', '全部刪除', '取消'] : ['刪除', '取消']);
  const all = extra ? pick === 1 : pick === 0;
  if (!(pick === 0 || all)) return;
  const lib = store.get('library', {});
  delete lib[id];
  store.set('library', lib);
  // 網路翻譯的快取一定清掉（可以再找）；付費的 AI 翻譯、聽寫成績、改過的讀音只有選「全部刪除」才刪
  for (const prefix of ['zh:', 'zhsrc:', 'zhlrc:', ...(all ? ['zhai:', 'furiFix:', 'dict:'] : [])]) store.remove(prefix + id);
  App.emit('deleteSong', { id, all });
  refreshLibrary();
  showToast(`已刪除「${shortName(s0)}」。`);
};
export const NAME_MAX = 26;
export function shortName(s) {
  const name = libName(s);
  return name.length > NAME_MAX ? name.slice(0, NAME_MAX) + '…' : name;
}
export function openSaved(id) {
  const s = store.peek('library', {})[id]; if (!s) return;
  loadVideo(id); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0); songDirty = false; showTab('view');
  setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
  pickOption(id);
}
$('#library').onchange = async (e) => {
  const id = e.target.value;
  if (!id) return;   // 選到「— 歌曲清單 —」：什麼都不做
  if (id !== videoId) await saveIfDirty();
  openSaved(id);
};

refreshLibrary();
setLines([]);

// ---------- 聽寫 ----------
export const DSTAT = { ok: '一次就對', retry: '重試後答對', shown: '看了答案' };

export function dictActive() { return $('#dict').classList.contains('active'); }
// 歌詞換了（換歌、自動找到歌詞、套用貼上的歌詞）：正在聽寫分頁就換成新歌詞的題目，不要留著上一首的
App.on('linesChange', () => { if (dictActive()) dictOpen(); });
export let playCache = { src: null, list: [] };
export function playable() {
  if (playCache.src !== lines) {
    playCache = { src: lines, list: lines.map((l, i) => i).filter(i => lines[i].time !== null && Dictation.split(lines[i].text).some(b => !b.fixed)) };
  }
  return playCache.list;
}
export function dictStats() { return store.get('dict:' + (videoId || ''), {}); }
// 聽寫成績的鍵「時間|歌詞」：時間一律四捨五入到 0.01 秒（跟存檔時 LRC.fmt 一樣），存檔重開後才找得到
const t2 = (t) => (Math.round(t * 100) / 100).toFixed(2);
export const dictLineKey = (t, text) => t2(t) + '|' + text;
// 舊版用 toFixed(2)（沒有先四捨五入）存的鍵可能差 0.01 秒：找不到時往前後各找一格
function dictKeyIn(s, t, text) {
  for (const d of [0, -0.01, 0.01]) { const k = dictLineKey(t + d, text); if (s[k] !== undefined) return k; }
  return null;
}
export function dictStatOf(s, i) { const k = dictKeyIn(s, lines[i].time, lines[i].text); return k ? s[k] : undefined; }
// 聽寫成績的鍵是「時間|歌詞」：重新打拍對時、重新套用歌詞後，依「同一句歌詞的第幾次出現」把成績搬到新時間
export function remapDictKeys(oldLines, newLines) {
  if (!videoId || !oldLines || !oldLines.length || oldLines === newLines) return;
  const k = 'dict:' + videoId, m = store.get(k, null);
  if (!m || !Object.keys(m).length) return;
  const nth = (arr) => {
    const seen = {}, out = new Map();
    for (const l of arr) {
      if (l.time === null) continue;
      const n = seen[l.text] = (seen[l.text] || 0) + 1;
      out.set(l.text + '#' + n, dictLineKey(l.time, l.text));
    }
    return out;
  };
  const a = nth(oldLines), b = nth(newLines);
  const out = { ...m }, set = {};
  let moved = false;
  for (let [id, oldKey] of a) {
    const newKey = b.get(id);
    const oldHit = dictKeyIn(m, Number(oldKey.split('|')[0]), id.replace(/#\d+$/, ''));
    if (oldHit && oldHit !== oldKey) oldKey = oldHit;
    if (newKey && newKey !== oldKey && m[oldKey] !== undefined) { set[newKey] = m[oldKey]; delete out[oldKey]; moved = true; }
  }
  Object.assign(out, set);   // 全部刪完再放：重複的歌詞，前一句的新時間可能剛好是後一句的舊時間
  if (moved) store.set(k, out);
}
export function saveStat(i, v) {
  if (!videoId) return;
  const s = dictStats();
  const key = dictLineKey(lines[i].time, lines[i].text);
  const old = dictKeyIn(s, lines[i].time, lines[i].text);
  if (old && old !== key) { if (s[key] === undefined) s[key] = s[old]; delete s[old]; }   // 舊格式的鍵改成新的
  if (!s[key] || v === 'ok' || (v === 'retry' && s[key] === 'shown')) s[key] = v;
  store.set('dict:' + videoId, s);
  if (typeof App.logDict === 'function') App.logDict(v, playable().length);
}

export function dictOpen() {
  const list = playable();
  $('#dEmpty').style.display = list.length && videoId ? 'none' : '';
  if (!list.length || !videoId) {
    dict = null;
    $('#dAnswer').innerHTML = $('#dPool').innerHTML = $('#dProgress').innerHTML = '';
    for (const id of ['#dLineNo', '#dScore', '#dResult', '#dPoints']) $(id).textContent = '';
    $('#dResult').className = '';
    $('#dChoices').innerHTML = ''; $('#dChoices').hidden = true;
    return;
  }
  if (!dict || !list.includes(dict.idx)) {
    const cur = LRC.indexAt(lines, now() - offset);
    dictLoad(list.find(i => i >= cur) ?? list[0], false);
  } else dictRender();
}

export let wrongTimer = 0;
export function flushWrong() {
  if (!wrongTimer) return;
  clearTimeout(wrongTimer);
  wrongTimer = 0;
  if (!dict || dict.done) return;
  dict.answer.forEach((p, s) => { if (p !== null && !dict.locked[s]) { dict.pool[p].used = false; dict.answer[s] = null; } });
  dict.wrong = null;
}

// 難度（每行挖空多少）與作答方式（點方塊／自己打字）
export let dLevel = String(store.get('dLevel', '1'));
if (!['1', '0.5', '0.25', '0.1'].includes(dLevel)) dLevel = '1';
export let dInput = ['type', 'choice'].includes(store.get('dInput', 'blocks')) ? store.get('dInput', 'blocks') : 'blocks';
const D_INPUT_NAME = { blocks: '點方塊', type: '打字', choice: '四選一' };
const D_LEVEL_NAME = { 1: '整行', 0.5: '挖空一半', 0.25: '挖空 25%', 0.1: '挖空 10%' };
// 這次練習的分數（換歌、換難度或作答方式就重新算）；每首歌每種玩法的最高分存在 'dictBest'
export let dPts = { key: '', lines: {} };
const ptsKey = () => `${videoId || ''}|${dLevel}|${dInput}`;
function lineReadingSegs(text) {
  if (!tokenizer || !tkReady) return null;
  try { const toks = tokenizer.tokenize(text); return toks && toks.length ? fixedSegs(Furigana.annotate(toks, text)) : null; } catch { return null; }
}
// 使用者改過讀音的字（宇宙→そら），打改過的讀音才算對（跟畫面上的振假名一樣）
function fixedSegs(segs) {
  const fixes = furiFixes();
  return segs.map(s => (s.ruby && fixes[s.text] ? { ...s, ruby: fixes[s.text] } : s));
}
// 答對後自動跳下一行：記住是哪一行設的，換行了就取消（不然會跳過剛答完的下一行）
function autoNext() {
  if (dictTimer) clearTimeout(dictTimer);
  const idx = dict && dict.idx;
  dictTimer = setTimeout(() => { dictTimer = 0; if (dict && dict.idx === idx && dict.done && dictActive()) dictMove(1); }, 1300);
}
App.stopAutoNext = () => { if (dictTimer) { clearTimeout(dictTimer); dictTimer = 0; } };   // learn.js：按了 AI 講解就先不要跳
export function dictLoad(i, play = true) {
  if (!lines[i] || lines[i].time === null) return;
  if (dictTimer) { clearTimeout(dictTimer); dictTimer = 0; }
  if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = 0; }
  let blocks = Dictation.split(lines[i].text, $('#dMode').value);
  blocks = Dictation.pickBlanks(blocks, parseFloat(dLevel));
  const typing = dInput === 'type', choice = dInput === 'choice';
  let needReadings = false;
  if (typing) {
    const segs = lineReadingSegs(lines[i].text);
    if (segs) blocks = Dictation.attachReadings(blocks, lines[i].text, segs);
    else needReadings = tkReady;   // 這行還沒斷詞過：等一下斷完再補上讀音（打假名也算對）
  }
  const pool = Dictation.shuffle(blocks.filter(b => !b.fixed).map(b => b.text)).map(text => ({ text, used: false }));
  const n = blocks.filter(b => !b.fixed).length;
  dict = {
    idx: i, blocks, pool, answer: Array(n).fill(null), locked: Array(n).fill(false), tries: 0, done: false,
    typing, typed: Array(n).fill(''), choice, misses: {},
  };
  if (choice) {
    const others = songBlockTexts();
    dict.opts = blocks.filter(b => !b.fixed).map(b => Dictation.choicesFor(b.text, others));
    dict.picked = dict.opts.map(() => new Set());   // 每格選錯過的選項
  }
  $('#dResult').textContent = ''; $('#dResult').className = '';
  App.emit('dictLoad', i);
  dictRender(true);
  if (play) playSeg();
  if (needReadings) {
    const d0 = dict, text = lines[i].text;
    tokenizeAsync(text).then((toks) => {
      if (dict !== d0 || !toks || !toks.length) return;
      const segs = fixedSegs(Furigana.annotate(toks, text));
      const withR = Dictation.attachReadings(d0.blocks, text, segs);
      // 只補讀音，不重排：已經打的字、方塊順序都不動
      d0.blocks.forEach((b, k) => { if (withR[k] && withR[k].reading) b.reading = withR[k].reading; });
    }).catch(() => {});
  }
}
// 四選一的錯誤選項：這首歌所有行的方塊（同一份歌詞只算一次）
let blockTextMemo = { src: null, list: [] };
function songBlockTexts() {
  if (blockTextMemo.src !== lines) {
    const set = new Set();
    for (const l of lines) for (const b of Dictation.split(l.text || '')) if (!b.fixed) set.add(b.text);
    blockTextMemo = { src: lines, list: [...set] };
  }
  return blockTextMemo.list;
}
// 記下答錯的字（給「AI 講解」用）：misses[第幾格] = [答過的錯答案…]
function addMiss(slot, val) {
  if (!dict) return;
  const v = String(val || '').trim();
  const arr = dict.misses[slot] || (dict.misses[slot] = []);
  if (v && !arr.includes(v)) arr.push(v);
}
// 答完一行：記分數（同一行重做只取最高分，不能刷分）
export function dictScore(how) {
  if (!dict || !videoId) return 0;
  if (dPts.key !== ptsKey()) dPts = { key: ptsKey(), lines: {} };
  const n = dict.blocks.filter(b => !b.fixed).length;
  const early = segEnd !== null && segStarted && now() <= segEnd;
  const pts = Dictation.linePoints(n, how, dict.choice ? 'choice' : dict.typing, early);
  const k = dict.idx + '|' + lines[dict.idx].text;   // 不用時間當鍵：中途調過這行時間再重做，不能算兩次分
  dPts.lines[k] = Math.max(dPts.lines[k] || 0, pts);
  const total = Object.values(dPts.lines).reduce((a, b) => a + b, 0);
  const best = store.get('dictBest', {});
  if (total > (best[dPts.key] || 0)) { best[dPts.key] = total; store.set('dictBest', best); }
  dict.pts = pts; dict.early = early && how === 'ok';
  return pts;
}
export function paintPoints() {
  const el = $('#dPoints');
  if (!videoId) { el.textContent = ''; return; }
  const total = dPts.key === ptsKey() ? Object.values(dPts.lines).reduce((a, b) => a + b, 0) : 0;
  const best = store.peek('dictBest', {})[ptsKey()] || 0;
  el.textContent = `分數 ${total}　｜　${D_LEVEL_NAME[dLevel]}・${D_INPUT_NAME[dInput]}的最高分 ${best}`;
}

export function playSeg() {
  if (!dict) return;
  const i = dict.idx;
  const nextT = lines.slice(i + 1).find(l => l.time !== null && l.time > lines[i].time);
  segStart = Math.max(0, lines[i].time + offset - 0.2);
  segEnd = (nextT ? nextT.time : lines[i].time + 8) + offset;
  segAt = performance.now();
  segStarted = false;
  setRate(wantRate());
  seek(segStart);
  scheduleTick();
}
export function dictTick() {
  if (segEnd === null || !dictActive()) return;
  const t = now();
  if (t >= segStart - 0.5 && t <= segEnd) segStarted = true;
  if (performance.now() - segAt < (segStarted ? 500 : 2500)) return;
  if (t >= segEnd || (segStarted && t < segStart - 1)) { pause(); segEnd = null; }
}

export function dictRender(focus) {
  if (!dict) return;
  $('#dPool').hidden = dict.typing || dict.choice;
  $('#dHelpBlocks').hidden = dict.typing || dict.choice; $('#dHelpType').hidden = !dict.typing; $('#dHelpChoice').hidden = !dict.choice;
  $('#dExplain').disabled = !(dict.done || Object.keys(dict.misses).length);
  $('#dCheck').hidden = dict.choice;     // 四選一點了就算，不用「對答案」
  paintPoints();
  const list = playable();
  const pos = list.indexOf(dict.idx);
  $('#dLineNo').textContent = `第 ${pos + 1} / ${list.length} 行`;

  const s = dictStats();
  const prog = $('#dProgress'); prog.innerHTML = '';
  list.forEach((i, k) => {
    const d = document.createElement('span');
    const st = dictStatOf(s, i);
    d.className = 'dot' + (st ? ' ' + st : '') + (i === dict.idx ? ' cur' : '');
    d.title = `第 ${k + 1} 行${st ? '：' + DSTAT[st] : ''}`;
    d.onclick = () => dictLoad(i);
    prog.appendChild(d);
  });

  const ans = $('#dAnswer'); ans.innerHTML = '';
  let k = 0;
  for (const b of dict.blocks) {
    if (b.fixed) { const sp = document.createElement('span'); sp.className = b.given ? 'fixed given' : 'fixed'; sp.textContent = b.text; ans.appendChild(sp); continue; }
    const slot = k++;
    if (dict.typing) { ans.appendChild(typeSlot(b, slot)); continue; }
    if (dict.choice) {
      const el = document.createElement('span');
      const cur = !dict.done && slot === dict.locked.indexOf(false);
      el.className = 'slot' + (dict.locked[slot] ? ' good' : ' empty') + (cur ? ' cur' : '');
      el.textContent = dict.locked[slot] ? b.text : (cur ? '？' : '');
      ans.appendChild(el);
      continue;
    }
    const el = document.createElement('button');
    const p = dict.answer[slot];
    el.className = 'slot' + (p === null ? ' empty' : '') + (dict.locked[slot] ? ' good' : '') + (dict.wrong && dict.wrong[slot] ? ' bad' : '');
    el.textContent = p === null ? '' : dict.pool[p].text;
    el.onclick = () => {
      flushWrong();
      const curP = dict.answer[slot];
      if (curP === null || dict.locked[slot] || dict.done) return;
      dict.pool[curP].used = false; dict.answer[slot] = null; dict.wrong = null; dictRender();
    };
    ans.appendChild(el);
  }

  renderChoices();
  const pl = $('#dPool'); pl.innerHTML = '';
  dict.pool.forEach((p, pi) => {
    const el = document.createElement('button');
    el.className = 'block' + (p.used ? ' used' : '');
    el.textContent = p.text;
    el.disabled = p.used || dict.done;
    el.onclick = () => dictPick(pi);
    pl.appendChild(el);
  });

  if (focus && dict.typing && !dict.done) {
    const inp = [...ans.querySelectorAll('input.slot')].find(x => !x.disabled && (x.classList.contains('bad') || !x.value)) || ans.querySelector('input.slot:not([disabled])');
    if (inp && $('#dict').classList.contains('active')) { inp.focus(); if (inp.classList.contains('bad')) inp.select(); }
  }
  const vals = list.map(i => dictStatOf(s, i));
  const ok = vals.filter(v => v === 'ok').length, retry = vals.filter(v => v === 'retry').length, shown = vals.filter(v => v === 'shown').length;
  $('#dScore').textContent = `這首歌：一次就對 ${ok} 行、重試後答對 ${retry} 行、看答案 ${shown} 行，還沒練 ${list.length - ok - retry - shown} 行。`;
}

// 四選一：目前這格（第一個還沒答對的）的四個選項
function renderChoices() {
  const box = $('#dChoices');
  box.hidden = !dict.choice;
  box.innerHTML = '';
  if (!dict.choice || dict.done) return;
  const slot = dict.locked.indexOf(false);
  if (slot < 0) return;
  dict.opts[slot].forEach((t, k) => {
    const b = document.createElement('button');
    const bad = dict.picked[slot].has(t);
    b.className = 'choice' + (bad ? ' bad' : '');
    b.disabled = bad;
    b.innerHTML = `<kbd>${k + 1}</kbd> `;
    b.appendChild(document.createTextNode(t));
    b.onclick = () => dictChoose(k);
    box.appendChild(b);
  });
}
export function dictChoose(k) {
  if (!dict || !dict.choice || dict.done) return;
  const slot = dict.locked.indexOf(false);
  if (slot < 0) return;
  const t = dict.opts[slot][k];
  if (t === undefined || dict.picked[slot].has(t)) return;
  const slots = dict.blocks.filter(b => !b.fixed);
  if (Dictation.norm(t) === Dictation.norm(slots[slot].text)) {
    dict.locked[slot] = true;
    if (dict.locked.every(Boolean)) {
      dict.done = true;
      dict.tries = Object.keys(dict.misses).length ? 2 : 1;
      if (typeof App.logTry === 'function') App.logTry();
      const how = dict.tries === 1 ? 'ok' : 'retry';
      saveStat(dict.idx, how); dictScore(how);
      $('#dResult').textContent = (how === 'ok' ? '◎ 全部一次選對！' : '○ 選對了（中間有選錯）') + ptsText();
      $('#dResult').className = 'good';
      dictRender();
      if ($('#dAuto').checked) autoNext();
      return;
    }
    $('#dResult').textContent = ''; $('#dResult').className = '';
  } else {
    dict.picked[slot].add(t); addMiss(slot, t);
    $('#dResult').textContent = `× 不是「${t}」，再聽一次試試。`; $('#dResult').className = 'bad';
  }
  dictRender();
}
// 手打模式的一格：打字時不要整個重畫（會丟掉輸入法正在組的字和游標）
function typeSlot(b, slot) {
  const el = document.createElement('input');
  el.className = 'slot typ' + (dict.locked[slot] ? ' good' : '') + (dict.wrong && dict.wrong[slot] ? ' bad' : '');
  el.value = dict.typed[slot] || '';
  el.disabled = dict.locked[slot] || dict.done;
  el.spellcheck = false; el.autocomplete = 'off';
  el.setAttribute('aria-label', `第 ${slot + 1} 格`);
  el.style.width = `${Math.min(14, Math.max(2.2, Math.max([...b.text].length, [...(b.reading || '')].length) * 1.15 + 1))}em`;
  el.oninput = () => { dict.typed[slot] = el.value; el.classList.remove('bad'); };
  el.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;   // 輸入法選字中按的 Enter 不算
    if (e.key === 'Enter') { e.preventDefault(); dictCheck(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); playSeg(); }
    else if (e.key === 'Escape') { e.preventDefault(); el.blur(); }
  };
  return el;
}
export function dictPick(pi) {
  flushWrong();
  if (!dict || dict.done || dict.pool[pi].used) return;
  const slot = dict.answer.indexOf(null);
  if (slot < 0) return;
  dict.pool[pi].used = true; dict.answer[slot] = pi; dict.wrong = null;
  dictRender();
  if (!dict.answer.includes(null)) dictCheck();
}
export function dictBack() {
  flushWrong();
  if (!dict || dict.done || dict.typing || dict.choice) return;
  for (let s = dict.answer.length - 1; s >= 0; s--) {
    if (dict.answer[s] !== null && !dict.locked[s]) { dict.pool[dict.answer[s]].used = false; dict.answer[s] = null; dict.wrong = null; break; }
  }
  dictRender();
}
export function dictCheck() {
  flushWrong();
  if (!dict || dict.done) return;
  if (dict.typing) return dictCheckTyped();
  if (dict.choice) return;
  if (dict.answer.includes(null)) { $('#dResult').textContent = '還有空格沒填。'; $('#dResult').className = 'warn'; return; }
  dict.tries++;
  if (typeof App.logTry === 'function') App.logTry();
  const res = Dictation.check(dict.blocks, dict.answer.map(p => dict.pool[p].text));
  if (res.every(Boolean)) {
    dict.done = true; dict.locked = res; dict.wrong = null;
    saveStat(dict.idx, dict.tries === 1 ? 'ok' : 'retry');
    dictScore(dict.tries === 1 ? 'ok' : 'retry');
    $('#dResult').textContent = (dict.tries === 1 ? '◎ 一次就答對！' : `○ 答對了（第 ${dict.tries} 次）`) + ptsText();
    $('#dResult').className = 'good';
    dictRender();
    if ($('#dAuto').checked) autoNext();
    return;
  }
  res.forEach((r, i) => { if (!r) addMiss(i, dict.pool[dict.answer[i]].text); });
  dict.locked = res.map((r, i) => r || dict.locked[i]);
  dict.wrong = res.map(r => !r);
  $('#dResult').textContent = `× 有 ${res.filter(r => !r).length} 格不對，紅色的會退回去，再聽一次試試。`;
  $('#dResult').className = 'bad';
  dictRender();
  const idx = dict.idx;
  wrongTimer = setTimeout(() => {
    wrongTimer = 0;
    if (!dict || dict.idx !== idx || dict.done) return;
    dict.answer.forEach((p, s) => { if (p !== null && !dict.locked[s]) { dict.pool[p].used = false; dict.answer[s] = null; } });
    dict.wrong = null; dictRender();
  }, 900);
}
const ptsText = () => (dict && dict.pts ? `　+${dict.pts} 分${dict.early ? '（搶答加分）' : ''}` : '');
function dictCheckTyped() {
  const slots = dict.blocks.filter(b => !b.fixed);
  // 用畫面上輸入框的值（輸入法剛組好的字可能還沒觸發 input 事件）
  $('#dAnswer').querySelectorAll('input.slot').forEach((el, i) => { if (!dict.locked[i]) dict.typed[i] = el.value; });
  if (slots.some((b, i) => !dict.locked[i] && !Dictation.norm(dict.typed[i]))) {
    $('#dResult').textContent = '還有空格沒填。'; $('#dResult').className = 'warn'; return;
  }
  dict.tries++;
  if (typeof App.logTry === 'function') App.logTry();
  const res = slots.map((b, i) => dict.locked[i] || Dictation.typedOk(dict.typed[i], b));
  res.forEach((r, i) => { if (!r) addMiss(i, dict.typed[i]); });
  if (res.every(Boolean)) {
    dict.done = true; dict.locked = res; dict.wrong = null;
    dict.typed = slots.map(b => b.text);   // 打假名答對的，顯示回原本的寫法
    const how = dict.tries === 1 ? 'ok' : 'retry';
    saveStat(dict.idx, how); dictScore(how);
    $('#dResult').textContent = (dict.tries === 1 ? '◎ 一次就答對！' : `○ 答對了（第 ${dict.tries} 次）`) + ptsText();
    $('#dResult').className = 'good';
    dictRender();
    if ($('#dAuto').checked) autoNext();
    return;
  }
  dict.locked = res.map((r, i) => r || dict.locked[i]);
  dict.wrong = res.map(r => !r);
  $('#dResult').textContent = `× 有 ${res.filter(r => !r).length} 格不對（紅色），改好再按 Enter。按 ↑ 重播。`;
  $('#dResult').className = 'bad';
  dictRender(true);
}
export function dictReveal() {
  flushWrong();
  if (!dict || dict.done) return;
  const slots = dict.blocks.filter(b => !b.fixed);
  if (dict.typing || dict.choice) {
    dict.typed = slots.map(b => b.text); dict.locked = slots.map(() => true); dict.wrong = null; dict.done = true;
    saveStat(dict.idx, 'shown'); dictScore('shown');
    $('#dResult').textContent = `答案：${lines[dict.idx].text}`; $('#dResult').className = 'warn';
    dictRender();
    return;
  }
  dict.pool.forEach(p => { p.used = false; });
  dict.answer = slots.map(b => {
    const pi = dict.pool.findIndex(p => !p.used && p.text === b.text);
    if (pi >= 0) { dict.pool[pi].used = true; return pi; }
    return null;
  });
  dict.locked = slots.map(() => true); dict.wrong = null; dict.done = true;
  saveStat(dict.idx, 'shown'); dictScore('shown');
  $('#dResult').textContent = `答案：${lines[dict.idx].text}`; $('#dResult').className = 'warn';
  dictRender();
}
export function dictMove(step) {
  if (!dict) return;
  const list = playable(); const pos = list.indexOf(dict.idx) + step;
  if (pos >= list.length) { $('#dResult').textContent = '整首練完了！點上面的小點可以重練。'; $('#dResult').className = 'good'; segEnd = null; return; }
  if (pos >= 0) dictLoad(list[pos]);
}
export function dictKey(e) {
  if (keyTaken(e)) return;
  const k = e.key;
  if (k === 'r' || k === 'R' || k === ' ') { e.preventDefault(); playSeg(); }
  else if (dict && dict.choice && /^[1-4]$/.test(k)) { e.preventDefault(); dictChoose(Number(k) - 1); }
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
$('#dMode').value = store.get('dMode', 'word') === 'char' ? 'char' : 'word';
$('#dAuto').checked = store.get('dAuto', true) !== false;
$('#dMode').onchange = (e) => { store.set('dMode', e.target.value); if (dict) dictLoad(dict.idx, false); };
$('#dAuto').onchange = (e) => store.set('dAuto', e.target.checked);
$('#dLevel').value = dLevel; $('#dInput').value = dInput;
$('#dLevel').onchange = (e) => { dLevel = e.target.value; store.set('dLevel', dLevel); if (dict) dictLoad(dict.idx, false); else paintPoints(); e.target.blur(); };
$('#dInput').onchange = (e) => { dInput = e.target.value; store.set('dInput', dInput); if (dict) dictLoad(dict.idx, false); else paintPoints(); e.target.blur(); };
$('#dict').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') e.target.blur(); });
