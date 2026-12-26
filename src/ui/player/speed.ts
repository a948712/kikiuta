// 播放速度
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { slow } from '../dictation/dictation.ts';
import { mode, pageState, player, playerReady, setRate, webview } from './youtube.ts';

let speed = store.get('speed', 1);
function setSpeed(v) { speed = v; store.set('speed', v); }
export function wantRate() { return slow && $('#dict').classList.contains('active') ? 0.75 : speed; }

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
  })();
}
