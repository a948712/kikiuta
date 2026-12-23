/* Kikiuta 擴充功能的「完整面板」（側邊欄）：歌詞串、找歌詞／自己貼歌詞、對時、AI 文法、查字典、單字本、設定。
 * 平常不用開：找歌詞、振假名由背景程式做（engine.js），影片上的「聴」按鈕就能調大部分設定。
 * 影片頁上的 content.js 回報播放時間；這裡改過的歌詞（對時、貼上）重新做成字幕存到 storage 'ov:<影片ID>'。 */
/* global LRC, kuromoji, KikiutaDict, KikiutaEngine */
(() => {
  'use strict';
  const B = typeof browser !== 'undefined' ? browser : chrome;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async (k, d) => { const r = await B.storage.local.get(k); return r[k] === undefined ? d : r[k]; };
  const set = (k, v) => B.storage.local.set({ [k]: v });
  const api = async (type, extra) => {
    const r = await B.runtime.sendMessage({ type, ...extra });
    if (!r) throw new Error('背景程式沒有回應');
    if (!r.ok) throw new Error(r.error);
    return r.res;
  };

  // ---------- 設定 ----------
  const DEF = KikiutaEngine.DEF_CFG;
  let aiOn = false;                 // 有沒有填好 AI 金鑰（background.js 存在 storage 'aiOn'）
  let cfg = { ...DEF };

  // ---------- 狀態 ----------
  let tabId = null, port = null;
  let video = null;                 // { id, title, author, duration, site, url }
  let song = null;                  // 存起來的：{ lrc, track, artist, src, offset, zh:{日文:中文} }
  let lines = [];                   // [{ time, text, h }]
  let cur = -2, nowT = 0, tapMode = false;
  let tokenizer = null;

  // ---------- 振假名斷詞（kuromoji，第一次約 1～2 秒） ----------
  const tkReady = new Promise((res) => {
    kuromoji.builder({ dicPath: 'lib/kuromoji/dict/' }).build((err, tk) => {
      if (err) { console.warn('kuromoji', err); res(null); return; }
      tokenizer = tk; res(tk);
    });
  });
  // 一行 → HTML（每個詞一個 <span class="w">、漢字加 <ruby>、JLPT 等級 class；要不要上色由 CSS 決定）
  const htmlCache = new Map();
  function lineHtml(text) {
    if (!tokenizer || !text) return esc(text);
    let out = htmlCache.get(text);
    if (out === undefined) { out = KikiutaEngine.lineHtml(tokenizer, text); htmlCache.set(text, out); }
    return out;
  }

  // ---------- 和影片頁連線 ----------
  const YT_RE = /^https:\/\/(www\.|m\.|music\.)?youtube\.com\//;
  const PIN = +new URLSearchParams(location.search).get('tab') || 0;   // 測試用：panel.html?tab=分頁ID 固定連某個分頁
  async function pickTab() {
    let tab;
    try { [tab] = PIN ? [await B.tabs.get(PIN)] : await B.tabs.query({ active: true, currentWindow: true }); } catch { tab = null; }
    if (!tab || !tab.url || !YT_RE.test(tab.url)) {
      if (port) { try { port.disconnect(); } catch {} port = null; }
      tabId = tab ? tab.id : null;
      if (!video) showIdle();
      return;
    }
    if (tab.id === tabId && port) return;
    tabId = tab.id;
    connect(false);
  }
  function connect(injected) {
    if (port) { try { port.disconnect(); } catch {} }
    const id = tabId;
    let p;
    try { p = B.tabs.connect(id, { name: 'kikiuta' }); } catch { p = null; }
    if (!p) return;
    port = p;
    let alive = false;
    p.onMessage.addListener((m) => { alive = true; onTabMsg(m); });
    p.onDisconnect.addListener(() => {
      void (B.runtime.lastError);
      if (port === p) port = null;
      if (!alive && !injected && id === tabId) inject(id);   // 擴充功能裝好之前就開著的分頁：補注入
    });
  }
  async function inject(id) {
    try {
      await B.scripting.executeScript({ target: { tabId: id }, files: ['dictview.js', 'engine.js', 'content.js'] });
      connect(true);
    } catch (err) { $('#msg').textContent = '無法連到這個分頁，重新整理 YouTube 頁面試試。'; }
  }
  const send = (m) => { if (port) try { port.postMessage(m); } catch {} };
  B.tabs.onActivated.addListener(pickTab);
  B.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete' || info.url) pickTab(); });
  if (B.windows && B.windows.onFocusChanged) B.windows.onFocusChanged.addListener(pickTab);

  function onTabMsg(m) {
    if (m.type === 'video') onVideo(m);
    else if (m.type === 'time') {
      if (!video || m.id !== video.id) return;
      nowT = m.t;
      highlight();
    }
  }
  function showIdle() {
    $('#sTitle').textContent = 'Kikiuta 聴き歌';
    $('#sSub').textContent = '打開 YouTube 或 YouTube Music 的影片，歌詞就會出現在這裡';
  }

  // ---------- 換影片 ----------
  let mySaved = 0;                  // 自己存的版本（storage 有變動時分辨是不是別人改的）
  async function onVideo(m) {
    if (!m.id) { video = null; showIdle(); return; }
    const same = video && video.id === m.id;
    video = m;
    if (same) { if (!song) $('#sTitle').textContent = m.title || m.id; return; }
    cur = -2; lines = []; song = null; results = []; renderList();
    $('#sTitle').textContent = m.title || m.id;
    $('#sSub').textContent = m.author || '';
    $('#fList').replaceChildren(); $('#fStatus').textContent = ''; $('#findTab').textContent = '找歌詞';
    $('#fTrack').value = ''; $('#fArtist').value = '';
    $('#msg').textContent = '';
    const saved = await get('song:' + m.id, null);
    if (!video || video.id !== m.id) return;
    if (saved && Array.isArray(saved.lines)) await loadSong(saved);
    else $('#msg').textContent = cfg.autoFind ? '🔍 正在找歌詞…（找到會自動出現）' : '這首還沒有歌詞，到「找歌詞」搜尋。';
    await showLastFound(!song);
  }
  // 找歌詞由影片頁（content.js）請背景程式做，結果存在 storage：這裡只要跟著顯示
  // 背景程式上次找到的結果（同一部影片才顯示）
  async function showLastFound(tell) {
    const lf = await get('lastFound', null);
    if (!video || !lf || lf.id !== video.id || !Array.isArray(lf.results)) return;
    if (tell && !song && lf.pick < 0) $('#msg').textContent = lf.results.length ? `找到 ${lf.results.length} 份可能的歌詞，到「找歌詞」選一個。` : '沒有自動找到歌詞，到「找歌詞」換個關鍵字，或自己貼上。';
    results = lf.results.map(KikiutaEngine.brief);
    if (lf.want) showWant(lf.want);
    renderResults(lf.applied ?? -1);
    $('#findTab').textContent = results.length ? `找歌詞 (${results.length})` : '找歌詞';
    if (!$('#fStatus').textContent) $('#fStatus').textContent = results.length ? `找到 ${results.length} 筆，點一筆套用。綠色「同步」代表有時間軸。` : '';
  }

  // ---------- 找歌詞（背景程式搜尋，這裡只顯示） ----------
  let results = [];
  let guessArtist = null;   // 歌手欄現在的值是程式從標題猜的（使用者沒改過）：搜尋時先只用歌名
  const showWant = (w) => { $('#fTrack').value = w.track || ''; $('#fArtist').value = w.artist || ''; guessArtist = w.artistGuess ? w.artist : null; };
  async function runFind(args) {
    if (!video) return;
    const id = video.id;
    $('#fStatus').textContent = cfg.aiSong && aiOn && !args ? '🤖 AI 正在從影片標題認出歌名、歌手，再搜尋…' : '搜尋中（YouTube Music、LRCLIB）…';
    $('#fList').replaceChildren();
    let r;
    try { r = await api('eng:find', { video, args }); }
    catch (err) { $('#fStatus').textContent = '搜尋失敗：' + err.message; return; }
    if (!video || video.id !== id) return;
    results = r.results;
    showWant(r.want);
    renderResults(-1);
    const ytmN = results.filter(x => x.ytm).length;
    $('#fStatus').textContent = (r.note ? r.note + ' ' : '') + (r.error ? `LRCLIB 連不上（${r.error}）` : results.length
      ? `找到 ${results.length} 筆${ytmN ? `（${ytmN} 筆來自 YouTube Music）` : ''}，點一筆套用。綠色「同步」代表有時間軸。` : '沒找到。試試只填歌名、改用日文原名，或在下面自己貼歌詞。');
    $('#findTab').textContent = results.length ? `找歌詞 (${results.length})` : '找歌詞';
  }
  const mmss = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function renderResults(applied) {
    const ol = $('#fList');
    ol.replaceChildren(...results.map((r, k) => {
      const li = document.createElement('li');
      if (r.i === applied) li.className = 'applied';
      const diff = r.diff === null || r.diff === undefined ? '' : r.diff === 0 ? '（時長相同）' : `（差 ${r.diff} 秒）`;
      li.innerHTML = `<b>${esc(r.track || '?')}</b> <span class="meta">${esc(r.artist)}${r.album ? ' · ' + esc(r.album) : ''} · ${mmss(r.duration)}${diff}</span>
        <span class="tags">${r.ytm ? '<span class="tag ytm">YT Music</span>' : ''}${r.synced ? '<span class="tag sync">同步</span>' : '<span class="tag">純文字</span>'}${r.ja ? '' : '<span class="tag">非日文?</span>'}</span>
        <div class="prev">${esc(r.prev)}</div>`;
      li.onclick = () => apply(k);
      return li;
    }));
  }
  async function apply(k) {
    const r = results[k]; if (!r || !video) return;
    const id = video.id;
    try { await api('eng:apply', { id, index: r.i }); }
    catch (err) { $('#fStatus').textContent = '套用失敗：' + err.message; return; }
    if (!video || video.id !== id) return;
    renderResults(r.i);
    const saved = await get('song:' + id, null);
    if (saved) await loadSong(saved);
    $('#msg').textContent = `已套用：${song.track}${song.artist ? ' / ' + song.artist : ''}（${song.src}）` + (r.synced ? '' : '。這份沒有時間：按「⏱ 對時」後，在每一行開始唱時點那一行。');
    tab('lyrics');
  }
  $('#fGo').onclick = () => {
    if (!video) return;
    const track = $('#fTrack').value.trim(), artist = $('#fArtist').value.trim();
    runFind(track ? { track, artist, artistGuess: !!artist && artist === guessArtist } : null);
  };
  $('#fTrack').onkeydown = $('#fArtist').onkeydown = (e) => { if (e.key === 'Enter') $('#fGo').click(); };
  $('#pasteGo').onclick = async () => {
    const text = $('#paste').value.trim();
    if (!text || !video) return;
    song = KikiutaEngine.prepare({ lrc: text, track: video.title, artist: video.author, src: '自己貼上', offset: 0, zh: null });
    await loadSong(song, true);
    $('#paste').value = '';
    $('#msg').textContent = LRC.parse(text).some(l => l.time !== null) ? '已套用貼上的歌詞。' : '已套用（沒有時間）：按「⏱ 對時」後，在每一行開始唱時點那一行。';
    tab('lyrics');
  };

  // ---------- 套用歌詞 ----------
  // own＝這裡改的（貼上、對時）：要存起來、重新做影片字幕；別人（背景程式、影片上的按鈕）改的只要重畫
  async function loadSong(s, own) {
    song = s;
    lines = song.lines.map(l => ({ time: l.time, text: l.text }));
    $('#sTitle').textContent = song.track || (video && video.title) || '';
    $('#sSub').textContent = [song.artist, song.src, song.zhSrc ? '翻譯：' + song.zhSrc : ''].filter(Boolean).join(' · ');
    renderList();
    if (own) await saveSong();
    await tkReady;
    for (const l of lines) l.h = lineHtml(l.text);
    renderList();
    if (own) await writeOv();
    if (own && (cfg.listZh || cfg.ovZh)) ensureZh();
  }
  async function saveSong() {
    if (!video || !song) return;
    song.lines = lines.map(l => ({ time: l.time, text: l.text }));
    mySaved = Date.now();
    await set('song:' + video.id, { ...song, title: song.title || video.title, saved: mySaved });
  }
  async function writeOv() {
    if (!video || !song) return;
    await tkReady;
    await set('ov:' + video.id, KikiutaEngine.buildOv({ ...song, lines }, tokenizer, htmlCache));
  }

  // ---------- 歌詞串 ----------
  function renderList() {
    const ol = $('#list'); ol.innerHTML = '';
    ol.classList.toggle('nofuri', !cfg.listFuri);
    ol.classList.toggle('jloff', !cfg.jlptList);
    ol.classList.toggle('m-n4', cfg.jlptMode === 'n4');
    ol.classList.toggle('m-n3', cfg.jlptMode === 'n3');
    const zh = (song && song.zh) || {};
    lines.forEach((l, i) => {
      const li = document.createElement('li');
      li.dataset.i = i;
      if (!l.text.trim()) li.className = 'gap';
      li.innerHTML = `<span class="t">${l.time === null ? '' : LRC.fmt(Math.max(0, l.time + (song.offset || 0))).slice(1, 6)}</span><span class="txt">${l.h || esc(l.text) || '♪'}</span>` +
        (cfg.listZh && zh[l.text.trim()] ? `<span class="zh" lang="zh-Hant">${esc(zh[l.text.trim()])}</span>` : '') +
        (aiOn && l.text.trim() ? '<button class="gbtn" title="AI 文法解說">文</button>' : '');
      ol.appendChild(li);
    });
    $('#zhBtn').classList.toggle('on', cfg.listZh);
    $('#furiBtn').classList.toggle('on', cfg.listFuri);
    $('#ovBtn').classList.toggle('on', cfg.overlay);
    $('#aiZhBtn').hidden = !aiOn;
    $('#offVal').textContent = ((song && song.offset) || 0).toFixed(1);
    if (!lines.length && video && !$('#msg').textContent) $('#msg').textContent = '這首還沒有歌詞。';
    cur = -2; highlight();
  }
  function idxAt(t) {
    const off = (song && song.offset) || 0;
    let ans = -1;
    for (let i = 0; i < lines.length; i++) { if (lines[i].time !== null && lines[i].time + off <= t + 0.05) ans = i; }
    return ans;
  }
  function highlight() {
    if (!song) return;
    const i = idxAt(nowT);
    if (i === cur) return;
    const ol = $('#list');
    const old = ol.querySelector('li.now'); if (old) old.classList.remove('now');
    cur = i;
    const li = ol.children[i];
    if (li) {
      li.classList.add('now');
      if (!document.body.matches(':hover') || !ol.matches(':hover')) li.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  $('#list').addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    const li = e.target.closest('li');
    if (!li) return;
    const l = lines[+li.dataset.i];
    if (e.target.closest('.gbtn')) { openGrammar(+li.dataset.i); return; }
    if (tapMode && l && l.time === null) {      // 沒有時間的歌詞：一行一行打拍，這一行「現在」開始唱
      l.time = Math.max(0, Math.round((nowT - (song.offset || 0)) * 100) / 100);
      const next = lines.findIndex((x, k) => k > +li.dataset.i && x.time === null);
      $('#msg').textContent = next >= 0 ? `已設定第 ${+li.dataset.i + 1} 行，繼續在下一行開始唱時點它。` : '每一行都有時間了！可以再用 ±0.1 微調。';
      if (next < 0) { tapMode = false; $('#tapSync').classList.remove('on'); }
      afterOffset();
      return;
    }
    if (tapMode && l && l.time !== null) {      // 對時：這一行「現在」開始唱
      song.offset = Math.round((nowT - l.time) * 100) / 100;
      tapMode = false; $('#tapSync').classList.remove('on');
      $('#msg').textContent = `已對時：整首歌詞移動 ${song.offset.toFixed(2)} 秒。`;
      afterOffset();
      return;
    }
    if (w) { openDict({ basic: w.dataset.b, surface: w.dataset.s, reading: w.dataset.r, pos: w.dataset.p }, l); return; }
    if (l && l.time !== null) send({ cmd: 'seek', t: Math.max(0, l.time + (song.offset || 0) - 0.15), play: true });
  });
  function afterOffset() {
    renderList(); saveSong(); writeOv();
  }
  document.querySelectorAll('[data-off]').forEach(b => {
    b.onclick = () => { if (!song) return; song.offset = Math.round(((song.offset || 0) + +b.dataset.off) * 10) / 10; afterOffset(); };
  });
  $('#tapSync').onclick = () => {
    if (!song) return;
    tapMode = !tapMode;
    $('#tapSync').classList.toggle('on', tapMode);
    const plain = lines.some(l => l.time === null);
    $('#msg').textContent = !tapMode ? '' : plain ? '播放影片，在每一行開始唱的瞬間依序點那一行（打拍對時）。' : '播放影片，在某一行開始唱的瞬間點那一行。';
  };
  $('#rate').onchange = () => send({ cmd: 'rate', r: +$('#rate').value });
  const flip = (k) => set('cfg', { ...cfg, [k]: !cfg[k] });   // 不直接改 cfg：storage.onChanged 要比較新舊值
  $('#zhBtn').onclick = () => flip('listZh');
  $('#furiBtn').onclick = () => flip('listFuri');
  $('#ovBtn').onclick = () => flip('overlay');

  // ---------- 中文翻譯（背景程式做：歌詞附帶的優先 → AI（有金鑰）→ Google 翻譯；結果存回歌曲，這裡跟著重畫） ----------
  let zhBusy = false;
  async function ensureZh(forceAi) {
    if (!song || !video || zhBusy) return;
    const zh = song.zh || {};
    if (!forceAi && !lines.some(l => l.text.trim() && !(l.text.trim() in zh))) return;
    zhBusy = true;
    const id = video.id;
    $('#msg').textContent = aiOn && (cfg.zhAi || forceAi) ? '🤖 AI 正在讀整首歌詞翻譯（約 10～60 秒）…' : '翻譯中…';
    try {
      const r = await api('eng:zh', { id, forceAi: !!forceAi });
      if (video && video.id === id) $('#msg').textContent = (r && r.note) || '';
    } catch (err) { if (video && video.id === id) $('#msg').textContent = '翻譯失敗：' + err.message; }
    finally { zhBusy = false; }
  }
  $('#aiZhBtn').onclick = async () => {
    if (!song) return;
    if (!cfg.listZh) await set('cfg', { ...cfg, listZh: true });
    ensureZh(true);
  };

  // ---------- AI 文法解說 ----------
  let gramReq = null;
  async function openGrammar(i) {
    const l = lines[i]; if (!l || !l.text.trim()) return;
    dictWord = null;
    const me = { grammar: l.text };
    gramReq = me;
    $('#dWord').textContent = '📖 文法解說';
    $('#dRead').textContent = '';
    $('#dMorph').textContent = l.text;
    $('#dAdd').hidden = true;
    KikiutaDict.renderAi($('#dAi'), null);
    $('#dict').hidden = false;
    const key = l.text.trim();
    const cached = await KikiutaDict.cacheGet(B, 'aiGrammar', key);
    if (gramReq !== me) return;
    if (cached) { KikiutaDict.renderGrammar($('#dBody'), { ...cached, cached: true }); return; }
    KikiutaDict.renderGrammar($('#dBody'), { wait: true });
    const near = (d) => { for (let k = i + d; k >= 0 && k < lines.length; k += d) if (lines[k].text.trim()) return lines[k].text; return ''; };
    let st;
    try {
      const r = await api('api:ai', { path: '/ai/grammar', body: { line: l.text, prev: near(-1), next: near(1), title: song ? song.track : '' } });
      if (r && r.error) throw new Error(r.error);
      st = { g: r.g, model: r.model };
      await KikiutaDict.cacheSet(B, 'aiGrammar', key, st, 300);
    } catch (err) { st = { error: err.message }; }
    if (gramReq === me) KikiutaDict.renderGrammar($('#dBody'), st);
  }

  // ---------- 字典 ----------
  let dictWord = null;
  async function openDict(w, l) {
    dictWord = { ...w, line: l ? l.text : '', t: l && l.time !== null ? l.time + ((song && song.offset) || 0) : 0 };
    const me = dictWord;
    $('#dWord').textContent = w.basic;
    $('#dRead').textContent = w.reading && w.basic === w.surface ? w.reading : '';
    $('#dMorph').textContent = w.surface !== w.basic ? `歌詞裡是「${w.surface}」` : '';
    KikiutaDict.render($('#dBody'), null);
    $('#dict').hidden = false;
    $('#dAdd').hidden = false;
    gramReq = null;
    KikiutaDict.renderAi($('#dAi'), null);
    setAddBtn();
    let res;
    try { res = await api('api:lookup', { word: w, zh: cfg.dictZh }); } catch (err) { res = { error: err.message }; }
    if (dictWord !== me) return;
    me.res = res;
    KikiutaDict.render($('#dBody'), res);
    if (cfg.dictAi && aiOn && !res.error) aiCheck(me, w, l);
  }
  // AI 依照這句歌詞校驗字典（同桌面版 aiCheckDict）
  async function aiCheck(me, w, l) {
    const i = l ? lines.indexOf(l) : -1;
    const line = l ? l.text : '';
    const key = w.surface + '|' + line;
    const box = $('#dAi');
    const cached = await KikiutaDict.cacheGet(B, 'aiDict', key);
    if (dictWord !== me) return;
    if (cached) { me.res.ai = cached.ai; KikiutaDict.renderAi(box, { ...cached, cached: true }, w); return; }
    KikiutaDict.renderAi(box, { wait: true }, w);
    const near = (d) => { if (i < 0) return ''; for (let k = i + d; k >= 0 && k < lines.length; k += d) if (lines[k].text.trim()) return lines[k].text; return ''; };
    let st;
    try {
      const r = await api('api:ai', { path: '/ai/dict', body: KikiutaDict.aiDictBody(w, me.res, line, near(-1), near(1)) });
      if (r && r.error) throw new Error(r.error);
      st = { ai: r.ai, model: r.model };
      await KikiutaDict.cacheSet(B, 'aiDict', key, st);
    } catch (err) { st = { error: err.message }; }
    if (dictWord !== me) return;
    if (st.ai) me.res.ai = st.ai;
    KikiutaDict.renderAi(box, st, w);
  }

  async function setAddBtn() {
    const v = await get('vocab', {});
    const on = !!(dictWord && v[dictWord.basic]);
    $('#dAdd').classList.toggle('on', on);
    $('#dAdd').textContent = on ? '✓ 已加入' : '＋單字本';
  }
  $('#dClose').onclick = () => { $('#dict').hidden = true; dictWord = null; gramReq = null; };
  $('#dAdd').onclick = async () => {
    if (!dictWord) return;
    const v = await get('vocab', {});
    const w = dictWord;
    if (v[w.basic]) delete v[w.basic];
    else v[w.basic] = { word: w.basic, reading: w.reading || '', meaning: KikiutaDict.summary(w.res), line: w.line, vid: video ? video.id : '',
      title: song ? song.track : (video ? video.title : ''), t: w.t || 0, added: Date.now() };
    await set('vocab', v);
    setAddBtn();
  };

  // ---------- 單字本 ----------
  async function renderVocab() {
    const v = await get('vocab', {});
    const q = $('#vSearch').value.trim();
    const items = Object.values(v).sort((a, b) => b.added - a.added)
      .filter(x => !q || [x.word, x.reading, x.meaning, x.line, x.title].join(' ').includes(q));
    $('#vocabTab').textContent = `單字本 (${Object.keys(v).length})`;
    $('#vInfo').textContent = Object.keys(v).length ? '' : '在歌詞或影片字幕上點單字，按「＋單字本」加入。';
    const ol = $('#vList'); ol.innerHTML = '';
    for (const x of items) {
      const li = document.createElement('li');
      li.innerHTML = `<div><b>${esc(x.word)}</b> <span class="rd">${esc(x.reading && x.reading !== x.word ? x.reading : '')}</span> <span class="mean">${esc(x.meaning)}</span></div>
        <div class="src">${esc(x.line)}${x.title ? ` <span class="muted">— ${esc(x.title)}</span>` : ''}</div>
        <div class="acts">${x.vid ? '<button class="go">▶ 聽這句</button>' : ''}<button class="look">查字典</button><button class="del">刪除</button></div>`;
      li.querySelector('.del').onclick = async () => { const all = await get('vocab', {}); delete all[x.word]; await set('vocab', all); };
      li.querySelector('.look').onclick = () => openDict({ basic: x.word, surface: x.word, reading: x.reading }, null);
      const go = li.querySelector('.go');
      if (go) go.onclick = async () => {
        if (video && video.id === x.vid) send({ cmd: 'seek', t: Math.max(0, x.t - 0.2), play: true });
        else B.tabs.update(tabId || undefined, { url: `https://www.youtube.com/watch?v=${x.vid}&t=${Math.floor(x.t)}s` });
      };
      ol.appendChild(li);
    }
  }
  $('#vSearch').oninput = renderVocab;
  // Anki：CSV（UTF-8 BOM），欄位：單字、讀音、意思、例句、出處
  $('#vExport').onclick = async () => {
    const v = Object.values(await get('vocab', {})).sort((a, b) => a.added - b.added);
    const q = (s) => '"' + String(s || '').replace(/"/g, '""') + '"';
    const csv = v.map(x => [x.word, x.reading, x.meaning, x.line, x.title].map(q).join(',')).join('\r\n');
    download('﻿' + csv, 'kikiuta-vocab.csv', 'text/csv');
  };
  function download(text, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- 備份 ----------
  $('#bkExport').onclick = async () => {
    const all = await B.storage.local.get(null);
    download(JSON.stringify({ app: 'kikiuta-extension', v: 1, data: all }), `kikiuta-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
  };
  $('#bkImport').onclick = () => $('#bkFile').click();
  $('#bkFile').onchange = async () => {
    const f = $('#bkFile').files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j || j.app !== 'kikiuta-extension' || typeof j.data !== 'object') throw new Error('不是 Kikiuta 擴充功能的備份檔');
      // 合併、不是整份蓋掉：備份之後新加的單字、調過的時間都要留著。格式不對的項目直接跳過。
      const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
      const bak = j.data, cur = await B.storage.local.get(null);
      const data = {};
      let skipped = 0, words = 0, songs = 0;
      if (bak.cfg !== undefined) {
        if (isObj(bak.cfg)) data.cfg = { ...(isObj(cur.cfg) ? cur.cfg : {}), ...bak.cfg };
        else skipped++;
      }
      if (bak.vocab !== undefined) {
        if (isObj(bak.vocab)) {
          const v = isObj(cur.vocab) ? { ...cur.vocab } : {};
          for (const [w, c] of Object.entries(bak.vocab)) {
            if (!isObj(c) || typeof c.word !== 'string' || !c.word) { skipped++; continue; }
            const old = v[w];
            // 同一個字兩邊都有：留加入時間比較新的
            if (!isObj(old) || (Number(c.added) || 0) > (Number(old.added) || 0)) { v[w] = c; words++; }
          }
          data.vocab = v;
        } else skipped++;
      }
      for (const [k, val] of Object.entries(bak)) {
        const m = k.match(/^(song|ov):([\w-]{11})$/);
        if (!m) continue;
        if (!isObj(val)) { skipped++; continue; }
        const id = m[2], bSong = bak['song:' + id], cSong = cur['song:' + id];
        // 歌詞和它的時間（ov）一起決定：目前沒有這首、或備份裡的比較新才用備份的
        const newer = !isObj(cSong) || (isObj(bSong) && (Number(bSong.saved) || 0) > (Number(cSong.saved) || 0));
        if (m[1] === 'song' ? newer : (newer || !isObj(cur[k]))) { data[k] = val; if (m[1] === 'song') songs++; }
      }
      await B.storage.local.set(data);
      alertMsg(`已還原：單字 ${words} 個、歌曲 ${songs} 首${data.cfg ? '、設定' : ''}${skipped ? `（${skipped} 筆格式不對，已跳過）` : ''}。目前已有、而且比較新的資料都保留。`);
    } catch (err) { alertMsg('還原失敗：' + err.message); }
    $('#bkFile').value = '';
  };
  const alertMsg = (s) => { tab('lyrics'); $('#msg').textContent = s; };

  // ---------- AI 設定（金鑰由背景程式存在這個瀏覽器，這裡只看得到末四碼） ----------
  const AI_NAME = { gemini: 'Gemini', deepseek: 'DeepSeek', claude: 'Claude' };
  async function aiUi(body = {}) {
    let pub;
    try { pub = await api('api:ai', { path: '/ai/config', body }); }
    catch (err) { $('#aiState').textContent = '讀取 AI 設定失敗：' + err.message; return; }
    const p = pub.provider, info = pub[p] || {};
    $('#aiProv').value = p;
    $('#aiKey').value = '';
    $('#aiKey').placeholder = info.has ? `已儲存 ${info.hint}（要換就貼上新的）` : `貼上 ${AI_NAME[p]} API 金鑰`;
    $('#aiDel').hidden = !info.has;
    const sel = $('#aiModel'); sel.innerHTML = '';
    for (const m of ['auto', ...((pub.models || {})[p] || [])]) {
      const o = document.createElement('option'); o.value = m;
      const pr = pub.prices && pub.prices[m];
      o.textContent = m === 'auto' ? '自動（推薦，忙碌時自動換）' : m + (pr ? `（$${pr.in}／$${pr.out} 每百萬 tokens${pr.free ? '，有免費額度' : ''}）` : '');
      sel.appendChild(o);
    }
    sel.value = info.model || 'auto';
    if (!sel.value) sel.value = 'auto';
    $('#aiState').textContent = info.has ? `✓ 已設定 ${AI_NAME[p]}，AI 功能已開啟。` : `還沒填 ${AI_NAME[p]} 金鑰，AI 功能關閉中（其他功能照常可用）。`;
    $('#aiState').classList.toggle('ok', !!info.has);
  }
  $('#aiProv').onchange = () => aiUi({ provider: $('#aiProv').value });
  $('#aiModel').onchange = () => aiUi({ [$('#aiProv').value + 'Model']: $('#aiModel').value });
  $('#aiSave').onclick = () => { const k = $('#aiKey').value.trim(); if (k) aiUi({ provider: $('#aiProv').value, [$('#aiProv').value + 'Key']: k }); };
  $('#aiKey').onkeydown = (e) => { if (e.key === 'Enter') $('#aiSave').click(); };
  $('#aiDel').onclick = () => aiUi({ [$('#aiProv').value + 'Key']: '' });

  // ---------- 分頁與設定 ----------
  function tab(name) {
    if (name !== 'lyrics') { $('#dict').hidden = true; dictWord = null; gramReq = null; }
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    document.querySelectorAll('.tab').forEach(s => s.classList.toggle('on', s.id === name));
    if (name === 'vocab') renderVocab();
    if (name === 'settings') aiUi();
  }
  document.querySelectorAll('nav button').forEach(b => { b.onclick = () => tab(b.dataset.tab); });
  function showCfg() {
    document.querySelectorAll('[data-cfg]').forEach(i => {
      const k = i.dataset.cfg;
      if (i.type === 'checkbox') i.checked = !!cfg[k]; else i.value = cfg[k];
    });
  }
  document.querySelectorAll('[data-cfg]').forEach(i => {
    i.onchange = i.oninput = async () => {
      const k = i.dataset.cfg;
      await set('cfg', { ...cfg, [k]: i.type === 'checkbox' ? i.checked : i.type === 'range' ? +i.value : i.value });
    };
  });
  B.storage.onChanged.addListener(async (ch, area) => {
    if (area !== 'local') return;
    if (ch.vocab) { renderVocab(); setAddBtn(); }
    if (ch.aiOn) { aiOn = !!ch.aiOn.newValue; renderList(); }
    if (ch.cfg) {
      const old = cfg;
      cfg = { ...DEF, ...(ch.cfg.newValue || {}) };
      showCfg();
      if (['listFuri', 'listZh', 'jlptList', 'jlptMode', 'overlay'].some(k => old[k] !== cfg[k])) renderList();
      if ((cfg.listZh && !old.listZh) || (cfg.ovZh && !old.ovZh)) ensureZh();
    }
    // 背景程式或影片上的按鈕改了這首（套用別份歌詞、時間微調、翻譯好了）
    if (video && ch['song:' + video.id]) {
      const nv = ch['song:' + video.id].newValue;
      if (nv && Array.isArray(nv.lines) && nv.saved !== mySaved) {
        const first = !song;
        await loadSong(nv);
        if (first) $('#msg').textContent = `已套用：${nv.track}${nv.artist ? ' / ' + nv.artist : ''}（${nv.src}）`;
      }
    }
    if (ch.lastFound && video && ch.lastFound.newValue && ch.lastFound.newValue.id === video.id) showLastFound(true);
    if (ch.panelTab && ch.panelTab.newValue) tab(ch.panelTab.newValue.tab);
  });

  // ---------- 開始 ----------
  (async () => {
    cfg = { ...DEF, ...(await get('cfg', {})) };
    aiOn = !!(await get('aiOn', false));
    showCfg();
    renderVocab();
    // 從影片上的選單打開時，直接到要的分頁（單字本、找歌詞…）
    const pt = await get('panelTab', null);
    const want = location.hash.slice(1) || (pt && Date.now() - pt.at < 15000 ? pt.tab : '');
    if (['lyrics', 'find', 'vocab', 'settings'].includes(want)) tab(want);
    pickTab();
  })();
})();
