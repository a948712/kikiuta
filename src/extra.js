/* global LRC, Furigana, JLPT, $, store, lines, offset, videoId, now, seek, pause, tokenizer, repaintLyrics, setLines,
   showTab, openSaved, mode, player, playerReady, info, currentIdx, toast, el, aiConfig, aiReady, aiCfg, AI_NAME, postAI,
   logSpend, popCtx, closeDict, openDict, vocabAll, dictTotals, stats, statsDirty, flushStats, playStop, showSync, hideSync */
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
const jlptShown = (n) => n && (jlptMode === 'all' || (jlptMode === 'n4' && n <= 4) || (jlptMode === 'n3' && n <= 3));
// 給 app.js 的 paintText 用：回傳每個字的 '等級:第幾個詞'，沒有等級的字是 ''
function jlptChars(text) {
  if ((!jlptOn && !jlptSub) || !tokenizer || !window.JLPT) return null;
  let r = jlptCache.get(text);
  if (r) return r;
  r = new Array(text.length).fill('');
  let pos = 0, k = 0, any = false;
  try {
    for (const t of tokenizer.tokenize(text)) {
      const len = t.surface_form.length, n = jlptOfToken(t);
      if (jlptShown(n)) { for (let i = 0; i < len; i++) r[pos + i] = n + ':' + k; any = true; }
      pos += len; k++;
    }
  } catch { return null; }
  if (!any) r = null;
  if (jlptCache.size > 2000) jlptCache.clear();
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
$('#jlptOn').onchange = (e) => { jlptOn = e.target.checked; store.set('jlptOn', jlptOn); paintJlptSet(); jlptCache.clear(); repaintLyrics(); };
$('#jlptSub').onchange = (e) => { jlptSub = e.target.checked; store.set('jlptSub', jlptSub); paintJlptSet(); jlptCache.clear(); repaintLyrics(); };
$('#jlptMode').onchange = (e) => { jlptMode = e.target.value; store.set('jlpt', jlptMode); jlptCache.clear(); repaintLyrics(); };
paintJlptSet();
if (tokenizer && (jlptOn || jlptSub)) repaintLyrics();

// 字典小視窗加上 JLPT 等級
const _openDict = openDict;
openDict = function (w, ctx, x, y) {   // eslint-disable-line no-global-assign
  _openDict(w, ctx, x, y);
  const n = jlptOfWord(w.basic, w.surface);
  const m = $('#dpMorph');
  if (n) { const b = document.createElement('span'); b.className = 'jlbadge jl' + n; b.textContent = 'JLPT N' + n; m.prepend(b, ' '); }
};

// ============ 1. 單字本匯出到 Anki ============
// 存成 Anki 能直接匯入的文字檔（Tab 分隔）。正面：單字＋歌詞例句；背面：讀音、意思、筆記、出處。
function exportAnki(q) {
  let cards = Object.values(vocabAll()).sort((a, b) => a.added - b.added);
  if (q) cards = cards.filter(c => [c.w, c.r, c.m, c.note, c.line].some(v => v && v.includes(q)));
  if (!cards.length) { alert(q ? '搜尋到的單字是空的。' : '單字本還是空的，先在歌詞上按右鍵查字典、加入單字本。'); return 0; }
  const clean = (s) => esc(String(s || '').replace(/[\t\r\n]+/g, ' ').trim());
  const rows = cards.map(c => {
    let ex = '';
    if (c.line) {
      const k = c.line.indexOf(c.w);
      ex = k >= 0 ? clean(c.line.slice(0, k)) + '<b>' + clean(c.w) + '</b>' + clean(c.line.slice(k + c.w.length)) : clean(c.line);
    }
    const front = `<div style="font-size:1.8em">${clean(c.w)}</div>` + (ex ? `<div style="margin-top:8px;color:#888">${ex}</div>` : '');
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
  setTimeout(() => alert(`已匯出 ${cards.length} 個單字。\n\n匯入方法：打開 Anki →「檔案」→「匯入」→ 選這個 .txt 檔。\n筆記類型選「基本型（Basic）」、牌組會是「日文歌詞單字」（可以改），再按「匯入」。\n同一個單字重複匯入時，Anki 會更新原本那張卡，不會重複。`), 300);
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
function gramCache(key, val) {
  const all = store.get('aiGram', {});
  if (val === undefined) return all[key];
  all[key] = val;
  const keys = Object.keys(all);
  if (keys.length > AI_GRAM_MAX) keys.slice(0, keys.length - AI_GRAM_MAX).forEach(k => delete all[k]);
  store.set('aiGram', all);
}
function placePop(pop, x, y) {
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
}
async function openGrammar(ctx, x, y, force) {
  if (!ctx || !(ctx.line || '').trim()) return;
  if (!$('#dictPop').hidden) closeDict();
  gramCtx = ctx;
  const pop = $('#gramPop'), body = $('#gpBody');
  $('#gpLine').textContent = ctx.line;
  $('#gpModel').textContent = '';
  $('#gpPlay').hidden = ctx.t === null || ctx.t === undefined || ctx.vid !== videoId;
  pop.hidden = false;
  const key = ctx.line.trim();
  const cached = !force && gramCache(key);
  if (cached) { renderGram(cached.g, cached.model + '（之前問過）'); placePop(pop, x, y); return; }
  body.innerHTML = '<p class="muted">讀取 AI 設定…</p>';
  placePop(pop, x, y);
  await aiConfig();
  if (gramCtx !== ctx) return;
  if (!aiReady()) {
    body.innerHTML = '<p class="aiwarn">文法解說要用 AI，請先到「⚙ 設定 → 中文翻譯 → AI 翻譯服務」填入金鑰。</p>';
    return;
  }
  body.innerHTML = `<p class="muted wait">${esc(AI_NAME[aiCfg.provider])} 正在分析這句的文法…（約 5～20 秒）</p>`;
  const i = typeof ctx.i === 'number' ? ctx.i : -1;
  const r = await postAI('/ai/grammar', {
    line: ctx.line, title: ctx.title || info.track || info.title || '',
    prev: i > 0 && lines[i - 1] ? lines[i - 1].text : '', next: i >= 0 && lines[i + 1] ? lines[i + 1].text : '',
  });
  if (gramCtx !== ctx) return;
  if (r.error) { body.innerHTML = `<p class="aiwarn">沒有成功：${esc(r.error)}</p><p class="muted">可以按「↻ 重新解說」再試一次${aiCfg.provider === 'gemini' ? '，或到設定換成 DeepSeek／Claude（Gemini 失敗率較高）' : ''}。</p>`; return; }
  logSpend(r, 'call');
  gramCache(key, { g: r.g, model: r.model });
  renderGram(r.g, r.model);
  placePop(pop, x, y);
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
      `<li><div><b class="gppat">${esc(p.pattern)}</b>${/N[1-5]/.test(p.jlpt) ? ` <span class="jlbadge jl${p.jlpt.match(/N([1-5])/)[1]}">${esc(p.jlpt.match(/N[1-5]/)[0])}</span>` : ''}</div>` +
      `<div>${esc(p.explain)}</div>${p.example ? `<div class="gpex">例：${esc(p.example)}</div>` : ''}</li>`).join('') + '</ol>');
  }
  if (g.note) h.push(`<div class="gph">補充</div><div class="gpnote">${esc(g.note)}</div>`);
  h.push('<p class="muted gpwarn">AI 解說僅供參考，可能有錯。</p>');
  $('#gpBody').innerHTML = h.join('');
}
function closeGram() { $('#gramPop').hidden = true; gramCtx = null; }
$('#gpClose').onclick = closeGram;
$('#gpRetry').onclick = (e) => { e.target.blur(); if (gramCtx) { const r = $('#gramPop').getBoundingClientRect(); openGrammar(gramCtx, r.left + r.width / 2, r.top - 14, true); } };
$('#gpPlay').onclick = (e) => {
  e.target.blur();
  if (!gramCtx || gramCtx.vid !== videoId || gramCtx.t === null) return;
  seek(gramCtx.t); playStop = gramCtx.end || gramCtx.t + 8;   // eslint-disable-line no-global-assign
};
$('#gpCopy').onclick = async (e) => {
  e.target.blur();
  const txt = $('#gpLine').textContent + '\n' + $('#gpBody').innerText;
  try { await navigator.clipboard.writeText(txt); toast('已複製文法解說。'); } catch { toast('複製失敗。'); }
};
$('#dpGram').onclick = (e) => {
  e.target.blur();
  const ctx = popCtx && popCtx.line ? { ...popCtx } : null;
  if (!ctx) { toast('這個單字沒有歌詞例句，請直接在歌詞上按右鍵（點在單字以外的地方，例如時間）。'); return; }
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
    for (const [txt, act, tip] of [['−0.1', -0.1, '這行早 0.1 秒'], ['+0.1', 0.1, '這行晚 0.1 秒'], ['⏱', 'now', '把這行的開始時間設成「現在」（在這行開始唱的瞬間按）']]) {
      const b = document.createElement('button'); b.textContent = txt; b.title = tip;
      b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); b.blur(); adjLine(i, act); };
      box.appendChild(b);
    }
    items[i].insertBefore(box, items[i].firstChild);
  }
}
const _setLines = setLines;
setLines = function (nl) { _setLines(nl); addLineAdj(); };   // eslint-disable-line no-global-assign
addLineAdj();

