// 播放快捷鍵：空白鍵 播放／暫停、← → 倒退／快轉 5 秒
// 掛在 window，最後才輪到：對話框、每行暫停、歌詞自己用掉的按鍵不會再來一次。
// 聽寫、打拍對時、單字本複習的空白鍵和方向鍵是別的功能，在那些畫面都不處理
import { $ } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { song } from '../song.ts';
import { dictActive } from '../dictation/dictation.ts';
import { jump, togglePlay } from './youtube.ts';
import { review } from '../vocab/review.ts';

let jumpedAt = 0;

export function initHotkeys() {
  window.addEventListener('keydown', (e) => {
    const d = { ' ': 0, ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (d === undefined || !song.id || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (dictActive() || $('#sync').classList.contains('active') || (review && $('#vocab').classList.contains('active'))) return;
    if (keyTaken(e)) return;
    e.preventDefault();
    if (d === 0) { if (!e.repeat) togglePlay(); return; }
    if (e.repeat && performance.now() - jumpedAt < 200) return;   // 按住不放：一秒最多跳 5 次
    jumpedAt = performance.now(); jump(d);
  });
}
