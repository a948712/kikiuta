// 學習資料（歌曲清單、單字本、紀錄、翻譯…）存在程式資料夾的檔案裡，取代 localStorage：
//  - 沒有 localStorage 每個網站 5～10 MB 的上限
//  - 不再綁「網址＋連接埠」：連接埠被占用時可以換一個，資料不會看起來全部消失
// 一個 key 一個檔案（只寫有改的那個），檔名用 key 的十六進位，避免 Windows 不分大小寫讓影片 ID 撞名。
// 寫檔：先寫暫存檔、fsync、再換名（寫到一半當機也不會留下半個檔案）；同一個 key 依序寫，不同 key 同時寫。
// Windows 上防毒軟體、索引服務常會短暫鎖住檔案（EPERM／EBUSY），換名失敗時等一下再試幾次。
// 每天第一次開程式時把 data 資料夾複製一份到 backups/日期（保留最近 7 天），出問題時可以從設定頁還原。
// 啟動時發現哪個資料檔的內容壞了，會自動換成最近一份好的自動備份（見 repair）。
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { sendJson } = require('./web');

const MAX_BODY = 64 * 1024 * 1024;
const MAX_KEY = 200;
const HEX_NAME_MAX = 120;        // key 轉十六進位超過這個長度就改用雜湊當檔名（Windows 檔名／路徑長度有上限）
const BACKUP_KEEP = 7;
const { withRetry, withRetrySync } = require('./retry');
// 把資料夾本身 fsync，換名才真的寫進磁碟（Windows 不支援，略過）
function fsyncDir(d) {
  if (process.platform === 'win32') return;
  try { const fd = fs.openSync(d, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {}
}
const hexOf = (k) => Buffer.from(k, 'utf8').toString('hex');
const hashOf = (k) => crypto.createHash('sha256').update(k, 'utf8').digest('hex');
const validKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= MAX_KEY;
const DAILY = /^\d{4}-\d{2}-\d{2}$/;        // 每天的自動備份（另一種是還原前另存的 日期-before-restore-時間）
// 壞掉時要告訴使用者的資料；其他（快取、設定）自動處理就好
const KEY_NAMES = new Map([['library', '歌曲清單'], ['vocab', '單字本'], ['stats', '學習紀錄'], ['playlists', '歌單'], ['wordStatus', '單字熟悉度']]);
const dayStamp = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// onChange(key, raw)：某個 key 被改（raw 是新的字串）或刪掉（raw 是 null）時通知主程式（例如外觀設定要馬上套用）
function createDataStore({ getUserDataDir, now = () => new Date(), onChange = null }) {
  const dir = () => path.join(getUserDataDir(), 'data');
  const bkRoot = () => path.join(getUserDataDir(), 'backups');
  const shortName = (k) => { const h = hexOf(k); return h.length <= HEX_NAME_MAX ? h + '.json' : null; };
  // 長的 key：檔名是雜湊，內容包一層 { key, raw } 才知道是哪個 key
  const longName = (k) => 'x' + hashOf(k) + '.json';
  const fileOf = (k) => path.join(dir(), shortName(k) || longName(k));
  let mem = null;          // key → 原始字串（跟 localStorage 一樣存 JSON 字串）
  let migrated = false;
  let broken = [];         // 啟動時讀不出來的 key（不是內容壞掉，而是被鎖住或沒權限）：前端要改成唯讀，免得蓋掉
  let repaired = [];       // 啟動時內容壞掉、已經處理好的 [{ name: 歌曲清單, from: 用哪天的備份補的（沒有是 null）}]：前端要說明
  let restoring = false;   // 正在從自動備份還原：這段時間拒絕一般寫入，避免舊資料蓋回去
  let tmpSeq = 0;
  const queues = new Map();   // key → 這個 key 最後一個寫入工作（同一個 key 依序寫）

  const keyOf = (n) => (n.startsWith('x') ? n : Buffer.from(n.slice(0, -5), 'hex').toString('utf8'));   // 檔名 → key（雜湊的看不出來，用檔名）
  // 檔案內容 → { key, raw }；內容壞掉（不是完整的 JSON）回傳 null
  function parseFile(n, txt) {
    try {
      const v = JSON.parse(txt);
      if (!n.startsWith('x')) return { key: keyOf(n), raw: txt };
      return v && validKey(v.key) && typeof v.raw === 'string' ? { key: v.key, raw: v.raw } : null;
    } catch { return null; }
  }

  // 回傳 { map, migrated, unreadable: [讀不到的 key], damaged: [內容壞掉的檔名] }
  function readDir(d) {
    const out = new Map();
    const unreadable = [], damaged = [];
    let names = [];
    try { names = fs.readdirSync(d).sort(); } catch (err) {
      if (err && err.code !== 'ENOENT') unreadable.push('.');
      return { map: out, migrated: false, unreadable, damaged };
    }
    let mig = false;
    const read = (n) => withRetrySync(() => fs.readFileSync(path.join(d, n), 'utf8'));
    for (const n of names) {
      if (n === '.migrated') { mig = true; continue; }
      if (n.endsWith('.tmp')) {   // 上次寫到一半當機留下的暫存檔
        if (d === dir()) { try { fs.unlinkSync(path.join(d, n)); } catch {} }
        continue;
      }
      if (!/^([0-9a-f]+|x[0-9a-f]{64})\.json$/.test(n)) continue;
      let txt;
      try { txt = read(n); } catch { unreadable.push(keyOf(n)); continue; }
      const p = parseFile(n, txt);
      if (p) out.set(p.key, p.raw); else damaged.push(n);
    }
    return { map: out, migrated: mig, unreadable, damaged };
  }

  // 內容壞掉的資料檔（例如寫入時斷電，整個檔案變成空白）。當成「沒有資料」的話，之後一存檔就蓋掉，
  // 每天的自動備份也會慢慢全部換成壞的。所以把壞檔改名成 .corrupt 留著，換成最近一份好的自動備份
  function repair(n) {
    const f = path.join(dir(), n);
    let from = null;
    try { withRetrySync(() => fs.renameSync(f, f + '.corrupt')); } catch (err) { console.error('[datastore] 壞掉的資料檔不能改名', n, err); }
    for (const day of backupNames().filter(b => DAILY.test(b))) {
      const src = path.join(bkRoot(), day, n);
      let p = null;
      try { p = parseFile(n, fs.readFileSync(src, 'utf8')); } catch { /* 那天還沒有這個檔案 */ }
      if (!p) continue;
      mem.set(p.key, p.raw); from = day;
      try { withRetrySync(() => fs.copyFileSync(src, f)); } catch (err) { console.error('[datastore] 備份補不回去', n, err); }
      break;
    }
    console.error('[datastore] 資料檔壞了', keyOf(n), from ? `改用 ${from} 的自動備份` : '沒有可以用的自動備份');
    if (KEY_NAMES.has(keyOf(n))) repaired.push({ name: KEY_NAMES.get(keyOf(n)), from });
  }

  function load() {
    if (mem) return mem;
    const r = readDir(dir());
    mem = r.map;
    migrated = r.migrated;
    broken = r.unreadable;
    if (broken.length) console.error('[datastore] 讀不到的資料檔', broken);
    r.damaged.forEach(repair);
    return mem;
  }

  async function writeFileAtomic(f, data) {
    const tmp = `${f}.${process.pid}.${++tmpSeq}.tmp`;
    try {
      const fh = await withRetry(() => fsp.open(tmp, 'w'));
      try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
      await withRetry(() => fsp.rename(tmp, f));
      fsyncDir(path.dirname(f));
    } catch (err) {
      fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  async function writeKey(k, raw) {
    await fsp.mkdir(dir(), { recursive: true });
    const short = shortName(k);
    const f = path.join(dir(), short || longName(k));
    if (raw === null) {
      await withRetry(() => fsp.unlink(f)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
      return;
    }
    await writeFileAtomic(f, short ? raw : JSON.stringify({ key: k, raw }));
  }

  function enqueue(k, job) {
    const prev = queues.get(k) || Promise.resolve();
    const run = prev.then(job, job);
    const tail = run.catch(() => {});
    queues.set(k, tail);
    tail.then(() => { if (queues.get(k) === tail) queues.delete(k); });
    return run;
  }

  // 回傳 { n: 成功幾個, failed: [寫入失敗的 key], bad: [格式不對、不會寫的 key] }
  // 記憶體裡的內容馬上更新（之後讀 /data/all 就是新的）；寫檔失敗的 key 由前端稍後重送。
  function notify(k, raw) {
    if (!onChange) return;
    try { onChange(k, raw); } catch (err) { console.error('[datastore] onChange', err); }
  }

  async function apply(body) {
    load();
    const set = body && typeof body.set === 'object' && body.set ? body.set : {};
    const del = Array.isArray(body && body.del) ? body.del : [];
    const jobs = [], bad = [];
    for (const [k, v] of Object.entries(set)) {
      if (!validKey(k) || typeof v !== 'string') { bad.push(String(k)); continue; }
      mem.set(k, v);
      notify(k, v);
      jobs.push([k, enqueue(k, () => writeKey(k, v))]);
    }
    for (const k of del) {
      if (!validKey(k)) { bad.push(String(k)); continue; }
      if (!mem.has(k)) continue;
      mem.delete(k);
      notify(k, null);
      jobs.push([k, enqueue(k, () => writeKey(k, null))]);
    }
    const failed = [], errors = {};
    let n = 0;
    for (const [k, p] of jobs) {
      try { await p; n++; } catch (err) { failed.push(k); errors[k] = (err && (err.code || err.message)) || String(err); }
    }
    // 有任何一個 key 沒寫成功就不標記「已搬移」：下次開程式還會再從 localStorage 搬一次，資料不會因此消失
    if (body && body.migrated && !migrated && !failed.length) {
      try { markMigrated(); } catch (err) { failed.push('.migrated'); errors['.migrated'] = err.code || err.message; }
    }
    return { n, failed, bad, errors };
  }
  // 標記「舊版 localStorage 的資料已經搬好了」。全新安裝沒有東西要搬，主程式一啟動就會標記
  function markMigrated() {
    load();
    migrated = true;
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(path.join(dir(), '.migrated'), new Date().toISOString());
  }

  // 等所有排隊中的寫入做完（關程式前用）
  async function idle() {
    while (queues.size) await Promise.all([...queues.values()]);
  }

  // ---------- 自動備份 ----------
  // 備份的名稱，新的在前
  function backupNames() {
    try { return fs.readdirSync(bkRoot()).filter(n => /^\d{4}-\d{2}-\d{2}(-before-restore-\d+)?$/.test(n)).sort().reverse(); } catch { return []; }
  }
  function listBackups() {
    return backupNames().map((name) => {
      let files = 0, bytes = 0;
      try {
        for (const f of fs.readdirSync(path.join(bkRoot(), name))) {
          if (!f.endsWith('.json')) continue;
          files++;
          try { bytes += fs.statSync(path.join(bkRoot(), name, f)).size; } catch {}
        }
      } catch {}
      return { name, files, bytes };
    });
  }
  // unreadable：已經知道讀不到的檔名（broken），複製不了就把原檔搬到備份裡（改名成 .unreadable），不要讓整個備份失敗
  function copyDir(from, to, unreadable = new Set()) {
    fs.mkdirSync(to, { recursive: true });
    for (const n of fs.readdirSync(from)) {
      if (n.endsWith('.tmp') || n.endsWith('.corrupt')) continue;
      try { withRetrySync(() => fs.copyFileSync(path.join(from, n), path.join(to, n))); } catch (err) {
        if (!unreadable.has(n)) throw err;
        try { fs.rmSync(path.join(to, n), { force: true }); fs.renameSync(path.join(from, n), path.join(to, n + '.unreadable')); } catch {}
      }
    }
  }
  function prune() {
    // 備份到一半失敗或當機留下的 .partial（這時候沒有備份正在進行）
    let names = [];
    try { names = fs.readdirSync(bkRoot()).filter(n => n.endsWith('.partial')); } catch {}
    for (const n of names) { try { fs.rmSync(path.join(bkRoot(), n), { recursive: true, force: true }); } catch {} }
    const daily = backupNames().filter(b => DAILY.test(b)), before = backupNames().filter(b => !DAILY.test(b));
    for (const b of [...daily.slice(BACKUP_KEEP), ...before.slice(3)]) {
      try { fs.rmSync(path.join(bkRoot(), b), { recursive: true, force: true }); } catch {}
    }
  }
  // 今天還沒備份過就備份一次（開程式、還沒寫入任何東西前呼叫）
  function dailyBackup() {
    try {
      load();   // 先把壞掉的資料檔換成好的，才不會備份到壞的
      if (!fs.existsSync(dir()) || !fs.readdirSync(dir()).some(n => n.endsWith('.json'))) return null;
      const name = dayStamp(now());
      const to = path.join(bkRoot(), name);
      if (fs.existsSync(to)) return null;
      const tmp = to + '.partial';
      fs.rmSync(tmp, { recursive: true, force: true });
      copyDir(dir(), tmp);
      withRetrySync(() => fs.renameSync(tmp, to));
      prune();
      return name;
    } catch (err) {
      console.error('[datastore] 自動備份失敗', err);
      return null;
    }
  }
  // 從自動備份還原：先把目前的資料另存一份（還原錯了還能改回來），再整個換成備份的內容
  async function restoreBackup(name) {
    if (!/^\d{4}-\d{2}-\d{2}(-before-restore-\d+)?$/.test(String(name || ''))) throw new Error('備份名稱不對');
    const from = path.join(bkRoot(), name);
    if (!fs.existsSync(from)) throw new Error('找不到這份備份');
    if (restoring) throw new Error('正在還原另一份備份');
    restoring = true;
    try {
      await idle();
      const rd = readDir(from);
      // 備份裡有檔案讀不到：不還原（不然那個 key 會被當成「備份沒有」而刪掉）
      if (rd.unreadable.length) throw new Error('備份裡有檔案讀不到，沒有還原：' + rd.unreadable.join(', '));
      const bad = rd.damaged.map(n => KEY_NAMES.get(keyOf(n))).filter(Boolean);
      if (bad.length) throw new Error(`這份備份裡的「${bad.join('、')}」壞了，請選別的日期`);
      const snap = rd.map;
      if (fs.existsSync(dir())) {
        // 還原前的快照也先寫到 .partial 再換名：中途當機不會留下看起來完整、其實缺檔的快照
        const to = path.join(bkRoot(), `${dayStamp(now())}-before-restore-${Date.now()}`);
        const tmp = to + '.partial';
        fs.rmSync(tmp, { recursive: true, force: true });
        // 有資料檔讀不到（唯讀狀態）正是要靠還原救回來的時候：讀不到的那幾個不能讓還原失敗
        load();
        copyDir(dir(), tmp, new Set(broken.map(k => shortName(k) || k).concat(broken)));
        withRetrySync(() => fs.renameSync(tmp, to));
      }
      load();
      const del = [...mem.keys()].filter(k => !snap.has(k) && !rd.damaged.includes(path.basename(fileOf(k))));   // 備份裡壞掉的快取、設定：留著目前的
      const r = await apply({ set: Object.fromEntries(snap), del });
      broken = [];
      prune();
      return r;
    } finally {
      restoring = false;
    }
  }

  async function dataRoute(p, req, res) {
    try {
      if (p === '/data/all') {
        const m = load(), said = repaired;
        repaired = [];   // 只說一次：還原備份之後會重新整理畫面，不要又跳出「資料檔壞了」
        return sendJson(res, 200, { migrated, data: Object.fromEntries(m), broken, repaired: said });
      }
      if (p === '/data/set') {
        if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
        const body = await readBody(req);
        // 還原進行中：拒絕寫入（前端要保留這批，等還原完重新整理）
        if (restoring) return sendJson(res, 409, { ok: false, restoring: true });
        const r = await apply(body);
        return sendJson(res, 200, { ok: !r.failed.length, ...r });
      }
      if (p === '/data/backups') return sendJson(res, 200, { list: listBackups() });
      if (p === '/data/restore') {
        if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
        const body = await readBody(req);
        const r = await restoreBackup(body && body.name);
        return sendJson(res, r.failed.length ? 500 : 200, { ok: !r.failed.length, ...r });
      }
      res.writeHead(404); res.end();
    } catch (err) {
      sendJson(res, 500, { error: err.message || String(err) });
    }
  }

  return {
    dataRoute, apply, load, idle, dailyBackup, listBackups, restoreBackup, markMigrated,
    isMigrated: () => (load(), migrated), broken: () => (load(), broken.slice()), isRestoring: () => restoring,
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

module.exports = { createDataStore, withRetry };
