

export function mmss(sec) { sec = Math.round(sec || 0); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }
// 學習功能：查字典、單字本（間隔重複）、段落重複與速度、跟唱模式、學習紀錄。
// 這個檔案在 app.js 之後載入，直接使用 app.js 裡的變數和函式。

const pad2 = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
export const blurSoon = (e) => { if (e && e.target && e.target.blur) e.target.blur(); };
// 跟 app.js／study.js 之間只透過 App 的事件（App.on）和掛鉤（App.xxx = …）溝通，不再覆寫別的檔案的函式或全域變數。
// 進階學習功能（在 study.js 之後載入）：
//  1. 單字本匯出到 Anki   2. 歌詞 JLPT 等級顏色   3. AI 解釋整句文法
//  4. 逐行調整歌詞時間     5. 歌單與學習進度       6. 備份與還原

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const stamp = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
export function download(name, text, type = 'text/plain;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
