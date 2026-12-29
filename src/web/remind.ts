// 手機版：資料只存在瀏覽器裡，可能被手機清掉。請瀏覽器盡量保留，太久沒備份就在上面提醒（不擋畫面）
import { backupDue, SNOOZE } from '../core/backupdue.ts';
import { App } from '../ui/base/bus.ts';
import { $, el } from '../ui/base/dom.ts';
import { store } from '../ui/base/store.ts';
import { saveBackup } from '../ui/settings/backup.ts';

let asked = false;
/** 請瀏覽器不要自動清掉這裡的資料。Android 會直接答應或拒絕，不會跳出詢問 */
async function keep() {
  if (asked || !navigator.storage?.persist) return;
  asked = true;
  try { if (!await navigator.storage.persisted()) await navigator.storage.persist(); } catch { /* 不支援 */ }
}
function check() {
  if ($('#bkRemind')) return;
  const due = backupDue({ library: store.peek('library', {}), vocab: store.peek('vocab', {}), last: Math.max(store.get('lastBackup', 0), store.get('syncState', null)?.at || 0), later: store.get('bkLater', 0) }, Date.now());
  if (due) show(due);
}
function show({ songs, words, days }: { songs: number; words: number; days: number | null }) {
  const bar = el('div'); bar.id = 'bkRemind'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', '提醒備份');
  const what = [songs && `${songs} 首歌`, words && `${words} 個單字`].filter(Boolean).join('、');
  const home = (navigator as { standalone?: boolean }).standalone === false ? '把這個網頁加到主畫面，也比較不會被清掉。' : '';
  const row = el('div', 'row'), save = el('button', 'primary', '立即備份'), later = el('button', '', '過幾天再說');
  save.onclick = async () => {
    save.disabled = true;
    if (await saveBackup()) bar.remove(); else save.disabled = false;
  };
  later.onclick = () => { store.set('bkLater', Date.now() + SNOOZE); bar.remove(); };
  row.append(save, later);
  bar.append(el('p', '', `${days === null ? '還沒備份過' : `${days} 天沒備份了`}。${what}只存在這支手機的瀏覽器裡，可能會被清掉。${home}`), row);
  $('main').before(bar);
}

export function initRemind() {
  App.on('save', keep);
  App.on('vocabChange', keep);
  if (!document.documentElement.classList.contains('m')) return;
  setTimeout(check, 3000);   // 先讓畫面出來
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}
