// 電腦和手機同步：拿雲端的新資料、跟這台的合併（core/syncmerge.ts）、把這台改過的送出去。
// 開程式、改了東西之後、切到背景、連上網路時自動做；沒網路就下次再說，平常完全照本機的資料用。
import { newCode, sealer, type Sealer } from '../../core/synccode.ts';
import * as Merge from '../../core/syncmerge.ts';
import { api } from '../base/api.ts';
import { App } from '../base/bus.ts';
import { dataBroken, laterKeys, store } from '../base/store.ts';
import { refreshLibrary } from '../library/library.ts';
import { song } from '../song.ts';
import { flushStats, reloadStats } from '../stats/record.ts';
import { recheckTrans } from '../translate/state.ts';

const CHUNK = 500 * 1024, CHUNK_ROWS = 300, TOO_BIG = 1000 * 1024;
const QUIET = 20000;        // 改完這麼久沒再改才送
const GAP = 3 * 60000;      // 自動送出至少隔這麼久（播放時一直在記聽了幾秒）

export const status = { busy: false, error: '' };
export const syncOn = () => store.get('syncState', null);
let onStatus = () => {};
/** 狀態變了要重畫（設定頁） */
export function watchSync(fn: () => void) { onStatus = fn; }

/** 不會自己好的錯誤（同步碼不見了、空間不夠…）：停止自動重試，等使用者按 */
class SyncError extends Error {
  fatal: boolean;
  constructor(msg: string, fatal = false) { super(msg); this.fatal = fatal; }
}
interface Reply { seq: number; rows?: { data: string }[]; more?: boolean; landed?: boolean; error?: string }
async function call(host: string, { room, pass }: Sealer, body: object): Promise<Reply | null> {
  let r: Response, j: Reply | null = null;
  try {
    r = await api(`/sync?${new URLSearchParams({ host })}`, { json: body, headers: { 'X-Sync-Room': room, 'X-Sync-Pass': pass } });   // 放標頭，不放網址：網址容易留在紀錄裡
    j = await r.json();
  } catch { throw new SyncError('現在連不上，等一下會再試'); }
  if (r.status === 409) return null;   // 別台先送了
  if (r.status === 404) throw new SyncError('雲端找不到這組同步碼，可能已經在別台刪除了', true);
  if (!r.ok || !j || j.error) throw new SyncError((j && j.error) || `HTTP ${r.status}`, [403, 413, 501].includes(r.status));
  return j;
}

function readLocal(): Merge.Records {
  const out: Merge.Records = new Map();
  for (const k of store.keys()) if (Merge.synced(k)) { const raw = store.raw(k); if (raw != null) Merge.split(k, raw, out); }
  return out;
}
let applying = false;
/** 把別台的修改寫進來，再通知畫面。翻譯最後寫：手機空間不夠時先犧牲可以再找的。回傳沒寫進去的 key */
function applyLocal(changes: Map<string, string | null>): string[] {
  if (!changes.size) return [];
  const writes = [...Merge.join((k) => store.raw(k), changes)].sort(([a], [b]) => +a.startsWith('zh') - +b.startsWith('zh'));
  const done: string[] = [], left: string[] = [];
  applying = true;
  try {
    for (const [k, v] of writes) {
      if (left.length) { left.push(k); continue; }
      if (v === null ? store.remove(k) : store.write(k, v)) { done.push(k); continue; }
      if (k.startsWith('zh')) { left.push(k); continue; }
      throw new SyncError('這台的儲存空間不夠，沒辦法同步', true);
    }
  } finally {
    applying = false;
    const has = (...p: string[]) => done.some((k) => p.some((x) => k === x || (x.endsWith(':') && k.startsWith(x))));
    if (has('stats')) reloadStats();
    if (has('library')) refreshLibrary();
    if (has('vocab')) App.emit('vocabChange');
    if (has('wordStatus', 'progress')) App.emit('wordStatus');
    if (has('library', 'playlists')) App.emit('levelsChange');
    if (has('furiFix:')) App.emit('textStyle');
    if (song.id && has(`zh:${song.id}`, `zhsrc:${song.id}`)) recheckTrans();
    App.emit('dataSynced', done);
  }
  return left;
}

