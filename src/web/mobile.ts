// 手機網頁版的操作介面（只在手機上啟動）。不是把電腦版縮小，而是重新排過：
//  - 上方只留搜尋列和「歌曲清單」
//  - 影片下面一排大按鈕：上一行／播放／下一行／重複這行／中文／全螢幕／更多
//  - 不常用的（時間微調、點行對時、速度、AB 重複、跟唱）收進「更多」的下拉面板
//  - 分頁（歌詞／找歌詞／學習／設定）移到畫面最下面，大拇指點得到
//  - 全螢幕：自己的播放控制列（會自動隱藏）、直拿時字幕在影片下方、橫拿時疊在影片上
// 字幕位置、全螢幕用 App.layoutSubHook、App.fullscreenHook 接手（subtitle.ts、fullscreen.ts 會先問這兩個）。
import * as LRC from '../core/lrc.ts';
import { App } from '../ui/base/bus.ts';
import { $, $$, hit, icoHtml, setIcon, showToast } from '../ui/base/dom.ts';
import { store } from '../ui/base/store.ts';
import { song } from '../ui/song.ts';
import { subPos } from '../ui/lyrics/subtitle.ts';
import { info } from '../ui/player/info.ts';
import { ab } from '../ui/player/repeat.ts';
import { now, pause, player, seek, videoDuration } from '../ui/player/youtube.ts';
import { trans } from '../ui/translate/state.ts';

