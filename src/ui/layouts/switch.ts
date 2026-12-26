// 版面（設定 → 外觀 → 版面：classic 原版／b 劇院／k 深夜卡拉 OK）
//  - 劇院：<html data-layout="b">，樣式在 layouts.css，主選單、播放列在 layout.js
//  - 深夜卡拉 OK：<html data-ui="v2">，樣式在 redesign.css、redesign-dark.css，左邊選單在 ui-v2.js
//  - 原版兩個屬性都沒有。手機網頁版固定用自己的版面
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { applySubFx } from '../lyrics/look.ts';
import { setSubPos, subPosKey } from '../lyrics/subtitle.ts';

export let layout = 'classic';
function setLayout(v, save = true) {
  if (save) store.set('layout', v);
  const root = document.documentElement;
  if (!['b', 'k'].includes(v) || root.classList.contains('m')) v = 'classic';   // 刪掉的版面也回到原版
  layout = v;
  if (v === 'b') root.dataset.layout = v; else delete root.dataset.layout;
  if (v === 'k') root.dataset.ui = 'v2'; else delete root.dataset.ui;
  $('#layout').value = v;
  if (save) { setSubPos(store.get(subPosKey(), 'below'), false); applySubFx(); App.emit('layoutChange', v); }
}

export function initLayoutSwitch() {
  setLayout(store.get('layout', 'classic'), false);
  $('#layout').onchange = (e) => setLayout(e.target.value);
}
