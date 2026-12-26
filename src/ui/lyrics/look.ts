// 外觀自訂
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { layout } from '../layouts/switch.ts';
import { keepNowHeight, setSubXY } from './subtitle.ts';

export const LOOK_DEFAULT = { sub: 1, list: 1, rt: 1, color: '#ffffff', bg: 0.6, zh: 1, zhList: 1, zhColor: '#dfe3ea', zhWhere: 'both', fx: 'auto' };
export let look = { ...LOOK_DEFAULT, ...(store.get('big', false) ? { sub: 1.4, list: 1.25 } : {}), ...store.get('look', {}) };
const LOOK_INPUTS = { sub: '#cSub', list: '#cList', rt: '#cRt', bg: '#cBg', zh: '#cZh', zhList: '#cZhList' };
// 字幕樣式（唱到的字怎麼標示）：mark 螢光筆、color 文字變色。選了就不管版面、字幕位置都用同一種；
// auto（跟著版面）：劇院是螢光筆，其他是文字變色。樣式在 style.css 的 [data-subfx]
export function applySubFx() {
  const v = ['mark', 'color'].includes(look.fx) ? look.fx : 'auto';
  $('#subFx').value = v;
  document.body.dataset.subfx = v === 'auto' ? (layout === 'b' ? 'mark' : 'color') : v;
}
function applyLook(save = true) {
  const st = document.body.style;
  st.setProperty('--sub', look.sub); st.setProperty('--list', look.list); st.setProperty('--rt', look.rt);
  st.setProperty('--subBg', look.bg); st.setProperty('--zh', look.zh); st.setProperty('--zhList', look.zhList);
  // 顏色沒改過就不寫：用字幕樣式自己的顏色
  for (const [k, name] of [['color', '--subColor'], ['zhColor', '--zhColor']]) {
    if (String(look[k]).toLowerCase() === LOOK_DEFAULT[k]) st.removeProperty(name); else st.setProperty(name, look[k]);
  }
  applySubFx();
  document.body.classList.toggle('zh-no-sub', look.zhWhere === 'list');
  document.body.classList.toggle('zh-no-list', look.zhWhere === 'sub');
  $('#cZhColor').value = look.zhColor; $('#zhWhere').value = look.zhWhere;
  for (const [k, sel] of Object.entries(LOOK_INPUTS)) {
    $(sel).value = look[k];
    $(sel + 'V').textContent = Math.round(look[k] * 100) + '%';
  }
  $('#cColor').value = look.color;
  if (!save) return;
  if (layout !== 'b') keepNowHeight();
  // 拉滑桿時每一下都會呼叫：延後一點再存，不要每次都寫檔
  clearTimeout(applyLook.t); applyLook.t = setTimeout(saveLook, 400);
}
// 還沒存的外觀（改完不到 0.4 秒就關程式）：關之前先存
function saveLook() { if (!applyLook.t) return; clearTimeout(applyLook.t); applyLook.t = 0; store.set('look', look); }

export function initLook() {
  App.on('beforeClose', saveLook);
  window.addEventListener('beforeunload', saveLook);
  for (const [k, sel] of Object.entries(LOOK_INPUTS)) $(sel).oninput = (e) => { look[k] = parseFloat(e.target.value); applyLook(); };
  $('#cColor').oninput = (e) => { look.color = e.target.value; applyLook(); };
  $('#cZhColor').oninput = (e) => { look.zhColor = e.target.value; applyLook(); };
  $('#zhWhere').onchange = (e) => { look.zhWhere = e.target.value; applyLook(); };
  $('#subFx').onchange = (e) => { look.fx = e.target.value; applyLook(); };
  $('#resetLook').onclick = () => { look = { ...LOOK_DEFAULT }; applyLook(); setSubXY(null); };
  applyLook(false);   // 開程式時只套用、不存：沒改過就不要留下「自己選的」紀錄，從備份檔還原才會用備份裡的
}
