// 設定頁最下面的版本號（主程式回報 package.json 的版本；網頁版由 web/build.js 填入）
import { $ } from '../base/dom.ts';

export function initVersion() {
  fetch('/version', { headers: { 'X-App': 'lyrics-player' } }).then(r => (r.ok ? r.json() : null)).then(v => {
    if (!v || !v.version) return;
    $('#appVer').textContent = `Kikiuta 聴き歌　版本 ${v.version}`;
    $('#appVer').hidden = false;
  }).catch(() => {});
}
