// 分頁
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { fillTo, trimLists } from '../base/longlist.ts';
import { store } from '../base/store.ts';

const STUDY_SUBS = ['dict', 'vocab', 'stats', 'plist'];
export function showTab(name) {
  if (name === 'study') name = STUDY_SUBS.includes(store.get('studySub', 'dict')) ? store.get('studySub', 'dict') : 'dict';
  const sub = STUDY_SUBS.includes(name);
  if (sub) store.set('studySub', name);
  const panelName = sub ? 'study' : name;
  const tabName = ['edit', 'sync', 'aialign'].includes(name) ? 'settings' : panelName;
  const at = sub ? $('#study').scrollTop : 0;
  if (name !== App.currentTab) trimLists();
  document.querySelectorAll('.tab').forEach(t => { t.classList.toggle('active', t.dataset.tab === tabName); t.setAttribute('aria-selected', String(t.dataset.tab === tabName)); });
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === panelName));
  document.querySelectorAll('.subtab').forEach(t => { t.classList.toggle('active', t.dataset.tab === name); t.setAttribute('aria-selected', String(t.dataset.tab === name)); });
  document.querySelectorAll('.subpanel').forEach(p => p.classList.toggle('active', p.id === name));
  App.currentTab = name;
  App.emit('panelChange', name);   // 先讓版面換好欄寬（ui-v2.js），下面畫清單時才不會先用舊的欄寬排一次
  App.emit('tabChange', name);
  if (at) fillTo($('#study'), at);
}

export function initTabs() {
  document.querySelectorAll('.tab, .subtab').forEach(t => t.onclick = () => showTab(t.dataset.tab));
  document.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => showTab(b.dataset.goto));
}
