// 外觀（設定 → 外觀：跟著系統／淺色／深色）
// 深色的顏色在 dark.css，這裡只改它什麼時候生效；主程式收到 'theme' 存檔時會一起換視窗標題列（desktop/main.ts applyTheme）。
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';

const THEME_MEDIA = { system: '(prefers-color-scheme: dark)', light: 'not all', dark: 'all' };
function setTheme(v, save = true) {
  if (!(v in THEME_MEDIA)) v = 'system';
  const link = $('#darkCss');
  if (link && link.media !== THEME_MEDIA[v]) link.media = THEME_MEDIA[v];
  if (v === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
  const sel = $('#theme');
  if (sel) sel.value = v;
  if (save) store.set('theme', v);
}

export function initTheme() {
  setTheme(store.get('theme', 'system'), false);
  $('#theme').onchange = (e) => setTheme(e.target.value);
}
