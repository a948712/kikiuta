// Windows 上防毒軟體、索引服務常會短暫鎖住檔案（EPERM／EBUSY）：等一下再試幾次。
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE', 'UNKNOWN']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };

// 暫時性的檔案錯誤（被鎖住）等一下再試；其他錯誤直接丟出
async function withRetry(fn, tries = 7) {
  let wait = 25;
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (err) {
      if (i >= tries - 1 || !RETRY_CODES.has(err && err.code)) throw err;
      await sleep(wait);
      wait = Math.min(wait * 2, 800);
    }
  }
}

// 同步版（啟動時讀檔、存小設定檔用），總共最多等約 0.8 秒
function withRetrySync(fn, tries = 6) {
  let wait = 25;
  for (let i = 0; ; i++) {
    try { return fn(); } catch (err) {
      if (i >= tries - 1 || !RETRY_CODES.has(err && err.code)) throw err;
      sleepSync(wait);
      wait = Math.min(wait * 2, 400);
    }
  }
}

module.exports = { RETRY_CODES, withRetry, withRetrySync };
