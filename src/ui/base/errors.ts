import { App } from './bus.ts';
import { askDialog } from './dialog.ts';
import { $, setIcon } from './dom.ts';
import { showNotice } from './notice.ts';
import { dataBroken, dataRepaired, laterKeys, laterSoon } from './store.ts';

// 讀不到學習資料：畫面最上面一直顯示（不會被換影片的提示蓋掉）
function showBroken() {
  if (!dataBroken || $('#dataWarn')) return;
  const w = document.createElement('div'); w.id = 'dataWarn'; w.setAttribute('role', 'alert');
  setIcon(w, 'warn', `讀不到學習資料（${dataBroken}）。為了保護原本的資料，這次的修改都不會儲存。請重開程式；還是不行就到「設定 → 匯出與備份」從自動備份還原。`);
  document.body.prepend(w);
}

export function initErrorReports() {
  // 程式出錯時顯示在影片下方，方便回報問題。只顯示自己的程式：YouTube 播放器的錯誤沒有內容（只有「Script error.」），也不影響使用
  window.addEventListener('error', (e) => {
    if (!e.lineno || !String(e.filename).startsWith(location.origin)) { console.warn('[外部程式]', e.message, e.filename); return; }
    try { showNotice(`程式錯誤：${e.message}（${e.filename.split('/').pop()}:${e.lineno}）`); } catch {}
  });
  window.addEventListener('unhandledrejection', (e) => { try { showNotice(`程式錯誤：${e.reason && e.reason.message || e.reason}`); } catch {} });
  showBroken();
  App.on('dataBroken', showBroken);
  // 畫面和振假名字典都準備好之後，再讀剩下的資料
  if (laterKeys) { App.on('tokenizerReady', () => requestIdleCallback(laterSoon, { timeout: 1000 })); setTimeout(laterSoon, 3000); }
  if (dataRepaired.length) {
    const say = dataRepaired.map(x => (x.from ? `「${x.name}」的資料檔壞了，已經改用 ${x.from} 的自動備份，之後新增的可能不見了。`
      : `「${x.name}」的資料檔壞了，也沒有可以用的自動備份，只能從空的開始。有備份檔的話，可以到「設定 → 匯出與備份」還原。`));
    setTimeout(() => askDialog(`${say.join('\n\n')}\n\n壞掉的檔案還留在資料夾裡（檔名最後是 .corrupt）。`, ['知道了']), 500);
  }
}
