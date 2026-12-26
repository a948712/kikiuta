// 畫面的時鐘：跟著影片走的東西都接在這裡。沒有東西在動就停下來，不耗電。
// 每一格先發 'tick'（該不該停、要不要跳回 A 點），再發 'paint'（照現在的時間畫）
import { App } from './bus.ts';

const reasons: (() => boolean)[] = [];
let raf = 0;
/** 多一個要繼續跑的理由：任何一個回傳 true 就會有下一格 */
export function keepTickingWhile(fn: () => boolean) { reasons.push(fn); }
/** 下一格更新一次（已經排了就不會再排） */
export function scheduleTick() { if (!raf) raf = requestAnimationFrame(tick); }
function tick() {
  raf = 0;
  App.emit('tick');
  App.emit('paint');
  // 要用 scheduleTick：上面的事件（例如 AB 重複跳回起點的 seek）可能已經排了下一次，再排就會變成兩條一起跑、越跑越多
  if (reasons.some((fn) => fn())) scheduleTick();
}
