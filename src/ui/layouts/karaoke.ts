import { $, $$, icoHtml } from '../base/dom.ts';
import { App } from '../base/bus.ts';
import { layout } from './switch.ts';

const KEY_MINI = 'kikiuta.v2Mini';
const active = () => layout === 'k';
const NAV_ICONS = { view: 'music', find: 'search', dict: 'fill', vocab: 'card', plist: 'playlist', stats: 'chart' };
const readPref = (key, fallback) => {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
};
const writePref = (key, val) => {
  try { localStorage.setItem(key, val); } catch {}
};
const makeEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html?: string) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
};
const root = document.documentElement;
const MODE_MAP = {
  view: 'player',
  find: 'player',
  dict: 'focus',
  vocab: 'wide',
  plist: 'wide',
  stats: 'wide',
  settings: 'wide',
  edit: 'wide',
  sync: 'wide',
  aialign: 'wide',
  prep: 'player',
  rec: 'player',
};
function syncDarkMedia() {
  const src = $('#darkCss');
  const dst = $('#v2DarkCss');
  if (src && dst && dst.media !== src.media) dst.media = src.media;
}
function getActivePanel() {
  const activePanel = $('.panel.active');
  if (!activePanel) return 'view';
  if (activePanel.id === 'study') {
    const activeSub = $('.subpanel.active');
    return activeSub ? activeSub.id : 'dict';
  }
  return activePanel.id;
}
function syncActiveState() {
  const panel = getActivePanel();
  root.dataset.v2Panel = panel;
  root.dataset.v2Mode = MODE_MAP[panel] || 'player';
  const navKey = ['edit', 'sync', 'aialign'].includes(panel) ? 'settings' : ['prep', 'rec'].includes(panel) ? 'view' : panel;
  $$('#v2Rail .v2-rail-btn[data-v2-go]').forEach((btn) => {
    const on = btn.dataset.v2Go === navKey;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-current', on ? 'page' : 'false');
  });
}
function triggerTab(name) {
  if (['dict', 'vocab', 'stats', 'plist'].includes(name)) {
    const studyBtn = $('.tab[data-tab="study"]');
    if (studyBtn) studyBtn.click();
    const subBtn = $(`.subtab[data-tab="${name}"]`);
    if (subBtn) subBtn.click();
  } else {
    const btn = $(`.tab[data-tab="${name}"]`);
    if (btn) btn.click();
  }
  syncActiveState();
}
function setSyncOpen(open) {
  root.dataset.v2Sync = open ? 'open' : 'closed';
  const btn = $('#v2SyncBtn');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}
