

// 程式內的對話框（取代會卡住整個畫面的 alert／confirm）：
// askDialog('訊息', ['確定', '取消']) → Promise<按了第幾個按鈕>（按 Esc 或點外面 = 最後一個）
let askSeq = 0;
const dialogStack = [];   // 同時開了好幾個對話框：只有最上面那個接鍵盤
export function askDialog(msg: string, buttons = ['確定']) {
  return new Promise<number>((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const wrap = document.createElement('div'); wrap.className = 'askWrap';
    const box = document.createElement('div'); box.className = 'askBox';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    const p = document.createElement('p'); p.className = 'askMsg'; p.textContent = msg;
    p.id = 'askMsg' + (++askSeq); box.setAttribute('aria-describedby', p.id);   // 螢幕報讀軟體打開時會唸出訊息，不只唸按鈕
    const row = document.createElement('div'); row.className = 'askBtns';
    const done = (i) => {
      wrap.remove(); document.removeEventListener('keydown', onKey, true);
      const at = dialogStack.indexOf(onKey); if (at >= 0) dialogStack.splice(at, 1);
      if (prev && prev.focus) try { prev.focus(); } catch {}
      resolve(i);
    };
    const btns = buttons.map((t, i) => {
      const b = document.createElement('button'); b.textContent = t;
      if (i === 0) b.className = 'primary';
      b.onclick = () => done(i);
      row.appendChild(b);
      return b;
    });
    const onKey = (e) => {
      if (dialogStack[dialogStack.length - 1] !== onKey) return;   // 不是最上面的對話框：交給上面那個
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(buttons.length - 1); }
      else if (e.key === 'Tab') {   // 焦點留在對話框的按鈕裡，不要跑到後面的畫面（會按到被蓋住的按鈕）
        e.preventDefault(); e.stopImmediatePropagation();
        const at = btns.findIndex(b => b === document.activeElement);
        btns[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus();
      }
      else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopImmediatePropagation(); done(0); }
      else e.stopImmediatePropagation();
    };
    dialogStack.push(onKey);
    document.addEventListener('keydown', onKey, true);
    wrap.onclick = (e) => { if (e.target === wrap) done(buttons.length - 1); };
    box.append(p, row); wrap.appendChild(box); document.body.appendChild(wrap);
    btns[0].focus();
  });
}
export const notify = (msg: string) => askDialog(msg, ['知道了']);
export const confirmAsk = async (msg: string, ok = '確定') => (await askDialog(msg, [ok, '取消'])) === 0;
