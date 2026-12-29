// 資料儲存
// 電腦版：學習資料存在主程式的檔案裡（/data/*），不用 localStorage（有 5～10 MB 上限、而且綁連接埠）。
// 手機網頁版（__WEB__）：沒有主程式，存在瀏覽器的 localStorage；不用問，沒網路也讀得到。
// 開程式時一次讀進記憶體，之後 get 是同步的；set 先改記憶體，馬上送去主程式寫檔（同一輪的多次 set 合併成一次）。
// 每首歌一份的翻譯和聽寫成績（later：主程式說的 key 開頭）可能有幾千筆，畫面出來之後才在背景讀；
// 還沒讀到就要用的話，當場同步讀進來，所以對其他程式來說跟一次全部讀好是一樣的。
// 第一次開新版：把舊的 localStorage 全部搬過去（localStorage 原封不動留著當備份）。
import { api, APP_HEADERS } from './api.ts';
import { App } from './bus.ts';
import { showToast } from './dom.ts';
import type { Saved, SavedKey, SavedMap } from './saved.ts';

const DATA = new Map();
export let dataOk = false;
// 讀不到資料（主程式有回應但出錯）：不要默默改用 localStorage（那次的修改下次開程式會看不到），
// 改成「唯讀」並在畫面上提示重新開啟。
export let dataBroken = '';
let migrateRetry = null;   // 搬移舊資料時沒寫成功的 key：等下面的存檔機制準備好再重送
export let dataRepaired = [];     // 內容壞掉、主程式已經用自動備份補回來的資料 [{ name, from }]
let canEdit = false;       // 主程式收得下「只改一小段」（/data/set 的 edit）
export let laterKeys = null;      // 還沒讀的那些 key 的開頭；null＝全部都讀好了
// 同步讀一次，失敗再試兩次
function syncGet(url) {
  let x = null, lastErr = null;
  for (let i = 0; i < 3 && !(x && x.status === 200); i++) {
    try {
      x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.setRequestHeader('X-App', APP_HEADERS['X-App']);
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
function laterNow(key?: string) {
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
  } catch (err) { laterKeys = null; readFailed(err); }
}
export async function laterSoon() {
  if (!laterKeys) return;
  try {
    const r = await api('/data/later');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    takeLater(await r.json());
    App.emit('dataReady');
  } catch (err) {
    if (laterKeys) laterNow();   // 沒讀到：再用同步的方式試，還是不行就改成唯讀並提示
    else { readFailed(err); App.emit('dataBroken'); }
  }
}
if (!__WEB__) (() => {
  try {
    const x = syncGet('/data/all');   // 同步：後面所有程式一開始就要讀設定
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
      y.setRequestHeader('X-App', APP_HEADERS['X-App']);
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
/** 沒存成。quiet＝主程式正在還原，等一下再送就好；partial＝只有幾項沒寫進去，已經放回待寫清單 */
class SaveError extends Error {
  kind: 'quiet' | 'partial';
  constructor(msg: string, kind: 'quiet' | 'partial') { super(msg); this.kind = kind; }
}
// 只改了一小段的（store.put）：只送那一段給主程式，不用整份歌曲清單（好幾 MB）重送。key → { at, was, now }
const edits = new Map();
let pendingSet: Record<string, string> = {}, pendingDel = new Set(), flushTimer = 0, saveFailShown = false, frozen = false;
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
  inflight = api('/data/set', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body, keepalive,
  }).then(async (r) => {
    let j = null;
    try { j = await r.json(); } catch { /* 不是 JSON */ }
    if (r.status === 409 && j && j.restoring) { throw new SaveError('restoring', 'quiet'); }   // 主程式正在還原：等一下再送
    if (!r.ok && !(j && Array.isArray(j.failed))) throw new Error((j && j.error) || 'HTTP ' + r.status);
    if (j && Array.isArray(j.bad) && j.bad.length) console.warn('[store] 不會儲存的資料：', j.bad);
    const failed = j && Array.isArray(j.failed) ? j.failed.filter(k => k !== '.migrated') : [];
    if (failed.length) {
      requeue(failed);
      const why = j.errors && j.errors[failed[0]] ? `（${j.errors[failed[0]]}）` : '';
      stale = failed.every(k => part.has(k) && j.errors && j.errors[k] === 'STALE');
      throw new SaveError(`${failed.length} 項沒寫進檔案${why}`, 'partial');   // 已經只把失敗的放回去了
    }
    return true;
  }).catch((err) => {
    const kind = err instanceof SaveError ? err.kind : '';
    if (kind !== 'partial') requeue([...Object.keys(set), ...del]);
    if (stale) return false;
    if (kind === 'quiet') { schedule(1000); return false; }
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
// 有其中一項就是以前用過
const USED: SavedKey[] = ['library', 'vocab', 'stats', 'trans', 'dLevel', 'layout', 'theme', 'hintShown', 'mHint', 'studySub'];
export const store = {
  /** 有資料寫入或刪除（同步用，看要不要送出去） */
  onChange: null as ((k: string) => void) | null,
  get<K extends SavedKey>(k: K, d: Saved[K]): Saved[K] {
    try {
      const raw = store.raw(k);
      return raw == null ? d : (JSON.parse(raw) ?? d);
    } catch { return d; }
  },
  /** 第一次用 1.3 以後版本的新使用者：預設值比較簡單。更新上來的人維持原本的預設值，不要突然變 */
  isNew(): boolean {
    if (store.raw('newUser') == null) {
      if (dataBroken) return false;   // 讀不到資料：不知道是不是新的
      store.set('newUser', !USED.some(k => store.raw(k) != null));
    }
    return store.get('newUser', false);
  },
  /** 從幾個選項裡選的設定（存成文字）；不在裡面的（舊版、改壞的資料）用第一個 */
  oneOf<T extends string>(k: SavedKey, options: readonly T[]): T { const v = String(store.peek(k, options[0] as never)) as T; return options.includes(v) ? v : options[0]; },
  // 跟 get 一樣，但回傳共用的物件（不要改它！要改請用 get 拿一份新的再 set）
  peek<K extends SavedKey>(k: K, d: Saved[K]): Saved[K] {
    const raw = store.raw(k);
    if (raw == null) { parsedCache.delete(k); return d; }
    const c = parsedCache.get(k);
    if (c && c.raw === raw) return c.val ?? d;
    let val;
    try { val = JSON.parse(raw); } catch { return d; }
    parsedCache.set(k, { raw, val });
    return val ?? d;
  },
  set<K extends SavedKey>(k: K, v: Saved[K]): boolean { return store.write(k, JSON.stringify(v)); },
  // 只改其中一筆（歌曲清單、單字本：{ 鍵: 值 }，幾百幾千筆）：結果跟 get → 改 → set 一樣，
  // 但不用整份解析再整份轉成文字，直接在存檔的文字裡換掉那一段。v 存進去之後不要再改它
  put<K extends SavedMap>(k: K, id: string, v: Saved[K][string]): boolean {
    const all: Record<string, unknown> = store.peek(k, {} as Saved[K]), raw = store.raw(k), next = { ...all, [id]: v };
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
    if (ok && part && pendingSet[k as string] === out) edits.set(k, part);
    if (ok && dataOk && DATA.get(k) === out) parsedCache.set(k, { raw: out, val: next });
    return ok;
  },
  write(k: string, raw: string | undefined): boolean {
    if (!dataOk) {
      try { localStorage.setItem(k, raw); store.onChange?.(k); return true; } catch {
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
    schedule(0); store.onChange?.(k);
    return true;
  },
  remove(k: string): boolean {
    if (!dataOk) { try { localStorage.removeItem(k); store.onChange?.(k); } catch {} return true; }
    if (frozen) return true;
    if (laterKeys) laterNow(k);
    if (!DATA.has(k) && !(k in pendingSet)) return true;
    DATA.delete(k);
    if (dataBroken) return false;
    delete pendingSet[k]; pendingDel.add(k); edits.delete(k);
    schedule(0); store.onChange?.(k);
    return true;
  },
  keys(): string[] {
    if (laterKeys) laterNow();
    if (dataOk) return [...DATA.keys()];
    const out = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out.push(k); }
    return out;
  },
  raw(k: string): string | null {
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
// pagehide 在所有 beforeunload（例如存學習紀錄）之後才觸發：最後再送一次
window.addEventListener('pagehide', () => { if (Object.keys(pendingSet).length || pendingDel.size) flushData(); });