async function rounds(sl: Sealer, host: string, code: string) {
  const same = () => { const s = store.get('syncState', null); return s && s.code === code ? s : null; };
  const save = (seq: number, sb: { base: Merge.Base; pend?: { tag: string; sent: Merge.Marks } }) => {
    if (!store.set('syncBase', sb) || !store.set('syncState', { ...same()!, seq })) throw new SyncError('這台的儲存空間不夠，沒辦法同步', true);
  };
  for (let i = 0; i < 8; i++) {
    const st = same();
    if (!st) return;
    // 1. 拿新的
    const remote = new Map<string, string | null>(), pend = store.get('syncBase', { base: {} }).pend;
    let seq = st.seq, more = true, landed = false;
    while (more) {
      const j = await call(host, sl, { op: 'pull', since: seq, tag: pend?.tag });
      for (const { name, value } of await Promise.all((j!.rows || []).map((r) => sl.open(r.data)))) remote.set(name, value);
      seq = j!.seq; more = !!j!.more; landed ||= !!j!.landed;
    }
    // 2. 合併、寫進這台。這一段沒有 await，中間不會有別的修改插進來
    if (!same()) return;
    flushStats();
    let base = store.get('syncBase', { base: {} }).base;
    if (pend && landed) Merge.settle(base, pend.sent);
    const local = readLocal();
    if (Merge.looksLost(local, base)) {   // 這台的資料不見了：當成第一次同步，從雲端整份拿回來，不要跟著刪
      store.set('syncState', { ...same()!, at: 0 }); save(0, { base: {} }); continue;
    }
    for (const [name, v] of remote) if (!Merge.valid(name, v, Date.now())) remote.delete(name);
    const p = Merge.plan(local, base, remote, !st.at);
    const left = applyLocal(p.apply), was = base;
    base = p.base;
    // 放不下的當成沒拿過：不然下次會以為是這台刪掉、改回舊的，把別台的也蓋掉
    for (const k of left) if (k in was) base[k] = was[k]; else delete base[k];
    if (remote.size || pend || seq !== st.seq) save(seq, { base });
    // 3. 送出這台改過的，分成幾批
    const rows = [...p.push].filter(([, v]) => !v || v.length < TOO_BIG);
    let ok = true;
    for (let at = 0; at < rows.length && ok;) {
      const part: [string, string | null][] = [], out: { id: string; data: string }[] = [];
      for (let size = 0; at < rows.length && part.length < CHUNK_ROWS && size < CHUNK; at++) {
        const [name, v] = rows[at], data = await sl.seal(name, v);
        part.push([name, v]); out.push({ id: await sl.id(name), data }); size += data.length;
      }
      if (!same()) return;
      const tag = crypto.randomUUID(), sent = Merge.marks(part);
      save(seq, { base, pend: { tag, sent } });   // 先記下來：回覆在路上不見時，下次才知道有沒有送到
      const j = await call(host, sl, { op: 'push', base: seq, tag, rows: out });
      if (!same()) return;
      if (!j) { ok = false; break; }
      Merge.settle(base, sent); seq = j.seq;
      save(seq, { base });
    }
    if (ok) return;
  }
  throw new SyncError('別台裝置一直在更新，等一下會再試');
}

let sealed: { code: string; s: Sealer } | null = null, running: Promise<boolean> | null = null, dirty = false, lastRun = 0, timer = 0;
/** 同步一次；已經在同步就等那一次。true＝成功 */
export function syncNow(): Promise<boolean> {
  return running ||= run().finally(() => { running = null; });
}
async function run(): Promise<boolean> {
  const st = syncOn();
  if (!st || dataBroken) return false;
  clearTimeout(timer); timer = 0;
  status.busy = true; onStatus();
  dirty = false; lastRun = Date.now();
  try {
    if (sealed?.code !== st.code) sealed = { code: st.code, s: await sealer(st.code) };
    const { s } = sealed, work = () => rounds(s, st.host, st.code);
    // 網頁版開了兩個分頁：一次只讓一個同步
    if (navigator.locks) await navigator.locks.request('kikiuta-sync', work); else await work();
    const now = syncOn();
    if (now) store.set('syncState', { ...now, at: Date.now() });
    status.error = '';
    return true;
  } catch (err) {
    dirty = true;
    status.error = err instanceof SyncError ? err.message : `同步出錯：${(err as Error)?.message || err}`;
    if (!(err instanceof SyncError)) console.error('[sync]', err);
    if (!(err instanceof SyncError && err.fatal)) later(GAP);
    return false;
  } finally {
    status.busy = false; onStatus();
    if (dirty && !status.error) later(GAP);   // 同步的時候又改了東西
  }
}
function later(ms: number) { if (!timer) timer = window.setTimeout(() => { timer = 0; void syncNow(); }, ms); }

/** 開始同步。code 沒給就建立新的 */
export async function startSync(host: string, code?: string): Promise<string> {
  const mine = code || newCode();
  try {
    const s = await sealer(mine);
    await call(host, s, code ? { op: 'pull', since: 0 } : { op: 'create' });   // 碼打錯在這裡就會說找不到
  } catch (err) { return (err as Error).message; }
  store.set('syncBase', { base: {} });
  if (!store.set('syncState', { host, code: mine, seq: 0, at: 0 })) return '這台的儲存空間不夠，沒辦法同步';
  await running;   // 前一組還在跑：等它自己停下來
  return await syncNow() ? '' : status.error;
}
/** 停止同步，這台的資料都留著；wipe：連雲端的一起刪 */
export async function stopSync(wipe: boolean): Promise<string> {
  const st = syncOn();
  if (!st) return '';
  if (wipe) try { await call(st.host, await sealer(st.code), { op: 'delete' }); } catch (err) { if (!(err instanceof SyncError && err.fatal)) return (err as Error).message; }
  store.remove('syncState'); store.remove('syncBase');
  clearTimeout(timer); timer = 0; status.error = ''; onStatus();
  return '';
}

export function initSync() {
  const auto = () => { if (syncOn()) void syncNow(); };
  store.onChange = (k) => {
    if (applying || !Merge.synced(k)) return;
    dirty = true;
    if (syncOn() && !running) later(Math.max(QUIET, GAP - (Date.now() - lastRun)));
  };
  // 電腦版的翻譯、成績是畫面出來之後才讀的，等讀好再比
  const first = () => { if (!lastRun) auto(); };   // 已經同步過（剛按了連接）就不用
  if (laterKeys) App.on('dataReady', first); else setTimeout(first, 1500);
  window.addEventListener('online', auto);
  document.addEventListener('visibilitychange', () => {
    if (!syncOn()) return;
    if (document.hidden) flushStats();
    if (document.hidden ? dirty : Date.now() - lastRun > 60000) void syncNow();
  });
  // 電腦版關視窗：把最後的修改送出去，最多等 2.5 秒；沒送到下次開程式會再送
  const close = window.__kkBeforeClose;
  window.__kkBeforeClose = async (choice) => {
    const r = await close(choice);
    if (r !== 'ok' || !syncOn() || !dirty || status.error) return r;
    await Promise.race([syncNow(), new Promise((ok) => setTimeout(ok, 2500))]);
    return (await store.flush()) || dataBroken ? 'ok' : 'fail';
  };
}