// 聽寫成績是用「時間|歌詞」記的，時間改了要一起搬過去，成績才不會不見
function moveDictKeys(oldTimes) {
  if (!videoId) return;
  const k = 'dict:' + videoId, m = store.get(k, null);
  if (!m) return;
  let changed = false;
  lines.forEach((l, i) => {
    if (oldTimes[i] === null || l.time === null || oldTimes[i] === l.time) return;
    const a = oldTimes[i].toFixed(2) + '|' + l.text, b = l.time.toFixed(2) + '|' + l.text;
    if (m[a] !== undefined) { m[b] = m[a]; delete m[a]; changed = true; }
  });
  if (changed) store.set(k, m);
}
function applyTimes(times) {
  const old = lines.map(l => l.time);
  times.forEach((t, i) => { if (lines[i]) lines[i].time = t; });
  moveDictKeys(old);
  const items = $('#lyrics').children;
  lines.forEach((l, i) => {
    const t = items[i] && items[i].querySelector('.t');
    if (t && l.time !== null) t.textContent = LRC.fmt(l.time).slice(1, -1);
  });
  $('#lrcText').value = LRC.stringify(lines);
  currentIdx = -2;   // eslint-disable-line no-global-assign
  laMark(true);
}
function adjLine(i, act) {
  const l = lines[i];
  if (!l || l.time === null) return;
  let t = act === 'now' ? now() - offset : l.time + act;
  const after = $('#laAfter').checked;
  if (!after) {   // 只動這一行：不能跑到前一行之前、後一行之後
    const prev = lines.slice(0, i).reverse().find(x => x.time !== null);
    const next = lines.slice(i + 1).find(x => x.time !== null);
    if (prev) t = Math.max(prev.time + 0.05, t);
    if (next) t = Math.min(next.time - 0.05, t);
  } else {
    const prev = lines.slice(0, i).reverse().find(x => x.time !== null);
    if (prev) t = Math.max(prev.time + 0.05, t);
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
$('#laDone').onclick = () => {
  if (laDirty && videoId && store.get('library', {})[videoId] && confirm('要把調好的時間存進歌曲清單嗎？')) $('#saveBtn').click();
  laMark(false); setLineAdj(false);
};
$('#laSave').onclick = (e) => { e.target.blur(); $('#saveBtn').click(); if (videoId && store.get('library', {})[videoId]) { laMark(false); toast('已儲存。'); } };
$('#laUndo').onclick = (e) => { e.target.blur(); const t = laHist.pop(); if (t && t.length === lines.length) applyTimes(t); else toast('沒有可以復原的調整。'); };
let laVid = null;
setInterval(() => { if (laVid !== videoId) { laVid = videoId; laHist.length = 0; laMark(false); if (laOn) setLineAdj(false); } }, 700);

// ============ 5. 歌單與學習進度 ============
// 'playlists' = { lists: { 名稱: [影片ID] }, cur: 名稱或 '*'（全部已儲存的歌曲） }
// 'progress'  = { 影片ID: 'new' | 'learning' | 'done' }（自己標的；沒標就依聽寫紀錄自動判斷）
// 'plMeta'    = { 影片ID: { title, artist } }：從 YouTube Music／YouTube 播放清單匯入、還沒存歌詞的歌的名字
const PROGRESS_NAME = { new: '新歌', learning: '練習中', done: '學過' };
const plData = () => { const d = store.get('playlists', {}); d.lists = d.lists || {}; d.cur = d.cur || '*'; if (d.cur !== '*' && !d.lists[d.cur]) d.cur = '*'; return d; };
function progressOf(id) {
  const p = store.get('progress', {})[id];
  if (p) return p;
  const d = store.get('dict:' + id, null);
  return d && Object.keys(d).length ? 'learning' : 'new';
}
function songScore(id, dt) {
  const r = dt[id];
  const n = r ? r.ok + r.retry + r.shown : 0;
  const total = (stats.songs[id] || {}).lines || 0;
  return { n, total, rate: n ? Math.round(r.ok / n * 100) : null };
}
const libName = (s, id) => (s ? (s.info && s.info.track ? `${s.info.track}${s.info.artist ? ' / ' + s.info.artist : ''}` : s.title) : id);
const metaName = (m) => (m ? `${m.title}${m.artist ? ' / ' + m.artist : ''}` : '');
// 播得了的歌：存過歌詞的，或從播放清單匯入的（播到時會自動找歌詞）
const plCanPlay = (id, lib, meta) => !!(lib[id] || meta[id]);

// 把播放清單（app.js 的 showPlaylist）整個建成一個歌單；同名的歌單就把沒有的歌加到後面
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
  toast(added ? `已把 ${added} 首加入歌單「${name}」。按「▶ 播放歌單」就會一首一首播，還沒有歌詞的會自動找。` : `「${name}」裡已經有這些歌了。`);
}

function renderPlist() {
  flushStats();
  const d = plData(), lib = store.get('library', {}), meta = store.get('plMeta', {});
  const sel = $('#plSel'); sel.innerHTML = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  add('*', `（全部已儲存的歌曲 ${Object.keys(lib).length} 首）`);
  for (const [name, ids] of Object.entries(d.lists)) add(name, `${name}（${ids.length} 首）`);
  sel.value = d.cur;
  const real = d.cur !== '*';
  $('#plRename').disabled = !real; $('#plDel').disabled = !real;
  const ids = real ? d.lists[d.cur] : Object.keys(lib).sort((a, b) => libName(lib[a], a).localeCompare(libName(lib[b], b)));
  const dt = dictTotals();
  const ol = $('#plList'); ol.innerHTML = '';
  const cnt = { new: 0, learning: 0, done: 0 }; let ok = 0, all = 0;
  ids.forEach((id, k) => {
    const s = lib[id], pg = progressOf(id), sc = songScore(id, dt);
    cnt[pg]++;
    const r = dt[id]; if (r) { ok += r.ok; all += r.ok + r.retry + r.shown; }
    const li = document.createElement('li');
    if (id === videoId) li.classList.add('playing');
    const m = !s && meta[id];
    if (!s && !m) li.classList.add('gone');
    const name = document.createElement('a'); name.className = 'plname';
    name.textContent = s ? libName(s, id) : m ? `${metaName(m)}（還沒存歌詞）` : `${id}（已從歌曲清單刪除）`;
    name.title = s ? '播放這首（從這首開始連續播）' : m ? '播放這首（會自動找歌詞；套好後按「儲存」存起來）' : '';
    if (s || m) name.onclick = () => plStart(ids, k);
    const st = document.createElement('select'); st.className = 'pg pg-' + pg; st.title = '學習進度';
    for (const [v, t] of Object.entries(PROGRESS_NAME)) { const o = document.createElement('option'); o.value = v; o.textContent = t; st.appendChild(o); }
    st.value = pg;
    st.onchange = () => { const p = store.get('progress', {}); p[id] = st.value; store.set('progress', p); renderPlist(); };
    const info2 = document.createElement('span'); info2.className = 'plinfo muted';
    const listen = (stats.songs[id] || {}).listen || 0;
    info2.textContent = [
      sc.n ? `聽寫 ${sc.n}${sc.total ? '/' + sc.total : ''} 行・一次對 ${sc.rate}%` : '還沒聽寫',
      listen ? `聽了 ${listen >= 3600 ? (listen / 3600).toFixed(1) + ' 小時' : Math.round(listen / 60) + ' 分'}` : '',
    ].filter(Boolean).join('　');
    const bar = document.createElement('i'); bar.className = 'plbar';
    if (sc.n && sc.total) bar.style.setProperty('--p', Math.min(100, sc.n / sc.total * 100) + '%');
    li.append(name, st);
    if (real) {
      const tools = document.createElement('span'); tools.className = 'pltools';
      for (const [t, f, tip] of [['▲', -1, '往上移'], ['▼', 1, '往下移'], ['✕', 0, '從這個歌單拿掉']]) {
        const b = document.createElement('button'); b.textContent = t; b.title = tip;
        b.onclick = () => plMove(k, f);
        tools.appendChild(b);
      }
      li.appendChild(tools);
    }
    li.append(info2, bar);
    ol.appendChild(li);
  });
  $('#plSum').textContent = ids.length
    ? `共 ${ids.length} 首：學過 ${cnt.done}、練習中 ${cnt.learning}、新歌 ${cnt.new}${all ? `；聽寫一次答對率 ${Math.round(ok / all * 100)}%` : ''}`
    : '';
  $('#plEmpty').textContent = ids.length ? '' : real
    ? '這個歌單還沒有歌。播一首歌，按「＋ 加入目前這首」。'
    : '還沒有儲存的歌曲。播一首歌、套上歌詞後，按最上面的「儲存」，或在這裡按「＋ 加入目前這首」。';
  $('#plAuto').checked = store.get('plAuto', true);
  $('#plShuffle').checked = store.get('plShuffle', false);
  $('#plStop').hidden = !plPlaying;
}
function plSave(d) { store.set('playlists', d); renderPlist(); }
$('#plSel').onchange = (e) => { const d = plData(); d.cur = e.target.value; plSave(d); };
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
  if (d.lists[name] && !(plNameFor === 'rename' && name === d.cur)) { alert('已經有同名的歌單了。'); return; }
  if (plNameFor === 'rename' && d.cur !== '*') {
    const ids = d.lists[d.cur]; delete d.lists[d.cur]; d.lists[name] = ids;
  } else d.lists[name] = d.lists[name] || [];
  d.cur = name;
  $('#plNameBox').hidden = true;
  plSave(d);
};
$('#plDel').onclick = () => {
  const d = plData(); if (d.cur === '*') return;
  if (!confirm(`刪除歌單「${d.cur}」？（只刪歌單，歌曲和學習紀錄都會保留）`)) return;
  delete d.lists[d.cur]; d.cur = '*'; plSave(d);
};
$('#plAdd').onclick = (e) => {
  e.target.blur();
  if (!videoId) { toast('先播一首歌。'); return; }
  if (!lines.length) { toast('這首還沒有歌詞，先套用歌詞再加入。'); return; }
  if (!store.get('library', {})[videoId]) $('#saveBtn').click();     // 先存進歌曲清單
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
function plPlayIdx() {
  const id = plPlaying.order[plPlaying.idx];
  if (store.get('library', {})[id]) openSaved(id);
  else pickVideo(id);      // 匯入、還沒存歌詞的歌：載入後會自動找歌詞
  showTab('plist');
  // 載入後自動開始播（內嵌播放器 cue 之後要再按播放）
  setTimeout(() => { if (mode === 'embed' && playerReady && videoId === id && player.playVideo) player.playVideo(); }, 1200);
  renderPlist();
}
function plStart(ids, from = 0) {
  const lib = store.get('library', {}), meta = store.get('plMeta', {});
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
  plPlayIdx();
}
$('#plPlay').onclick = (e) => {
  e.target.blur();
  const d = plData(), lib = store.get('library', {});
  const ids = d.cur === '*' ? Object.keys(lib).sort((a, b) => libName(lib[a], a).localeCompare(libName(lib[b], b))) : d.lists[d.cur];
  plStart(ids || [], 0);
};
$('#plStop').onclick = () => { plPlaying = null; renderPlist(); };
let plEndAt = 0;
// app.js 在一首播完時呼叫；回傳 true 表示已經換下一首
function onSongEnd() {
  if (!plPlaying || !store.get('plAuto', true)) return false;
  if (performance.now() - plEndAt < 3000) return true;   // 同一次播完只處理一次
  if (plPlaying.order[plPlaying.idx] !== videoId) { plPlaying = null; return false; }   // 中途自己換了別首
  plEndAt = performance.now();
  plPlaying.idx++;
  if (plPlaying.idx >= plPlaying.order.length) { plPlaying = null; toast('🎵 歌單播完了。'); renderPlist(); return false; }
  plPlayIdx();
  return true;
}

// ============ 6. 備份與還原 ============
const BK_APP = 'jp-lyrics-player';   // 舊名，保留讓以前的備份檔還能還原
$('#bkSave').onclick = (e) => {
  e.target.blur();
  flushStats();
  const data = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) data[k] = localStorage.getItem(k); }
  const lib = store.get('library', {}), voc = vocabAll();
  const out = { app: BK_APP, ver: 1, at: new Date().toISOString(), songs: Object.keys(lib).length, words: Object.keys(voc).length, data };
  const d = new Date();
  download(`jp-lyrics-backup-${stamp(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`, JSON.stringify(out), 'application/json');
  store.set('lastBackup', Date.now());
  $('#bkState').textContent = `已備份：${out.songs} 首歌、${out.words} 個單字。`;
};
$('#bkLoad').onclick = (e) => { e.target.blur(); $('#bkFile').click(); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function mergeVal(key, cur, bak) {
  if (!isObj(cur) || !isObj(bak)) return bak;
  if (key === 'stats') {   // 每日紀錄取比較大的數字；每首歌取聽比較久的那份
    const days = { ...(cur.days || {}) };
    for (const [d, v] of Object.entries(bak.days || {})) {
      const m = { ...(days[d] || {}) };
      for (const [f, n] of Object.entries(v || {})) m[f] = Math.max(m[f] || 0, n || 0);
      days[d] = m;
    }
    const songs = { ...(cur.songs || {}) };
    for (const [id, s] of Object.entries(bak.songs || {})) if (!songs[id] || (s.listen || 0) >= (songs[id].listen || 0)) songs[id] = s;
    return { ...cur, ...bak, days, songs };
  }
  if (key === 'playlists') return { ...cur, ...bak, lists: { ...(cur.lists || {}), ...(bak.lists || {}) } };
  return { ...cur, ...bak };
}
$('#bkFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let bk;
  try { bk = JSON.parse(await f.text()); } catch { alert('這個檔案讀不懂，不是這個程式的備份檔。'); return; }
  if (!bk || bk.app !== BK_APP || !isObj(bk.data)) { alert('這不是聴き歌的備份檔。'); return; }
  const when = bk.at ? new Date(bk.at).toLocaleString() : '不明';
  if (!confirm(`要從這個備份還原嗎？\n\n備份時間：${when}\n內容：${bk.songs ?? '?'} 首歌、${bk.words ?? '?'} 個單字\n\n備份檔裡有的歌、單字、紀錄會蓋過目前的；目前有、備份檔沒有的會保留。\n還原後程式畫面會重新整理。`)) return;
  flushStats();
  let n = 0;
  for (const [k, raw] of Object.entries(bk.data)) {
    if (typeof raw !== 'string') continue;
    let bak, cur;
    try { bak = JSON.parse(raw); } catch { continue; }
    try { cur = JSON.parse(localStorage.getItem(k)); } catch { cur = null; }
    try { localStorage.setItem(k, JSON.stringify(cur == null ? bak : mergeVal(k, cur, bak))); n++; } catch { /* 空間不夠 */ }
  }
  stats = store.get('stats', { days: {}, songs: {} });   // eslint-disable-line no-global-assign
  stats.days = stats.days || {}; stats.songs = stats.songs || {};
  statsDirty = false;   // eslint-disable-line no-global-assign
  alert(`已還原 ${n} 項資料，畫面會重新整理。`);
  location.reload();
};
(() => {
  const t = store.get('lastBackup', 0);
  $('#bkState').textContent = t ? `上次備份：${new Date(t).toLocaleDateString()}` : '還沒備份過';
})();
