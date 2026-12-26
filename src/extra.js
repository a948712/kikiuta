import {
  now, seek, repaintLyrics, showTab, openSaved, pickVideo, $, store, App,
  player, playerReady, videoId, lines, offset, mode, pageState, tokenizer,
  info, remapDictKeys, dataBroken, LOOK_DEFAULT, libName, libIds, setIcon, paintStamp, fillList,
} from './app.js';
import {
  closeDict, cardMatches, locateWord, flushStats, reloadStats, dictTotals, aiConfig, aiReady,
  logSpend, postAI, popCtx, vocabAll, stats, toast, aiCfg, AI_NAME, modelText, aiCacheGet, aiCachePut,
} from './study.js';
// 跟 app.js／study.js 之間只透過 App 的事件（App.on）和掛鉤（App.xxx = …）溝通，不再覆寫別的檔案的函式或全域變數。
// 進階學習功能（在 study.js 之後載入）：
//  1. 單字本匯出到 Anki   2. 歌詞 JLPT 等級顏色   3. AI 解釋整句文法
//  4. 逐行調整歌詞時間     5. 歌單與學習進度       6. 備份與還原

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stamp = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
function download(name, text, type = 'text/plain;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ============ 2. JLPT 等級顏色 ============
let jlptOn = store.get('jlptOn', false);       // 右邊歌詞串要不要標顏色（預設不標）
let jlptSub = store.get('jlptSub', false);     // 影片字幕（#nowLine，含疊在影片上、全螢幕）要不要也標（預設不標）
let jlptMode = store.get('jlpt', 'all');      // 標哪些：all／n4（不標 N5）／n3（只標 N3～N1）
if (!['all', 'n4', 'n3'].includes(jlptMode)) jlptMode = 'all';
const jlptCache = new Map();
const JL_SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
const JL_SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
const isKana = (s) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
// 一個詞的等級（5 = N5 … 1 = N1，0 = 表裡沒有）
function jlptOfWord(base, surface) {
  if (!window.JLPT) return 0;
  let n = JLPT.W[base] || (surface && JLPT.W[surface]) || 0;
  if (!n && isKana(base)) n = JLPT.K[Furigana.toHira(base)] || 0;
  return n;
}
function jlptOfToken(t) {
  if (JL_SKIP_POS.has(t.pos) || JL_SKIP_DETAIL.has(t.pos_detail_1)) return 0;
  const base = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
  if (base.length < 2 && isKana(base)) return 0;        // 一個假名的詞太容易認錯
  return jlptOfWord(base, t.surface_form);
}
// jlpt.js（約 210KB）不在啟動時載入：有開 JLPT 顏色才馬上載，否則等程式閒下來再載（字典等級徽章、Anki 標籤要用）
let jlptLoading = null;
function ensureJlpt() {
  if (window.JLPT) return Promise.resolve(true);
  if (jlptLoading) return jlptLoading;
  jlptLoading = new Promise((resolve) => {
    const sc = document.createElement('script');
    sc.src = 'jlpt.js';
    sc.onload = () => { jlptCache.clear(); if (jlptOn || jlptSub) repaintLyrics(); resolve(true); };
    sc.onerror = () => { jlptLoading = null; resolve(false); };
    document.head.appendChild(sc);
  });
  return jlptLoading;
}
const jlptShown = (n) => n && (jlptMode === 'all' || (jlptMode === 'n4' && n <= 4) || (jlptMode === 'n3' && n <= 3));
// 給 app.js 的 paintText 用：回傳每個字的 '等級:第幾個詞'，沒有等級的字是 ''
function jlptChars(text) {
  if (!jlptOn && !jlptSub) return null;
  if (!window.JLPT) { ensureJlpt(); return null; }
  if (!tokenizer) return null;
  let r = jlptCache.get(text);
  if (r) return r;
  r = new Array(text.length).fill('');
  let pos = 0, k = 0, any = false;
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks.length) return null;   // 背景斷詞還沒好：先不快取，等斷好重畫時再算
    for (const t of toks) {
      const len = t.surface_form.length, n = jlptOfToken(t);
      if (jlptShown(n)) { for (let i = 0; i < len; i++) r[pos + i] = n + ':' + k; any = true; }
      pos += len; k++;
    }
  } catch { return null; }
  if (!any) r = null;
  App.trimCache(jlptCache, 2000);
  jlptCache.set(text, r);
  return r;
}
function paintJlptSet() {
  $('#jlptOn').checked = jlptOn;
  $('#jlptMode').value = jlptMode;
  $('#jlptSub').checked = jlptSub;
  $('#jlptMode').disabled = !jlptOn && !jlptSub;
  // 顏色是畫在文字上的；哪一邊不要顯示，就用 CSS 把那一邊的線藏起來
  document.body.classList.toggle('jlpt-no-list', !jlptOn);
  document.body.classList.toggle('jlpt-no-sub', !jlptSub);
}
$('#jlptOn').onchange = (e) => { jlptOn = e.target.checked; store.set('jlptOn', jlptOn); paintJlptSet(); jlptCache.clear(); ensureJlpt(); repaintLyrics(); };
$('#jlptSub').onchange = (e) => { jlptSub = e.target.checked; store.set('jlptSub', jlptSub); paintJlptSet(); jlptCache.clear(); ensureJlpt(); repaintLyrics(); };
$('#jlptMode').onchange = (e) => { jlptMode = e.target.value; store.set('jlpt', jlptMode); jlptCache.clear(); repaintLyrics(); };
paintJlptSet();
App.jlptChars = jlptChars;
App.ensureJlpt = ensureJlpt;     // learn.js（熟悉度依 JLPT 自動算已會、歌曲難度）要用
App.jlptOfToken = jlptOfToken;
if (jlptOn || jlptSub) ensureJlpt();
else setTimeout(() => (window.requestIdleCallback || setTimeout)(() => ensureJlpt()), 4000);

