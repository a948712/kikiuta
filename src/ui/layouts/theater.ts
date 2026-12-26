// 小工具
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $, $$, setIcon, showToast } from '../base/dom.ts';
import { mmss } from '../base/format.ts';
import { store } from '../base/store.ts';
import { hasLyrics, song } from '../song.ts';
import { closeDict, popCtx } from '../dictionary/popup.ts';
import { layout } from './switch.ts';
import { openSaved } from '../library/library.ts';
import { openFuriEdit } from '../lyrics/readings.ts';
import { keepNowHeight } from '../lyrics/subtitle.ts';
import { info } from '../player/info.ts';
import { ab } from '../player/repeat.ts';
import { now, seek, togglePlay, videoDuration } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';
import { isPlaying, stats } from '../stats/record.ts';
import { dueCards } from '../vocab/cards.ts';

const root = document.documentElement;
const PAGE = { plist: 'songs', dict: 'dict', vocab: 'vocab', stats: 'settings', settings: 'settings' };   // 其他分頁（歌詞、找歌詞、編輯、對時）都在播放頁
const NAV = { view: '播放', plist: '歌曲', dict: '聽寫', vocab: '單字', settings: '設定' };
const on = () => layout === 'b';
const page = () => PAGE[App.currentTab] || 'play';
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') e.textContent = v; else if (k === 'onclick') e.onclick = v; else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}
// 圖示按鈕：有文字的話，窄視窗會只剩圖示（文字留給螢幕報讀軟體）
function kkBtn(id, icon, text, onclick, title = text) {
  const b = el('button', { type: 'button', title });
  if (id) b.id = id;
  if (!text) b.setAttribute('aria-label', title);
  if (icon) setIcon(b, icon, text); else b.textContent = text;
  b.onclick = (e) => { if (e.detail) b.blur(); onclick(e); };   // 用滑鼠按的：焦點不要留著，空白鍵才是播放
  return b;
}
// 把原本的元件搬到新的位置；home() 搬回原位（原位留一個註解當記號）
const homes = new Map();
function put(node, box, before = null) {
  if (!homes.has(node)) { const mark = document.createComment(' layout.js '); node.before(mark); homes.set(node, mark); }
  if (node.parentElement !== box) box.insertBefore(node, before);
}
function home(node) { const mark = homes.get(node); if (mark && mark.nextSibling !== node) mark.after(node); }
// ---- 建立新的元件（第一次選劇院時才做） ----
let ui = null;
function build() {
  if (ui) return;
  const main = $('main');
  const nav = el('nav', { id: 'kkNav', class: 'kk', 'aria-label': '主選單' });
  const items = {};
  for (const [tab, name] of Object.entries(NAV)) {
    const b = items[tab] = el('button', { type: 'button', 'data-nav': tab, onclick: (e) => { if (e.detail) b.blur(); go(tab); } });
    b.append(el('span', { text: name }), el('i', { hidden: '' }));
    nav.append(b);
  }
  const full = el('div', { id: 'kkFull', class: 'kk', role: 'group', 'aria-label': '完整標題', hidden: '' });
  const title = el('div', { id: 'kkTitle', class: 'kk' }, el('h1', { lang: 'ja' }), el('span'),
    kkBtn('kkSave', 'save', '儲存', () => $('#saveBtn').click(), '把這首和歌詞存到歌曲清單'));

  // 播放列
  const play = kkBtn('kkPlay', 'play', '', togglePlay, '播放（空白鍵）');
  const time = el('div', { id: 'kkTime', role: 'slider', tabindex: '0', 'aria-label': '播放位置，每一格是一行歌詞', 'aria-valuemin': '0' });
  const bar = el('div', { id: 'kkBar', class: 'kk', role: 'group', 'aria-label': '播放控制' },
    kkBtn('kkPrev', 'prev', '', () => gotoLine(-1), '上一行'), play, kkBtn('kkNext', 'next', '', () => gotoLine(1), '下一行'),
    el('span', { id: 'kkNow', text: '0:00' }), time, el('span', { id: 'kkEnd', text: '0:00' }),
    kkBtn('kkRep', 'repeat', '重複這行', toggleRepeat, '一直重複目前這一行，再按一次取消'),
    kkBtn('kkAll', 'lyrics', '整首歌詞', () => { side = !side; pop = ''; sync(); }),
    kkBtn('kkTool', 'timer', '調整歌詞', () => openPop('tool'), '歌詞提早、延後、對時、找歌詞、編輯'),
    kkBtn('kkMore', 'more', '', () => openPop('more'), '更多：A–B 重複、每行暫停、跟唱、翻譯來源'));
  time.onclick = (e) => {
    const i = e.target.dataset.t;
    if (i !== undefined) return seek(parseFloat(i));
    const r = time.getBoundingClientRect(), d = songEnd();
    if (d) seek((e.clientX - r.left) / r.width * d);
  };

  // 「調整歌詞」「更多」：原本影片下方的兩排按鈕，變成可以打開的小面板
  const head = (name) => el('div', { class: 'kkx kkph' }, el('b', { text: name }), kkBtn('', 'x', '', () => openPop(''), '關閉'));
  const goBtn = (name, tab, title) => kkBtn('', '', name, () => { openPop(''); go(tab); }, title || name);
  $('#controls').prepend(head('調整歌詞'));
  $('#controls').append(el('div', { class: 'kkx kkgrid' }, goBtn('找歌詞', 'find', '搜尋、換一份歌詞'), goBtn('編輯歌詞', 'edit', '編輯或貼上歌詞'), goBtn('打拍對時', 'sync', '邊聽邊按空白鍵，替歌詞加上時間')));
  $('#controls2').prepend(head('更多'));
  $('#controls2').append(el('div', { class: 'kkx kkgrid' }, goBtn('中文翻譯來源', 'find', '換一份中文翻譯')));

  // 字典區：沒查字時放說明
  const box = el('section', { id: 'kkSide', class: 'kk', 'aria-label': '字典' },
    el('p', { id: 'kkHint', class: 'muted', text: '點歌詞裡的字，這裡會顯示意思。點時間會跳到那一行。' }));
  $('#dpMorph').after(el('div', { id: 'kkFix', class: 'kkx', hidden: '' }));

  // 正在播放（歌曲頁很大，其他頁很小）、今天要複習的字
  const inf = el('section', { id: 'kkInfo', class: 'kk', 'aria-label': '正在播放' },
    el('img', { id: 'kkThumb', alt: '', hidden: '' }),
    el('div', {}, el('span', { id: 'kkSub' }), el('h2', { lang: 'ja' }), el('p'),
      el('div', { class: 'kkacts' },
        kkBtn('kkGo', 'play', '回到播放', () => { if (song.id) showTab('view'); else if (lastSong()) openSaved(lastSong()); }),
        kkBtn('kkDict', 'ear', '聽寫這首', () => { if (!song.id && lastSong()) openSaved(lastSong()); showTab('dict'); }),
        kkBtn('kkSave2', 'save', '儲存這首', () => $('#saveBtn').click(), '把這首和歌詞存到歌曲清單'),
        kkBtn('kkDel', '', '刪除這首', () => { $('#library').value = song.id; $('#deleteBtn').click(); }, '從歌曲清單刪除'))));
  inf.querySelector('#kkDel').className = 'danger';
  const due = el('section', { id: 'kkDue', class: 'kk', 'aria-label': '複習單字' }, el('span', { text: '今天要複習' }), el('b'),
    kkBtn('kkReview', '', '開始複習', () => { showTab('vocab'); if (!$('#vReview').disabled) $('#vReview').click(); }));
  const msg = el('div', { id: 'kkMsg', class: 'kk' });

  // 歌曲頁：只看練習中／學過／新歌
  const filter = el('div', { id: 'kkFilter', class: 'kkx', role: 'group', 'aria-label': '篩選' });
  for (const [v, name] of [['', '全部'], ['learning', '練習中'], ['done', '學過'], ['new', '新歌']]) {
    const b = kkBtn('', '', name, () => {
      $('#plList').dataset.f = v;
      for (const x of filter.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
    });
    if (!v) b.classList.add('on');
    b.setAttribute('aria-pressed', String(!v));
    filter.append(b);
  }
  $('#plList').before(filter);
  // 點歌：先換到播放頁再播（plStart 會留在原本看的那一頁）
  $('#plList').addEventListener('click', (e) => {
    const c = on() && e.target.closest('.plcover, .plname');
    if (c && c.onclick) showTab('view');
  }, true);

  // 設定頁：上面選分類，一次看一類。最後一類是學習紀錄（#stats）
  const cats = el('nav', { id: 'kkCats', class: 'kkx', 'aria-label': '設定分類' });
  const cards = [...document.querySelectorAll('#settings > .card')];
  cards.forEach((c, i) => cats.append(kkBtn('', '', c.querySelector('h3').textContent, () => {
    card = i; $('#settings').scrollTop = 0;
    if (App.currentTab === 'settings') paintCats(); else showTab('settings');
  })));
  cats.append(kkBtn('', '', '紀錄', () => showTab('stats')));

  // 找歌詞也要有回去的按鈕；編輯、對時的「回設定」改成「回歌詞」（paintBack）
  const back = el('button', { class: 'back kkx', type: 'button', onclick: () => showTab('view') });
  setIcon(back, 'left', '回歌詞');
  $('#find').prepend(back);

  nav.append(title, full);
  hoverFull(nav, title, full);
  document.body.insertBefore(nav, $('header'));
  main.append(box, inf, due, msg, bar);
  ui = { main, nav, items, title, full, bar, time, play, box, inf, due, msg, cats, cards };
}
// ---- 完整標題：滑鼠移到右上角的歌名（或用 Tab 移過去）才出現，可以選取、複製 ----
// 只蓋在選單上，不能蓋到影片（YouTube 的規定）：標題長到折行、比選單高時，選單先跟著變高
let fullTimer = 0;
const picked = (full) => { const s = getSelection(); return !s.isCollapsed && full.contains(s.anchorNode); };
function hoverFull(nav, title, full) {
  const h1 = title.querySelector('h1'), later = (fn, ms) => { clearTimeout(fullTimer); fullTimer = setTimeout(fn, ms); };
  const leave = () => later(() => { if (!full.matches(':hover, :focus-within, :active') && !picked(full)) closeFull(); }, 250);
  for (const x of [h1, title.querySelector('span')]) {
    x.addEventListener('mouseenter', () => later(openFull, 150));
    x.addEventListener('mouseleave', leave);
    x.addEventListener('click', openFull);
  }
  h1.addEventListener('focus', () => { if (h1.matches(':focus-visible')) openFull(); });
  h1.addEventListener('blur', leave);
  full.addEventListener('mouseenter', () => clearTimeout(fullTimer));
  full.addEventListener('mouseleave', leave);
  full.addEventListener('focusout', leave);
  // 選了字以後滑鼠移開也先留著，才來得及按 Ctrl+C；點別的地方就收起來
  document.addEventListener('pointerdown', (e) => { if (!full.hidden && !full.contains(e.target) && !title.contains(e.target)) closeFull(); }, true);
  window.addEventListener('resize', closeFull);
}
function closeFull() {
  clearTimeout(fullTimer);
  if (!ui || ui.full.hidden) return;
  if (picked(ui.full)) getSelection().removeAllRanges();
  ui.full.hidden = true; ui.nav.style.minHeight = '';
}
async function copyText(text, name) {
  try { await navigator.clipboard.writeText(text); showToast(`已複製${name}。`); } catch { showToast('複製失敗，請選取文字後按 Ctrl+C。'); }
}
function openFull() {
  clearTimeout(fullTimer);
  if (!on() || !song.id || !ui.full.hidden) return;
  const names = [info.track, info.artist].filter(Boolean).join(' '), video = info.title || '';
  const rows = [];
  if (names) rows.push(['歌名', names]);
  if (video && video !== names) rows.push(['影片標題', video]);
  if (!rows.length) return;
  ui.full.replaceChildren(...rows.map(([name, text]) => el('div', {}, el('span', { lang: 'ja', text }), kkBtn('', 'copy', '', () => copyText(text, name), `複製${name}`))));
  // 靠右對齊歌名，不要蓋住「儲存」
  const nav = ui.nav.getBoundingClientRect(), save = $('#kkSave');
  const right = save.hidden ? ui.title.getBoundingClientRect().right : save.getBoundingClientRect().left - 8;
  ui.full.style.right = nav.right - right + 'px';
  ui.full.style.maxWidth = right - nav.left - 12 + 'px';
  ui.full.hidden = false;
  if (ui.full.offsetHeight > nav.height) ui.nav.style.minHeight = ui.full.offsetHeight + 'px';
}
// ---- 換版面 ----
let side = false;   // 右邊的「字典＋整首歌詞」開著
let pop = '';       // 'tool' 調整歌詞、'more' 更多
function apply() {
  if (on()) build();
  if (!ui) return;
  closeFull();
  side = false; pop = '';
  if (on()) {
    ui.msg.append(...['#playerNotice', '#syncBox', '#lineAdjBar', '#ctlState'].map(s => { put($(s), ui.msg); return $(s); }));
    for (const s of ['#speed', '#transBtn']) put($(s), ui.bar, $('#kkAll'));
    put($('#fsBtn'), ui.bar);
    put($('#view'), ui.box);   // 整首歌詞跟字典一起放在右邊那欄
    for (const s of ['#url', '#loadBtn']) put($(s), ui.nav, ui.title);
    put($('#searchPop'), ui.main);   // 搜尋結果放在影片旁邊或下面，不能蓋在影片上
  } else for (const s of ['#playerNotice', '#syncBox', '#lineAdjBar', '#ctlState', '#speed', '#transBtn', '#fsBtn', '#view', '#dictPop', '#url', '#loadBtn', '#searchPop']) home($(s));
  for (const x of $$('button.back[data-goto]')) {
    x.dataset.goto = on() ? 'view' : 'settings';
    setIcon(x, 'left', on() ? '回歌詞' : '回設定');
  }
  App.wordClick = on();
  $('#themeHint').hidden = on();   // 劇院的字幕跟著深淺色
  closeDict();
  uiState = {}; rail = null;
  sync(); paint();
}
// 設定的分類：設定和紀錄是兩個分頁，分類那一排跟著目前這頁走
let card = 0;
function paintCats() {
  const log = App.currentTab === 'stats', box = $(log ? '#stats' : '#settings'), cur = log ? ui.cards.length : card;
  if (ui.cats.parentElement !== box) {
    const f = document.activeElement, had = ui.cats.contains(f);
    box.prepend(ui.cats); if (had) (f as HTMLElement).focus();
  }
  ui.cards.forEach((c, k) => c.classList.toggle('kkcur', k === card));
  [...ui.cats.children].forEach((b, k) => { b.classList.toggle('on', k === cur); b.setAttribute('aria-pressed', String(k === cur)); });
}
// 換頁、開關右邊那欄或小面板之後，更新 <html> 上的標記和字典的位置
function sync() {
  if (!ui) return;
  const p = page(), d = root.dataset;
  if (!on()) { for (const k of ['page', 'tab', 'side', 'pop', 'novid']) delete d[k]; App.dictDock = false; return; }
  if (p !== 'play') pop = '';
  d.page = p; d.tab = App.currentTab; d.pop = pop;
  d.side = p === 'play' && (side || pop || App.currentTab !== 'view') ? 'on' : 'off';
  for (const [t, b] of Object.entries(ui.items as Record<string, HTMLElement>)) {
    const cur = (PAGE[t] || 'play') === p;
    b.classList.toggle('on', cur);
    if (cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (p === 'settings') paintCats();
  $('#kkAll').classList.toggle('on', side && !pop); $('#kkAll').setAttribute('aria-pressed', String(side && !pop));
  for (const [id, v] of [['#kkTool', 'tool'], ['#kkMore', 'more']]) { $(id).classList.toggle('on', pop === v); $(id).setAttribute('aria-expanded', String(pop === v)); }
  // 字典：播放頁固定在畫面上，其他頁（單字本、複習）還是浮出的小視窗
  const dock = p === 'play';
  if (d.side === 'on' && !pop && !wasSide) toNow();   // 剛打開：捲到目前這行
  wasSide = d.side === 'on' && !pop;
  if (dock !== App.dictDock) {
    closeDict();
    App.dictDock = dock;
    if (dock) put($('#dictPop'), ui.box, $('#view')); else home($('#dictPop'));
  }
}
let wasSide = false;
function toNow() { const li = $('#lyrics li.current'); if (li) li.scrollIntoView({ block: 'center' }); }
function go(tab) {
  if (tab === 'view' && page() === 'play') { pop = ''; if (App.currentTab !== 'view') showTab('view'); else sync(); return; }
  const b = tab === 'sync' && $('[data-goto="sync"]');   // 打拍對時要先排好清單
  if (b) b.click(); else showTab(tab);
}
function openPop(v) { pop = pop === v ? '' : v; sync(); }
// ---- 播放列 ----
const timed = () => song.lines.length > 0 && song.lines[0].time !== null;
const curLine = () => (timed() ? LRC.indexAt(song.lines, now() - song.offset + 0.05) : -1);
function gotoLine(d) {
  if (!song.id) return;
  if (!timed()) { seek(now() + d * 5); return; }   // 沒有時間軸：前後 5 秒
  let i = curLine();
  if (d < 0 && i >= 0 && now() - song.offset - song.lines[i].time > 1.5) d = 0;   // 這行唱一陣子了：先回到這行開頭
  i = Math.max(0, Math.min(song.lines.length - 1, i + d));
  if (song.lines[i].time !== null) seek(song.lines[i].time + song.offset);
}
function toggleRepeat() {
  if (!timed()) { showToast(song.lines.length ? '這份歌詞還沒有時間，先到「調整歌詞」對時。' : '還沒有歌詞。'); return; }
  $(ab ? '#abOff' : '#abLine').click();
}
const songEnd = () => videoDuration() || (timed() ? song.lines[song.lines.length - 1].time + song.offset + 10 : 0);
// 一格是一行歌詞，寬度照唱的時間；沒有時間軸就是一整條
let rail = null;   // { key, src, segs:[{t, end, node}], cur }
function drawTime() {
  const end = songEnd(), key = `${song.id}|${song.offset}|${Math.round(end)}`;
  if (rail && rail.src === song.lines && rail.key === key && !rail.stale) return;
  const at = [];
  if (timed()) song.lines.forEach((l) => { if (l.time !== null) at.push([Math.max(0, l.time + song.offset), l.text || '♪']); });
  if (!at.length || at[0][0] > 0.5) at.unshift([0, at.length ? '前奏' : '']);
  ui.time.textContent = '';
  const segs = [];
  at.forEach(([t, text], k) => {
    const to = k + 1 < at.length ? at[k + 1][0] : Math.max(end, t + 1);
    if (to - t < 0.05) return;
    const node = el('i', timed() ? { 'data-t': t, title: text } : {});
    node.style.flexGrow = (to - t).toFixed(2);
    segs.push({ t, end: to, node }); ui.time.append(node);
  });
  ui.time.classList.toggle('many', segs.length > 45);
  rail = { key, src: song.lines, segs, cur: -1 };
}
function paintTime() {
  drawTime();
  const t = now(), s = rail.segs;
  let k = s.length - 1;
  const was = rail.cur;
  while (k > 0 && s[k].t > t) k--;
  if (k !== rail.cur) { s.forEach((x, i) => x.node.classList.toggle('past', i < k)); if (s[rail.cur]) s[rail.cur].node.style.removeProperty('--p'); rail.cur = k; }
  if (s[k]) {
    const p = Math.max(0, Math.min(100, (t - s[k].t) / (s[k].end - s[k].t) * 100)).toFixed(1) + '%';
    if (s[k].p !== p || k !== was) s[k].node.style.setProperty('--p', s[k].p = p);
  }
  when('now', mmss(Math.floor(t)), (v) => { $('#kkNow').textContent = v; ui.time.setAttribute('aria-valuenow', String(Math.floor(t))); ui.time.setAttribute('aria-valuetext', v); });
}
// ---- 其他會變的字和狀態：值沒變就不動畫面 ----
let uiState = {};
function when(k, v, fn) { if (uiState[k] !== v) { uiState[k] = v; fn(v); } }
// 上次聽的歌：還沒選歌時，歌曲頁先放這首
function lastSong() {
  const lib = store.peek('library', {});
  const ids = Object.keys(lib), at = (id) => (stats.songs[id] || {}).last || lib[id].upd || 0;
  return ids.length ? ids.reduce((a, b) => (at(b) > at(a) ? b : a)) : '';
}
function paint() {
  if (!on() || !ui) return;
  const p = page(), lib = store.peek('library', {});
  when('play', isPlaying(), (v) => { setIcon(ui.play, v ? 'pause' : 'play'); ui.play.classList.toggle('going', v); ui.play.title = v ? '暫停（空白鍵）' : '播放（空白鍵）'; ui.play.setAttribute('aria-label', ui.play.title); });
  when('rep', !!ab, (v) => { $('#kkRep').classList.toggle('on', v); $('#kkRep').setAttribute('aria-pressed', String(v)); });
  when('novid', !song.id, (v) => { root.dataset.novid = v ? 'on' : 'off'; });
  const id = song.id || (p === 'play' ? '' : lastSong());
  const s = id === song.id ? { info, title: info.title } : lib[id];
  const name = id ? (s.info && s.info.track) || s.title || '' : '', artist = (id && s.info && s.info.artist) || '';
  when('song', JSON.stringify([song.id ? name : '', artist]), () => {
    closeFull();
    const h1 = ui.title.querySelector('h1');
    h1.textContent = song.id ? name : '';
    if (song.id && name) h1.tabIndex = 0; else h1.removeAttribute('tabindex');
    ui.title.querySelector('span').textContent = song.id ? artist : '';
  });
  const canSave = !!song.id && hasLyrics() && (!lib[song.id] || song.dirty);
  when('save', canSave, (v) => { $('#kkSave').hidden = $('#kkSave2').hidden = !v; });
  if (p === 'play') { paintTime(); when('end', mmss(songEnd()), (v) => { $('#kkEnd').textContent = v; ui.time.setAttribute('aria-valuemax', String(Math.round(songEnd()))); }); return; }
  if (p === 'dict') return;
  const i = song.id ? curLine() : -1;
  when('info', JSON.stringify([id, name, artist, i, !!lib[song.id]]), () => {
    const h = ui.inf;
    h.querySelector('h2').textContent = name || '選一首歌開始';
    h.querySelector('p').textContent = id ? artist : '在上面搜尋歌名、歌手，或貼上 YouTube 網址。';
    $('#kkSub').textContent = !id ? '' : song.id ? (i >= 0 ? `正在播放，第 ${i + 1} 行` : '正在播放') : '上次聽的歌';
    $('#kkGo').hidden = $('#kkDict').hidden = !id;
    setIcon($('#kkGo'), 'play', song.id ? '回到播放' : '繼續聽'); $('#kkGo').title = song.id ? '回到播放' : '繼續聽';
    $('#kkDel').hidden = !(song.id && lib[song.id]);
    const t = $('#kkThumb'), pic = !song.id && id;
    t.hidden = !pic; if (pic) t.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  });
}
// 該複習的字：選單上的數字和歌曲頁那一格
function paintDue() {
  if (!ui) return;
  const n = dueCards().length, dot = ui.items.vocab.querySelector('i');
  dot.hidden = !n; dot.textContent = n > 99 ? '99+' : n; dot.title = `有 ${n} 個字該複習了`;
  ui.due.querySelector('b').textContent = n ? `${n} 個字` : '沒有';
  $('#kkReview').textContent = n ? '開始複習' : '看單字本';
}
// ---- 影片下面的那一行：長短不一，影片的大小也不要跟著變 ----
// 字很大，太長就縮小到放得進一行（最小到六成，再長才折行）；高度只會變高、不會縮回去，換歌、改字級、改視窗大小才重算
let keepH = 0;
const nowBox = $('#nowLine');
function fitNow(reset = false) {
  if (reset) keepH = 0;
  const use = on() && page() === 'play' && document.body.matches('.sub-below');
  nowBox.style.minHeight = '';
  if (!use) { nowBox.style.removeProperty('--fit'); keepNowHeight(); return; }
  nowBox.style.setProperty('--fit', 1); nowBox.style.whiteSpace = 'nowrap';
  const css = getComputedStyle(nowBox), room = nowBox.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const range = document.createRange(); let wide = 0;
  for (const n of nowBox.childNodes) if (!(n.className && /zhline|roline/.test(n.className))) { range.selectNode(n); wide += range.getBoundingClientRect().width; }
  nowBox.style.whiteSpace = '';
  const f = wide > room ? room / wide * 0.985 : 1;
  nowBox.style.setProperty('--fit', f < 0.6 ? 0.6 : f.toFixed(3));
  keepH = Math.max(keepH, nowBox.offsetHeight);
  nowBox.style.minHeight = keepH + 'px';
}
// ---- 改讀音：點歌詞是查字典，所以改讀音的按鈕放在字典裡 ----
let fixWord = null;
function paintFix() {
  const box = $('#kkFix'), li = popCtx && popCtx.i >= 0 ? $('#lyrics').children[popCtx.i] : null;
  const seen = new Set(), list = [];
  for (const r of li ? li.querySelectorAll('.txt ruby[data-base]') : []) {
    const base = r.dataset.base;
    if (!fixWord.surface.includes(base) || seen.has(base)) continue;
    seen.add(base); list.push(r);
  }
  box.hidden = !list.length;
  box.replaceChildren(...(list.length ? [el('span', { class: 'muted', text: '改讀音' })] : []), ...list.map((r) => {
    const b = el('button', { type: 'button', title: `改「${r.dataset.base}」的讀音`, onclick: () => openFuriEdit(r, b) });
    b.append(el('b', { lang: 'ja', text: r.dataset.base }), ` ${(r.querySelector('rt') || {}).textContent || ''}`);
    return b;
  }));
}

export function initTheaterLayout() {
  new MutationObserver(() => { if (on() && !$('#searchPop').hidden) $('main').scrollTop = 0; }).observe($('#searchPop'), { attributeFilter: ['hidden'] });   // 歌曲頁捲到下面時搜尋：回到上面才看得到結果
  App.on('layoutChange', () => { apply(); if (page() === 'play' && !song.id) showTab('plist'); });
  App.on('tabChange', () => { if (on()) { if (App.currentTab !== 'view') pop = ''; sync(); paint(); } });
  App.on('pickVideo', (searched) => { if (on() && searched && page() !== 'play') showTab('view'); });   // 搜尋到的歌：換到播放頁
  App.on('dictOpen', (w) => { if (!on()) return; if (App.dictDock) { side = true; pop = ''; sync(); ui.box.scrollTop = 0; } fixWord = w; paintFix(); });
  App.on('repaint', () => { if (on() && fixWord && !$('#dictPop').hidden) paintFix(); });   // 讀音改好了：按鈕上的字也要換
  // 選了點行對時、逐行調時間：要看得到整首歌詞
  for (const id of ['#tapSync', '#lineAdj']) {
    $(id).addEventListener('click', () => {
      if (!on()) return;
      pop = '';
      if (document.body.matches('.tapping, .line-adj')) side = true;
      sync();
    });
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui && !ui.full.hidden) { closeFull(); e.stopPropagation(); } }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { pop = ''; sync(); e.stopPropagation(); } }, true);   // 先關小面板，再按一次才關字典
  App.on('tick', () => { if (on() && page() === 'play') paintTime(); });
  App.on('linesChange', () => { if (rail) rail.stale = true; });
  setInterval(() => { if (!document.hidden) paint(); }, 250);
  App.on('tabChange', () => { if (on()) paintDue(); });
  setInterval(() => { if (on()) paintDue(); }, 30000);
  new MutationObserver(() => { if (on()) fitNow(); }).observe(nowBox, { childList: true });
  window.addEventListener('resize', () => { if (on()) fitNow(true); });
  $('#settings').addEventListener('input', () => { keepH = 0; });
  for (const q of ['#subFx', '#subPos']) $(q).addEventListener('change', () => { if (on()) fitNow(true); });   // 字的粗細、位置不同，重算縮放
  App.on('tabChange', () => { if (ui) fitNow(true); });
  App.on('videoChange', () => { keepH = 0; if (on() && App.dictDock) closeDict(); });
  App.on('layoutChange', () => { if (ui) fitNow(true); });
  // ---- 開程式時 ----
  apply();
  if (on()) { paintDue(); if (!song.id) showTab('plist'); }   // 還沒選歌：先看歌曲頁
}