export function initMobile() {
  if (!document.documentElement.classList.contains('m')) return;
  const body = document.body;
  const el = (tag: string, props: Record<string, any> = {}, kids: (Node | null)[] | Node = []) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e[k] = v; else e.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c) e.append(c);
    return e;
  };
  const ico = (name: string) => { const s = el('span', { class: 'mi' }); s.innerHTML = icoHtml(name); return s; };
  const btn = (id: string, icon: string, label: string, onclick: (e: MouseEvent) => void, title = label) => el('button', { id, class: 'mbtn', type: 'button', title, onclick },
    [ico(icon), el('span', { class: 'ml', text: label })]);
  body.classList.add('m');

  // ---------------- 小工具 ----------------
  const hasTimes = () => Array.isArray(song.lines) && song.lines.length && song.lines[0].time !== null;
  const curIdx = () => (hasTimes() ? LRC.indexAt(song.lines, now() - song.offset) : -1);
  const playing = () => !!player && player.getPlayerState && player.getPlayerState() === 1;
  function togglePlay() {
    if (!player || !player.getPlayerState) return;
    if (playing()) pause(); else player.playVideo();
  }
  function gotoLine(d) {
    if (!song.id) return;
    if (!hasTimes()) { seek(now() + d * 5); return; }   // 沒有時間軸：前後 5 秒
    let i = curIdx();
    // 「上一行」：這行已經唱超過 1.5 秒就回到這行開頭，不然到上一行
    if (d < 0 && i >= 0 && now() - song.offset - song.lines[i].time > 1.5) d = 0;
    i = Math.max(0, Math.min(song.lines.length - 1, (i < 0 ? -1 : i) + d));
    while (i > 0 && song.lines[i].time === null) i--;
    if (song.lines[i] && song.lines[i].time !== null) seek(song.lines[i].time + song.offset - 0.15);
  }
  function toggleRepeat() {
    if (!hasTimes()) { showToast(song.lines && song.lines.length ? '這份歌詞還沒有時間，先用「更多 → AI 對時」加上時間才能重複一行。' : '還沒有歌詞。'); return; }
    if (ab) $('#abOff').click(); else $('#abLine').click();
  }
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---------------- 上方：搜尋列＋歌曲清單 ----------------
  const header = $('header');
  const libBtn = el('button', { id: 'mLibBtn', class: 'micon', type: 'button', title: '歌曲清單', 'aria-label': '歌曲清單' }, ico('list'));
  header.appendChild(libBtn);
  setIcon($('#loadBtn'), 'search'); $('#loadBtn').setAttribute('aria-label', '搜尋');
  $('#loadBtn').title = '搜尋';
  $('#url').placeholder = '搜尋歌名、歌手，或貼 YouTube／YT Music 網址';

  // ---------------- 下拉面板（從畫面下方滑上來） ----------------
  const shade = el('div', { id: 'mShade' });
  body.appendChild(shade);
  function sheet(id, title, kids) {
    const s = el('div', { id, class: 'msheet', hidden: '' }, [
      el('div', { class: 'msh-head' }, [el('b', { text: title }), el('button', { class: 'msh-close', type: 'button', title: '關閉', 'aria-label': '關閉', onclick: closeSheets }, ico('x'))]),
      el('div', { class: 'msh-body' }, kids),
    ]);
    body.appendChild(s);
    return s;
  }
  function openSheet(s) { closeSheets(); s.hidden = false; shade.classList.add('on'); }
  function closeSheets() { $$('.msheet').forEach(s => { s.hidden = true; }); shade.classList.remove('on'); }
  shade.onclick = closeSheets;

  // 歌曲清單：原本上方的下拉選單、儲存、刪除搬進來
  const libSheet = sheet('mLibSheet', '歌曲清單', [
    el('p', { class: 'muted', text: '選一首已儲存的歌就會載入；正在看的這首可以存起來，下次直接打開（歌詞、時間都在）。' }),
    $('#library'),
    el('div', { class: 'row' }, [$('#saveBtn'), $('#deleteBtn')]),
  ]);
  setIcon($('#saveBtn'), 'save', '儲存目前這首');
  setIcon($('#deleteBtn'), 'trash', '從清單刪除');
  libBtn.onclick = () => openSheet(libSheet);
  $('#library').addEventListener('change', () => setTimeout(closeSheets, 50));
  $('#saveBtn').addEventListener('click', () => setTimeout(closeSheets, 300));

  // 更多：原本影片下方的兩排控制
  const ctl1 = $('#controls'), ctl2 = $('#controls2');
  const moreSheet = sheet('mMoreSheet', '更多控制', [
    el('h4', { text: '播放' }), ctl2,
    el('h4', { text: '歌詞時間' }), ctl1,
  ]);
  // 會改變畫面狀態的按鈕：按了就收起面板，才看得到歌詞
  for (const id of ['#tapSync', '#lineAdj', '#abLine', '#abB', '#aiAlignBtn']) { const b = $(id); if (b) b.addEventListener('click', () => setTimeout(closeSheets, 80)); }

  // ---------------- 影片下方：大按鈕列 ----------------
  const bar = el('div', { id: 'mBar' }, [
    btn('mPrev', 'prev', '上一行', () => gotoLine(-1)),
    btn('mPlay', 'play', '播放', togglePlay),
    btn('mNext', 'next', '下一行', () => gotoLine(1)),
    btn('mRep', 'repeat', '重複', toggleRepeat, '重複目前這一行（再按一次取消）'),
    btn('mZh', 'trans', '翻譯', () => $('#transBtn').click(), '中文翻譯開關'),
    btn('mFsBtn', 'expand', '全螢幕', () => toggleFullscreen()),
    btn('mMore', 'more', '更多', () => openSheet(moreSheet), '時間微調、點行對時、速度、AB 重複、跟唱'),
  ]);
  $('#playerNotice').after(bar);

  // subtitle.ts 的 layoutSub 會把字幕插在 #controls 前面；#controls 已搬走，改插在按鈕列前面。
  // 全螢幕時字幕一律放進影片框（直拿時由 CSS 排在影片下方）
  const layoutSub = App.layoutSubHook = function () {
    const fs = body.classList.contains('m-fs');
    const v = fs ? 'overlay' : subPos;
    const nl = $('#nowLine');
    if (v === 'overlay') $('#playerWrap').appendChild(nl);
    else bar.before(nl);
    body.classList.remove('sub-below', 'sub-overlay', 'sub-list');
    body.classList.add('sub-' + v);
  };
  layoutSub();

  // 手指在字幕上不要變成「拖動字幕」（會跟點字查字典打架）；位置在設定裡調
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' && hit(e, '#nowLine')) e.stopPropagation();
  }, true);

  // ---------------- 全螢幕 ----------------
  const wrap = $('#playerWrap');
  const fsUi = el('div', { id: 'mFs' }, [
    el('div', { id: 'mfsTap' }),
    el('div', { class: 'mfs-top' }, [
      el('button', { id: 'mfsExit', class: 'mfsb', type: 'button', title: '離開全螢幕', 'aria-label': '離開全螢幕', onclick: () => toggleFullscreen(false) }, ico('x')),
      el('span', { id: 'mfsTitle' }),
    ]),
    el('div', { class: 'mfs-bottom' }, [
      el('div', { class: 'mfs-seek' }, [
        el('span', { id: 'mfsCur', text: '0:00' }),
        el('input', { id: 'mfsRange', type: 'range', min: '0', max: '100', step: '0.1', value: '0' }),
        el('span', { id: 'mfsDur', text: '0:00' }),
      ]),
      el('div', { class: 'mfs-btns' }, [
        btn('mfsPrev', 'prev', '上一行', () => gotoLine(-1)),
        btn('mfsPlay', 'play', '播放', togglePlay),
        btn('mfsNext', 'next', '下一行', () => gotoLine(1)),
        btn('mfsRep', 'repeat', '重複', toggleRepeat),
        btn('mfsZh', 'trans', '翻譯', () => $('#transBtn').click()),
      ]),
    ]),
  ]);
  wrap.appendChild(fsUi);
  const range = $('#mfsRange');
  let seeking = false;
  range.addEventListener('input', () => { seeking = true; $('#mfsCur').textContent = fmt(+range.value); poke(); });
  range.addEventListener('change', () => { seek(+range.value); seeking = false; poke(); });

  // 控制列：點一下畫面叫出來，4 秒沒動作（而且正在播放）就自動收起。
  // 收起時上面蓋一層透明板子接手指；叫出來後板子拿掉，手指可以直接點到 YouTube（例如「略過廣告」）。
  let hideTimer = null;
  function showUi() { body.classList.add('mfs-ui'); poke(); }
  function hideUi() { body.classList.remove('mfs-ui'); clearTimeout(hideTimer); }
  function poke() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (playing() && !seeking) hideUi(); else poke(); }, 4000);
  }
  $('#mfsTap').addEventListener('click', showUi);
  fsUi.addEventListener('click', (e) => { if (hit(e, '.mfs-top, .mfs-bottom')) poke(); });

  const de = document.documentElement;
  function setFs(on) {
    if (on === body.classList.contains('m-fs')) return;
    body.classList.toggle('m-fs', on);
    wrap.classList.toggle('pseudo-fs', on);
    if (on) {
      $('#mfsTitle').textContent = (info && (info.track ? `${info.track}${info.artist ? ' / ' + info.artist : ''}` : info.title)) || '';
      showUi();
      // Android：真的全螢幕（藏起網址列）＋轉成橫的；iPhone 不支援，就只撐滿畫面
      const req = de.requestFullscreen || de.webkitRequestFullscreen;
      if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
        try {
          const p = req.call(de, { navigationUI: 'hide' });
          if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch {} }).catch(() => {});
        } catch {}
      }
    } else {
      hideUi();
      try { screen.orientation.unlock(); } catch {}
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
    layoutSub();
    setIcon($('#fsBtn'), on ? 'shrink' : 'expand', on ? '離開全螢幕' : '全螢幕');
  }
  // shell/fullscreen.ts 的按鈕、F 鍵都會呼叫 toggleFullscreen
  const toggleFullscreen = App.fullscreenHook = function (on?: boolean) { setFs(typeof on === 'boolean' ? on : !body.classList.contains('m-fs')); };
  // 用系統的返回鍵／手勢離開真的全螢幕時，一起離開
  const onFsChange = () => { if (!document.fullscreenElement && !document.webkitFullscreenElement && body.classList.contains('m-fs') && !iosPseudo()) setFs(false); };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  function iosPseudo() { return !(de.requestFullscreen || de.webkitRequestFullscreen); }
  // 手機轉向時字幕位置重算
  window.addEventListener('orientationchange', () => setTimeout(layoutSub, 300));

  // ---------------- 底部分頁的圖示 ----------------
  for (const [tab, icon] of [['view', 'lyrics'], ['find', 'search'], ['study', 'book'], ['settings', 'gear']]) $(`.tab[data-tab=${tab}]`).prepend(ico(icon));

  // ---------------- 每 250ms 更新按鈕狀態 ----------------
  // 畫面在背景時不更新；值沒變就不動 DOM（省電、不觸發重排）
  const last: Record<string, boolean> = {};
  const setText = (node, v) => { if (node && node.textContent !== v) node.textContent = v; };
  const setOn = (k, ids, v) => { if (last[k] === v) return; last[k] = v; for (const id of ids) { const n = $(id); if (n) n.classList.toggle('on', v); } };
  setInterval(() => {
    if (document.hidden) return;
    const p = playing();
    if (last.p !== p) {
      last.p = p;
      for (const id of ['#mPlay', '#mfsPlay']) {
        const b = $(id); if (!b) continue;
        b.querySelector('.mi').replaceWith(ico(p ? 'pause' : 'play'));
        b.querySelector('.ml').textContent = p ? '暫停' : '播放';
      }
    }
    setOn('rep', ['#mRep', '#mfsRep'], !!ab);
    setOn('zh', ['#mZh', '#mfsZh'], !!trans.on);
    if (body.classList.contains('m-fs')) {
      const d = videoDuration() || 0, t = now();
      const max = String(d || 100);
      if (range.max !== max) range.max = max;
      if (!seeking) { const tv = String(t); if (range.value !== tv) range.value = tv; setText($('#mfsCur'), fmt(t)); }
      setText($('#mfsDur'), fmt(d));
      if (!p && !body.classList.contains('mfs-ui')) body.classList.add('mfs-ui');      // 暫停時控制列一直顯示
    }
  }, 250);

  // ---------------- 打拍對時：手機沒有空白鍵，給大按鈕 ----------------
  const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const tapRow = el('div', { id: 'mTapRow' }, [
    el('button', { class: 'primary mtapbig', type: 'button', onclick: () => key(' ') }, [ico('tap'), el('span', { text: '現在開始唱（打點）' })]),
    el('button', { type: 'button', onclick: () => key('Backspace') }, [ico('undo'), el('span', { text: '取消上一點' })]),
    el('button', { type: 'button', onclick: () => key('ArrowLeft') }, [ico('history'), el('span', { text: '倒退 3 秒' })]),
  ]);
  const syncList = $('#syncList');
  if (syncList) syncList.before(tapRow);
  const syncP = $('#sync .muted');
  if (syncP) syncP.innerHTML = '按「從頭開始對時」，播放影片，在每一行歌詞<b>開始唱</b>的瞬間按「打點」。點錯了按「取消上一點」。做完按「完成並套用」。';

  // ---------------- AI 對時：手機畫面小，長長的說明收成可以點開的 ----------------
  const aaP = $('#aialign > p.muted');
  if (aaP) { const d = el('details', {}, [el('summary', { text: '這是什麼？準不準？' })]); aaP.before(d); d.append(aaP); }

  // ---------------- 說明文字：電腦的說法換成手機的 ----------------
  const WORDS = [['在歌詞上按右鍵', '長按歌詞'], ['按右鍵', '長按'], ['會隨 Windows 的設定（設定 → 個人化 → 色彩）自動切換', '會隨手機的淺色／深色模式自動切換']];
  const tw = document.createTreeWalker($('#right'), NodeFilter.SHOW_TEXT);
  while (tw.nextNode()) {
    const node = tw.currentNode as Text;
    let t = node.data;
    for (const [a, b] of WORDS) t = t.split(a).join(b);
    if (t !== node.data) node.data = t;
  }

  // ---------------- 第一次用的提示 ----------------
  if (!store.get('mHint', false)) {
    setTimeout(() => { showToast('小技巧：長按歌詞可以查字典、看文法；點正在唱的那行的單字也可以。'); }, 2500);
    store.set('mHint', true);
  }
}