// 字典小視窗加上 JLPT 等級（study.js 打開字典時發出 'dictOpen'）
App.on('dictOpen', async (w) => {
  if (!window.JLPT) await ensureJlpt();
  if (!popCtx || popCtx.word !== w) return;
  const n = jlptOfWord(w.basic, w.surface);
  const m = $('#dpMorph');
  if (n && !m.querySelector('.jlbadge')) { const b = document.createElement('span'); b.className = 'jlbadge jl' + n; b.textContent = 'JLPT N' + n; m.prepend(b, ' '); }
});

// ============ 1. 單字本匯出到 Anki ============
// 存成 Anki 能直接匯入的文字檔（Tab 分隔）。正面：單字＋歌詞例句；背面：讀音、意思、筆記、出處。
async function exportAnki(q) {
  await ensureJlpt();   // 等級標籤要用
  let cards = Object.values(vocabAll()).sort((a, b) => a.added - b.added);
  if (q) cards = cards.filter(c => cardMatches(c, q));
  if (!cards.length) { App.ask(q ? '搜尋到的單字是空的。' : '單字本還是空的。在歌詞上按右鍵查字典，就能加入。', ['知道了']); return 0; }
  const clean = (s) => esc(String(s || '').replace(/[\t\r\n]+/g, ' ').trim());
  const rows = cards.map(c => {
    let ex = '';
    if (c.line) {
      const hit = locateWord(c.line, c.w);   // 歌詞裡常是活用形（踊っている），也要能加粗
      ex = hit ? clean(c.line.slice(0, hit.k)) + '<b>' + clean(c.line.slice(hit.k, hit.k + hit.len)) + '</b>' + clean(c.line.slice(hit.k + hit.len)) : clean(c.line);
    }
    // Anki 用第一欄（正面）判斷是不是同一張卡：同形異音的卡（辛い／辛い【つらい】）加一段看不見的讀音，
    // 才不會被當成同一張而互相覆蓋。例句只在第一次加入單字本時記下，之後不會變，重匯不會變成重複卡。
    const hid = c.k && c.k !== c.w ? `<span style="display:none">${clean(c.k.slice(c.w.length))}</span>` : '';
    const front = `<div style="font-size:1.8em">${clean(c.w)}${hid}</div>` + (ex ? `<div style="margin-top:8px;color:#888">${ex}</div>` : '');
    const back = [
      c.r && c.r !== c.w ? `<div style="font-size:1.3em">${clean(c.r)}</div>` : '',
      c.m ? `<div>${clean(c.m)}</div>` : '',
      c.note ? `<div style="color:#c60">${clean(c.note)}</div>` : '',
      c.title ? `<div style="color:#888;font-size:.85em">出自：${clean(c.title)}</div>` : '',
    ].join('');
    const n = jlptOfWord(c.w);
    const tags = ['日文歌詞', n ? 'JLPT_N' + n : ''].filter(Boolean).join(' ');
    return [front, back, tags].join('\t');
  });
  const head = ['#separator:tab', '#html:true', '#tags column:3', '#deck:日文歌詞單字', '#notetype:Basic'];
  download(`anki-jp-lyrics-${stamp()}.txt`, head.join('\n') + '\n' + rows.join('\n') + '\n');
  setTimeout(() => App.ask(`已匯出 ${cards.length} 個單字。\n\n在 Anki 選「檔案 → 匯入」，打開這個 .txt 檔，筆記類型選「基本型（Basic）」。\n重複匯入會更新原本的卡，不會重複。`, ['知道了']), 300);
  store.set('lastAnki', { at: Date.now(), n: cards.length });
  paintAnkiState();
  return cards.length;
}
function paintAnkiState() {
  const n = Object.keys(vocabAll()).length, last = store.get('lastAnki', null);
  $('#setAnkiState').textContent = `單字本 ${n} 個` + (last ? `，上次匯出 ${new Date(last.at).toLocaleDateString()}（${last.n} 個）` : '');
}
$('#vAnki').onclick = (e) => { e.target.blur(); exportAnki($('#vFilter').value.trim()); };
$('#setAnki').onclick = (e) => { e.target.blur(); exportAnki(''); };
$('#setTab').addEventListener('click', paintAnkiState);
paintAnkiState();

