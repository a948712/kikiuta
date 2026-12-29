// 同步：畫面不能直接連別的網域，由主程式轉送到使用者自己的手機版網址（src/worker/sync.ts）。內容已經加密好了
import https from 'node:https';
import { resolvePublicUrl } from './ssrf.ts';
import { sendJson } from './web.ts';

const MAX = 4 * 1024 * 1024;
/** 只准 https、一般網域、預設連接埠，路徑固定是 /sync */
export function syncTarget(query: string): URL | null {
  const q = new URLSearchParams(query), room = q.get('room') || '';
  let u: URL;
  try { u = new URL(q.get('host') || ''); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !u.hostname.includes('.') || !/^[\w-]{40,64}$/.test(room)) return null;
  return new URL(`https://${u.hostname}/sync?room=${room}`);
}
export async function syncProxy(req, res) {
  const target = syncTarget(req.url.split('?')[1] || '');
  if (req.method !== 'POST' || !target) return sendJson(res, 400, { error: '同步連結不對' });
  try {
    const parts: Buffer[] = []; let size = 0;
    for await (const d of req) { size += d.length; if (size > MAX) return sendJson(res, 413, { error: '請求太大' }); parts.push(d); }
    const { lookup } = await resolvePublicUrl(target, undefined, Date.now() + 15000), body = Buffer.concat(parts);
    const up = await new Promise<{ code: number; body: string }>((ok, no) => {
      const r = https.request(target, { method: 'POST', lookup, timeout: 30000, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'User-Agent': 'kikiuta/1.0 (personal desktop app)' } }, (x) => {
        const got: Buffer[] = []; let n = 0;
        x.on('data', (d) => { n += d.length; if (n > MAX) r.destroy(new Error('too large')); else got.push(d); });
        x.on('end', () => ok({ code: x.statusCode || 502, body: Buffer.concat(got).toString('utf8') }));
        x.on('error', no);
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', no);
      r.end(body);
    });
    let j: object;
    try { j = JSON.parse(up.body); } catch { return sendJson(res, 502, { error: '這個網址沒有同步功能，請確認手機版已經更新' }); }
    sendJson(res, up.code, j);
  } catch (err: any) { sendJson(res, 502, { error: '連不到同步的網址：' + (err?.message || err) }); }
}
