import { showNotice } from './notice.ts';

// 功能之間互相通知用的事件；fullscreenHook、layoutSubHook 讓手機版接手全螢幕和字幕位置
const listeners = new Map();
export const App = {
  on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
  },
  off(ev, fn) {
    const arr = listeners.get(ev);
    if (arr) { const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1); }
  },
  emit(ev, payload) {
    for (const fn of [...(listeners.get(ev) || [])]) {
      try { fn(payload); } catch (err) {
        // 不要默默吞掉：畫面上看不到錯誤，就不知道哪裡斷線
        console.error(`[App.emit ${ev}]`, err);
        if (!App._errShown) { App._errShown = true; try { showNotice(`程式錯誤（${ev}）：${err && err.message || err}`); } catch {} }
      }
    }
  },
  /** 現在開著的分頁（showTab） */
  currentTab: 'view',
  wordClick: false,   // 版面「劇院」：每一行的字都可以點來查字典（點時間才跳到那一行）
  dictDock: false,    // 字典固定在畫面上（不是浮出的小視窗）：點別的地方不用關掉
};