// ============ 3. AI 解釋整句文法 ============
let gramCtx = null;
const AI_GRAM_MAX = 300;
// 快取規則跟查字典一樣（study.js 的 aiCacheGet／aiCachePut）：最近用過的留著、自己選的模型不一樣就重新問
function gramCache(key, val) {
  if (val === undefined) return aiCacheGet('aiGram', key, AI_GRAM_MAX);
  aiCachePut('aiGram', key, val, AI_GRAM_MAX);
}
function placePop(pop, x, y) {
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
}
async function openGrammar(ctx, x, y, force) {
  if (!ctx || !(ctx.line || '').trim()) return;
  if (!$('#dictPop').hidden) closeDict();
  if (gramCtx && gramCtx.aiAbort) gramCtx.aiAbort.abort();   // 上一次（或按了重新解說）還在跑的請求停掉
  gramCtx = ctx;
  const pop = $('#gramPop'), body = $('#gpBody');
  $('#gpLine').textContent = ctx.line;
  $('#gpModel').textContent = '';
  $('#gpPlay').hidden = ctx.t === null || ctx.t === undefined || ctx.vid !== videoId;
  pop.hidden = false;
  const key = ctx.line.trim();
  const cached = !force && gramCache(key);
  if (cached) { renderGram(cached.g, modelText(cached.model) + '（之前問過）'); placePop(pop, x, y); return; }
  body.innerHTML = '<p class="muted">讀取 AI 設定…</p>';
  placePop(pop, x, y);
  await aiConfig();
  if (gramCtx !== ctx) return;
  if (!aiReady()) {
    body.innerHTML = '<p class="aiwarn">請先到「設定 → AI 翻譯服務」填金鑰。</p>';
    return;
  }
  body.innerHTML = `<p class="muted wait">${esc(AI_NAME[aiCfg.provider])} 正在分析這句的文法…（約 5～20 秒）</p>`;
  const i = typeof ctx.i === 'number' ? ctx.i : -1;
  ctx.aiAbort = new AbortController();
  const r = await postAI('/ai/grammar', {
    line: ctx.line, title: ctx.title || info.track || info.title || '',
    prev: i > 0 && lines[i - 1] ? lines[i - 1].text : '', next: i >= 0 && lines[i + 1] ? lines[i + 1].text : '',
  }, ctx.aiAbort.signal);
  if (gramCtx !== ctx || r.cancelled) return;
  if (!r.error && !r.g) r.error = 'AI 回傳的內容看不懂';
  if (r.error) { body.innerHTML = `<p class="aiwarn">沒有成功：${esc(r.error)}</p><p class="muted">可以按「重新解說」再試一次。</p>`; return; }
  logSpend(r, 'call');
  gramCache(key, { g: r.g, model: r.model });
  renderGram(r.g, modelText(r.model));
  placePop(pop, x, y);
}
// AI 回的 JLPT 可能是 "N3"、3、"N3～N2" 或沒有：都轉成字串再找
function jlptBadge(v) {
  const m = String(v == null ? '' : v).match(/N?([1-5])/i);
  return m ? ` <span class="jlbadge jl${m[1]}">N${m[1]}</span>` : '';
}
function renderGram(g, model) {
  $('#gpModel').textContent = model || '';
  const h = [];
  if (g.zh) h.push(`<div class="gpzh">${esc(g.zh)}</div>`);
  if (g.parts && g.parts.length) {
    h.push('<div class="gph">拆解</div><div class="gpparts">' + g.parts.map(p =>
      `<span class="gpp"><b>${esc(p.jp)}</b>${p.kana && p.kana !== p.jp ? `<i>${esc(p.kana)}</i>` : ''}<small>${esc(p.role)}</small></span>`).join('') + '</div>');
  }
  if (g.points && g.points.length) {
    h.push('<div class="gph">句型</div><ol class="gppts">' + g.points.map(p =>
      `<li><div><b class="gppat">${esc(p.pattern)}</b>${jlptBadge(p.jlpt)}</div>` +
      `<div>${esc(p.explain)}</div>${p.example ? `<div class="gpex">例：${esc(p.example)}</div>` : ''}</li>`).join('') + '</ol>');
  }
  if (g.note) h.push(`<div class="gph">補充</div><div class="gpnote">${esc(g.note)}</div>`);
  h.push('<p class="muted gpwarn">AI 解說僅供參考，可能有錯。</p>');
  $('#gpBody').innerHTML = h.join('');
}
App.openGrammar = openGrammar;
function closeGram() {
  if (gramCtx && gramCtx.aiAbort) gramCtx.aiAbort.abort();   // 視窗關了：AI 不用再跑（不再計費）
  $('#gramPop').hidden = true; gramCtx = null;
}
$('#gpClose').onclick = closeGram;
$('#gpRetry').onclick = (e) => { e.target.blur(); if (gramCtx) { const r = $('#gramPop').getBoundingClientRect(); openGrammar(gramCtx, r.left + r.width / 2, r.top - 14, true); } };
$('#gpPlay').onclick = (e) => {
  e.target.blur();
  if (!gramCtx || gramCtx.vid !== videoId || gramCtx.t === null) return;
  App.setPlayStop(gramCtx.t, gramCtx.end || gramCtx.t + 8);
};
$('#gpCopy').onclick = async (e) => {
  e.target.blur();
  const txt = $('#gpLine').textContent + '\n' + $('#gpBody').innerText;
  try { await navigator.clipboard.writeText(txt); toast('已複製文法解說。'); } catch { toast('複製失敗。'); }
};
$('#dpGram').onclick = (e) => {
  e.target.blur();
  const ctx = popCtx && popCtx.line ? { ...popCtx } : null;
  if (!ctx) { toast('這個單字沒有例句。請在歌詞的單字以外處按右鍵。'); return; }
  const r = $('#dictPop').getBoundingClientRect();
  openGrammar(ctx, r.left + r.width / 2, r.top);
};
document.addEventListener('click', (e) => {
  if (!$('#gramPop').hidden && !e.target.closest('#gramPop') && !e.target.closest('#dpGram')) closeGram();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#gramPop').hidden) { closeGram(); e.stopPropagation(); }
}, true);

// ============ 4. 逐行調整歌詞時間 ============
// 跟「點行對時」（整首一起移）不同，這裡只改某一行（或這行以後）的時間。
let laOn = false;
const laHist = [];
function addLineAdj() {
  const items = $('#lyrics').children;
  for (let i = 0; i < items.length && i < lines.length; i++) {
    if (lines[i].time === null || items[i].querySelector('.ladj')) continue;
    const box = document.createElement('span'); box.className = 'ladj';
    for (const [txt, act, tip] of [['−0.1', -0.1, '這行早 0.1 秒'], ['+0.1', 0.1, '這行晚 0.1 秒'], ['', 'now', '這行開始唱時按']]) {
      const b = document.createElement('button'); if (txt) b.textContent = txt; else setIcon(b, 'timer');
      b.title = tip; b.setAttribute('aria-label', tip);
      b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); b.blur(); adjLine(i, act); };
      box.appendChild(b);
    }
    items[i].insertBefore(box, items[i].firstChild);
  }
}
// app.js 每次換歌詞（setLines）後發出；換過的歌詞（套用 AI 對時、選別筆）不能用之前的時間復原
App.on('linesChange', () => { laHist.length = 0; addLineAdj(); });
addLineAdj();

