// 設定頁的「電腦和手機同步」
import { parseCode, syncLink } from '../../core/synccode.ts';
import { askDialog, confirmAsk, notify } from '../base/dialog.ts';
import { $, showToast } from '../base/dom.ts';
import { showTab } from '../shell/tabs.ts';
import { startSync, status, stopSync, syncNow, syncOn, watchSync } from './engine.ts';

function paint() {
  const st = syncOn();
  $('#syOff').hidden = !!st; $('#syOn').hidden = !st;
  $('#syNow').disabled = status.busy;
  $('#syState').textContent = status.busy ? '同步中…' : status.error || (st?.at ? `上次同步：${new Date(st.at).toLocaleString()}` : '');
}
async function join() {
  const got = parseCode($('#syCode').value);
  if (!got) { notify('這不是同步連結。請在另一台的「電腦和手機同步」按「複製同步連結」，整段貼過來。'); return; }
  const host = __WEB__ ? got.host || location.origin : got.host;
  if (!host) { notify('請貼上整條連結（https:// 開頭），電腦才知道要連到哪裡。'); return; }
  if (__WEB__ && host !== location.origin) { notify('這是另一個網址的同步連結，請用那個網址打開手機版。'); return; }
  if (!await confirmAsk('要跟另一台同步嗎？兩台的歌曲、單字和紀錄會合併在一起，之後任一台刪掉的，另一台也會刪掉。', '開始同步')) return;
  await begin(host, got.code);
}
async function begin(host: string, code?: string) {
  const btns = [$('#syNew'), $('#syJoin')];
  for (const b of btns) b.disabled = true;
  try {
    const err = await startSync(host, code);
    paint();
    if (err) { notify(`${syncOn() ? '已經連接，但第一次同步沒有完成' : '沒有連接成功'}：${err}`); return; }
    $('#syCode').value = '';
    showToast(code ? '已經連接，之後會自動同步。' : '已建立。按「複製同步連結」，到另一台貼上。', 6000);
  } finally { for (const b of btns) b.disabled = false; }
}

export function initSyncPanel() {
  $('#syNew').hidden = !__WEB__;   // 雲端的位置就是手機版的網址，所以從手機版建立
  $('#syHow').textContent = __WEB__ ? '第一台按「建立同步」；另一台貼上第一台的同步連結。' : '先在手機版的這一頁按「建立同步」，再把同步連結傳到電腦貼上。';
  $('#syNew').onclick = () => begin(location.origin);
  $('#syJoin').onclick = join;
  $('#syCode').onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void join(); } };
  $('#syNow').onclick = () => { void syncNow(); };
  $('#syCopy').onclick = async () => {
    const st = syncOn(); if (!st) return;
    const link = syncLink(st.host, st.code);
    try { await navigator.clipboard.writeText(link); showToast('已複製。到另一台的「設定 → 電腦和手機同步」貼上。', 6000); } catch { notify(link); }
  };
  $('#syStop').onclick = async () => {
    const pick = await askDialog('要停止同步嗎？這台的資料會留著。\n\n「停止並刪除雲端資料」會讓其他裝置也不能再用這組連結同步。', ['只停止這台', '停止並刪除雲端資料', '取消']);
    if (pick > 1) return;
    const err = await stopSync(pick === 1);
    if (err) notify(`沒有停止：${err}`);
    paint();
  };
  watchSync(paint);
  paint();
  // 用手機打開同步連結：先把碼從網址列拿掉（不要留在瀏覽紀錄），填好等使用者按
  if (__WEB__ && location.hash.startsWith('#sync=')) {
    const link = location.href;
    history.replaceState(null, '', location.pathname + location.search);
    if (syncOn()) { notify('這台已經在同步了。要換一組的話，先到設定按「停止同步」。'); return; }
    $('#syCode').value = link; showTab('settings'); $('#syncCard').scrollIntoView();
    void join();
  }
}
