// 版面「深夜卡拉 OK」（設定 → 外觀 → 版面）。沒選過就什麼都不會加，原版和劇院不受影響。
//  - 開關是 app.js 的 setLayout（<html data-ui="v2">），樣式在 redesign.css、redesign-dark.css
//  - 功能都還是原本的元件：這裡加左邊的選單、迷你播放器的標題列，按鈕去按原本的分頁
import { App, layout } from './app.js';

const KEY_MINI = 'kikiuta.v2Mini';
const active = () => layout === 'k';

const NAV_ICONS = {
  view: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="17.5" r="2.5"/><circle cx="17" cy="15.5" r="2.5"/><path d="M9.5 17.5V6.5l10-2v11"/></svg>',
  find: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15.2 15.2 4.3 4.3"/></svg>',
  dict: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 11h10M4 16h7"/><path d="M15 15.5 17.5 18l4-4.5"/></svg>',
  vocab: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4.5" width="16" height="15" rx="2.5"/><path d="M8.5 9.5h7M8.5 13.5h4.5"/></svg>',
  plist: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11M4 12h11M4 17h7"/><path d="m15.5 13.5 5 3-5 3v-6Z"/></svg>',
  stats: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19.5V13M10 19.5V8.5M15 19.5v-5M20 19.5V5.5"/></svg>',
  settings: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z"/></svg>',
  theme: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9c0-.4 0-.8-.1-1.2a6.5 6.5 0 0 1-7.7-7.7C12.8 3 12.4 3 12 3Z"/></svg>',
  minus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',
  back: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5H6v8M6 5l9 9"/></svg>',
};

const readPref = (key, fallback) => {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
};
const writePref = (key, val) => {
  try { localStorage.setItem(key, val); } catch {}
};

const qs = (sel) => document.querySelector(sel);
const qsa = (sel) => [...document.querySelectorAll(sel)];
const makeEl = (tag, cls, html) => {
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
};

function syncDarkMedia() {
  const src = qs('#darkCss');
  const dst = qs('#v2DarkCss');
  if (src && dst && dst.media !== src.media) dst.media = src.media;
}

function getActivePanel() {
  const activePanel = qs('.panel.active');
  if (!activePanel) return 'view';
  if (activePanel.id === 'study') {
    const activeSub = qs('.subpanel.active');
    return activeSub ? activeSub.id : 'dict';
  }
  return activePanel.id;
}

function syncActiveState() {
  const panel = getActivePanel();
  root.dataset.v2Panel = panel;
  root.dataset.v2Mode = MODE_MAP[panel] || 'player';
  const navKey = ['edit', 'sync', 'aialign'].includes(panel) ? 'settings' : panel;
  qsa('#v2Rail .v2-rail-btn[data-v2-go]').forEach((btn) => {
    const on = btn.dataset.v2Go === navKey;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-current', on ? 'page' : 'false');
  });
}

function triggerTab(name) {
  if (['dict', 'vocab', 'stats', 'plist'].includes(name)) {
    const studyBtn = qs('.tab[data-tab="study"]');
    if (studyBtn) studyBtn.click();
    const subBtn = qs(`.subtab[data-tab="${name}"]`);
    if (subBtn) subBtn.click();
  } else {
    const btn = qs(`.tab[data-tab="${name}"]`);
    if (btn) btn.click();
  }
  syncActiveState();
}