function applyTimes(times) {
  const old = lines.map(l => ({ time: l.time, text: l.text }));
  times.forEach((t, i) => { if (lines[i]) lines[i].time = t; });
  remapDictKeys(old, lines);   // 聽寫成績是用「時間|歌詞」記的，時間改了要一起搬過去，成績才不會不見
  const items = $('#lyrics').children;
  lines.forEach((l, i) => {
    const t = items[i] && items[i].querySelector('.t');
    if (t && l.time !== null) paintStamp(t, l.time);
  });
  $('#lrcText').value = LRC.stringify(lines);
  App.refreshCurrent();
  laMark(true);
  App.markDirty();
}
function adjLine(i, act) {
  const l = lines[i];
  if (!l || l.time === null) return;
  let t = act === 'now' ? now() - offset : l.time + act;
  const after = $('#laAfter').checked;
  if (!after) {   // 只動這一行：不能跑到前一行之前、後一行之後
    const prev = lines.slice(0, i).reverse().find(x => x.time !== null);
    const next = lines.slice(i + 1).find(x => x.time !== null);
    // 本來就跟前後行靠得很近（或同時）：最多留在原本的位置，不要往反方向跑
    if (prev) t = Math.max(Math.min(prev.time + 0.05, l.time), t);
    if (next) t = Math.min(Math.max(next.time - 0.05, l.time), t);
  } else {
    const prev = lines.slice(0, i).reverse().find(x => x.time !== null);
    if (prev) t = Math.max(Math.min(prev.time + 0.05, l.time), t);
  }
  t = Math.max(0, Math.round(t * 100) / 100);
  const d = t - l.time;
  if (Math.abs(d) < 0.005) return;
  laHist.push(lines.map(x => x.time));
  if (laHist.length > 100) laHist.shift();
  applyTimes(lines.map((x, k) => (x.time === null ? null : k === i || (after && k > i) ? Math.max(0, Math.round((x.time + d) * 100) / 100) : x.time)));
  const items = $('#lyrics').children;
  if (items[i]) { items[i].classList.remove('ladj-flash'); void items[i].offsetWidth; items[i].classList.add('ladj-flash'); }
  if (act === 'now') toast(`這行改到 ${LRC.fmt(t).slice(1, -1)}${after ? '，後面各行一起移動' : ''}`);
}
let laDirty = false;
function laMark(d) {
  laDirty = d;
  $('#laSave').textContent = d ? '儲存（有未儲存的修改）' : '儲存';
}
function setLineAdj(on) {
  laOn = on;
  document.body.classList.toggle('line-adj', on);
  $('#lineAdj').classList.toggle('on', on);
  $('#lineAdjBar').hidden = !on;
  if (on) {
    if (!lines.length || lines[0].time === null) { setLineAdj(false); toast('先載入有時間軸的歌詞。'); return; }
    addLineAdj();
    if (!$('#view').classList.contains('active')) showTab('view');
  }
}
$('#lineAdj').onclick = (e) => { e.target.blur(); setLineAdj(!laOn); };
$('#laDone').onclick = async () => {
  if (laDirty && videoId && store.peek('library', {})[videoId] && (await App.ask('要把調好的時間存進歌曲清單嗎？', ['儲存', '先不要'])) === 0) $('#saveBtn').click();
  laMark(false); setLineAdj(false);
};
$('#laSave').onclick = (e) => { e.target.blur(); $('#saveBtn').click(); if (videoId && store.peek('library', {})[videoId] && !laDirty) toast('已儲存。'); };
$('#laUndo').onclick = (e) => { e.target.blur(); const t = laHist.pop(); if (t && t.length === lines.length) applyTimes(t); else toast('沒有可以復原的調整。'); };
App.on('videoChange', () => { laHist.length = 0; laMark(false); if (laOn) setLineAdj(false); });
// 從最上面的「儲存」存檔也算存了，離開時不要再問
App.on('save', (id) => { if (id === videoId) laMark(false); });

// ============ 5. 歌單與學習進度 ============
// 'playlists' = { lists: { 名稱: [影片ID] }, cur: 名稱或 '*'（全部已儲存的歌曲） }
// 'progress'  = { 影片ID: 'new' | 'learning' | 'done' }（自己標的；沒標就依聽寫紀錄自動判斷）
// 'plMeta'    = { 影片ID: { title, artist } }：從 YouTube Music／YouTube 播放清單匯入、還沒存歌詞的歌的名字
const PROGRESS_NAME = { new: '新歌', learning: '練習中', done: '學過' };
let plIds = [];   // 清單上現在的歌，照順序
const plData = () => { const d = store.get('playlists', {}); d.lists = d.lists || {}; d.cur = d.cur || '*'; if (d.cur !== '*' && !d.lists[d.cur]) d.cur = '*'; return d; };
function progressOf(id) {
  const p = store.peek('progress', {})[id];
  if (p) return p;
  const d = store.peek('dict:' + id, null);
  return d && Object.keys(d).length ? 'learning' : 'new';
}
App.progressName = (id) => PROGRESS_NAME[progressOf(id)];
// 刪掉歌曲時選「全部刪除」才一起清掉它的學習進度標記（只刪歌曲的話保留，加回來還在）
App.on('deleteSong', ({ id, all }) => {
  if (!all) return;
  const p = store.get('progress', {});
  if (p[id]) { delete p[id]; store.set('progress', p); }
  const best = store.get('dictBest', {}), ks = Object.keys(best).filter(k => k.startsWith(id + '|'));   // 聽寫最高分也是聽寫成績
  if (ks.length) { for (const k of ks) delete best[k]; store.set('dictBest', best); }
});
App.on('tabChange', (n) => { if (n === 'plist') renderPlist(); });
function songScore(id, dt) {
  const r = dt[id];
  const n = r ? r.ok + r.retry + r.shown : 0;
  const total = (stats.songs[id] || {}).lines || 0;
  return { n: total ? Math.min(n, total) : n, total, rate: n ? Math.round(r.ok / n * 100) : null };
}
const metaName = (m) => (m ? `${m.title}${m.artist ? ' / ' + m.artist : ''}` : '');
// 播得了的歌：存過歌詞的，或從播放清單匯入的（播到時會自動找歌詞）
const plCanPlay = (id, lib, meta) => !!(lib[id] || meta[id]);

