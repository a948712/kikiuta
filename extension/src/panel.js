/* Kikiuta 擴充功能的側邊欄：找歌詞、斷詞與振假名、歌詞串、查字典、單字本、設定。
 * 影片頁上的 content.js 回報播放時間；這裡做好的字幕存到 storage 'ov:<影片ID>' 給 content.js 疊在影片上。 */
/* global LRC, LyricClean, Furigana, kuromoji, KikiutaDict */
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
  const DEF = { overlay: true, ovZh: false, ovFuri: true, subSize: 30, subY: 12, pauseOnLookup: true, dictZh: true,
    listFuri: true, listZh: false, jlptList: false, jlptSub: false, jlptMode: 'all', autoFind: true,
    aiSong: true, zhAi: true, dictAi: true };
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
  const JL_SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
  const JL_SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
  const isKana = (s) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
  function jlptOf(t) {
    if (!window.JLPT || JL_SKIP_POS.has(t.pos) || JL_SKIP_DETAIL.has(t.pos_detail_1)) return 0;
    const base = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
    if (base.length < 2 && isKana(base)) return 0;
    let n = JLPT.W[base] || JLPT.W[t.surface_form] || 0;
    if (!n && isKana(base)) n = JLPT.K[Furigana.toHira(base)] || 0;
    return n;
  }
  const jlShown = (n) => n && (cfg.jlptMode === 'all' || (cfg.jlptMode === 'n4' && n <= 4) || (cfg.jlptMode === 'n3' && n <= 3));
  // 一行 → HTML：每個詞一個 <span class="w">（點了查字典），漢字加 <ruby>
  function lineHtml(text, jl) {
    if (!tokenizer || !text) return esc(text);
    let out = '';
    for (const t of tokenizer.tokenize(text)) {
      const reading = t.reading && t.reading !== '*' ? t.reading : '';
      const inner = Furigana.align(t.surface_form, reading)
        .map(s => s.ruby ? `<ruby>${esc(s.text)}<rt>${esc(s.ruby)}</rt></ruby>` : esc(s.text)).join('');
      if (t.pos === '記号' || !t.surface_form.trim()) { out += inner; continue; }
      const basic = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
      const n = jl ? jlptOf(t) : 0;
      out += `<span class="w${jlShown(n) ? ' jl' + n : ''}" data-b="${esc(basic)}" data-s="${esc(t.surface_form)}" data-r="${esc(Furigana.toHira(reading))}" data-p="${esc(t.pos)}">${inner}</span>`;
    }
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
      await B.scripting.executeScript({ target: { tabId: id }, files: ['dictview.js', 'content.js'] });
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
  let findTimer = null;
  async function onVideo(m) {
    if (!m.id) { video = null; showIdle(); return; }
    const same = video && video.id === m.id;
    video = m;
    if (same) { if (song) return; maybeFind(); return; }
    cur = -2; lines = []; song = null; renderList();
    $('#sTitle').textContent = m.title || m.id;
    $('#sSub').textContent = m.author || '';
    $('#fList').innerHTML = ''; $('#fStatus').textContent = '';
    const saved = await get('song:' + m.id, null);
    if (video.id !== m.id) return;
    if (saved) { song = saved; await useSong(); return; }
    $('#fTrack').value = ''; $('#fArtist').value = '';
    $('#msg').textContent = cfg.autoFind ? '' : '這首還沒有歌詞，到「找歌詞」搜尋。';
    maybeFind();
  }
  // 等影片時長知道了再找（自動套用時要比對時長），最多等 2 秒
  function maybeFind() {
    if (!cfg.autoFind || !video || song || autoDone === video.id) return;
    clearTimeout(findTimer);
    if (video.duration > 0) { autoFind(); return; }
    findTimer = setTimeout(autoFind, 2000);
  }
  let autoDone = null;
  async function autoFind() {
    if (!video || song || autoDone === video.id) return;
    autoDone = video.id;
    await runFind({ id: video.id, title: video.title, author: video.author, duration: video.duration }, true);
  }

  // ---------- 找歌詞 ----------
  let results = [];
  async function runFind(args, auto) {
    const id = video && video.id;
    $('#fStatus').textContent = '搜尋中（YouTube Music、LRCLIB）…';
    if (auto) $('#msg').textContent = '🔍 正在找歌詞…';
    $('#fList').innerHTML = '';
    let r;
    if (cfg.aiSong && aiOn && !args.track) $('#fStatus').textContent = '🤖 AI 正在從影片標題認出歌名、歌手，再搜尋…';
    try { r = await api('api:find', { args, aiSong: cfg.aiSong && aiOn }); }
    catch (err) { $('#fStatus').textContent = '搜尋失敗：' + err.message; if (auto) $('#msg').textContent = '找歌詞失敗：' + err.message; return; }
    if (!video || video.id !== id) return;
    results = r.results;
    $('#fTrack').value = r.want.track; $('#fArtist').value = r.want.artist;
    renderResults(-1);
    const ytmN = results.filter(x => x.src === 'ytm').length;
    $('#fStatus').textContent = (r.note ? r.note + ' ' : '') + (r.error ? `LRCLIB 連不上（${r.error}）` : results.length
      ? `找到 ${results.length} 筆${ytmN ? `（${ytmN} 筆來自 YouTube Music）` : ''}，點一筆套用。綠色「同步」代表有時間軸。` : '沒找到。試試只填歌名、改用日文原名，或在下面自己貼歌詞。');
    $('#findTab').textContent = results.length ? `找歌詞 (${results.length})` : '找歌詞';
    if (auto) {
      if (r.pick >= 0) apply(r.pick, true);
      else {
        $('#msg').textContent = results.length ? `找到 ${results.length} 筆可能的歌詞，到「找歌詞」選一個。` : '沒有自動找到歌詞，到「找歌詞」換個關鍵字，或自己貼上。';
        if (results.length) tab('find');
      }
    }
  }
  const mmss = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function renderResults(applied) {
    const ol = $('#fList'); ol.innerHTML = '';
    results.forEach((r, i) => {
      const li = document.createElement('li');
      if (i === applied) li.className = 'applied';
      const diff = r.diff === null || r.diff === undefined ? '' : r.diff === 0 ? '（時長相同）' : `（差 ${r.diff} 秒）`;
      li.innerHTML = `<b>${esc(r.trackName || '?')}</b> <span class="meta">${esc(r.artistName || '')}${r.albumName ? ' · ' + esc(r.albumName) : ''} · ${mmss(r.duration)}${diff}</span>
        <span class="tags">${r.src === 'ytm' ? '<span class="tag ytm">YT Music</span>' : ''}${r.syncedLyrics ? '<span class="tag sync">同步</span>' : '<span class="tag">純文字</span>'}${r.ja ? '' : '<span class="tag">非日文?</span>'}</span>
        <div class="prev">${esc(String(r.plainLyrics || r.syncedLyrics || '').replace(/\[[^\]]*\]/g, '').split('\n').filter(Boolean).slice(0, 2).join(' / '))}</div>`;
      li.onclick = () => apply(i, false);
      ol.appendChild(li);
    });
  }
  async function apply(i, auto) {
    const r = results[i]; if (!r || !video) return;
    song = { lrc: r.syncedLyrics || r.plainLyrics || '', track: r.trackName || '', artist: r.artistName || '',
      src: r.src === 'ytm' ? 'YouTube Music' + (r.ytmSource ? `（${r.ytmSource}）` : '') : 'LRCLIB', offset: 0, zh: null };
    renderResults(i);
    await useSong(true);
    $('#msg').textContent = `${auto ? '已自動套用' : '已套用'}：${song.track}${song.artist ? ' / ' + song.artist : ''}（${song.src}）`;
    if (!auto) tab('lyrics');
  }
  $('#fGo').onclick = () => {
    if (!video) return;
    const track = $('#fTrack').value.trim();
    runFind(track ? { id: video.id, track, artist: $('#fArtist').value.trim(), duration: video.duration }
      : { id: video.id, title: video.title, author: video.author, duration: video.duration }, false);
  };
  $('#fTrack').onkeydown = $('#fArtist').onkeydown = (e) => { if (e.key === 'Enter') $('#fGo').click(); };
  $('#pasteGo').onclick = async () => {
    const text = $('#paste').value.trim();
    if (!text || !video) return;
    song = { lrc: text, track: video.title, artist: video.author, src: '自己貼上', offset: 0, zh: null };
    await useSong(true);
    $('#paste').value = '';
    $('#msg').textContent = LRC.parse(text).some(l => l.time !== null) ? '已套用貼上的歌詞。' : '已套用（沒有時間）：按「⏱ 對時」後，在每一行開始唱時點那一行。';
    tab('lyrics');
  };

  // ---------- 套用歌詞 ----------
  async function useSong(fresh) {
    if (!Array.isArray(song.lines)) {   // 第一次套用：解析，拿掉附帶的其他語言，附的中文存成翻譯
      let parsed = LRC.parse(song.lrc || '');
      const c = LyricClean.clean(parsed);
      parsed = c.lines;
      if (Object.keys(c.zh).length) song.zh = { ...(song.zh || {}), ...c.zh };
      song.lines = parsed.filter(l => (l.text || '').trim() || l.time !== null).map(l => ({ time: l.time, text: l.text || '' }));
      delete song.lrc; delete song.clean;
    }
    lines = song.lines.map(l => ({ time: l.time, text: l.text }));
    $('#sTitle').textContent = song.track || video.title;
    $('#sSub').textContent = [song.artist, song.src].filter(Boolean).join(' · ');
    renderList();
    if (fresh) await saveSong();
    await tkReady;
    await refreshHtml();
    if (cfg.listZh || cfg.ovZh) ensureZh();
  }
  async function saveSong() {
    if (!video || !song) return;
    song.lines = lines.map(l => ({ time: l.time, text: l.text }));
    await set('song:' + video.id, { ...song, title: video.title, saved: Date.now() });
  }
  // 斷詞、振假名、JLPT → 歌詞串與影片字幕
  async function refreshHtml() {
    if (!song) return;
    for (const l of lines) { l.h = lineHtml(l.text, true); }
    renderList();
    await writeOv();
  }
  async function writeOv() {
    if (!video || !song) return;
    const zh = song.zh || {};
    const timed = lines.filter(l => l.time !== null && l.text.trim()).map(l => ({ t: l.time, p: l.text, z: zh[l.text.trim()] || '', h: lineHtml(l.text, cfg.jlptSub) }));
    // 空白行（間奏）也要讓字幕消失
    const gaps = lines.filter(l => l.time !== null && !l.text.trim()).map(l => ({ t: l.time, p: '', z: '', h: '' }));
    const all = timed.concat(gaps).sort((a, b) => a.t - b.t);
    await set('ov:' + video.id, { title: song.track || video.title, offset: song.offset || 0, lines: all });
  }

  // ---------- 歌詞串 ----------
  function renderList() {
    const ol = $('#list'); ol.innerHTML = '';
    ol.classList.toggle('nofuri', !cfg.listFuri);
    ol.classList.toggle('jloff', !cfg.jlptList);
    const zh = (song && song.zh) || {};
    lines.forEach((l, i) => {
      const li = document.createElement('li');
      li.dataset.i = i;
      if (!l.text.trim()) li.className = 'gap';
      li.innerHTML = `<span class="t">${l.time === null ? '' : LRC.fmt(Math.max(0, l.time + (song.offset || 0))).slice(1, 6)}</span><span class="txt">${l.h || esc(l.text) || '♪'}</span>` +
        (cfg.listZh && zh[l.text.trim()] ? `<span class="zh">${esc(zh[l.text.trim()])}</span>` : '') +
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

  // ---------- 中文翻譯（歌詞附帶的優先 → AI（有金鑰）→ Google 翻譯） ----------
  let zhBusy = false;
  async function ensureZh(forceAi) {
    if (!song || zhBusy) return;
    const zh = forceAi ? {} : (song.zh || {});
    const need = [...new Set(lines.map(l => l.text.trim()).filter(t => t && !(t in zh)))];
    if (!need.length) return;
    zhBusy = true;
    const vid = video.id;
    let note = '', aiUsed = false;
    try {
      if (aiOn && (cfg.zhAi || forceAi)) {
        $('#msg').textContent = '🤖 AI 正在讀整首歌詞翻譯（約 10～60 秒）…';
        try {
          const r = await api('api:ai', { path: '/ai/translate', body: { lines: need, title: song.track || video.title, artist: song.artist || '' } });
          if (r && r.error) throw new Error(r.error);
          need.forEach((t, i) => { if (r.lines[i]) zh[t] = r.lines[i]; });
          note = `中文翻譯：AI（${r.model}${r.usage && r.usage.usd ? `，約 US$${r.usage.usd.toFixed(4)}` : ''}）。`;
          song.zhSrc = 'AI ' + r.model; aiUsed = true;
        } catch (err) { note = `AI 翻譯沒有成功（${err.message}），改用 Google 翻譯。`; }
      }
      const rest = need.filter(t => !(t in zh));
      if (rest.length) {
        if (!note) $('#msg').textContent = '翻譯中…';
        const out = await api('api:zhLines', { lines: rest });
        rest.forEach((t, i) => { if (out[i]) zh[t] = out[i]; });
        if (!aiUsed && (!song.zhSrc || forceAi)) song.zhSrc = 'Google';
        if (!note) note = '中文翻譯：Google 翻譯（僅供參考）。';
      }
      if (!video || video.id !== vid) return;
      song.zh = zh;
      await saveSong(); renderList(); await writeOv();
      $('#msg').textContent = note;
    } catch (err) { $('#msg').textContent = '翻譯失敗：' + err.message; }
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
      const data = {};
      for (const [k, v] of Object.entries(j.data)) if (/^(cfg|vocab|song:[\w-]{11}|ov:[\w-]{11})$/.test(k)) data[k] = v;
      await B.storage.local.set(data);
      alertMsg(`已還原 ${Object.keys(data).length} 筆資料。`);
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
      const htmlChanged = old.jlptMode !== cfg.jlptMode;
      if (htmlChanged) await refreshHtml();
      else if (old.jlptSub !== cfg.jlptSub) await writeOv();
      if (old.listFuri !== cfg.listFuri || old.listZh !== cfg.listZh || old.jlptList !== cfg.jlptList || old.overlay !== cfg.overlay) renderList();
      if ((cfg.listZh && !old.listZh) || (cfg.ovZh && !old.ovZh)) ensureZh();
      if (cfg.autoFind && !old.autoFind) maybeFind();
    }
  });

  // ---------- 開始 ----------
  (async () => {
    cfg = { ...DEF, ...(await get('cfg', {})) };
    aiOn = !!(await get('aiOn', false));
    showCfg();
    renderVocab();
    pickTab();
  })();
})();
