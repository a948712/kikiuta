// 畫面的其他程式還在下載時就先開始載入振假名字典（電腦版；手機網頁版要先讓畫面出來，等 lyrics/tokenizer.ts 再開始）
if (typeof Worker !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
  try {
    const w: EarlyWorker = new Worker('kuromoji-worker.js?early');
    w.onmessage = (e) => { w.early = e; };   // tokenizer.ts 接手之前就載好了：先記著
    w.onerror = (e) => { w.early = { data: { type: 'error', error: e.message } }; };
    window.__kmWorker = w;
  } catch { /* tokenizer.ts 會再試一次 */ }
}
