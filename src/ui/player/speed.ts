// 播放速度
import { App } from '../base/bus.ts';
import { $, panelOpen } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { mode, pageState, player, playerReady, setRate, webview } from './youtube.ts';

let speed = store.get('speed', 1);
function setSpeed(v) { speed = v; store.set('speed', v); }
/** 聽寫的「慢速」：只有開著聽寫分頁時放慢 */
export let slow = false;
export function setSlow(on) { slow = on; setRate(wantRate()); }
/** 逐字打拍的速度：只有開著對時分頁、正在逐字打拍時放慢（0＝照平常的速度） */
let tapRate = 0;
export function setTapRate(r) { tapRate = r; setRate(wantRate()); }
export function wantRate() {
  if (tapRate && panelOpen('sync')) return tapRate;
  return slow && panelOpen('dict') ? 0.75 : speed;
}

export function initSpeed() {
  (() => {
    const sel = $('#speed');
    if (![...sel.options].some(o => parseFloat(o.value) === speed)) setSpeed(1);
    sel.value = String(speed);
    sel.onchange = (e) => { setSpeed(parseFloat(e.target.value)); setRate(wantRate()); blurSoon(e); };
    // YouTube 換影片時會把速度重設成 1：播放中（tick 有在跑）時每 0.7 秒檢查一次，拉回選好的速度
    let rateAt = 0;
    const fixRate = () => {
      const r = wantRate();
      if (mode === 'page') { if (webview && pageState.rate && Math.abs(pageState.rate - r) > 0.01) setRate(r); }
      else if (playerReady && player.getPlaybackRate && player.getPlayerState && player.getPlayerState() === 1
        && Math.abs(player.getPlaybackRate() - r) > 0.01) setRate(r);
    };
    App.on('tick', () => { const t = performance.now(); if (t - rateAt > 700) { rateAt = t; fixRate(); } });
    App.on('playerState', (st) => { if (st === 1) fixRate(); });
    App.on('tabChange', () => setRate(wantRate()));
  })();
}