// 把播放清單（app.js 的 showPlaylist）整個建成一個歌單；同名的歌單就把沒有的歌加到後面
App.plImport = (title, items) => plImport(title, items);
function plImport(title, items) {
  items = (items || []).filter(v => v && /^[\w-]{11}$/.test(v.id));
  if (!items.length) { toast('這個播放清單沒有歌。'); return; }
  const d = plData();
  const name = String(title || '').trim().slice(0, 30) || 'YouTube Music 歌單';
  const list = d.lists[name] = d.lists[name] || [];
  const meta = store.get('plMeta', {});
  let added = 0;
  for (const v of items) {
    if (!meta[v.id]) meta[v.id] = { title: v.title || v.id, artist: v.artist || v.channel || '' };
    if (!list.includes(v.id)) { list.push(v.id); added++; }
  }
  store.set('plMeta', meta);
  d.cur = name;
  plSave(d);
  showTab('plist');
  toast(added ? `已把 ${added} 首加入歌單「${name}」。播放時會自動找歌詞。` : `「${name}」裡已經有這些歌了。`);
}

// 版面「劇院」的封面：影片縮圖（其他版面不顯示，圖片也不會下載）
function songCover(id, onclick) {
  const box = document.createElement('div'); box.className = 'plcover'; box.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  img.onerror = () => img.remove();
  box.append(img); box.onclick = onclick || null;
  return box;
}

