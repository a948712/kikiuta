import { App } from '../base/bus.ts';
import { confirmAsk } from '../base/dialog.ts';
import { $, el, panelOpen, pressable, setIcon } from '../base/dom.ts';
import { fillList } from '../base/longlist.ts';
import { store } from '../base/store.ts';
import { hira } from '../dictionary/lookup.ts';
import { openDict } from '../dictionary/popup.ts';
import { cardKey, cardMatches, dueText, earlyCards, todayCards, vocabAll, vocabKeyFor } from './cards.ts';
import { songOnly } from './songwords.ts';
import { sayButton } from './speak.ts';

/** 今天的份做完之後，一次再多複習幾個 */
export const MORE = 20;
// 單字本的卡片，新加的在前面；資料沒變就用上次排好的（只讀不改）
let vocMemo = { raw: null, all: [], hay: new Map() };
export function vocabSorted() {
  const raw = store.raw('vocab');
  if (vocMemo.raw !== raw) vocMemo = { raw, all: Object.values(store.peek('vocab', {})).sort((a, b) => b.added - a.added), hay: new Map() };
  return vocMemo.all;
}
// 搜尋用的文字：每張卡只轉一次小寫（比對的規則跟 cardMatches 一樣，欄位之間用換行隔開才不會跨欄位比對到）
function vocabSearch(all, q) {
  const k = q.toLowerCase(), hay = vocMemo.hay;
  if (k.includes('\n')) return all.filter(c => cardMatches(c, q));
  if (!hay.size) for (const c of all) hay.set(c, [c.w, c.r, c.m, c.note, c.line, c.title].filter(Boolean).join('\n').toLowerCase());
  return all.filter(c => hay.get(c).includes(k));
}
export function renderVocab() {
  const only = songOnly(), whole = vocabSorted(), all = only ? whole.filter(only) : whole;
  const q = $('#vFilter').value.trim();
  const list = q ? vocabSearch(all, q) : all;
  const { list: due, rest } = todayCards(only), early = only && !due.length && !rest ? earlyCards(only, MORE).length : 0;
  $('#vDue').textContent = !all.length ? '' : `${only ? '這首歌' : '共'} ${all.length} 個，` + (due.length ? `${due.length} 個該複習${rest ? `，另外 ${rest} 個明天再說` : ''}`
    : rest ? `今天的份複習完了，還有 ${rest} 個` : '目前沒有要複習的');
  $('#vReview').disabled = !due.length && !rest && !early;
  $('#vReview').textContent = early ? `提前複習 ${early} 個` : due.length || !rest ? '開始複習' : `再複習 ${Math.min(rest, MORE)} 個`;
  $('#vEmpty').style.display = all.length ? 'none' : '';
  $('#vEmpty').textContent = only && whole.length ? '單字本裡還沒有這首歌的字。到「預習」可以一次加入。' : '單字本還是空的。';
  fillList($('#vList'), list.map(c => ({
    key: cardKey(c), sig: [c.w, c.r, c.m, c.note, c.line, c.title].join('\0'), make: () => vocabRow(c),
    update: (li) => {
      const e = li.firstChild.children[2], t = dueText(c), cls = 'vdue' + (c.due <= Date.now() ? ' now' : '');
      if (e.textContent !== t) e.textContent = t;
      if (e.className !== cls) e.className = cls;
    },
  })));
}
function vocabRow(c) {
  const li = document.createElement('li'); li.dataset.k = cardKey(c);
  const head = document.createElement('div'); head.className = 'vh';
  const b = document.createElement('b'); b.textContent = c.w; pressable(b, `查 ${c.w}`);
  const r = document.createElement('span'); r.className = 'vr'; r.textContent = c.r && c.r !== c.w ? c.r : '';
  const due2 = document.createElement('span');   // 內容由 renderVocab 的 update 填
  const del = document.createElement('button'); del.className = 'vdel'; setIcon(del, 'x'); del.title = '從單字本刪除';
  del.setAttribute('aria-label', `從單字本刪除 ${c.w}`);
  del.onclick = async (e) => {
    e.stopPropagation();
    if (!await confirmAsk(`從單字本刪除「${c.w}」？`, '刪除')) return;
    const v = vocabAll(); delete v[cardKey(c)]; store.set('vocab', v); App.emit('vocabChange');
  };
  const edit = document.createElement('button'); edit.className = 'vpen'; setIcon(edit, 'pencil'); edit.title = '改讀音、意思、筆記';
  edit.setAttribute('aria-label', `修改 ${c.w}`);
  edit.onclick = (e) => { e.stopPropagation(); editCard(li, cardKey(c)); };
  head.append(b, r, due2, sayButton(el('button'), () => c, c.w), edit, del);
  li.appendChild(head);
  const m = document.createElement('div'); m.className = 'vm';
  m.textContent = [c.note, c.m].filter(Boolean).join('　｜　');
  li.appendChild(m);
  if (c.line) { const l = document.createElement('div'); l.className = 'vl'; l.textContent = `「${c.line}」${c.title ? ' — ' + c.title : ''}`; li.appendChild(l); }
  li.onclick = () => { const rc = li.getBoundingClientRect(); openDict({ surface: c.w, basic: c.w, reading: c.r }, { cardKey: cardKey(c) }, rc.left + 120, rc.top + 20); };
  return li;
}
// 改單字卡：讀音、意思、筆記（查字典時抓錯的可以自己改）
function editCard(li, key) {
  const c = store.peek('vocab', {})[key];
  if (!c || li.querySelector('.vedit')) return;
  const box = el('div', 'vedit'), err = el('p', 'verr'), inputs: Record<string, HTMLInputElement | HTMLTextAreaElement> = {};
  err.setAttribute('role', 'alert');
  const close = () => { renderVocab(); const n = [...$('#vList').children].find(x => x.dataset.k === key); if (n) n.querySelector('.vpen').focus({ preventScroll: true }); };
  const save = () => {
    const to = saveCard(key, { r: inputs.r.value, m: inputs.m.value, note: inputs.note.value });
    if (!to) { err.textContent = `單字本裡已經有「${c.w}${inputs.r.value.trim() ? `（${inputs.r.value.trim()}）` : ''}」這張卡了。`; inputs.r.focus(); return; }
    key = to; close(); App.emit('vocabChange');
  };
  for (const [k, name] of [['r', '讀音'], ['m', '意思'], ['note', '筆記']] as const) {
    const lab = el('label', '', name), i = el(k === 'm' ? 'textarea' : 'input');
    i.value = c[k] || ''; i.spellcheck = false; if (i instanceof HTMLTextAreaElement) i.rows = 2;
    lab.appendChild(i); box.appendChild(lab); inputs[k] = i;
  }
  const row = el('div', 'row'), ok = el('button', 'primary', '儲存'), no = el('button', '', '取消');
  ok.onclick = save; no.onclick = close;
  row.append(ok, no); box.append(err, row);
  box.onclick = (e) => e.stopPropagation();   // 點表單不要打開字典
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;   // 中文、日文輸入法選字中的 Enter／Esc
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); save(); }
  };
  li.classList.add('editing'); li.appendChild(box);
  inputs.r.focus(); inputs.r.select();
}
// 存改過的卡片，回傳卡片的鍵。讀音改了，鍵也可能要換（同形異音第二張以後是「原形【讀音】」）；
// 改成的讀音已經有另一張卡：不存，回傳 ''
function saveCard(key, { r, m, note }) {
  const voc = vocabAll(), c = { ...voc[key] };
  if (!voc[key]) return '';
  const reading = String(r || '').trim();
  let to = key;
  if (hira(reading) !== hira(c.r)) {
    delete voc[key];
    to = vocabKeyFor(voc, c.w, reading);
    if (voc[to]) return '';
    if (to !== c.w) c.k = to; else delete c.k;
  }
  Object.assign(c, { r: reading, m: String(m || '').trim(), note: String(note || '').trim(), upd: Date.now() });
  voc[to] = c;
  store.set('vocab', voc);
  return to;
}

export function initVocabList() {
  $('#vFilter').oninput = () => renderVocab();
  App.on('tabChange', (n) => { if (n === 'vocab') renderVocab(); });
  App.on('vocabChange', () => { if (panelOpen('vocab')) renderVocab(); });
  App.on('songWords', () => { if (panelOpen('vocab') && !$('#vList .vedit')) renderVocab(); });
  $('#vFilter').onkeydown = (e) => e.stopPropagation();
}