function syncMiniTitle() {
  const label = $('#v2MiniTitle');
  if (!label) return;
  const sel = $('#library');
  const txt = sel && sel.value && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '';
  label.textContent = txt || '目前播放';
}
function setMiniCollapsed(collapsed) {
  root.dataset.v2Mini = collapsed ? 'collapsed' : 'open';
  writePref(KEY_MINI, collapsed ? 'collapsed' : 'open');
}
function buildRail() {
  if ($('#v2Rail')) return;
  const rail = makeEl('nav', '');
  rail.id = 'v2Rail';
  rail.setAttribute('aria-label', '主導覽');

  const brand = makeEl('div', 'v2-brand', '聴');
  brand.title = 'Kikiuta 聴き歌';
  rail.appendChild(brand);

  const g1 = makeEl('div', 'v2-nav-group');
  for (const [id, text] of [['view', '播放'], ['find', '找歌']]) {
    const b = makeEl('button', 'v2-rail-btn', `${icoHtml(NAV_ICONS[id])}<span>${text}</span>`);
    b.type = 'button';
    b.dataset.v2Go = id;
    b.title = text;
    b.addEventListener('click', () => triggerTab(id));
    g1.appendChild(b);
  }
  rail.appendChild(g1);
  rail.appendChild(makeEl('div', 'v2-sep'));

  const g2 = makeEl('div', 'v2-nav-group');
  for (const [id, text] of [['dict', '聽寫'], ['vocab', '單字'], ['plist', '歌單'], ['stats', '紀錄']]) {
    const b = makeEl('button', 'v2-rail-btn', `${icoHtml(NAV_ICONS[id])}<span>${text}</span>`);
    b.type = 'button';
    b.dataset.v2Go = id;
    b.title = text;
    b.addEventListener('click', () => triggerTab(id));
    g2.appendChild(b);
  }
  rail.appendChild(g2);
  rail.appendChild(makeEl('div', 'v2-spacer'));

  const setBtn = makeEl('button', 'v2-rail-btn', `${icoHtml('gear')}<span>設定</span>`);
  setBtn.type = 'button';
  setBtn.dataset.v2Go = 'settings';
  setBtn.title = '設定';
  setBtn.addEventListener('click', () => triggerTab('settings'));
  rail.appendChild(setBtn);

  const themeBtn = makeEl('button', 'v2-rail-btn mini', `${icoHtml('moon')}<span>明暗</span>`);
  themeBtn.type = 'button';
  themeBtn.title = '切換外觀：跟著系統 / 淺色 / 深色';
  themeBtn.addEventListener('click', () => {
    const sel = $('#theme');
    if (!sel) return;
    const order = ['system', 'light', 'dark'];
    const idx = order.indexOf(sel.value);
    sel.value = order[(idx + 1) % order.length];
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    themeBtn.title = `外觀：${sel.selectedOptions[0]?.textContent || sel.value}（點擊切換）`;
  });
  rail.appendChild(themeBtn);

  document.body.prepend(rail);
}
function buildStageControls() {
  const wrap = $('#playerWrap');
  const fsBtn = $('#fsBtn');
  if (wrap && !$('#v2FsBtn')) {
    const proxy = makeEl('button', '', icoHtml('expand'));
    proxy.id = 'v2FsBtn';
    proxy.type = 'button';
    proxy.title = '全螢幕（F），按 Esc 離開';
    proxy.setAttribute('aria-label', '全螢幕');
    proxy.addEventListener('click', () => {
      if (fsBtn) fsBtn.click();
      proxy.blur();
    });
    wrap.appendChild(proxy);
    document.addEventListener('fullscreenchange', () => {
      const full = Boolean(document.fullscreenElement);
      proxy.innerHTML = icoHtml(full ? 'shrink' : 'expand');
      proxy.title = full ? '離開全螢幕（Esc）' : '全螢幕（F）';
    });
  }

  const c2 = $('#controls2');
  const ctlState = $('#ctlState');
  if (c2 && !$('#v2SyncBtn')) {
    const syncBtn = makeEl('button', 'tog', `${icoHtml('timer')}<span class="lb">對時</span>`);
    syncBtn.id = 'v2SyncBtn';
    syncBtn.type = 'button';
    syncBtn.title = '展開／收合對時工具（微調秒數、點行對時、AI 對時、逐行調時間）';
    syncBtn.setAttribute('aria-expanded', 'false');
    syncBtn.addEventListener('click', () => setSyncOpen(root.dataset.v2Sync !== 'open'));
    if (ctlState) c2.insertBefore(syncBtn, ctlState);
    else c2.appendChild(syncBtn);
  }

  // 當對時列 / 逐行調時間開始使用時，自動展開抽屜
  const checkAutoExpand = () => {
    if (!active()) return;
    const adjOpen = $('#lineAdjBar') && !$('#lineAdjBar').hidden;
    const syncOpen = $('#syncBox') && !$('#syncBox').hidden;
    if (adjOpen || syncOpen || document.body.classList.contains('tapping') || document.body.classList.contains('line-adj')) {
      setSyncOpen(true);
    }
  };
  const bodyObs = new MutationObserver(checkAutoExpand);
  bodyObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  for (const id of ['#lineAdjBar', '#syncBox']) {
    const node = $(id);
    if (node) new MutationObserver(checkAutoExpand).observe(node, { attributes: true, attributeFilter: ['hidden'] });
  }

  // 迷你播放器標題列與還原膠囊
  const left = $('#left');
  if (left && !$('#v2MiniHead')) {
    const mh = makeEl('div', '');
    mh.id = 'v2MiniHead';
    const title = makeEl('b', '', '目前播放');
    title.id = 'v2MiniTitle';
    const backBtn = makeEl('button', '', icoHtml('corner'));
    backBtn.type = 'button';
    backBtn.title = '回到播放室';
    backBtn.setAttribute('aria-label', '回到播放室');
    backBtn.addEventListener('click', () => triggerTab('view'));
    const minBtn = makeEl('button', '', icoHtml('minus'));
    minBtn.type = 'button';
    minBtn.title = '縮小迷你播放器';
    minBtn.setAttribute('aria-label', '縮小迷你播放器');
    minBtn.addEventListener('click', () => setMiniCollapsed(true));
    mh.append(title, backBtn, minBtn);
    left.prepend(mh);
  }
  if (!$('#v2MiniRestore')) {
    const restore = makeEl('button', '', `${icoHtml('music')}<span>顯示影片</span>`);
    restore.id = 'v2MiniRestore';
    restore.type = 'button';
    restore.addEventListener('click', () => setMiniCollapsed(false));
    document.body.appendChild(restore);
  }
  const libSel = $('#library');
  if (libSel) {
    libSel.addEventListener('change', syncMiniTitle);
    new MutationObserver(syncMiniTitle).observe(libSel, { childList: true, subtree: true, attributes: true });
  }
  syncMiniTitle();
}
function buildViewHeader() {
  const view = $('#view');
  if (!view || $('#v2ViewHead')) return;
  const head = makeEl('div', '');
  head.id = 'v2ViewHead';
  head.appendChild(makeEl('div', 'v2-vh-title', '同步歌詞'));
  const acts = makeEl('div', 'v2-vh-acts');
  for (const [text, target] of [['找歌詞', 'find'], ['編輯', 'edit']]) {
    const b = makeEl('button', '', text);
    b.type = 'button';
    b.addEventListener('click', () => triggerTab(target));
    acts.appendChild(b);
  }
  const syncShortcut = makeEl('button', '', '對時');
  syncShortcut.type = 'button';
  syncShortcut.addEventListener('click', () => {
    const open = root.dataset.v2Sync !== 'open';
    setSyncOpen(open);
    const left = $('#left');
    const ctl = $('#controls');
    if (open && left && ctl) ctl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  acts.appendChild(syncShortcut);
  head.appendChild(acts);
  view.prepend(head);
}
function buildSettingsNav() {
  const settings = $('#settings');
  if (!settings) return;

  // 設定頁左側分類導覽
  if (!$('#v2SetNav')) {
    const nav = makeEl('nav', '');
    nav.id = 'v2SetNav';
    nav.setAttribute('aria-label', '設定分類');
    nav.appendChild(makeEl('div', 'v2-sn-title', '設定分類'));
    const cards = $$('#settings > section.card');
    const navBtns = [];
    for (const c of cards) {
      const h = c.querySelector('h3');
      const name = h ? h.textContent.replace(/（.*?）/, '').trim() : '項目';
      const b = makeEl('button', '', name);
      b.type = 'button';
      b.addEventListener('click', () => {
        c.scrollIntoView({ behavior: 'smooth', block: 'start' });
        navBtns.forEach((x) => x.classList.toggle('active', x === b));
      });
      nav.appendChild(b);
      navBtns.push(b);
    }
    if (navBtns[0]) navBtns[0].classList.add('active');
    settings.prepend(nav);
  }
}
function bindGlobalShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (!active()) return;
    if ($('.askWrap')) return;
    const at = e.target instanceof HTMLElement ? e.target : document.body, tag = at.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || at.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const input = $('#url');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (!typing && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const input = $('#url');
      if (input) { input.focus(); input.select(); }
    }
  });
}
let built = false;
function build() {
  if (built) return;
  built = true;
  setSyncOpen(false);
  setMiniCollapsed(readPref(KEY_MINI, 'open') === 'collapsed');
  buildRail();
  buildStageControls();
  buildViewHeader();
  buildSettingsNav();
  bindGlobalShortcuts();
  // 監聽分頁切換（只監聽 .panel / .subpanel 本身，避免卡拉 OK 逐字變色時高頻觸發）
  App.on('panelChange', syncActiveState);
  const panelObs = new MutationObserver(syncActiveState);
  $$('#right .panel, #right .subpanel').forEach((el) => {
    panelObs.observe(el, { attributes: true, attributeFilter: ['class'] });
  });
}
function applyKaraoke() {
  if (!active()) return;
  build();
  syncActiveState();
}

export function initKaraokeLayout() {
  App.on('layoutChange', applyKaraoke);
  // 深色樣式表跟著 #darkCss 一起開關
  syncDarkMedia();
  new MutationObserver(syncDarkMedia).observe($('#darkCss'), { attributes: true, attributeFilter: ['media'] });
  applyKaraoke();
}