App.renderPlist = () => renderPlist();
function renderPlist() {
  flushStats();
  const d = plData(), lib = store.peek('library', {}), meta = store.get('plMeta', {});
  const sel = $('#plSel'); sel.innerHTML = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  add('*', `（全部已儲存的歌曲 ${Object.keys(lib).length} 首）`);
  for (const [name, ids] of Object.entries(d.lists)) add(name, `${name}（${ids.length} 首）`);
  sel.value = d.cur;
  const real = d.cur !== '*';
  $('#plRename').disabled = !real; $('#plDel').disabled = !real;
  const ids = plIds = real ? d.lists[d.cur] : libIds(lib);
  const dt = dictTotals();
  const ol = $('#plList');
  const cnt = { new: 0, learning: 0, done: 0 }; let ok = 0, all = 0;
  fillList(ol, ids.map((id) => {
    const s = lib[id], pg = progressOf(id), sc = songScore(id, dt);
    cnt[pg]++;
    const r = dt[id]; if (r) { ok += r.ok; all += r.ok + r.retry + r.shown; }
    const m = !s && meta[id], listen = (stats.songs[id] || {}).listen || 0;
    const name = s ? libName(s, id) : m ? `${metaName(m)}（還沒存歌詞）` : `${id}（已從歌曲清單刪除）`;
    const text = [
      sc.n ? `聽寫 ${sc.n}${sc.total ? '/' + sc.total : ''} 行・一次對 ${sc.rate}%` : '還沒聽寫',
      listen ? `聽了 ${listen >= 3600 ? (listen / 3600).toFixed(1) + ' 小時' : Math.round(listen / 60) + ' 分'}` : '',
      typeof App.songLevelText === 'function' ? App.songLevelText(id) : '',
    ].filter(Boolean).join('　');
    const p = sc.n && sc.total ? Math.min(100, sc.n / sc.total * 100) + '%' : '', kind = s ? 1 : m ? 2 : 0;
    return { key: id, sig: [real, pg, kind, name, text, p].join('\0'), make: () => plRow({ id, pg, kind, name, text, p, real }),
      update: (li) => li.classList.toggle('playing', id === videoId) };
  }));
  $('#plSum').textContent = ids.length
    ? `共 ${ids.length} 首：學過 ${cnt.done}、練習中 ${cnt.learning}、新歌 ${cnt.new}${all ? `；聽寫一次答對率 ${Math.round(ok / all * 100)}%` : ''}`
    : '';
  $('#plEmpty').textContent = ids.length ? '' : real
    ? '這個歌單還沒有歌。播一首歌，按「加入目前這首」。'
    : '還沒有儲存的歌。播一首有歌詞的歌，按「儲存」或「加入目前這首」。';
  $('#plAuto').checked = store.get('plAuto', true);
  $('#plShuffle').checked = store.get('plShuffle', false);
  $('#plStop').hidden = !plPlaying;
}
// 歌單的一列。kind：1 存過歌詞、2 匯入還沒存、0 已經刪除
function plRow({ id, pg, kind, name: title, text, p, real }) {
  const li = document.createElement('li'); li.dataset.pg = pg;
  const at = () => [...li.parentNode.children].indexOf(li);   // 現在是第幾首（移動、刪除別首之後會變）
  if (!kind) li.classList.add('gone');
  const name = document.createElement('a'); name.className = 'plname';
  name.textContent = title;
  name.title = kind === 1 ? '播放這首（從這首開始連續播）' : kind ? '播放這首（會自動找歌詞）' : '';
  if (kind) name.onclick = () => plStart(plIds, at());
  const st = document.createElement('select'); st.className = 'pg pg-' + pg; st.title = '學習進度';
  for (const [v, t] of Object.entries(PROGRESS_NAME)) { const o = document.createElement('option'); o.value = v; o.textContent = t; st.appendChild(o); }
  st.value = pg;
  st.onchange = () => { const m = store.get('progress', {}); m[id] = st.value; store.set('progress', m); renderPlist(); };
  const info2 = document.createElement('span'); info2.className = 'plinfo muted'; info2.textContent = text;
  const bar = document.createElement('i'); bar.className = 'plbar';
  if (p) bar.style.setProperty('--p', p);
  li.append(songCover(id, name.onclick), name, st);
  if (real) {
    const tools = document.createElement('span'); tools.className = 'pltools';
    for (const [t, f, tip] of [['up', -1, '往上移'], ['down', 1, '往下移'], ['x', 0, '從這個歌單拿掉']]) {
      const b = document.createElement('button'); setIcon(b, t); b.title = tip;
      if (!f) b.className = 'danger'; b.setAttribute('aria-label', tip);
      b.onclick = () => plMove(at(), f);
      tools.appendChild(b);
    }
    li.appendChild(tools);
  }
  li.append(info2, bar);
  return li;
}
function plSave(d) { store.set('playlists', d); renderPlist(); }
$('#plSel').onchange = (e) => {
  if (plNameFor === 'rename') $('#plNameBox').hidden = true;   // 改名改到一半換歌單：不要改到別的歌單
  const d = plData(); d.cur = e.target.value; plSave(d);
};
let plNameFor = null;   // 'new' 或 'rename'
function plAsk(kind) {
  plNameFor = kind;
  $('#plNameBox').hidden = false;
  $('#plName').value = kind === 'rename' ? plData().cur : '';
  $('#plName').focus(); $('#plName').select();
}
$('#plNew').onclick = () => plAsk('new');
$('#plRename').onclick = () => plAsk('rename');
$('#plNameCancel').onclick = () => { $('#plNameBox').hidden = true; };
$('#plName').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('#plNameOk').click(); if (e.key === 'Escape') $('#plNameCancel').click(); };
$('#plNameOk').onclick = () => {
  const name = $('#plName').value.trim().slice(0, 30);
  if (!name || name === '*') return;
  const d = plData();
  if (d.lists[name] && !(plNameFor === 'rename' && name === d.cur)) { App.ask('已經有同名的歌單了。', ['知道了']); return; }
  if (plNameFor === 'rename' && d.cur !== '*') {
    const ids = d.lists[d.cur]; delete d.lists[d.cur]; d.lists[name] = ids;
  } else d.lists[name] = d.lists[name] || [];
  d.cur = name;
  $('#plNameBox').hidden = true;
  plSave(d);
};
$('#plDel').onclick = async () => {
  const d = plData(); if (d.cur === '*') return;
  if ((await App.ask(`刪除歌單「${d.cur}」？（歌曲和學習紀錄會保留）`, ['刪除', '取消'])) !== 0) return;
  delete d.lists[d.cur]; d.cur = '*'; plSave(d);
};
$('#plAdd').onclick = (e) => {
  e.target.blur();
  if (!videoId) { toast('先播一首歌。'); return; }
  if (!App.hasLyrics()) { toast('這首還沒有歌詞，先套用歌詞再加入。'); return; }
  if (!store.peek('library', {})[videoId]) $('#saveBtn').click();     // 先存進歌曲清單（有歌詞，會馬上存）
  const d = plData();
  if (d.cur === '*') {
    if (!Object.keys(d.lists).length) d.lists['我的歌單'] = [];
    d.cur = Object.keys(d.lists)[0];
  }
  const list = d.lists[d.cur];
  if (list.includes(videoId)) { toast(`已經在「${d.cur}」裡了。`); renderPlist(); return; }
  list.push(videoId);
  toast(`已加入「${d.cur}」。`);
  plSave(d);
};
function plMove(k, f) {
  const d = plData(); const list = d.lists[d.cur]; if (!list) return;
  if (f === 0) list.splice(k, 1);
  else { const j = k + f; if (j < 0 || j >= list.length) return; [list[k], list[j]] = [list[j], list[k]]; }
  plSave(d);
}
$('#plAuto').onchange = (e) => store.set('plAuto', e.target.checked);
$('#plShuffle').onchange = (e) => store.set('plShuffle', e.target.checked);

