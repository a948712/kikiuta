import { App } from '../base/bus.ts';
import { confirmAsk } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { dayKey } from '../base/format.ts';
import { fillList } from '../base/longlist.ts';
import { store } from '../base/store.ts';
import { progressName } from '../library/playlists.ts';
import { clearStats, flushStats, stats } from './record.ts';
import { dictTotals } from './totals.ts';
import { vocabSorted } from '../vocab/list.ts';

const mins = (sec) => sec >= 3600 ? `${(sec / 3600).toFixed(1)} 小時` : `${Math.round(sec / 60)} 分`;
function streak() {
  const active = (k) => { const d = stats.days[k]; return d && Object.values(d).some(v => v > 0); };
  const d = new Date(); let n = 0;
  if (!active(dayKey(d))) d.setDate(d.getDate() - 1);
  while (active(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function renderStats() {
  flushStats();
  const t = stats.days[dayKey()] || {};
  const cards = [
    ['今天聽歌', mins(t.listen || 0)],
    ['今天聽寫', `${t.dictLines || 0} 行`],
    ['今天複習單字', `${t.reviews || 0} 張`],
    ['連續學習', `${streak()} 天`],
    ['單字本', `${vocabSorted().length} 個`],
  ];
  const box = $('#sToday'); box.innerHTML = '';
  for (const [k, v] of cards) {
    const d = document.createElement('div'); d.className = 'scard';
    const b = document.createElement('b'); b.textContent = v;
    const s = document.createElement('span'); s.textContent = k;
    d.append(b, s); box.appendChild(d);
  }

  const chart = $('#sChart'); chart.innerHTML = '';
  const days = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  const max = Math.max(60, ...days.map(d => (stats.days[dayKey(d)] || {}).listen || 0));
  for (const d of days) {
    const v = (stats.days[dayKey(d)] || {}).listen || 0;
    const col = document.createElement('div'); col.className = 'sbar';
    col.title = `${d.getMonth() + 1}/${d.getDate()}：聽 ${mins(v)}`;
    const val = document.createElement('span'); val.className = 'sv'; val.textContent = v ? (v < 60 ? '<1' : String(Math.round(v / 60))) : '';
    const bar = document.createElement('i'); bar.style.height = Math.max(v ? 3 : 0, v / max * 100) + '%';
    const lab = document.createElement('span'); lab.className = 'sl'; lab.textContent = `${d.getMonth() + 1}/${d.getDate()}`;
    col.append(val, bar, lab); chart.appendChild(col);
  }

  const dt = dictTotals();
  let ok = 0, retry = 0, shown = 0;
  for (const r of Object.values(dt)) { ok += r.ok; retry += r.retry; shown += r.shown; }
  const done = ok + retry + shown;
  const tries = Object.values(stats.days).reduce((a, d) => a + (d.tries || 0), 0);
  $('#sDict').textContent = done
    ? `練過 ${done} 行（一次就對 ${ok}、重試後對 ${retry}、看答案 ${shown}），一次答對率 ${Math.round(ok / done * 100)}%，對答案 ${tries} 次。`
    : '還沒有聽寫紀錄。';

  const lib = store.peek('library', {});
  const ids = new Set([...Object.keys(stats.songs), ...Object.keys(dt)]);
  const rows = [...ids].map(id => ({ id, s: stats.songs[id] || {}, d: dt[id] }))
    .sort((a, b) => (b.s.last || 0) - (a.s.last || 0));
  fillList($('#sSongs tbody'), rows.length ? rows.map(({ id, s, d }) => {
    const n = d ? d.ok + d.retry + d.shown : 0;
    const cells = [
      s.title || (lib[id] && lib[id].title) || id,
      progressName(id),
      s.listen ? mins(s.listen) : '—',
      s.plays ? `${s.plays} 次` : '—',
      n ? `${s.lines ? Math.min(n, s.lines) + '/' + s.lines : n} 行，一次對 ${Math.round(d.ok / n * 100)}%` : '—',
      s.last ? localDate(s.last) : '—',
    ];
    return { key: id, sig: cells.join('\0'), make: () => {
      const tr = document.createElement('tr');
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
      return tr;
    } };
  }) : [{ key: '', sig: '', make: () => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="6" class="muted">還沒有紀錄，播一首歌就會開始記。</td>';
    return tr;
  } }], 40, Infinity);
}
// toLocaleDateString 很慢（每次都重新準備格式）：共用一個，同一天只算一次
const dateFmt = new Intl.DateTimeFormat(), dateMemo = new Map();
function localDate(ms) {
  const d = new Date(ms), k = d.getFullYear() * 400 + d.getMonth() * 31 + d.getDate();
  if (!dateMemo.has(k)) dateMemo.set(k, dateFmt.format(d));
  return dateMemo.get(k);
}

export function initStatsPage() {
  App.on('tabChange', (n) => { if (n === 'stats') renderStats(); });
  $('#sReset').onclick = async () => {
    if (!await confirmAsk('清除聽歌時間、播放次數和每日紀錄？（聽寫成績和單字本會保留）', '清除')) return;
    clearStats(); renderStats();
  };
}
