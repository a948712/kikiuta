// 同步的雲端存放處（Durable Object）的替身：單元測試和手機畫面測試共用
const { DatabaseSync } = require('node:sqlite');
const { SyncRoom } = require('../../src/worker/sync.ts');

/** 用 Node 的 SQLite 代替 Cloudflare 的 */
function fakeEnv() {
  const rooms = new Map();
  const make = () => {
    let db = new DatabaseSync(':memory:');
    const storage = {
      sql: { exec: (q, ...v) => { const s = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? s.all(...v) : (s.run(...v), []); return { toArray: () => rows }; } },
      transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
      setAlarm: async (at) => { storage.alarm = at; },
      deleteAll: async () => { db = new DatabaseSync(':memory:'); },
    };
    return { room: new SyncRoom({ storage }), storage };
  };
  return { rooms, SYNC: { idFromName: (n) => n, get: (n) => { if (!rooms.has(n)) rooms.set(n, make()); return rooms.get(n).room; } } };
}
module.exports = { fakeEnv };