// 連續播放
let plPlaying = null;   // { order:[影片ID], idx }
let plAsking = false;   // 換歌前正在問要不要存檔：這時候還沒換到下一首，不能當成「使用者自己換了別首」
async function plPlayIdx() {
  plAsking = true;
  try { await App.saveIfDirty(); } finally { plAsking = false; }
  if (!plPlaying) return;   // 等存檔對話框時已經停止連續播放
  const id = plPlaying.order[plPlaying.idx];
  const tab = App.currentTab;
  if (store.peek('library', {})[id]) openSaved(id);   // openSaved 會切到歌詞頁
  else await pickVideo(id);      // 匯入、還沒存歌詞的歌：載入後會自動找歌詞
  if (tab && tab !== 'view') showTab(tab);   // 留在原本看的分頁（在歌詞頁就不要被切走）
  playWhenReady(id);
  renderPlist();
}
// 載入後自動開始播：內嵌播放器等它回報「已載入」（狀態 5）才按播放，不用固定等幾秒；
// 網頁模式等影片長度出來（代表影片載好了），還是暫停就從頭播
let plWait = null;
function playWhenReady(id) {
  if (plWait) plWait.cancel();
  let done = false;
  const t0 = performance.now();
  const onState = (st) => tryPlay(st);
  const finish = () => { done = true; plWait = null; App.off('playerState', onState); };
  const timer = setTimeout(finish, 30000);   // 30 秒還沒好就放棄（網路太慢或影片不能播）
  const tryPlay = (st) => {
    if (done || videoId !== id) return finish();
    if (mode === 'embed') {
      if (!playerReady || !player.getPlayerState) return;
      // 剛換影片時播放器回報的還是上一部的狀態：先等播放器事件，1.5 秒都沒事件才改用輪詢
      if (st === undefined && performance.now() - t0 < 1500) return;
      const cur = st ?? player.getPlayerState();
      if (cur === 1) { clearTimeout(timer); return finish(); }
      if (cur === 5) player.playVideo();   // 已載入（cued）才按；使用者自己按暫停（2）不要硬播
    } else if (mode === 'page') {
      if (!(pageState && isFinite(pageState.d) && pageState.d > 0)) return;
      clearTimeout(timer); finish();
      if (pageState.paused) seek(0);
    }
  };
  App.on('playerState', onState);
  // 網頁模式沒有播放器事件：每 0.5 秒檢查一次，最多 30 秒
  const poll = setInterval(() => { if (done) return clearInterval(poll); tryPlay(); }, 500);
  plWait = { cancel: () => { clearTimeout(timer); clearInterval(poll); finish(); } };
  tryPlay();
}
function plStart(ids, from = 0) {
  const lib = store.peek('library', {}), meta = store.get('plMeta', {});
  let order = ids.filter(id => plCanPlay(id, lib, meta));
  if (!order.length) { toast('這個歌單沒有可以播的歌。'); return; }
  let idx = Math.max(0, order.indexOf(ids[from]));
  if ($('#plShuffle').checked) {
    const first = order[idx];
    const rest = order.filter(x => x !== first);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    order = [first, ...rest]; idx = 0;
  }
  plPlaying = { order, idx };
  if (App.looping()) toast('單首重播開著，關掉「重複」的「整首」才會播下一首。');
  plPlayIdx();
}
$('#plPlay').onclick = (e) => {
  e.target.blur();
  const d = plData(), lib = store.peek('library', {});
  const ids = d.cur === '*' ? libIds(lib) : d.lists[d.cur];
  plStart(ids || [], 0);
};
$('#plStop').onclick = () => { plPlaying = null; if (plWait) plWait.cancel(); renderPlist(); };
let plEndAt = 0;
// app.js 在一首播完時呼叫（App.onSongEnd）；回傳 true 表示已經換下一首
App.onSongEnd = onSongEnd;
// app.js 在影片不能播（已刪除、不公開、不能嵌入…）時呼叫：正在播歌單就跳下一首；回傳 true 表示有處理
let plSkipped = 0;   // 連續跳過幾首
App.onSongError = (id, why) => {
  if (!plPlaying || plAsking || !store.get('plAuto', true) || plPlaying.order[plPlaying.idx] !== id) return false;
  const song = store.peek('library', {})[id], meta = store.get('plMeta', {})[id];
  const name = (song && libName(song, id)) || (meta && meta.title) || info.title || id;
  plSkipped++;
  if (plPlaying.idx + 1 >= plPlaying.order.length) {
    plPlaying = null; if (plWait) plWait.cancel();
    toast(`「${name}」不能播放（${why}），後面沒有歌了，歌單播完了。`);
    renderPlist();
    return true;
  }
  plPlaying.idx++;
  toast(`「${name}」不能播放（${why}），自動跳到下一首${plSkipped > 1 ? `（已連續跳過 ${plSkipped} 首）` : ''}。`);
  plPlayIdx();
  return true;
};
App.on('playerState', (st) => { if (st === 1) plSkipped = 0; });
function onSongEnd() {
  if (!plPlaying || !store.get('plAuto', true)) return false;
  if (plAsking) return true;
  if (performance.now() - plEndAt < 3000) return true;   // 同一次播完只處理一次
  if (plPlaying.order[plPlaying.idx] !== videoId) { plPlaying = null; return false; }   // 中途自己換了別首
  plEndAt = performance.now();
  plPlaying.idx++;
  if (plPlaying.idx >= plPlaying.order.length) { plPlaying = null; toast('歌單播完了。'); renderPlist(); return false; }
  plPlayIdx();
  return true;
}

