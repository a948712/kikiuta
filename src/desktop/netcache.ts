// 查過的字典（Jisho）和 Google 翻譯存在硬碟裡：同一個字下次再查不用等網路，也比較不會被 Google 限流。
// 一筆一個檔案（userData/netcache/<網址的雜湊>.json），30 天後重新問；太多時刪掉最舊的。只存成功、看得懂的回應。
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const DAYS = 24 * 3600 * 1000;

function createNetCache({ getUserDataDir, keepMs = 30 * DAYS, max = 4000, now = Date.now }) {
  const dir = () => path.join(getUserDataDir(), 'netcache');
  const fileOf = (url) => path.join(dir(), crypto.createHash('sha1').update(url).digest('hex') + '.json');
  let seq = 0;
  // 內容（Buffer）；沒有、太舊、壞掉回傳 null
  async function get(url) {
    const f = fileOf(url);
    try {
      const age = now() - (await fsp.stat(f)).mtimeMs;
      if (age > keepMs || age < -DAYS) return null;
      const b = await fsp.readFile(f);
      JSON.parse(b.toString('utf8'));
      return b;
    } catch { return null; }
  }
  // ok(j)：這個回應值不值得存（空的結果、錯誤訊息不要存）
  async function put(url: string, body: Buffer, ok: (json: any) => boolean = () => true) {
    try { if (!ok(JSON.parse(body.toString('utf8')))) return false; } catch { return false; }
    const f = fileOf(url), tmp = `${f}.${process.pid}.${++seq}.tmp`;
    try {
      await fsp.mkdir(dir(), { recursive: true });
      await fsp.writeFile(tmp, body);
      await fsp.rename(tmp, f);
      return true;
    } catch { await fsp.unlink(tmp).catch(() => {}); return false; }
  }
  // 開程式後在背景整理一次：過期的、寫到一半的、超過 max 的
  async function prune() {
    let names = [];
    try { names = await fsp.readdir(dir()); } catch { return; }
    const list = [];
    for (const n of names) {
      const f = path.join(dir(), n);
      try { const t = (await fsp.stat(f)).mtimeMs; if (n.endsWith('.tmp') || now() - t > keepMs) await fsp.unlink(f); else list.push([t, f]); } catch { /* 剛好被刪掉 */ }
    }
    list.sort((a, b) => b[0] - a[0]);
    for (const [, f] of list.slice(max)) await fsp.unlink(f).catch(() => {});
  }
  return { get, put, prune };
}

export { createNetCache };
