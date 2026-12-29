// 電腦和手機同步的存放處：一組同步碼一個房間（Cloudflare Durable Object，SQLite）。
// 內容在手機、電腦上就加密好了（core/synccode.ts），這裡只看得到亂碼、大小和時間。
// 讀、寫、刪都要帶通行碼（也是從同步碼算出來的），只知道房間名字沒有用。這裡只存通行碼的 SHA-256。
// 每一筆有一個一直往上加的編號 seq：裝置記得自己拿到第幾號，下次只拿後面的。
// 送出時要說「我看到第幾號」，中間有別台先送過就回 409，讓它先拿新的、合併好再送。

import { netOf, tooMany, type Limiter } from './limit.ts';

/** 用到的 Durable Object 功能；只寫這幾個，測試才能用 Node 的 SQLite 代替 */
export interface SyncStorage {
  sql: { exec(query: string, ...values: (string | number)[]): { toArray(): Record<string, any>[] } };
  transactionSync<T>(run: () => T): T;
  setAlarm(at: number): Promise<void>;
  deleteAll(): Promise<void>;
}
interface Row { id: string; data: string }

const DAY = 864e5;
const KEEP = 400 * DAY;                  // 這麼久沒有任何裝置來過就清掉
const PAGE = 800 * 1024;                 // 一次最多給這麼多
export const MAX_PUSH = 2 * 1024 * 1024; // 一次最多收這麼多
const MAX_ROW = 1500 * 1024;             // SQLite 一筆最多 2 MB
const MAX_ROOM = 60 * 1024 * 1024;       // 一個房間全部
const NEW_DAY = 10, NEW_DAY_NET = 5;      // 一天最多建立幾組同步：全部、同一個網路（不然有人一直建立，會塞滿免費空間）
const OLD_APP = '這台的 Kikiuta 太舊，更新到最新版才能繼續同步';
const json = (obj: object, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const isRow = (r: any): r is Row => !!r && typeof r.id === 'string' && /^[\w-]{16,64}$/.test(r.id) && typeof r.data === 'string' && r.data.length <= MAX_ROW;

export class SyncRoom {
  private store: SyncStorage;
  private ready = false;
  constructor(ctx: { storage: SyncStorage }) { this.store = ctx.storage; }

  private all(q: string, ...v: (string | number)[]) { return this.store.sql.exec(q, ...v).toArray(); }
  private tables() {
    if (this.ready) return;
    this.all('CREATE TABLE IF NOT EXISTS rows (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL)');
    this.all('CREATE UNIQUE INDEX IF NOT EXISTS rows_seq ON rows (seq)');
    this.all('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
    this.all('CREATE TABLE IF NOT EXISTS tags (tag TEXT PRIMARY KEY, seq INTEGER NOT NULL)');
    this.all('CREATE TABLE IF NOT EXISTS auth (hash TEXT NOT NULL)');
    this.ready = true;
  }
  private get(k: string): number | undefined { return this.all('SELECT v FROM meta WHERE k = ?', k)[0]?.v; }
  private put(k: string, v: number) { this.all('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, v); }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname, hash = req.headers.get('x-hash') || '';
    if (path === '/admit') return this.admit(req.headers.get('x-net') || '');
    let b: any;
    try { b = await req.json(); } catch { return json({ error: '請求格式錯誤' }, 400); }
    // 沒建立過的房間不要留下空的表格：每一間都會佔空間，亂試房間名字也能塞滿
    if (path !== '/create' && !this.ready && !this.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").length) return json({ error: '找不到這組同步碼' }, 404);
    this.tables();
    const seq = this.get('seq');
    if (path === '/create') {   // syncRoute 查過今天的次數才會走這裡
      if (seq === undefined) { this.put('seq', 0); this.all('INSERT INTO auth (hash) VALUES (?)', hash); }
      else if (this.owner() !== hash) return json({ error: '同步碼不對' }, 403);
      await this.touch(); return json({ seq: seq ?? 0 });
    }
    // 同步碼打錯會變成另一個空房間：沒建立過的一律說找不到，不要默默開一個新的
    if (seq === undefined) return json({ error: '找不到這組同步碼' }, 404);
    const owner = this.owner();
    if (!hash && (owner || b?.op === 'delete')) return json({ error: OLD_APP }, 403);
    if (owner && owner !== hash) return json({ error: '同步碼不對' }, 403);
    // 1.6.0 以前建立的房間沒有通行碼：第一台更新的裝置來的時候記下來，之後就一定要有。還沒記下來之前，舊版可以讀寫、不能刪
    if (!owner && hash) this.all('INSERT INTO auth (hash) VALUES (?)', hash);
    if (b?.op === 'delete') { await this.store.deleteAll(); this.ready = false; return json({ ok: true }); }
    await this.touch();
    // 上面等的時候可能有別台送進來：編號要重新讀，從這裡到寫完不能再有 await
    const at = this.get('seq');
    if (at === undefined) return json({ error: '找不到這組同步碼' }, 404);
    if (b.op === 'pull') return this.pull(Number(b.since) || 0, String(b.tag || ''), at);
    if (b.op === 'push') return this.push(b, at);
    return json({ error: '請求格式錯誤' }, 400);
  }

  private owner(): string { return this.all('SELECT hash FROM auth')[0]?.hash || ''; }
  /** 專門算「今天建立了幾組」的那一個房間：還可以建立就記一筆 */
  private admit(net: string) {
    const day = Math.floor(Date.now() / DAY);
    this.all('CREATE TABLE IF NOT EXISTS made (day INTEGER NOT NULL, net TEXT NOT NULL)');
    this.all('DELETE FROM made WHERE day < ?', day);
    const today = this.all('SELECT net FROM made');
    if (today.length >= NEW_DAY || today.filter((r) => r.net === net).length >= NEW_DAY_NET) return json({ error: '今天建立同步的次數太多了，明天再試' }, 429);
    this.all('INSERT INTO made (day, net) VALUES (?, ?)', day, net);
    return json({ ok: true });
  }

  private pull(since: number, tag: string, seq: number) {
    const rows: { id: string; data: string }[] = [];
    let size = 0, last = since, more = false;
    for (const r of this.all('SELECT id, seq, data FROM rows WHERE seq > ? ORDER BY seq LIMIT 400', since)) {
      if (rows.length && size + r.data.length > PAGE) { more = true; break; }
      rows.push({ id: r.id, data: r.data }); size += r.data.length; last = r.seq;
    }
    if (rows.length === 400) more = true;
    // landed：上一次送的那批其實有收到（只是回覆在路上不見了）
    const landed = !!tag && this.all('SELECT seq FROM tags WHERE tag = ?', tag).length > 0;
    return json({ rows, more, seq: more ? last : Math.max(last, seq), landed });
  }

  private push(b: { base?: unknown; tag?: unknown; rows?: unknown }, seq: number) {
    const list = b.rows, tag = String(b.tag || '');
    if (!Array.isArray(list) || !list.length || list.length > 1000 || !list.every(isRow) || !/^[\w-]{8,64}$/.test(tag)) return json({ error: '請求格式錯誤' }, 400);
    if (b.base !== seq) return json({ error: '別台裝置先更新了', seq }, 409);
    return this.store.transactionSync(() => {
      let bytes = this.get('bytes') || 0, n = seq;
      for (const r of list) bytes += r.data.length - (this.all('SELECT length(data) AS n FROM rows WHERE id = ?', r.id)[0]?.n || 0);
      if (bytes > MAX_ROOM) return json({ error: '同步的資料太多了' }, 413);
      for (const r of list) this.all('INSERT OR REPLACE INTO rows (id, seq, data) VALUES (?, ?, ?)', r.id, ++n, r.data);
      this.put('bytes', bytes); this.put('seq', n);
      this.all('INSERT OR REPLACE INTO tags (tag, seq) VALUES (?, ?)', tag, n);
      this.all('DELETE FROM tags WHERE seq < (SELECT MIN(seq) FROM (SELECT seq FROM tags ORDER BY seq DESC LIMIT 100))');
      return json({ seq: n });
    });
  }

  /** 有人來過：清掉的時間往後延（一天最多改一次） */
  private async touch() {
    const now = Date.now();
    if (now - (this.get('seen') || 0) < DAY) return;
    this.put('seen', now);
    await this.store.setAlarm(now + KEEP);
  }
  async alarm() { await this.store.deleteAll(); this.ready = false; }
}

export interface SyncEnv {
  SYNC?: { idFromName(name: string): unknown; get(id: any): { fetch(req: Request): Promise<Response> } };
  SYNC_LIMIT?: Limiter;
}
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** /sync：看標頭找到那個房間，整包交給它。1.6.0 以前的電腦版把房間寫在網址（?room=），沒有通行碼 */
export async function syncRoute(req: Request, url: URL, env: SyncEnv): Promise<Response> {
  if (req.method !== 'POST') return new Response('', { status: 405 });
  if (!env.SYNC) return json({ error: '這個網頁版還沒開啟同步功能' }, 501);
  const room = req.headers.get('x-sync-room') || url.searchParams.get('room') || '', pass = req.headers.get('x-sync-pass') || '';
  if (!/^[\w-]{40,64}$/.test(room) || (pass && !/^[\w-]{43}$/.test(pass))) return json({ error: '請求格式錯誤' }, 400);
  const net = netOf(req);
  if (await tooMany(env.SYNC_LIMIT, net)) return json({ error: '同步太頻繁，等一下再試' }, 429);
  if (+(req.headers.get('content-length') || 0) > MAX_PUSH) return json({ error: '請求太大' }, 413);
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_PUSH) return json({ error: '請求太大' }, 413);
  const to = (name: string, path: string, headers: Record<string, string>, data?: ArrayBuffer) => env.SYNC!.get(env.SYNC!.idFromName(name)).fetch(new Request('https://sync' + path, { method: 'POST', headers, body: data }));
  const hash = pass && await sha(pass);
  // 建立的請求很小；大的一定是在送資料，不用在這裡多讀一次
  let create = false;
  if (body.byteLength < 100) try { create = JSON.parse(new TextDecoder().decode(body))?.op === 'create'; } catch { /* 房間會回格式錯誤 */ }
  if (create) {
    if (!hash) return json({ error: OLD_APP }, 403);
    const ok = await to('new-rooms', '/admit', { 'x-net': await sha(net) });   // 房間名字至少 40 個字，不會跟這個撞名
    if (!ok.ok) return ok;
  }
  return to(room, create ? '/create' : '/', { 'x-hash': hash }, body);
}