// ============ 6. 備份與還原 ============
const BK_APP = 'jp-lyrics-player';   // 舊名，保留讓以前的備份檔還能還原
$('#bkSave').onclick = (e) => {
  e.target.blur();
  flushStats();
  const data = {};
  // 只匯出還原時認得的資料（網頁版的 AI 金鑰 webAiCfg 等設定不會寫進備份檔）
  for (const k of store.keys()) { if (!bkAllowed(k)) continue; const v = store.raw(k); if (v != null) data[k] = v; }
  const lib = store.peek('library', {}), voc = vocabAll();
  const out = { app: BK_APP, ver: 1, at: new Date().toISOString(), songs: Object.keys(lib).length, words: Object.keys(voc).length, data };
  const d = new Date();
  download(`jp-lyrics-backup-${stamp(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`, JSON.stringify(out), 'application/json');
  store.set('lastBackup', Date.now());
  $('#bkState').textContent = `已備份：${out.songs} 首歌、${out.words} 個單字。`;
};
$('#bkLoad').onclick = (e) => {
  e.target.blur();
  // 唯讀（有資料檔讀不到）時什麼都寫不進去，不要讓人以為會在背景重試
  if (dataBroken) { App.ask('讀不到學習資料，現在不能從檔案還原。請重開程式，或用「從自動備份還原」。', ['知道了']); return; }
  $('#bkFile').click();
};
// 哪些資料可以還原、格式檢查、合併規則：在 backupmerge.js（純函式，有單元測試）
const { isObj, bkAllowed, restoreValue } = BackupMerge;
$('#bkFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let bk;
  try { bk = JSON.parse(await f.text()); } catch { App.ask('這個檔案讀不懂，不是這個程式的備份檔。', ['知道了']); return; }
  if (!bk || bk.app !== BK_APP || !isObj(bk.data)) { App.ask('這不是聴き歌的備份檔。', ['知道了']); return; }
  const when = bk.at ? new Date(bk.at).toLocaleString() : '不明';
  if ((await App.ask(`要從這個備份還原嗎？\n\n備份時間：${when}\n內容：${bk.songs ?? '?'} 首歌、${bk.words ?? '?'} 個單字\n\n會和目前的資料合併，兩邊都有的保留較新的。備份之後刪掉的歌和單字會再出現。`, ['還原', '取消'])) !== 0) return;
  await App.saveIfDirty();   // 重新整理時來不及寫大的歌曲清單：改過的歌詞／時間先存
  flushStats();
  let n = 0, same = 0, skipped = 0, failed = 0;
  let bad = 0;
  const defaults = { look: LOOK_DEFAULT, subPos: 'below' };
  const now = Date.now();
  for (const [k, raw] of Object.entries(bk.data)) {
    if (typeof raw !== 'string' || !bkAllowed(k)) { skipped++; continue; }
    // 一項出錯（格式被改壞）只略過那一項，不要讓整個還原停在一半
    try {
      const r = restoreValue(k, store.get(k, null), JSON.parse(raw), now, defaults[k]), was = store.raw(k);
      bad += r.bad;
      if (r.value === undefined) { skipped++; continue; }
      if (!store.set(k, r.value)) failed++; else if (store.raw(k) === was) same++; else n++;
    } catch (err) { console.warn('[restore]', k, err); skipped++; }
  }
  reloadStats();   // 記憶體裡的學習紀錄換成合併後的，之後再存檔才不會把舊的寫回去
  // 先確定寫進檔案再重新整理畫面；沒寫成功就不要重新整理（不然看到的是舊資料，卻以為還原好了）
  if (!(await store.flush())) {
    await App.ask('有些資料還沒寫進檔案（可能是硬碟被鎖住或空間不足）。\n程式會繼續重試，請先不要關閉，過一會兒再還原一次確認。', ['知道了']);
    return;
  }
  await App.ask(`已還原 ${n} 項資料${same ? `，其他 ${same} 項沒有比較新的，保留目前的` : ''}${skipped ? `，略過 ${skipped} 項不認得或格式不對的資料` : ''}${bad ? `（另有 ${bad} 筆內容格式不對，沒有還原）` : ''}${failed ? `；有 ${failed} 項沒有還原（儲存失敗）` : ''}，畫面會重新整理。`, ['好']);
  location.reload();
};
// 從自動備份還原（主程式每天第一次開啟時把學習資料複製一份，保留 7 天）
$('#bkAuto').onclick = async (e) => {
  e.target.blur();
  let list = [];
  try { list = (await (await fetch('/data/backups', { headers: { 'X-App': 'lyrics-player' } })).json()).list || []; } catch {}
  if (!list.length) { App.ask('還沒有自動備份。程式每天會自動備份一次，保留最近 7 天。', ['知道了']); return; }
  const label = (b) => {
    const m = b.name.match(/^(\d{4}-\d{2}-\d{2})(-before-restore-(\d+))?$/);
    return m[2] ? `${new Date(+m[3]).toLocaleString()}（還原前的資料）` : m[1];
  };
  const shown = list.slice(0, 10);   // 最多就是 7 天＋3 份還原前的資料，全部列出來
  const pick = await App.ask('要還原到哪一天的資料？\n\n所有學習資料會整個換成那天的內容。' +
    '目前的資料會先另存，之後可以選「還原前的資料」改回來。', [...shown.map(label), '取消']);
  if (pick < 0 || pick >= shown.length) return;
  await App.saveIfDirty();   // 改過還沒存的也要進「還原前的資料」
  flushStats();
  await store.flush();
  await store.pause();   // 還原時不要把畫面上舊的資料送去寫檔（會蓋掉剛還原的）
  let r = null;
  try {
    r = await (await fetch('/data/restore', {
      method: 'POST', headers: { 'X-App': 'lyrics-player', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: shown[pick].name }),
    })).json();
  } catch (err) { r = { error: err.message }; }
  if (!r || r.error || !r.ok) {
    const partial = r && Array.isArray(r.failed) && r.failed.length;
    if (!partial) { store.resume(); App.ask('還原失敗：' + ((r && r.error) || '沒有回應'), ['知道了']); return; }
    // 只有部分寫進檔案：主程式裡的資料已經換了，畫面上的是舊的，不能再寫回去
    store.freeze();
    await App.ask(`還原時有 ${r.failed.length} 項沒寫進檔案（可能是硬碟被鎖住）。畫面會重新整理，之後請再還原一次，或選「還原前的資料」改回來。`, ['好']);
    location.reload();
    return;
  }
  store.freeze();   // 重新整理前不要再把畫面上舊的資料（例如學習紀錄）寫回去（等對話框時也不行）
  await App.ask(`已還原到 ${label(shown[pick])} 的資料，畫面會重新整理。`, ['好']);
  location.reload();
};
(() => {
  const t = store.get('lastBackup', 0);
  $('#bkState').textContent = t ? `上次備份：${new Date(t).toLocaleDateString()}` : '還沒備份過';
})();

// ---------- 設定頁最下面的版本號（主程式回報 package.json 的版本；網頁版由 web/build.js 填入） ----------
fetch('/version', { headers: { 'X-App': 'lyrics-player' } }).then(r => (r.ok ? r.json() : null)).then(v => {
  if (!v || !v.version) return;
  $('#appVer').textContent = `Kikiuta 聴き歌　版本 ${v.version}`;
  $('#appVer').hidden = false;
}).catch(() => {});
