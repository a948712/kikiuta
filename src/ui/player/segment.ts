// 聽寫：只播一行就停
import { App } from '../base/bus.ts';
import { keepTickingWhile, scheduleTick } from '../base/clock.ts';
import { panelOpen } from '../base/dom.ts';
import { now, onEnd, pause, seek } from './youtube.ts';

// end＝null 表示沒有在播片段；started：播放器真的跳到這一段了（剛跳轉時回報的還是舊時間）
let seg = { start: 0, end: null, at: 0, started: false };
export function playSegment(start, end) {
  seg = { start, end, at: performance.now(), started: false };
  seek(start);
  scheduleTick();
}
/** 片段不用再管停止的時間 */
export function stopSegment() { seg.end = null; seg.started = false; }
/** 這一段還沒播完（聽寫提早答對有加分） */
export const inSegment = () => seg.end !== null && seg.started && now() <= seg.end;

export function initSegment() {
  App.on('tick', () => {
    if (seg.end === null || !panelOpen('dict')) return;
    const t = now();
    if (t >= seg.start - 0.5 && t <= seg.end) seg.started = true;
    if (performance.now() - seg.at < (seg.started ? 500 : 2500)) return;
    if (t >= seg.end || (seg.started && t < seg.start - 1)) { pause(); seg.end = null; }
  });
  // 剛開始播的幾秒（播放器狀態還沒變成播放）繼續看；暫停了就不用一直跑
  keepTickingWhile(() => seg.end !== null && performance.now() - seg.at < 3000);
  App.on('videoChange', stopSegment);
  App.on('tabChange', (n) => { if (n !== 'dict') stopSegment(); });
  // 聽寫最後一行：片段播到影片結尾，不是把歌聽完，不要換下一首
  onEnd(() => {
    const inSeg = seg.end !== null && panelOpen('dict');
    stopSegment();
    return inSeg ? 'stay' : undefined;
  });
}
