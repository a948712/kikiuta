// 每日目標（聽歌幾分鐘、聽寫幾行、複習幾張）和每天的提醒
import { GOALS, goalMet, goalParts, reminderIcs, reminderUrl } from '../../core/practice.ts';
import { App } from '../base/bus.ts';
import { $, el, panelOpen, setIcon, showToast } from '../base/dom.ts';
import { dayKey, download } from '../base/format.ts';
import { store } from '../base/store.ts';
import { flushStats, logDay, stats, streak } from '../stats/record.ts';
import { todayCards } from '../vocab/cards.ts';

const NAME = { listen: ['聽歌', '分鐘'], dict: ['聽寫', '行'], cards: ['複習單字', '個'] } as const;
const goal = () => store.peek('goal', 'easy');
const day = () => stats.days[dayKey()] || {};
const parts = () => goalParts(GOALS[goal()], day(), todayCards().list.length);
/** 達成過就算達成：之後又有字到期也不收回 */
const met = () => !!day().goal || goalMet(parts());

/** 今天的進度：每一項一條 */
function paintGoal(box: HTMLElement) {
  const list = parts(), ok = met(), days = streak();
  box.hidden = !list.length;
  if (!list.length) return;
  const head = el('div', 'goalhead'), done = el('b');
  if (ok) setIcon(done, 'check', '今天的目標達成了'); else done.textContent = '今天的目標';
  head.append(done, el('span', 'muted', days ? `連續學習 ${days} 天` : ''));
  box.classList.toggle('met', ok);
  box.replaceChildren(head, ...list.map((p) => {
    const row = el('div', 'goalrow'), bar = el('i'), [name, unit] = NAME[p.key];
    bar.style.setProperty('--p', Math.min(100, p.done / p.want * 100) + '%');
    row.classList.toggle('met', p.done >= p.want);
    row.append(el('span', '', name), bar, el('span', 'goalnum', `${Math.min(p.done, p.want)}／${p.want} ${unit}`));
    return row;
  }));
}
function paint() {
  if (panelOpen('stats')) paintGoal($('#sGoal'));
  if (!$('#home').hidden) paintGoal($('#homeGoal'));
}
function check() {
  if (!day().goal && goalMet(parts())) {
    logDay('goal'); flushStats();
    showToast(`今天的目標達成了！已經連續學習 ${streak()} 天。`, 5000);
  }
  paint();
  remind();
}

// ---- 提醒：程式開著才會跳；沒開的時候靠行事曆 ----
const KEY = 'kikiuta.reminded';   // 哪一天提醒過了（這台裝置自己的，不放進備份）
const at = () => { const t = store.peek('remindAt', '20:00'); return /^\d\d:\d\d$/.test(t) ? t : '20:00'; };
const hm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
function remind() {
  if (!store.peek('remindOn', false) || hm() < at() || met()) return;
  try { if (localStorage.getItem(KEY) === dayKey()) return; localStorage.setItem(KEY, dayKey()); } catch { return; }
  const n = todayCards().list.length;
  notify(n ? `有 ${n} 個單字該複習了，再聽一首歌吧。` : '今天還沒達成目標，聽一首歌吧。');
}
async function notify(text: string) {
  // 正在看畫面：畫面上說就好
  if (document.hasFocus() || !window.Notification || Notification.permission !== 'granted') { showToast(text, 8000); return; }
  const opts = { body: text, tag: 'kikiuta-daily' };
  try {
    const sw = await navigator.serviceWorker?.getRegistration();   // Android 的瀏覽器只准從 service worker 發通知
    if (sw) return await sw.showNotification('Kikiuta 聴き歌', opts);
    new Notification('Kikiuta 聴き歌', opts).onclick = () => window.focus();
  } catch { showToast(text, 8000); }
}
function paintSet() {
  $('#goal').value = GOALS[goal()] ? goal() : 'off';
  $('#remindOn').checked = store.peek('remindOn', false); $('#remindAt').value = at();
}

export function initGoal() {
  paintSet();
  $('#goal').onchange = (e) => { store.set('goal', e.target.value); check(); };
  $('#remindOn').onchange = async (e) => {
    const on = e.target.checked;
    store.set('remindOn', on);
    if (on && window.Notification && Notification.permission === 'default') await Notification.requestPermission();
    if (on && window.Notification && Notification.permission === 'denied') showToast('通知被關掉了，提醒只會出現在程式畫面上。要跳通知，請到系統或瀏覽器設定打開。', 6000);
  };
  $('#remindAt').onchange = (e) => {
    if (!e.target.value) { e.target.value = at(); return; }
    store.set('remindAt', e.target.value);
    try { localStorage.removeItem(KEY); } catch { /* 不能用 localStorage：今天就不再提醒 */ }
  };
  $('#remindCal').onclick = () => window.open(reminderUrl(at()));
  $('#remindIcs').onclick = () => download('kikiuta.ics', reminderIcs(at()), 'text/calendar;charset=utf-8');
  setInterval(check, 20000);
  App.on('tabChange', (n) => { if (n === 'stats' || n === 'view') check(); });
  App.on('dataSynced', paintSet);   // 目標會跟別台同步，設定頁要跟著換
  for (const ev of ['vocabChange', 'videoChange', 'dictLoad'] as const) App.on(ev, check);
  App.on('panelChange', paint);
  check();
}
