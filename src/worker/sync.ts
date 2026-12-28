// 電腦和手機同步的存放處：一組同步碼一個房間（Cloudflare Durable Object，SQLite）。
// 內容在手機、電腦上就加密好了（core/synccode.ts），這裡只看得到亂碼、大小和時間。
// 每一筆有一個一直往上加的編號 seq：裝置記得自己拿到第幾號，下次只拿後面的。
// 送出時要說「我看到第幾號」，中間有別台先送過就回 409，讓它先拿新的、合併好再送。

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
    this.ready = true;
  }
  private get(k: string): number | undefined { return this.all('SELECT v FROM meta WHERE k = ?', k)[0]?.v; }
  private put(k: string, v: number) { this.all('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, v); }

  async fetch(req: Request): Promise<Response> {
    let b: any;
    try { b = await req.json(); } catch { return json({ error: '請求格式錯誤' }, 400); }
    this.tables();
    const seq = this.get('seq');
    if (b?.op === 'create') { if (seq === undefined) this.put('seq', 0); await this.touch(); return json({ seq: seq ?? 0 }); }
    // 同步碼打錯會變成另一個空房間：沒建立過的一律說找不到，不要默默開一個新的
    if (seq === undefined) return json({ error: '找不到這組同步碼' }, 404);
    if (b.op === 'delete') { await this.store.deleteAll(); this.ready = false; return json({ ok: true }); }
    await this.touch();
    // 上面等的時候可能有別台送進來：編號要重新讀，從這裡到寫完不能再有 await
    const at = this.get('seq');
    if (at === undefined) return json({ error: '找不到這組同步碼' }, 404);
    if (b.op === 'pull') return this.pull(Number(b.since) || 0, String(b.tag || ''), at);
    if (b.op === 'push') return this.push(b, at);
    return json({ error: '請求格式錯誤' }, 400);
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
  SYNC_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}
/** /sync?room=…：找到那個房間，整包交給它 */
export async function syncRoute(req: Request, url: URL, env: SyncEnv): Promise<Response> {
  if (req.method !== 'POST') return new Response('', { status: 405 });
  if (!env.SYNC) return json({ error: '這個網頁版還沒開啟同步功能' }, 501);
  const room = url.searchParams.get('room') || '';
  if (!/^[\w-]{40,64}$/.test(room)) return json({ error: '請求格式錯誤' }, 400);
  if (env.SYNC_LIMIT && !(await env.SYNC_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') || 'x' })).success) return json({ error: '同步太頻繁，等一下再試' }, 429);
  if (+(req.headers.get('content-length') || 0) > MAX_PUSH) return json({ error: '請求太大' }, 413);
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_PUSH) return json({ error: '請求太大' }, 413);
  return env.SYNC.get(env.SYNC.idFromName(room)).fetch(new Request('https://sync/', { method: 'POST', body }));
}
