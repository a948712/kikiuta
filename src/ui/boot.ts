// 畫面的其他程式還在下載時就先開始載入振假名字典（電腦版；手機網頁版要先讓畫面出來，照舊由 app.js 開始）
if (typeof Worker !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
  try {
    const w = new Worker('kuromoji-worker.js?early');
    w.onmessage = (e) => { w.early = e; };   // app.js 接手之前就載好了：先記著
    w.onerror = (e) => { w.early = { data: { type: 'error', error: e.message } }; };
    window.__kmWorker = w;
  } catch { /* app.js 會再試一次 */ }
}