function setSyncOpen(open) {
  root.dataset.v2Sync = open ? 'open' : 'closed';
  const btn = qs('#v2SyncBtn');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

function syncMiniTitle() {
  const label = qs('#v2MiniTitle');
  if (!label) return;
  const sel = qs('#library');
  const txt = sel && sel.value && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '';
  label.textContent = txt || '目前播放';
}

function setMiniCollapsed(collapsed) {
  root.dataset.v2Mini = collapsed ? 'collapsed' : 'open';
  writePref(KEY_MINI, collapsed ? 'collapsed' : 'open');
}

function buildRail() {
  if (qs('#v2Rail')) return;
  const rail = makeEl('nav', '');
  rail.id = 'v2Rail';
  rail.setAttribute('aria-label', '主導覽');

  const brand = makeEl('div', 'v2-brand', '聴');
  brand.title = 'Kikiuta 聴き歌';
  rail.appendChild(brand);

  const g1 = makeEl('div', 'v2-nav-group');
  for (const [id, text] of [['view', '播放'], ['find', '找歌']]) {
    const b = makeEl('button', 'v2-rail-btn', `${NAV_ICONS[id]}<span>${text}</span>`);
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
    const b = makeEl('button', 'v2-rail-btn', `${NAV_ICONS[id]}<span>${text}</span>`);
    b.type = 'button';
    b.dataset.v2Go = id;
    b.title = text;
    b.addEventListener('click', () => triggerTab(id));
    g2.appendChild(b);
  }
  rail.appendChild(g2);
  rail.appendChild(makeEl('div', 'v2-spacer'));

  const setBtn = makeEl('button', 'v2-rail-btn', `${NAV_ICONS.settings}<span>設定</span>`);
  setBtn.type = 'button';
  setBtn.dataset.v2Go = 'settings';
  setBtn.title = '設定';
  setBtn.addEventListener('click', () => triggerTab('settings'));
  rail.appendChild(setBtn);

  const themeBtn = makeEl('button', 'v2-rail-btn mini', `${NAV_ICONS.theme}<span>明暗</span>`);
  themeBtn.type = 'button';
  themeBtn.title = '切換外觀：跟著系統 / 淺色 / 深色';
  themeBtn.addEventListener('click', () => {
    const sel = qs('#theme');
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
  const wrap = qs('#playerWrap');
  const fsBtn = qs('#fsBtn');
  if (wrap && !qs('#v2FsBtn')) {
    const proxy = makeEl('button', '', '<svg class="ic" aria-hidden="true"><use href="#i-expand"/></svg>');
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
      proxy.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#i-${full ? 'shrink' : 'expand'}"/></svg>`;
      proxy.title = full ? '離開全螢幕（Esc）' : '全螢幕（F）';
    });
  }

  const c2 = qs('#controls2');
  const ctlState = qs('#ctlState');
  if (c2 && !qs('#v2SyncBtn')) {
    const syncBtn = makeEl('button', 'tog', '<svg class="ic" aria-hidden="true"><use href="#i-timer"/></svg><span class="lb">對時</span>');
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
    const adjOpen = qs('#lineAdjBar') && !qs('#lineAdjBar').hidden;
    const syncOpen = qs('#syncBox') && !qs('#syncBox').hidden;
    if (adjOpen || syncOpen || document.body.classList.contains('tapping') || document.body.classList.contains('line-adj')) {
      setSyncOpen(true);
    }
  };
  const bodyObs = new MutationObserver(checkAutoExpand);
  bodyObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  for (const id of ['#lineAdjBar', '#syncBox']) {
    const node = qs(id);
    if (node) new MutationObserver(checkAutoExpand).observe(node, { attributes: true, attributeFilter: ['hidden'] });
  }

  // 迷你播放器標題列與還原膠囊
  const left = qs('#left');
  if (left && !qs('#v2MiniHead')) {
    const mh = makeEl('div', '');
    mh.id = 'v2MiniHead';
    const title = makeEl('b', '', '目前播放');
    title.id = 'v2MiniTitle';
    const backBtn = makeEl('button', '', NAV_ICONS.back);
    backBtn.type = 'button';
    backBtn.title = '回到播放室';
    backBtn.setAttribute('aria-label', '回到播放室');
    backBtn.addEventListener('click', () => triggerTab('view'));
    const minBtn = makeEl('button', '', NAV_ICONS.minus);
    minBtn.type = 'button';
    minBtn.title = '縮小迷你播放器';
    minBtn.setAttribute('aria-label', '縮小迷你播放器');
    minBtn.addEventListener('click', () => setMiniCollapsed(true));
    mh.append(title, backBtn, minBtn);
    left.prepend(mh);
  }
  if (!qs('#v2MiniRestore')) {
    const restore = makeEl('button', '', `${NAV_ICONS.view}<span>顯示影片</span>`);
    restore.id = 'v2MiniRestore';
    restore.type = 'button';
    restore.addEventListener('click', () => setMiniCollapsed(false));
    document.body.appendChild(restore);
  }
  const libSel = qs('#library');
  if (libSel) {
    libSel.addEventListener('change', syncMiniTitle);
    new MutationObserver(syncMiniTitle).observe(libSel, { childList: true, subtree: true, attributes: true });
  }
  syncMiniTitle();
}

function buildViewHeader() {
  const view = qs('#view');
  if (!view || qs('#v2ViewHead')) return;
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
    const left = qs('#left');
    const ctl = qs('#controls');
    if (open && left && ctl) ctl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  acts.appendChild(syncShortcut);
  head.appendChild(acts);
  view.prepend(head);
}

function buildSettingsNav() {
  const settings = qs('#settings');
  if (!settings) return;

  // 設定頁左側分類導覽
  if (!qs('#v2SetNav')) {
    const nav = makeEl('nav', '');
    nav.id = 'v2SetNav';
    nav.setAttribute('aria-label', '設定分類');
    nav.appendChild(makeEl('div', 'v2-sn-title', '設定分類'));
    const cards = qsa('#settings > section.card');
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
    if (qs('.askWrap')) return;
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const input = qs('#url');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (!typing && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const input = qs('#url');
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
  qsa('#right .panel, #right .subpanel').forEach((el) => {
    panelObs.observe(el, { attributes: true, attributeFilter: ['class'] });
  });
}
function applyKaraoke() {
  if (!active()) return;
  build();
  syncActiveState();
}
App.on('layoutChange', applyKaraoke);

// 深色樣式表跟著 #darkCss 一起開關
syncDarkMedia();
new MutationObserver(syncDarkMedia).observe(qs('#darkCss'), { attributes: true, attributeFilter: ['media'] });

applyKaraoke();
