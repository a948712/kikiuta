// 學習資料（歌曲清單、單字本、紀錄、翻譯…）存在程式資料夾的檔案裡，取代 localStorage：
//  - 沒有 localStorage 每個網站 5～10 MB 的上限
//  - 不再綁「網址＋連接埠」：連接埠被占用時可以換一個，資料不會看起來全部消失
// 一個 key 一個檔案（只寫有改的那個），檔名用 key 的十六進位，避免 Windows 不分大小寫讓影片 ID 撞名。
const fs = require('fs');
const path = require('path');
const { sendJson } = require('./web');

const MAX_BODY = 64 * 1024 * 1024;

function createDataStore({ getUserDataDir }) {
  const dir = () => path.join(getUserDataDir(), 'data');
  const fileOf = (k) => path.join(dir(), Buffer.from(k, 'utf8').toString('hex') + '.json');
  let mem = null;          // key → 原始字串（跟 localStorage 一樣存 JSON 字串）
  let migrated = false;

  function load() {
    if (mem) return mem;
    mem = new Map();
    let names = [];
    try { names = fs.readdirSync(dir()); } catch { /* 第一次用：還沒有資料夾 */ }
    for (const n of names) {
      if (n === '.migrated') { migrated = true; continue; }
      const m = n.match(/^([0-9a-f]+)\.json$/);
      if (!m) continue;
      try {
        const k = Buffer.from(m[1], 'hex').toString('utf8');
        mem.set(k, fs.readFileSync(path.join(dir(), n), 'utf8'));
      } catch { /* 壞掉的檔案略過 */ }
    }
    return mem;
  }

  function writeKey(k, raw) {
    fs.mkdirSync(dir(), { recursive: true });
    const f = fileOf(k);
    if (raw === null) { try { fs.unlinkSync(f); } catch {} return; }
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, raw);
    fs.renameSync(tmp, f);   // 先寫暫存檔再換名：寫到一半當機也不會留下半個檔案
  }

  function apply(body) {
    load();
    const set = body && typeof body.set === 'object' && body.set ? body.set : {};
    const del = Array.isArray(body && body.del) ? body.del : [];
    let n = 0;
    for (const [k, v] of Object.entries(set)) {
      if (typeof k !== 'string' || !k || k.length > 200 || typeof v !== 'string') continue;
      mem.set(k, v); writeKey(k, v); n++;
    }
    for (const k of del) {
      if (typeof k !== 'string' || !mem.has(k)) continue;
      mem.delete(k); writeKey(k, null); n++;
    }
    if (body && body.migrated && !migrated) {
      migrated = true;
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(path.join(dir(), '.migrated'), new Date().toISOString());
    }
    return n;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let n = 0; const parts = [];
      req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
  }

  async function dataRoute(p, req, res) {
    try {
      if (p === '/data/all') {
        const m = load();
        return sendJson(res, 200, { migrated, data: Object.fromEntries(m) });
      }
      if (p === '/data/set') {
        if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
        const body = await readBody(req);
        return sendJson(res, 200, { ok: true, n: apply(body) });
      }
      res.writeHead(404); res.end();
    } catch (err) {
      sendJson(res, 500, { error: err.message || String(err) });
    }
  }

  return { dataRoute, apply, load, isMigrated: () => (load(), migrated) };
}

module.exports = { createDataStore };
