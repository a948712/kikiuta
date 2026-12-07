/* global LRC, Furigana, $, store, lines, offset, videoId, now, seek, pause, setRate, wantRate, speed, singMode,
   tokenizer, repaintLyrics, dictActive, syncing, mode, webview, pageState, player, playerReady, info,
   loadVideo, setLines, setOffset, setInfo, showTab */
// 學習功能：查字典、單字本（間隔重複）、段落重複與速度、跟唱模式、學習紀錄。
// 這個檔案在 app.js 之後載入，直接使用 app.js 裡的變數和函式。

const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const blurSoon = (e) => { if (e && e.target && e.target.blur) e.target.blur(); };

// ============ 播放速度 ============
(() => {
  const sel = $('#speed');
  if (![...sel.options].some(o => parseFloat(o.value) === speed)) speed = 1;
  sel.value = String(speed);
  sel.onchange = (e) => { speed = parseFloat(e.target.value); store.set('speed', speed); setRate(wantRate()); blurSoon(e); };
  // YouTube 換影片時會把速度重設成 1，定期拉回選好的速度
  setInterval(() => {
    const r = wantRate();
    if (mode === 'page') { if (webview && pageState.rate && Math.abs(pageState.rate - r) > 0.01) setRate(r); }
    else if (playerReady && player.getPlaybackRate && player.getPlayerState && player.getPlayerState() === 1
      && Math.abs(player.getPlaybackRate() - r) > 0.01) setRate(r);
  }, 700);
})();

// ============ AB 段落重複 ============
let ab = null;          // { a, b }（影片時間，秒）
let abVid = null, abSeekAt = 0;
let playStop = null;    // 單字卡「聽例句」：播到這個時間就暫停

function abShow() {
  $('#abState').textContent = !ab ? '' : ab.b === null ? `A ${fmtT(ab.a)}，到終點按 B` : `${fmtT(ab.a)} ↔ ${fmtT(ab.b)} 重複中`;
  $('#abA').classList.toggle('on', !!ab);
  $('#abB').classList.toggle('on', !!ab && ab.b !== null);
}
function abStart(a, b) { ab = { a: Math.max(0, a), b }; abVid = videoId; abSeekAt = performance.now(); seek(ab.a); abShow(); }
$('#abA').onclick = (e) => { blurSoon(e); if (!videoId) return; ab = { a: now(), b: null }; abVid = videoId; abShow(); };
$('#abB').onclick = (e) => {
  blurSoon(e); if (!videoId) return;
  const t = now();
  const a = ab ? ab.a : Math.max(0, t - 5);    // 沒按 A 就從 5 秒前開始
  if (t <= a + 0.3) return;
  abStart(a, t);
};
$('#abLine').onclick = (e) => {
  blurSoon(e);
  if (!videoId || !lines.length || lines[0].time === null) return;
  const i = LRC.indexAt(lines, now() - offset);
  if (i < 0) return;
  const next = lines.slice(i + 1).find(l => l.time !== null && l.time > lines[i].time);
  abStart(lines[i].time + offset - 0.2, (next ? next.time : lines[i].time + 8) + offset);
};
$('#abOff').onclick = (e) => { blurSoon(e); ab = null; abShow(); };

// 每個畫面更新都會被 app.js 的 tick() 呼叫
function studyTick() {
  if (ab && abVid !== videoId) { ab = null; abShow(); }
  if (playStop !== null && now() >= playStop) { playStop = null; pause(); }
  if (!ab || ab.b === null || dictActive() || syncing) return;
  if (performance.now() - abSeekAt < 600) return;   // 剛跳轉時播放器回報的時間可能還是舊的
  if (now() >= ab.b) { abSeekAt = performance.now(); seek(ab.a); }
}

// ============ 跟唱模式 ============
function applySing() {
  $('#singMode').value = singMode;
  document.body.classList.toggle('sing-hide', singMode === 'hide');
  repaintLyrics();
}
$('#singMode').onchange = (e) => { singMode = e.target.value; store.set('sing', singMode); applySing(); blurSoon(e); };
applySing();

// ============ 查字典（在歌詞上按右鍵） ============
// 找出滑鼠指到的是這行的第幾個字（振假名不算，ruby 和「只顯示讀音」的假名當成原本的漢字）
function walkLine(el, stopAt) {
  let text = '', found = -1;
  (function walk(n) {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        if (stopAt && found < 0 && c === stopAt.node) found = text.length + stopAt.off;
        text += c.nodeValue;
      } else if (c.nodeType === 1) {
        if (c.tagName === 'RT' || (c.classList && c.classList.contains('zhline'))) continue;
        if (c.dataset && c.dataset.base !== undefined) {
          if (stopAt && found < 0 && (c === stopAt.node || c.contains(stopAt.node))) found = text.length;
          text += c.dataset.base;
          continue;
        }
        walk(c);
      }
    }
  })(el);
  return { text, found };
}
function charAtPoint(el, x, y) {
  const r = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
  if (!r || !el.contains(r.startContainer)) return -1;
  let node = r.startContainer, off = r.startOffset;
  if (node.nodeType === 3 && off > 0) {
    // 游標落在字的右半邊時會算到下一個字，檢查前一個字是不是才是被點的
    const pr = document.createRange(); pr.setStart(node, off - 1); pr.setEnd(node, off);
    const b = pr.getBoundingClientRect();
    if (x >= b.left && x <= b.right && y >= b.top - 4 && y <= b.bottom + 4) off -= 1;
  }
  if (node.nodeType === 3 && off >= node.nodeValue.length && node.nodeValue.length) off = node.nodeValue.length - 1;
  return walkLine(el, { node, off }).found;
}

// 依位置斷詞，回傳那個詞（含原形、詞性）
function wordAt(text, pos) {
  if (pos < 0 || !text) return null;
  if (tokenizer) {
    for (const t of tokenizer.tokenize(text)) {
      const s = t.word_position - 1, e = s + t.surface_form.length;
      if (pos >= s && pos < e) {
        if (t.pos === '記号' || !t.surface_form.trim()) return null;
        return {
          surface: t.surface_form,
          basic: t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form,
          reading: t.reading && t.reading !== '*' ? Furigana.toHira(t.reading) : '',
          pos: t.pos, detail: t.pos_detail_1 !== '*' ? t.pos_detail_1 : '',
          form: t.conjugated_form !== '*' ? t.conjugated_form : '',
        };
      }
    }
    return null;
  }
  // 斷詞字典還沒載入：用瀏覽器內建的斷詞
  if (window.Intl && Intl.Segmenter) {
    for (const s of new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)) {
      if (pos >= s.index && pos < s.index + s.segment.length) return s.isWordLike ? { surface: s.segment, basic: s.segment, reading: '' } : null;
    }
  }
  return null;
}

// 這行歌詞在第幾行（用來記例句的時間）
function lineOf(el) {
  const li = el.closest('#lyrics li');
  if (li) return [...li.parentElement.children].indexOf(li);
  if (el.id === 'nowLine') return LRC.indexAt(lines, now() - offset);
  return -1;
}

let popCtx = null;       // { word, line, vid, t, end, title }
const jishoCache = new Map();

document.addEventListener('contextmenu', (e) => {
  const target = e.target.closest && e.target.closest('#lyrics li, #nowLine, #vLine');
  if (!target) return;
  const el = target.matches('#lyrics li') ? target.querySelector('.txt') : target;
  if (!el) return;
  e.preventDefault();
  const pos = charAtPoint(el, e.clientX, e.clientY);
  const { text } = walkLine(el);
  const w = wordAt(text, pos);
  if (!w) {   // 點在單字以外（時間、空白、標點）：講解整句文法（extra.js）
    if (el.id !== 'vLine' && typeof openGrammar === 'function') openGrammar(lineCtx(lineOf(el)), e.clientX, e.clientY);
    return;
  }
  openDict(w, el.id === 'vLine' ? null : lineCtx(lineOf(el)), e.clientX, e.clientY);
});

function lineCtx(i) {
  if (i < 0 || !lines[i]) return null;
  const next = lines.slice(i + 1).find(l => l.time !== null && l.time > (lines[i].time || 0));
  return {
    i, line: lines[i].text, vid: videoId,
    t: lines[i].time !== null ? Math.max(0, lines[i].time + offset - 0.2) : null,
    end: lines[i].time !== null ? (next ? next.time : lines[i].time + 8) + offset : null,
    title: info.track || info.title || '',
  };
}

// 改讀音的小視窗裡的「查字典」
let lastRuby = null;
document.addEventListener('click', (e) => {
  const r = e.target.closest && e.target.closest('ruby[data-base]');
  if (r) lastRuby = r;
  const pop = $('#dictPop');
  if (!pop.hidden && !e.target.closest('#dictPop') && !e.target.closest('#feLookup')) closeDict();
}, true);
$('#feLookup').onclick = () => {
  const r = lastRuby; if (!r || !r.isConnected) return;
  const el = r.closest('.txt, #nowLine'); if (!el) return;
  const { text, found } = walkLine(el, { node: r, off: 0 });
  const w = wordAt(text, found) || { surface: r.dataset.base, basic: r.dataset.base, reading: r.dataset.orig || '' };
  const b = r.getBoundingClientRect();
  $('#feCancel').click();
  openDict(w, lineCtx(lineOf(el)), b.left + b.width / 2, b.bottom);
};

const POS_ZH = [
  ['Noun', '名詞'], ['Godan verb', '五段動詞'], ['Ichidan verb', '一段動詞'], ['Suru verb', 'する動詞'],
  ['Kuru verb', 'くる動詞'], ['Transitive verb', '他動詞'], ['Intransitive verb', '自動詞'],
  ['I-adjective', 'い形容詞'], ['Na-adjective', 'な形容詞'], ['No-adjective', '可接「の」'],
  ['Pre-noun adjectival', '連體詞'], ['Adverb', '副詞'], ['Particle', '助詞'], ['Auxiliary verb', '助動詞'],
  ['Auxiliary adjective', '補助形容詞'], ['Expressions', '慣用語'], ['Pronoun', '代名詞'], ['Conjunction', '連接詞'],
  ['Interjection', '感嘆詞'], ['Suffix', '接尾詞'], ['Prefix', '接頭詞'], ['Counter', '量詞'], ['Numeric', '數詞'],
  ['Place', '地名'], ['Wikipedia definition', '維基百科'], ['Auxiliary', '補助'],
];
const posZh = (p) => { const m = POS_ZH.find(([en]) => p.startsWith(en)); return m ? m[1] : p; };

function openDict(w, ctx, x, y) {
  const pop = $('#dictPop');
  popCtx = { ...(ctx || {}), word: w };
  $('#dpWord').textContent = w.basic;
  $('#dpRead').textContent = w.reading && w.basic === w.surface ? w.reading : '';
  const morph = [];
  if (w.surface !== w.basic) morph.push(`歌詞裡是「${w.surface}」`);
  if (w.pos) morph.push(`詞性：${w.pos}${w.detail ? '（' + w.detail + '）' : ''}`);
  if (w.form) morph.push(`活用：${w.form}`);
  $('#dpMorph').textContent = morph.join('　');
  $('#dpNote').value = (store.get('vocab', {})[w.basic] || {}).note || '';
  setAddBtn();
  $('#dpBody').innerHTML = '<p class="muted">查詢中…</p>';
  pop.hidden = false;
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
  logDay('lookups');
  const show = (res) => { if (popCtx && popCtx.word === w) { Object.assign(popCtx, res); renderDict(res); setAddBtn(); } };
  $('#dpAi').hidden = true;
  lookupAll(w, show).then((res) => { show(res); aiCheckDict(w); });   // 先顯示字典，英文解釋的中文翻譯好了再補上，最後 AI 校驗
}
function closeDict() { $('#dictPop').hidden = true; popCtx = null; }

// ---- 字典資料 ----
// Jisho（日英，JMdict）＋ Google 翻譯的辭典結果（日→繁中）；英文解釋也翻成中文。
const zhCache = new Map();
async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function fetchJisho(word) {
  if (jishoCache.has(word)) return jishoCache.get(word);
  try {
    const j = await getJSON('/jisho?keyword=' + encodeURIComponent(word));
    const data = (j.data || []).slice(0, 6);
    if (jishoCache.size > 500) jishoCache.clear();
    jishoCache.set(word, data);
    return data;
  } catch (err) {
    return { error: err.message };
  }
}
// 回傳 { text: 整體翻譯, dict: [{ pos, terms:[…] }] }；sl='en' 時翻英文
async function fetchZh(text, sl = 'ja') {
  const key = sl + '|' + text;
  if (zhCache.has(key)) return zhCache.get(key);
  try {
    const d = await getJSON(`/zh?sl=${sl}&q=${encodeURIComponent(text)}`);
    const out = {
      text: Array.isArray(d && d[0]) ? d[0].map(x => (x && x[0]) || '').join('') : '',
      dict: Array.isArray(d && d[1]) ? d[1].filter(e => Array.isArray(e) && Array.isArray(e[1]))
        .map(e => ({ pos: String(e[0] || ''), terms: e[1].slice(0, 6) })) : [],
    };
    if (zhCache.size > 500) zhCache.clear();
    zhCache.set(key, out);
    return out;
  } catch {
    return null;
  }
}

const hira = (s) => Furigana.toHira(s || '');
// Jisho 的結果裡，字形或讀音完全相同的排前面（避免「踊れる」跑出「踊らされる」）
function exactFirst(data, word) {
  if (!Array.isArray(data)) return data;
  const hit = (e) => (e.japanese || []).some(j => j.word === word || (!j.word && hira(j.reading) === hira(word)) || (j.reading && hira(j.reading) === hira(word) && !/[一-鿿]/.test(word)));
  return [...data.filter(hit), ...data.filter(e => !hit(e))];
}
const hasExact = (data, word) => Array.isArray(data) && data.length && exactFirst(data, word)[0] !== undefined
  && (exactFirst(data, word)[0].japanese || []).some(j => j.word === word || hira(j.reading) === hira(word));

// 可能形（踊れる、書ける）→ 原本的五段動詞（踊る、書く）
const E2U = { え: 'う', け: 'く', げ: 'ぐ', せ: 'す', て: 'つ', ね: 'ぬ', べ: 'ぶ', め: 'む', れ: 'る' };
function potentialBase(w) {
  if (w.pos !== '動詞' || !/[えけげせてねべめれ]る$/.test(w.basic)) return null;
  const b = w.basic;
  return b.slice(0, -2) + E2U[b.slice(-2, -1)];
}

let dictZh = store.get('dictZh', true);   // 設定：字典顯示中文（Google 翻譯）
async function lookupAll(w, onBase) {
  let word = w.basic, note = '';
  const useZh = dictZh;
  let [jisho, zh] = await Promise.all([fetchJisho(word), useZh ? fetchZh(word) : null]);
  if (!hasExact(jisho, word)) {
    const pb = potentialBase(w);
    if (pb) {
      const j2 = await fetchJisho(pb);
      if (hasExact(j2, pb)) { jisho = j2; note = `「${word}」是「${pb}」的可能形（會～、能～）`; word = pb; if (useZh) zh = (await fetchZh(pb)) || zh; }
    }
  }
  jisho = exactFirst(jisho, word);
  const hasDefs = Array.isArray(jisho) && jisho.length;
  if (onBase) onBase({ jisho, zh, zhSenses: null, lookWord: word, note, pending: useZh && hasDefs });
  if (!useZh) return { jisho, zh: null, zhSenses: null, lookWord: word, note, pending: false };
  // 英文解釋翻成中文（前 3 筆、每筆前 4 個意思，一次送出）
  let zhSenses = null;
  if (Array.isArray(jisho) && jisho.length) {
    const defs = [];
    jisho.slice(0, 3).forEach((e, i) => (e.senses || []).slice(0, 4).forEach((s, k) => defs.push({ i, k, en: (s.english_definitions || []).join('; ') })));
    const tr = defs.length ? await fetchZh(defs.map(d => d.en.replace(/\n/g, ' ')).join('\n'), 'en') : null;
    const outLines = tr && tr.text ? tr.text.split('\n') : [];
    if (outLines.length === defs.length) {
      zhSenses = {};
      defs.forEach((d, n) => { zhSenses[d.i + ':' + d.k] = outLines[n].trim(); });
    }
  }
  return { jisho, zh, zhSenses, lookWord: word, note, pending: false };
}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

function renderDict(res) {
  const body = $('#dpBody'); body.innerHTML = '';
  const { jisho, zh, zhSenses, note, lookWord } = res;
  if (note) body.appendChild(el('p', 'dpnote', note));
  // 中文意思
  if (zh && (zh.dict.length || zh.text)) {
    const box = el('div', 'dpzh');
    box.appendChild(el('div', 'dpzht', '中文意思'));
    if (zh.dict.length) {
      for (const d of zh.dict.slice(0, 4)) {
        const row = el('div', 'dpzhrow');
        if (d.pos) row.appendChild(el('span', 'dppos', d.pos));
        row.appendChild(document.createTextNode(d.terms.join('、')));
        box.appendChild(row);
      }
    } else if (zh.text && zh.text !== lookWord) box.appendChild(el('div', 'dpzhrow', zh.text));
    body.appendChild(box);
  }
  if (!Array.isArray(jisho)) {
    if (!zh) body.appendChild(el('p', 'muted', '連不到字典（檢查網路）。可以按下面的按鈕開網頁查。'));
    return;
  }
  if (!jisho.length) {
    if (!zh) body.appendChild(el('p', 'muted', '字典查不到這個詞，可以按下面的按鈕開網頁查。'));
    return;
  }
  jisho.slice(0, 3).forEach((ent, i) => {
    const div = el('div', 'dpent');
    const jp = (ent.japanese || [])[0] || {};
    const h = el('div', 'dph');
    h.appendChild(el('b', '', jp.word || jp.reading || ent.slug));
    if (jp.word && jp.reading) h.appendChild(el('span', 'dpr', jp.reading));
    const tags = [];
    if (ent.is_common) tags.push('常用');
    for (const l of ent.jlpt || []) tags.push(l.replace('jlpt-', '').toUpperCase());
    for (const t of tags) h.appendChild(el('span', 'dptag', t));
    div.appendChild(h);
    const ol = el('ol');
    (ent.senses || []).slice(0, 4).forEach((s, k) => {
      const li = el('li');
      const pos = (s.parts_of_speech || []).map(posZh).filter((v, n, a) => a.indexOf(v) === n);
      if (pos.length) li.appendChild(el('span', 'dppos', pos.join('、')));
      const en = (s.english_definitions || []).join('; ');
      const z = zhSenses && zhSenses[i + ':' + k];
      if (z) { li.appendChild(document.createTextNode(z)); li.appendChild(el('div', 'dpen', en)); }
      else li.appendChild(document.createTextNode(en));
      ol.appendChild(li);
    });
    div.appendChild(ol);
    body.appendChild(div);
  });
  if (res.pending) body.appendChild(el('p', 'dpsrc', '解釋的中文翻譯載入中…'));
  if (zh || zhSenses) body.appendChild(el('p', 'dpsrc', '中文是用 Google 翻譯把字典內容翻過來的，僅供參考。'));
  markBest();
}

function meaningOf(res) {
  if (!res) return '';
  if (res.ai && res.ai.meaning) return res.ai.meaning;
  if (res.zh && res.zh.dict && res.zh.dict.length) return res.zh.dict.slice(0, 2).map(d => d.terms.slice(0, 4).join('、')).join('；');
  const data = res.jisho;
  if (!Array.isArray(data) || !data.length) return res.zh && res.zh.text || '';
  const zs = res.zhSenses;
  return (data[0].senses || []).slice(0, 3).map((s, k) => (zs && zs['0:' + k]) || (s.english_definitions || []).join('; ')).join(' / ');
}
function setAddBtn() {
  if (!popCtx) return;
  const has = !!store.get('vocab', {})[popCtx.lookWord || popCtx.word.basic];
  $('#dpAdd').textContent = has ? '✓ 已在單字本（更新筆記）' : '＋ 加入單字本';
}
$('#dpClose').onclick = () => closeDict();
$('#dpJisho').onclick = () => { if (popCtx) window.open('https://jisho.org/search/' + encodeURIComponent(popCtx.word.basic)); };
$('#dpWeblio').onclick = () => { if (popCtx) window.open('https://cjjc.weblio.jp/content/' + encodeURIComponent(popCtx.lookWord || popCtx.word.basic)); };
$('#dpNote').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('#dpAdd').click(); if (e.key === 'Escape') closeDict(); };
$('#dpAdd').onclick = () => {
  if (!popCtx) return;
  const w = popCtx.word, data = popCtx.jisho;
  const voc = store.get('vocab', {});
  const key = popCtx.lookWord || w.basic;   // 可能形會存成原形（踊れる → 踊る）
  const old = voc[key];
  const jp = Array.isArray(data) && data[0] ? (data[0].japanese || []).find(j => j.word === popCtx.lookWord) || {} : {};
  const card = old ? { ...old } : {
    w: key, added: Date.now(), due: Date.now(), ivl: 0, ease: 2.5, reps: 0, lapses: 0,
  };
  card.r = card.r || jp.reading || (key === w.surface ? w.reading : '') || '';
  card.m = old && /[一-鿿]/.test(old.m || '') ? old.m : (meaningOf(popCtx) || card.m || '');
  card.pos = card.pos || w.pos || '';
  card.note = $('#dpNote').value.trim();
  if (!card.line && popCtx.line) Object.assign(card, { line: popCtx.line, vid: popCtx.vid, t: popCtx.t, end: popCtx.end, title: popCtx.title });
  voc[key] = card;
  store.set('vocab', voc);
  if (!old) logDay('words');
  setAddBtn();
  updateDueBadge();
  if ($('#vocab').classList.contains('active')) renderVocab();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#dictPop').hidden) { closeDict(); e.stopPropagation(); }
}, true);

// ============ 單字本＋間隔重複 ============
const DAY = 864e5;
const vocabAll = () => store.get('vocab', {});
function dueCards() {
  const t = Date.now();
  return Object.values(vocabAll()).filter(c => c.due <= t).sort((a, b) => a.due - b.due);
}
function updateDueBadge() {
  const n = dueCards().length;
  $('#vocabTab').textContent = n ? `📚 單字本 (${n})` : '📚 單字本';
  $('#studyTab').textContent = n ? `學習 (${n})` : '學習';
  $('#studyTab').title = n ? `聽寫、單字本、學習紀錄｜有 ${n} 個單字該複習了` : '聽寫、單字本、學習紀錄';
}
setInterval(updateDueBadge, 30000);
updateDueBadge();

// 依回答排下次複習（簡化版 SM-2）：1 忘記 2 有點難 3 記得 4 很簡單
function schedule(c, g) {
  c = { ...c };
  if (g === 1) {
    c.lapses = (c.lapses || 0) + 1; c.reps = 0; c.ivl = 0;
    c.ease = Math.max(1.3, (c.ease || 2.5) - 0.2);
    c.due = Date.now() + 10 * 60 * 1000;   // 10 分鐘後再出現
    return c;
  }
  const reps = c.reps || 0, ivl = c.ivl || 0, ease = c.ease || 2.5;
  if (g === 2) { c.ivl = reps ? Math.max(1, Math.round(ivl * 1.2)) : 1; c.ease = Math.max(1.3, ease - 0.15); }
  if (g === 3) c.ivl = reps === 0 ? 1 : reps === 1 ? 3 : Math.max(ivl + 1, Math.round(ivl * ease));
  if (g === 4) { c.ivl = reps === 0 ? 4 : Math.max(ivl + 2, Math.round(ivl * ease * 1.3)); c.ease = ease + 0.15; }
  c.reps = reps + 1;
  c.due = Date.now() + c.ivl * DAY;
  return c;
}
const ivlText = (c) => c.ivl ? `${c.ivl} 天` : '10 分';

function dueText(c) {
  const d = c.due - Date.now();
  if (d <= 0) return '該複習了';
  if (d < DAY) return d < 3600e3 ? `${Math.ceil(d / 60000)} 分鐘後` : `${Math.round(d / 3600e3)} 小時後`;
  return `${Math.round(d / DAY)} 天後`;
}

function renderVocab() {
  const voc = vocabAll();
  const all = Object.values(voc).sort((a, b) => b.added - a.added);
  const q = $('#vFilter').value.trim();
  const list = q ? all.filter(c => [c.w, c.r, c.m, c.note, c.line].some(v => v && v.includes(q))) : all;
  const due = dueCards().length;
  $('#vDue').textContent = all.length ? `共 ${all.length} 個，${due ? `${due} 個該複習` : '目前沒有要複習的'}` : '';
  $('#vReview').disabled = !due;
  $('#vEmpty').style.display = all.length ? 'none' : '';
  const ol = $('#vList'); ol.innerHTML = '';
  for (const c of list) {
    const li = document.createElement('li');
    const head = document.createElement('div'); head.className = 'vh';
    const b = document.createElement('b'); b.textContent = c.w;
    const r = document.createElement('span'); r.className = 'vr'; r.textContent = c.r && c.r !== c.w ? c.r : '';
    const due2 = document.createElement('span'); due2.className = 'vdue' + (c.due <= Date.now() ? ' now' : ''); due2.textContent = dueText(c);
    const del = document.createElement('button'); del.className = 'vdel'; del.textContent = '✕'; del.title = '從單字本刪除';
    del.onclick = (e) => {
      e.stopPropagation();
      if (!confirm(`從單字本刪除「${c.w}」？`)) return;
      const v = vocabAll(); delete v[c.w]; store.set('vocab', v); renderVocab(); updateDueBadge();
    };
    head.append(b, r, due2, del);
    li.appendChild(head);
    const m = document.createElement('div'); m.className = 'vm';
    m.textContent = [c.note, c.m].filter(Boolean).join('　｜　');
    li.appendChild(m);
    if (c.line) { const l = document.createElement('div'); l.className = 'vl'; l.textContent = `「${c.line}」${c.title ? ' — ' + c.title : ''}`; li.appendChild(l); }
    li.onclick = () => { const rc = li.getBoundingClientRect(); openDict({ surface: c.w, basic: c.w, reading: c.r }, null, rc.left + 120, rc.top + 20); };
    ol.appendChild(li);
  }
}
$('#vFilter').oninput = () => renderVocab();
$('#vFilter').onkeydown = (e) => e.stopPropagation();

let review = null;    // { queue:[word], cur, back }
$('#vReview').onclick = (e) => {
  blurSoon(e);
  const q = dueCards().map(c => c.w);
  if (!q.length) return;
  review = { queue: q, done: 0 };
  $('#vCard').hidden = false; $('#vList').hidden = true;
  nextCard();
};
$('#vQuit').onclick = () => endReview();
function endReview(msg) {
  review = null; $('#vCard').hidden = true; $('#vList').hidden = false;
  renderVocab(); updateDueBadge();
  if (msg) $('#vDue').textContent = msg;
}
function nextCard() {
  if (!review) return;
  const voc = vocabAll();
  while (review.queue.length && !voc[review.queue[0]]) review.queue.shift();
  if (!review.queue.length) return endReview(`🎉 複習完了！這次複習 ${review.done} 張。`);
  const c = voc[review.queue[0]];
  review.cur = c.w; review.back = false;
  $('#vLeft').textContent = `還有 ${review.queue.length} 張`;
  $('#vWord').textContent = c.w;
  const ln = $('#vLine'); ln.innerHTML = '';
  if (c.line) {
    const k = c.line.indexOf(c.w);
    if (k >= 0) {
      ln.append(c.line.slice(0, k));
      const mk = document.createElement('mark'); mk.textContent = c.w; ln.appendChild(mk);
      ln.append(c.line.slice(k + c.w.length));
    } else ln.textContent = c.line;
  }
  $('#vRead').textContent = c.r && c.r !== c.w ? c.r : '';
  $('#vMean').innerHTML = '';
  if (c.note) { const n = document.createElement('div'); n.className = 'vnote'; n.textContent = c.note; $('#vMean').appendChild(n); }
  if (c.m) { const n = document.createElement('div'); n.textContent = c.m; $('#vMean').appendChild(n); }
  if (c.title) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = `出自：${c.title}`; $('#vMean').appendChild(n); }
  for (let g = 1; g <= 4; g++) $('#vI' + g).textContent = ivlText(schedule(c, g));
  $('#vBack').hidden = true; $('#vGrade').hidden = true; $('#vShow').hidden = false;
  $('#vPlay').hidden = !(c.line && c.vid && c.t !== null && c.t !== undefined);
}
function showBack() {
  if (!review || review.back) return;
  review.back = true;
  $('#vBack').hidden = false; $('#vGrade').hidden = false; $('#vShow').hidden = true;
}
function grade(g) {
  if (!review || !review.back) return;
  const voc = vocabAll(); const c = voc[review.cur];
  review.queue.shift();
  if (c) {
    voc[c.w] = schedule(c, g); store.set('vocab', voc);
    if (g === 1) review.queue.push(c.w);      // 忘記的這一輪最後再考一次
    logDay('reviews');
  }
  review.done++;
  nextCard();
}
$('#vShow').onclick = (e) => { blurSoon(e); showBack(); };
document.querySelectorAll('#vGrade [data-grade]').forEach(b => b.onclick = (e) => { blurSoon(e); grade(+b.dataset.grade); });
$('#vPlay').onclick = (e) => {
  blurSoon(e);
  if (!review) return;
  const c = vocabAll()[review.cur]; if (!c || !c.vid) return;
  if (c.vid !== videoId) {
    const s = store.get('library', {})[c.vid];
    if (!s) { alert(`要先載入這首歌${c.title ? `（${c.title}）` : ''}才能聽例句。`); return; }
    loadVideo(c.vid); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0);
    setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
    $('#vPlay').textContent = '▶ 影片載入中，稍後再按一次';
    setTimeout(() => { $('#vPlay').textContent = '▶ 聽例句'; }, 3000);
    return;
  }
  seek(c.t);
  playStop = c.end || c.t + 8;
};
document.addEventListener('keydown', (e) => {
  if (!review || !$('#vocab').classList.contains('active')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!review.back) showBack(); else grade(3); }
  else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); if (!review.back) showBack(); else grade(+e.key); }
  else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); $('#vPlay').click(); }
});

// ============ 學習紀錄 ============
// localStorage 'stats' = { days: { 'YYYY-MM-DD': { listen 秒, dictLines, dictOk, tries, reviews, lookups, words } },
//                          songs: { 影片ID: { title, listen 秒, plays, lines, last } } }
let stats = store.get('stats', { days: {}, songs: {} });
stats.days = stats.days || {}; stats.songs = stats.songs || {};
let statsDirty = false;
const today = () => (stats.days[dayKey()] = stats.days[dayKey()] || {});
function song() {
  if (!videoId) return null;
  const s = (stats.songs[videoId] = stats.songs[videoId] || { listen: 0, plays: 0 });
  const t = info.track ? `${info.track}${info.artist ? ' / ' + info.artist : ''}` : info.title;
  if (t) s.title = t;
  s.last = Date.now();
  return s;
}
function logDay(k, n = 1) { const d = today(); d[k] = (d[k] || 0) + n; statsDirty = true; }
function logTry() { logDay('tries'); const s = song(); if (s) s.tries = (s.tries || 0) + 1; }
function logDict(v, total) {
  logDay('dictLines'); if (v === 'ok') logDay('dictOk');
  const s = song(); if (s && total) s.lines = total;
}
function isPlaying() {
  if (mode === 'page') return !!webview && !pageState.paused;
  return playerReady && player.getPlayerState && player.getPlayerState() === 1;
}
let playedVid = null;
setInterval(() => {
  if (!videoId || !isPlaying()) return;
  logDay('listen');
  const s = song(); if (!s) return;
  s.listen = (s.listen || 0) + 1;
  if (playedVid !== videoId) { playedVid = videoId; s.plays = (s.plays || 0) + 1; }
}, 1000);
function flushStats() { if (statsDirty) { store.set('stats', stats); statsDirty = false; } }
setInterval(flushStats, 5000);
window.addEventListener('beforeunload', flushStats);

const mins = (sec) => sec >= 3600 ? `${(sec / 3600).toFixed(1)} 小時` : `${Math.round(sec / 60)} 分`;
function streak() {
  const active = (k) => { const d = stats.days[k]; return d && Object.values(d).some(v => v > 0); };
  const d = new Date(); let n = 0;
  if (!active(dayKey(d))) d.setDate(d.getDate() - 1);
  while (active(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function dictTotals() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith('dict:') || k === 'dict:') continue;
    const m = store.get(k, {}); const r = { ok: 0, retry: 0, shown: 0 };
    for (const v of Object.values(m)) if (r[v] !== undefined) r[v]++;
    out[k.slice(5)] = r;
  }
  return out;
}

function renderStats() {
  flushStats();
  const t = stats.days[dayKey()] || {};
  const voc = Object.values(vocabAll());
  const cards = [
    ['今天聽歌', mins(t.listen || 0)],
    ['今天聽寫', `${t.dictLines || 0} 行`],
    ['今天複習單字', `${t.reviews || 0} 張`],
    ['連續學習', `${streak()} 天`],
    ['單字本', `${voc.length} 個`],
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
    const val = document.createElement('span'); val.className = 'sv'; val.textContent = v ? (v < 60 ? '<1' : Math.round(v / 60)) : '';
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
    ? `練過 ${done} 行（一次就對 ${ok}、重試後對 ${retry}、看答案 ${shown}），一次答對率 ${Math.round(ok / done * 100)}%；總共按了 ${tries} 次對答案。`
    : '還沒有聽寫紀錄。';

  const lib = store.get('library', {});
  const ids = new Set([...Object.keys(stats.songs), ...Object.keys(dt)]);
  const rows = [...ids].map(id => ({ id, s: stats.songs[id] || {}, d: dt[id] }))
    .sort((a, b) => (b.s.last || 0) - (a.s.last || 0));
  const tb = $('#sSongs tbody'); tb.innerHTML = '';
  for (const { id, s, d } of rows) {
    const tr = document.createElement('tr');
    const n = d ? d.ok + d.retry + d.shown : 0;
    const cells = [
      s.title || (lib[id] && lib[id].title) || id,
      typeof progressOf === 'function' ? PROGRESS_NAME[progressOf(id)] : '',
      s.listen ? mins(s.listen) : '—',
      s.plays ? `${s.plays} 次` : '—',
      n ? `${n}${s.lines ? '/' + s.lines : ''} 行，一次對 ${Math.round(d.ok / n * 100)}%` : '—',
      s.last ? new Date(s.last).toLocaleDateString() : '—',
    ];
    for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
    tb.appendChild(tr);
  }
  if (!rows.length) tb.innerHTML = '<tr><td colspan="6" class="muted">還沒有紀錄，播一首歌就會開始記。</td></tr>';
}
$('#sReset').onclick = () => {
  if (!confirm('清除聽歌時間、播放次數和每日紀錄？（聽寫成績和單字本不會刪）')) return;
  stats = { days: {}, songs: {} }; store.set('stats', stats); statsDirty = false; renderStats();
};


// ============ 點單字看意思（左鍵） ============
// 目前唱到的那一行（右邊歌詞串）和影片下方／疊在影片上的字幕：左鍵點詞就查字典。
// 其他行點了照舊是跳到那一行；漢字上的振假名點了照舊是改讀音（小視窗裡也有查字典）。
let downAt = null;
document.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
document.addEventListener('click', (e) => {
  if (e.button !== 0 || !e.target.closest) return;
  if (e.target.closest('ruby[data-base]')) return;
  const li = e.target.closest('#lyrics li.current');
  const el = li ? li.querySelector('.txt') : e.target.closest('#nowLine');
  if (!el || (li && !e.target.closest('.txt'))) return;
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;   // 是拖動字幕，不是點
  const pos = charAtPoint(el, e.clientX, e.clientY);
  const w = wordAt(walkLine(el).text, pos);
  if (!w) return;
  e.stopPropagation(); e.preventDefault();
  openDict(w, lineCtx(lineOf(el)), e.clientX, e.clientY);
}, true);

// ============ 整首歌詞中文翻譯（可開關） ============
// 用 Google 翻譯（機器翻譯，僅供參考）；翻過的存在 localStorage 'zh:<影片ID>'，下次不用再翻。
let transOn = store.get('trans', false);
let transFor = null, transBusy = false;
const transKey = () => 'zh:' + (videoId || '');
function transMap() { return videoId ? store.get(transKey(), {}) : {}; }

let transProg = '';
function setTransBtn() {
  const b = $('#transBtn');
  b.classList.toggle('on', transOn);
  b.textContent = transOn ? `中文翻譯：開${transProg ? '（' + transProg + '）' : ''}` : '中文翻譯：關';
  $('#setTrans').checked = transOn;
  $('#setTransState').textContent = transOn && transProg ? transProg : '';
}
// 畫面中間跳出幾秒的提示
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}
function setTrans(on) {
  transOn = on; store.set('trans', on);
  document.body.classList.toggle('trans-on', on);
  if (on) toast(aiReady() ? '已開啟整首歌詞中文翻譯：用 AI 翻譯整首歌（機器翻譯，僅供參考）。'
    : '已開啟整首歌詞中文翻譯：還沒設定 AI 金鑰，先用 Google 機器翻譯（僅供參考）。到 ⚙設定 填金鑰可改用 AI 翻譯。');
  transFor = null;          // 讓下面的定時檢查重新翻譯
  setTransBtn(); paintTrans(); showSrc();
}
$('#transBtn').onclick = (e) => { blurSoon(e); setTrans(!transOn); };
$('#setTrans').onchange = (e) => setTrans(e.target.checked);
$('#setDictZh').checked = dictZh;
$('#setDictZh').onchange = (e) => {
  dictZh = e.target.checked; store.set('dictZh', dictZh);
  if (dictZh) toast('字典會顯示中文意思：這是 Google 機器翻譯，僅供參考。');
};
document.body.classList.toggle('trans-on', transOn);
setTransBtn();

// 翻譯整首：從目前唱到的地方開始，分成小批、同時送 4 批，翻好一批就先顯示
async function translateAll() {
  if (transBusy || !videoId) return;
  const srcInfo = transSrc();
  if (!srcInfo || srcInfo.type !== 'google') return;   // 只有選了 Google 翻譯才用機器翻譯補
  const vid = videoId, src = lines;
  const map = transMap();
  const cur = Math.max(0, LRC.indexAt(src, now() - offset));
  const order = src.map((l, i) => i).sort((a, b) => {
    const da = a >= cur ? a - cur : (a - cur) * -3, db = b >= cur ? b - cur : (b - cur) * -3;   // 先翻後面要唱的
    return da - db;
  });
  const todo = [...new Set(order.map(i => (src[i].text || '').trim()).filter(t => t && !(t in map)))];
  if (!todo.length) { transProg = ''; setTransBtn(); return paintTrans(); }
  transBusy = true;
  const batches = []; let b = [];
  for (const t of todo) {
    const size = batches.length === 0 ? 120 : 300;       // 第一批小一點，最快出來
    if (b.length && (b.join('\n') + '\n' + t).length > size) { batches.push(b); b = []; }
    b.push(t);
  }
  if (b.length) batches.push(b);
  let done = 0, failed = false, next = 0;
  transProg = `翻譯中 0/${todo.length} 行`; setTransBtn(); paintTrans();
  const work = async () => {
    while (next < batches.length && vid === videoId && transOn) {
      const batch = batches[next++];
      const r = await fetchZh(batch.join('\n'), 'ja');
      const out = r && r.text ? r.text.split('\n') : [];
      if (out.length === batch.length) batch.forEach((t, i) => { map[t] = out[i].trim(); });
      else {
        // 行數對不上：一行一行翻
        await Promise.all(batch.map(async (t) => {
          const r1 = await fetchZh(t, 'ja');
          if (r1 && r1.text) map[t] = r1.text.trim(); else failed = true;
        }));
      }
      done += batch.length;
      if (vid !== videoId) return;
      store.set('zh:' + vid, map);
      transProg = done < todo.length ? `翻譯中 ${done}/${todo.length} 行` : '';
      setTransBtn();
      if (src === lines) paintTrans();
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  transBusy = false;
  transProg = failed ? '部分沒翻成功' : '';
  setTransBtn();
  if (src === lines) paintTrans();
}

function paintTrans() {
  const items = $('#lyrics').children;
  const map = transOn ? transMap() : {};
  for (let i = 0; i < items.length && i < lines.length; i++) {
    let z = items[i].querySelector('.zh');
    const key = (lines[i].text || '').trim();
    const t = map[key] || (transBusy && key ? '翻譯中…' : '');
    if (!transOn || !t) { if (z) z.remove(); continue; }
    if (!z) { z = document.createElement('div'); z.className = 'zh'; items[i].appendChild(z); }
    z.textContent = t;
    z.classList.toggle('wait', !map[key]);
  }
  paintNowZh(true);
}
let nowZhIdx = -3;
function paintNowZh(force) {
  const nl = $('#nowLine');
  const idx = lines.length && lines[0].time !== null ? LRC.indexAt(lines, now() - offset) : -1;
  let z = nl.querySelector('.zhline');
  if (!force && idx === nowZhIdx && (!!z === !!(transOn && idx >= 0))) return;
  nowZhIdx = idx;
  const t = transOn && idx >= 0 ? transMap()[(lines[idx].text || '').trim()] : '';
  if (!t) { if (z) z.remove(); return; }
  if (!z) { z = document.createElement('div'); z.className = 'zhline'; nl.appendChild(z); }
  z.textContent = t;
}
// 換歌、換歌詞、歌詞串重畫時重新套上翻譯
setInterval(() => {
  if (!transOn) return;
  const sig = videoId + '|' + lines.length + '|' + (lines[0] ? lines[0].text : '');
  const listOk = !lines.length || $('#lyrics').children.length !== lines.length || $('#lyrics .zh') || !Object.keys(transMap()).length;
  if (sig !== transFor) { transFor = sig; autoTranslate(); }
  else if (!listOk) paintTrans();
}, 500);
const _studyTick = studyTick;
studyTick = function () { _studyTick(); if (transOn) paintNowZh(false); else if ($('#nowLine .zhline')) $('#nowLine .zhline').remove(); };


// ============ 翻譯來源：現成人工翻譯優先 ============
// 'zhsrc:<影片ID>' = { type: 'lrclib'|'web'|'paste'|'google'|'ai', label, url?, hit?, total?, sig? }
// lrclib＝歌詞本身附的中文（LRCLIB／貼上的歌詞裡日文後面帶的中文），由 app.js 的 cleanLyrics 存，另存一份在 'zhlrc:<影片ID>'
const srcKey = () => 'zhsrc:' + (videoId || '');
function transSrc() {
  const s = videoId ? store.get(srcKey(), null) : null;
  if (!s) return null;
  if (s.type === 'yt' || s.type === 'ytauto') return null;          // 「用影片的中文字幕」已拿掉，舊的當作沒有
  if (s.type === 'lrclib' && s.sig !== lyricSig()) return null;     // 換了歌詞，原本附的翻譯不適用
  return s;
}
// 這份歌詞本身附的中文翻譯（沒有就回 null）
function lrcZh() {
  const z = videoId ? store.get('zhlrc:' + videoId, null) : null;
  return z && z.src && z.src.sig === lyricSig() ? z : null;
}
let trCands = [];       // 網路翻譯候選
let finding = false;

function showSrc() {
  const s = transSrc();
  const cov = s && s.total ? `（對到 ${s.hit}/${s.total} 行）` : '';
  $('#trSrc').textContent = s ? `目前使用：${s.label}${cov}` : (videoId ? '這首歌還沒有中文翻譯。' : '');
  const z = lrcZh();
  $('#trLrc').hidden = !z || (s && s.type === 'lrclib');
  $('#trClear').hidden = !s || !['web', 'paste'].includes(s.type);
  $('#trSrcView').textContent = transOn && s ? `中文翻譯來源：${s.label}${s.type === 'google' ? '' : cov}　（到「找歌詞」分頁可以換）` : '';
}
function setTranslation(map, src) {
  if (!videoId) return;
  store.set(transKey(), map); store.set(srcKey(), src);
  showSrc(); renderCands(); paintTrans();
  if (src.type === 'google') translateAll();
}
const lyricTexts = () => lines.map(l => l.text || '');
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function searchQuery() {
  const t = info.track || (info.title || '').replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）|official.*$|music video|mv/ig, ' ');
  return `${t} ${info.track ? info.artist || '' : ''} 中文 歌詞 翻譯`.replace(/\s+/g, ' ').trim();
}
async function findWeb() {
  if (!videoId || !lines.length) return [];
  const vid = videoId, src = lines;
  const q = searchQuery();
  $('#trStatus').textContent = `搜尋中：${q}…`;
  let results = [];
  try { results = (await (await fetch('/web/search?q=' + encodeURIComponent(q))).json()).results || []; } catch { /* 沒網路 */ }
  if (vid !== videoId) return [];
  if (!results.length) { $('#trStatus').textContent = '網路上沒搜到翻譯文章（或連不到搜尋引擎）。可以自己貼上翻譯。'; trCands = []; renderCands(); return []; }
  $('#trStatus').textContent = `找到 ${results.length} 個網頁，正在比對歌詞…`;
  const texts = lyricTexts();
  const cands = [];
  let next = 0;
  const work = async () => {
    while (next < Math.min(results.length, 10)) {
      const r = results[next++];
      try {
        const pg = await (await fetch('/web/page?url=' + encodeURIComponent(r.url))).json();
        if (!pg.lines || !pg.lines.length) continue;
        const a = TransAlign.alignPage(texts, pg.lines, { title: pg.title || r.title || '', keys: [info.track, info.artist] });
        if (a.hit) cands.push({ url: r.url, title: r.title || pg.title || r.url, host: hostOf(r.url), ...a });
      } catch { /* 這個網頁抓不到 */ }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  if (vid !== videoId || src !== lines) return [];
  cands.sort((a, b) => b.hit - a.hit);
  trCands = cands;
  $('#trStatus').textContent = cands.length
    ? `有 ${cands.length} 篇對得上歌詞，點一篇套用（數字是對到幾行）。`
    : '搜到的網頁都對不上這份歌詞。可以自己貼上翻譯，或用 Google 翻譯。';
  renderCands();
  return cands;
}
function renderCands() {
  const ol = $('#trResults'); ol.innerHTML = '';
  const cur = transSrc();
  for (const c of trCands) {
    const li = document.createElement('li');
    if (cur && cur.url === c.url) li.classList.add('applied');
    if (c.hit / c.total < 0.5) li.classList.add('weak');
    const b = document.createElement('b'); b.textContent = c.title.slice(0, 60);
    const meta = document.createElement('span'); meta.className = 'meta'; meta.textContent = `${c.host} · 對到 ${c.hit}/${c.total} 行`;
    const a = document.createElement('a'); a.href = '#'; a.textContent = '開網頁';
    a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); window.open(c.url); };
    const peek = document.createElement('div'); peek.className = 'peek';
    peek.textContent = Object.entries(c.map).slice(0, 2).map(([j, z]) => `${j} → ${z}`).join('\n');
    li.append(b, meta, a, peek);
    li.title = li.classList.contains('applied') ? '再點一次取消套用' : '點一下套用這篇翻譯';
    li.onclick = () => {
      if (li.classList.contains('applied')) return clearTranslation();
      setTranslation(c.map, { type: 'web', label: `${c.host}「${c.title.slice(0, 40)}」`, url: c.url, hit: c.hit, total: c.total });
      toast(`已套用 ${c.host} 的翻譯（再點一次可以取消）`);
    };
    ol.appendChild(li);
  }
}

// 打開翻譯時自動選來源：已選過就沿用；沒有的話用 AI 翻譯（有金鑰）→ 沒金鑰用 Google
async function autoTranslate() {
  if (!transOn || !videoId || !lines.length) { showSrc(); return; }
  await aiConfig();
  const s = transSrc();
  showSrc();
  if (s && s.type === 'ai') {
    const map = transMap();
    if (lyricTexts().some(t => t.trim() && !(t.trim() in map))) translateAI(false);   // 歌詞改過，有新的行
    else paintTrans();
    return;
  }
  if (s && s.type !== 'google') { paintTrans(); return; }
  const z = lrcZh();
  if (!s && z) { setTranslation(z.map, z.src); return; }
  const ai = store.get('zhai:' + videoId, null);
  if (!s && ai && ai.map && !lyricTexts().some(t => t.trim() && norm2(t) && !(t.trim() in ai.map))) { setTranslation(ai.map, ai.src); return; }
  if (aiReady() && !aiFailed[videoId]) { translateAI(false); return; }
  if (!s) setTranslation({}, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）' });
  else translateAll();
}

// ============ AI 翻譯（Gemini / DeepSeek / Claude，金鑰在 ⚙設定） ============
let aiCfg = null;
const aiFailed = {};          // 這次開程式 AI 翻失敗的影片，不要一直重試
const AI_NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
const AI_INFO = {
  gemini: { ph: '貼上 AIza… 開頭的金鑰', how: '申請：到 <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a> 用 Google 帳號登入 → Create API key → 複製貼上。免費額度內不用錢。<br><span class="warn">⚠ Gemini 的失敗率較高：常常伺服器忙碌、翻譯失敗。常失敗的話，建議換別的模型，或改用 DeepSeek／Claude。</span>' },
  deepseek: { ph: '貼上 sk-… 開頭的金鑰', how: '申請：到 <a href="https://platform.deepseek.com/api_keys" target="_blank">platform.deepseek.com</a> 註冊、儲值（儲值幾美元就能翻很多首）→ API keys → Create new API key → 複製貼上。' },
  claude: { ph: '貼上 sk-ant-… 開頭的金鑰', how: '申請：到 <a href="https://platform.claude.com/settings/keys" target="_blank">platform.claude.com</a> 註冊、儲值 → API Keys → Create Key → 複製貼上。' },
};
const MODEL_NAME = {
  'claude-opus-5-5': 'Opus 5.5（最準）', 'claude-sonnet-5-5': 'Sonnet 5.5（準、便宜一半）', 'claude-haiku-5-5': 'Haiku 5.5（最便宜、最快）',
  'deepseek-flash': 'DeepSeek Flash（快、便宜）', 'deepseek-v4-pro': 'DeepSeek V4 Pro（較準、較貴）',
};
const AUTO_NOTE = {
  claude: '自動（先用 Opus 5.5，忙碌或額度不足就換 Sonnet、Haiku）',
  gemini: '自動（用最新的 Flash，忙碌或免費額度用完就換別的；Gemini 失敗率較高）',
  deepseek: '自動（先用 Flash，忙碌就換 V4 Pro）',
};
const USD_TWD = 32;           // 大約的匯率，只用來顯示

async function aiConfig(body) {
  if (aiCfg && !body) return aiCfg;
  try {
    const r = await fetch('/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body || {}) });
    if (r.ok) { const j = await r.json(); if (j.models) aiCfg = j; }
  } catch { /* 舊版主程式沒有這個功能 */ }
  paintAiSettings();
  return aiCfg;
}
const provCfg = (p) => (aiCfg && aiCfg[p]) || {};
function aiReady() { return !!aiCfg && !!provCfg(aiCfg.provider).has; }

// ---- 花費預估 ----
const fmtTWD = (usd) => {
  const t = usd * USD_TWD;
  return t < 0.01 ? '不到 NT$0.01' : `約 NT$${t < 1 ? t.toFixed(2) : t < 10 ? t.toFixed(1) : Math.round(t)}`;
};
// 這首歌（或一般長度的歌）大概要多少 tokens
function songSize() {
  const texts = [...new Set(lyricTexts().map(t => t.trim()).filter(Boolean))];
  return texts.length ? { lines: texts.length, chars: texts.join('').length, real: true } : { lines: 40, chars: 600, real: false };
}
function estTokens(prov, model, size) {
  const last = aiCfg && aiCfg.last && aiCfg.last[prov];
  if (last && last.chars > 0 && last.model === model) {
    const k = size.chars / last.chars;
    return { inTok: Math.round(last.inTok * k), outTok: Math.round(last.outTok * k) };
  }
  const think = /opus|sonnet/.test(model) ? 2000 : /haiku/.test(model) ? 800 : prov === 'gemini' ? 1500 : 1000;
  return { inTok: Math.round(450 + size.chars * 1.2 + size.lines * 4), outTok: Math.round(size.chars * 1.1 + size.lines * 4 + think) };
}
function firstModel(prov) {
  const pick = provCfg(prov).model || 'auto';
  if (pick !== 'auto') return pick;
  return prov === 'claude' ? 'claude-opus-5-5' : prov === 'deepseek' ? 'deepseek-flash' : (aiCfg.models.gemini || [])[0];
}
function spend() { const s = store.get('aiSpend', { by: {} }); s.by = s.by || {}; return s; }
function renderCost() {
  const box = $('#aiCost');
  if (!aiCfg) { box.innerHTML = ''; return; }
  const prov = aiCfg.provider, model = firstModel(prov), price = aiCfg.prices[model];
  const size = songSize(), t = estTokens(prov, model, size);
  const who = size.real ? `這首歌（${size.lines} 行）` : '一首一般長度的歌（約 40 行）';
  const tuned = aiCfg.last && aiCfg.last[prov] && aiCfg.last[prov].model === model && aiCfg.last[prov].chars > 0;
  let html = `<div class="ctitle">預估消耗 <span class="muted">${MODEL_NAME[model] || model}</span></div>`;
  html += `<div>${who}：約 ${(t.inTok + t.outTok).toLocaleString()} tokens（送出 ${t.inTok.toLocaleString()}＋回傳 ${t.outTok.toLocaleString()}）</div>`;
  if (price) {
    const usd = (t.inTok * price.in + t.outTok * price.out) / 1e6;
    html += `<div class="cbig">每首 ${fmtTWD(usd)} <span class="muted">（US$${usd.toFixed(4)}）</span>｜100 首 ${fmtTWD(usd * 100)}</div>`;
    if (price.free) html += '<div class="cfree">✓ Gemini 有免費額度：額度內翻譯不收費，超過才照上面的價格算（沒綁信用卡就不會被收費，只會暫時不能用）。</div>';
    if (prov === 'deepseek') html += `<div class="muted">${aiCfg.peak ? '現在是尖峰時段（價格是離峰的 2 倍）' : '現在是離峰時段（半價）'}；台灣時間平日 09:00–12:00、14:00–18:00 是尖峰。</div>`;
  } else html += '<div class="muted">這個模型的價格不在內建表裡，請看官網。</div>';
  html += `<div class="muted small">價格：每百萬 tokens 輸入 ${price ? 'US$' + price.in : '?'}／輸出 ${price ? 'US$' + price.out : '?'}（2026 年 11 月公開價格，實際以官網為準；匯率以 1 美元＝${USD_TWD} 台幣估算）。${tuned ? '已依上次實際用量校正。' : ''}</div>`;
  const mine = spend().by[prov];
  if (mine && (mine.songs || mine.calls)) html += `<div class="cspent">${AI_NAME[prov]} ${[mine.songs ? `已翻 ${mine.songs} 首` : '', mine.calls ? `查字典／文法解說 ${mine.calls} 次` : ''].filter(Boolean).join('、')}，實際花費 ${mine.usd ? fmtTWD(mine.usd) : 'NT$0'}${mine.free ? `（其中 ${mine.free} 首在免費額度內可能不收費）` : ''} <button id="aiSpendReset" class="link">歸零</button></div>`;
  box.innerHTML = html;
  const rb = $('#aiSpendReset');
  if (rb) rb.onclick = () => { const s = spend(); delete s.by[prov]; store.set('aiSpend', s); renderCost(); };
}
function logSpend(r, kind = 'song') {
  if (!r || !r.usage) return '';
  const s = spend();
  const m = s.by[r.provider] || (s.by[r.provider] = { songs: 0, usd: 0, free: 0 });
  if (kind === 'song') m.songs++; else m.calls = (m.calls || 0) + 1;
  if (r.usage.usd) m.usd += r.usage.usd;
  if (r.usage.free && kind === 'song') m.free++;
  store.set('aiSpend', s);
  if (kind === 'song') { aiCfg = null; aiConfig(); }      // 重新讀主程式記下的實際用量，校正預估
  return r.usage.usd != null ? `花了 ${fmtTWD(r.usage.usd)}${r.usage.free ? '，免費額度內不收費' : ''}` : '';
}

function paintAiSettings() {
  const c = aiCfg;
  if (!c) { $('#aiState').textContent = '讀不到 AI 設定，請重新開啟程式'; return; }
  const prov = c.provider, pc = provCfg(prov);
  document.querySelectorAll('#aiProvs button').forEach(b => {
    const p = b.dataset.prov;
    b.classList.toggle('sel', p === prov);
    b.querySelector('i').textContent = provCfg(p).has ? '✓ 已填金鑰' : '';
  });
  $('#aiKey').value = '';
  $('#aiKey').placeholder = pc.has ? `已儲存（${pc.hint}），要換才重新貼上` : AI_INFO[prov].ph;
  $('#aiKeyDel').hidden = !pc.has;
  $('#aiHow').innerHTML = AI_INFO[prov].how;
  const sel = $('#aiModel');
  const list = c.models[prov] || [];
  sel.innerHTML = '';
  for (const m of ['auto', ...list]) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m === 'auto' ? AUTO_NOTE[prov] : (MODEL_NAME[m] || m) + (c.prices[m] && c.prices[m].free ? '（有免費額度）' : '');
    sel.appendChild(o);
  }
  if (pc.model && pc.model !== 'auto' && !list.includes(pc.model)) { const o = document.createElement('option'); o.value = o.textContent = pc.model; sel.appendChild(o); }
  sel.value = pc.model || 'auto';
  $('#aiState').textContent = aiReady() ? `✓ 整首翻譯會用 ${AI_NAME[prov]}` : '還沒填金鑰：整首翻譯暫時用 Google 翻譯';
  $('#aiState').classList.toggle('ok', aiReady());
  renderCost();
}

let aiBusy = false;
async function translateAI(manual) {
  if (aiBusy || !videoId || !lines.length) return null;
  await aiConfig();
  if (!aiReady()) { toast('還沒設定 AI 金鑰：請到 ⚙設定 →「中文翻譯」填入。'); return null; }
  const vid = videoId, src = lines;
  const texts = [...new Set(lyricTexts().map(t => t.trim()).filter(t => t && norm2(t)))];
  if (!texts.length) return null;
  aiBusy = true; transBusy = true;
  const prov = AI_NAME[aiCfg.provider];
  const usedCfg = aiCfgSig();
  transProg = `${prov} 翻譯中…`; setTransBtn(); paintTrans();
  const t0 = Date.now();
  const tick = setInterval(() => { if (!aiBusy) return clearInterval(tick); transProg = `${prov} 翻譯中…${Math.round((Date.now() - t0) / 1000)} 秒`; setTransBtn(); }, 1000);
  if (manual) $('#trStatus').textContent = `${prov} 翻譯整首歌中，大約要 10～60 秒…`;
  let r;
  try {
    const res = await fetch('/ai/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
      body: JSON.stringify({ lines: texts, title: info.track || info.title || '', artist: info.artist || '' }),
    });
    r = await res.json();
  } catch (err) { r = { error: '連不到程式本身：' + err.message }; }
  aiBusy = false; transBusy = false; transProg = '';
  if (vid !== videoId || src !== lines) { setTransBtn(); return null; }
  if (r.error) {
    // 翻譯途中到設定換了服務或模型：直接用新選的再翻一次
    if (aiCfgSig() !== usedCfg) {
      $('#trStatus').textContent = `剛才的模型失敗了（${r.error}），改用新選的 ${aiModelLabel()} 重新翻譯…`;
      setTransBtn(); return translateAI(true);
    }
    aiFailed[vid] = true;
    toast('AI 翻譯失敗：' + r.error + (manual ? '' : '。先改用 Google 翻譯。') + ' 可以到 ⚙設定 換別的模型，換了會自動重翻。');
    $('#trStatus').textContent = 'AI 翻譯失敗：' + r.error + '　到 ⚙設定 換別的模型，換了會自動重翻。';
    if (!manual && !Object.keys(transMap()).length) setTranslation({}, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）' });
    setTransBtn(); paintTrans();
    return null;
  }
  const old = (transSrc() || {}).type === 'ai' ? transMap() : {};
  const map = { ...old };
  texts.forEach((t, i) => { if (r.lines[i]) map[t] = r.lines[i]; });
  const total = texts.length, hit = texts.filter(t => map[t]).length;
  const aiSrc = { type: 'ai', label: `AI 翻譯（${AI_NAME[r.provider] || prov}${r.model ? ' ' + r.model : ''}，僅供參考）`, hit, total };
  setTranslation(map, aiSrc);
  store.set('zhai:' + vid, { map, src: aiSrc });     // 另存一份：取消網路翻譯後改回 AI 時不用再花錢翻
  setTransBtn();
  const cost = logSpend(r);
  if (manual) $('#trStatus').textContent = `AI 翻譯完成（${hit}/${total} 行${cost ? '，' + cost : ''}）。`;
  else toast(`${AI_NAME[r.provider] || prov} 翻譯完成${cost ? '（' + cost + '）' : ''}`);
  return r;
}
const norm2 = (t) => TransAlign.norm(t);
// 目前選的服務＋模型（用來判斷翻譯途中有沒有換）
const aiCfgSig = () => (aiCfg ? aiCfg.provider + ':' + (provCfg(aiCfg.provider).model || 'auto') : '');
function aiModelLabel() {
  if (!aiCfg) return 'AI';
  const m = provCfg(aiCfg.provider).model || 'auto';
  return `${AI_NAME[aiCfg.provider]} ${m === 'auto' ? '（自動選模型）' : (MODEL_NAME[m] || m)}`;
}
// 換了服務或模型：這首剛才 AI 翻失敗的話，用新的設定重翻
function aiSwitched() {
  const failed = videoId && aiFailed[videoId];
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  if (failed && transOn && !aiBusy && aiReady()) {
    toast(`已換成 ${aiModelLabel()}，重新翻譯這首歌…`);
    translateAI(true);
  } else transFor = null;
}

document.querySelectorAll('#aiProvs button').forEach(b => {
  b.onclick = async () => { $('#aiTestState').textContent = ''; await aiConfig({ provider: b.dataset.prov }); aiSwitched(); };
});
$('#aiModel').onchange = async (e) => { await aiConfig({ [aiCfg.provider + 'Model']: e.target.value }); aiSwitched(); };
async function saveKey() {
  const v = $('#aiKey').value.trim();
  if (!v) { $('#aiTestState').textContent = '請先貼上金鑰。'; return; }
  await aiConfig({ [aiCfg.provider + 'Key']: v });
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  transFor = null;          // 目前這首如果還在用 Google 翻譯，改用 AI 重翻
  $('#aiTestState').className = 'muted';
  $('#aiTestState').textContent = '已儲存。可以按「測試金鑰」確認能不能用。';
}
$('#aiKeySave').onclick = saveKey;
$('#aiKey').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') saveKey(); };
$('#aiKeyDel').onclick = async () => {
  await aiConfig({ [aiCfg.provider + 'Key']: '' });
  $('#aiTestState').className = 'muted';
  $('#aiTestState').textContent = '已刪除這個服務的金鑰。';
};
$('#aiTest').onclick = async (e) => {
  blurSoon(e);
  await aiConfig();
  const st = $('#aiTestState');
  if (!aiReady()) { st.textContent = '還沒填這個服務的金鑰。'; return; }
  st.className = 'muted'; st.textContent = '測試中…';
  try {
    const r = await (await fetch('/ai/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
      body: JSON.stringify({ lines: ['夜空に光る星を見ていた'] }),
    })).json();
    st.textContent = r.error ? '✗ ' + r.error : `✓ 可以用（${r.model}）：「夜空に光る星を見ていた」→「${r.lines[0]}」`;
    st.className = r.error ? 'bad' : 'ok';
  } catch (err) { st.className = 'bad'; st.textContent = '✗ ' + err.message; }
};
// 換歌、打開設定頁時更新預估
let costSig = '';
setInterval(() => {
  if (!$('#settings').classList.contains('active') || !aiCfg) { costSig = ''; return; }
  const sig = videoId + '|' + lines.length;
  if (sig !== costSig) { costSig = sig; renderCost(); }
}, 800);
aiConfig();

$('#trAi').onclick = (e) => { blurSoon(e); delete aiFailed[videoId]; translateAI(true); };
$('#trFind').onclick = (e) => { blurSoon(e); findWeb(); };
// 取消套用網路／貼上的翻譯：清掉，改回自動選（歌詞附的中文 → AI → Google）
function clearTranslation() {
  if (!videoId) return;
  store.set(srcKey(), null); store.set(transKey(), {});
  showSrc(); renderCands(); paintTrans();
  $('#trStatus').textContent = '已取消套用這篇翻譯' + (transOn ? '，改回自動選的翻譯。' : '。');
  transFor = null;          // 讓定時檢查重新自動選
}
$('#trClear').onclick = (e) => { blurSoon(e); clearTranslation(); };
$('#trLrc').onclick = (e) => {
  blurSoon(e);
  const z = lrcZh();
  if (!z) return;
  setTranslation(z.map, z.src);
  $('#trStatus').textContent = `已改回歌詞附的中文翻譯（對到 ${z.src.hit}/${z.src.total} 行）。`;
};
$('#trGoogle').onclick = (e) => { blurSoon(e); setTranslation({}, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）' }); };
$('#trPasteApply').onclick = () => {
  const pasted = $('#trPaste').value.split(/\r?\n/);
  const a = TransAlign.alignPage(lyricTexts(), pasted);
  if (!a.hit) { $('#trStatus').textContent = '貼上的內容對不上這份歌詞：日文要跟歌詞一樣，或中文行數要跟歌詞差不多。'; return; }
  setTranslation(a.map, { type: 'paste', label: '自己貼上的翻譯', hit: a.hit, total: a.total });
  $('#trStatus').textContent = `已套用貼上的翻譯（對到 ${a.hit}/${a.total} 行）。`;
};
$('#trPaste').onkeydown = (e) => e.stopPropagation();
// 換影片時清掉上一首的候選
let candVid = null;
setInterval(() => { if (candVid !== videoId) { candVid = videoId; trCands = []; renderCands(); $('#trStatus').textContent = ''; showSrc(); } }, 700);
showSrc();


// ============ AI：查字典校驗 ============
async function postAI(path, body) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body) });
    return await r.json();
  } catch (err) { return { error: '連不到程式本身：' + err.message }; }
}
// ---- 從影片標題認出歌名、歌手（app.js 的自動找歌詞會呼叫）----
// 每部影片只問一次，結果記在 localStorage 'aiSong'（最多 300 首）；沒填金鑰或關掉這個選項就回 null
let aiSongOn = store.get('aiSongOn', true);
$('#setAiSong').checked = aiSongOn;
$('#setAiSong').onchange = (e) => { aiSongOn = e.target.checked; store.set('aiSongOn', aiSongOn); };
async function aiSongFor(vid, title, author) {
  if (!aiSongOn || !vid || !title) return null;
  const cache = store.get('aiSong', {});
  if (cache[vid] && cache[vid].title === title) return cache[vid].song;
  await aiConfig();
  if (!aiReady()) return null;
  const r = await postAI('/ai/song', { title, author: author || '' });
  if (!r || r.error || !r.song) return null;     // AI 失敗就照原本的方式找，不打擾使用者
  logSpend(r, 'call');
  cache[vid] = { title, song: r.song, at: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > 300) keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0)).slice(0, keys.length - 300).forEach(k => delete cache[k]);
  store.set('aiSong', cache);
  return r.song;
}

let dictAi = store.get('dictAi', true);
$('#setDictAi').checked = dictAi;
$('#setDictAi').onchange = (e) => { dictAi = e.target.checked; store.set('dictAi', dictAi); };

// ---- 查字典：AI 依照這句歌詞校驗 ----
const AI_DICT_MAX = 400;
function aiDictCache(key, val) {
  const all = store.get('aiDict', {});
  if (val === undefined) return all[key];
  all[key] = val;
  const keys = Object.keys(all);
  if (keys.length > AI_DICT_MAX) keys.slice(0, keys.length - AI_DICT_MAX).forEach(k => delete all[k]);
  store.set('aiDict', all);
}
async function aiCheckDict(w) {
  if (!dictAi || !popCtx || popCtx.word !== w) return;
  await aiConfig();
  if (!aiReady() || !popCtx || popCtx.word !== w) return;
  const ctx = popCtx;
  const key = w.surface + '|' + (ctx.line || '');
  const box = $('#dpAi');
  const cached = aiDictCache(key);
  if (cached) { ctx.ai = cached.ai; renderAi(cached.ai, cached.model, true); return; }
  box.hidden = false;
  box.innerHTML = '';
  box.appendChild(el('div', 'ait', '🤖 AI 依照歌詞校驗'));
  box.appendChild(el('div', 'wait', `${AI_NAME[aiCfg.provider]} 正在看這句歌詞確認意思…`));
  const i = typeof ctx.i === 'number' ? ctx.i : -1;
  const jisho = Array.isArray(ctx.jisho) ? ctx.jisho.slice(0, 3).map(e => {
    const jp = (e.japanese || [])[0] || {};
    return { word: jp.word || jp.reading || e.slug, reading: jp.reading || '', senses: (e.senses || []).slice(0, 4).map(s => (s.english_definitions || []).join('; ')) };
  }) : [];
  const r = await postAI('/ai/dict', {
    word: { surface: w.surface, basic: w.basic, reading: w.reading, pos: w.pos, detail: w.detail, form: w.form },
    line: ctx.line || '', prev: i > 0 ? lines[i - 1].text : '', next: i >= 0 && lines[i + 1] ? lines[i + 1].text : '',
    lookWord: ctx.lookWord, jisho,
    zh: ctx.zh && ctx.zh.dict ? ctx.zh.dict.slice(0, 3).map(d => d.terms.slice(0, 4).join('、')).join('；') : (ctx.zh && ctx.zh.text) || '',
  });
  if (popCtx !== ctx) return;
  if (r.error) {
    box.innerHTML = '';
    box.appendChild(el('div', 'ait', '🤖 AI 校驗'));
    box.appendChild(el('div', 'aiwarn', '沒有成功：' + r.error));
    return;
  }
  logSpend(r, 'call');
  ctx.ai = r.ai;
  aiDictCache(key, { ai: r.ai, model: r.model });
  renderAi(r.ai, r.model, false);
  setAddBtn();
}
function renderAi(ai, model, cached) {
  const box = $('#dpAi');
  box.innerHTML = '';
  box.hidden = false;
  const t = el('div', 'ait', '🤖 AI 依照這句歌詞校驗');
  t.appendChild(el('span', 'muted', (model || '') + (cached ? '（之前查過）' : '')));
  box.appendChild(t);
  const m = el('div', 'aim', ai.meaning);
  const rd = ai.surfaceReading || ai.reading;
  if (rd) m.appendChild(el('span', 'air', rd));
  box.appendChild(m);
  const w = popCtx && popCtx.word;
  const facts = [];
  if (ai.base && w && ai.base !== w.basic) facts.push(`原形：${ai.base}${ai.reading ? '（' + ai.reading + '）' : ''}`);
  if (ai.pos) facts.push(ai.pos);
  if (facts.length) box.appendChild(el('div', 'ail', facts.join('　')));
  if (ai.explain) box.appendChild(el('div', 'aix', ai.explain));
  if (ai.lineZh) box.appendChild(el('div', 'ail', '整句：' + ai.lineZh));
  const ok = !ai.check || /^ok\b|^正確|^全部正確/i.test(ai.check.trim());
  box.appendChild(el('div', ok ? 'aiok' : 'aiwarn', ok ? '✓ 字典結果沒有問題' : '⚠ ' + ai.check));
  if (rd && w && w.surface === w.basic && hira(rd) !== hira($('#dpRead').textContent || rd)) $('#dpRead').textContent = rd;
  markBest();
}
// 把 AI 認為最符合的解釋標出來（例如 "1-2" = 第 1 筆第 2 個解釋）
function markBest() {
  document.querySelectorAll('#dpBody li.best').forEach(li => li.classList.remove('best'));
  const b = popCtx && popCtx.ai && String(popCtx.ai.best || '').match(/(\d+)\D+(\d+)/);
  if (!b) return;
  const ent = document.querySelectorAll('#dpBody .dpent')[+b[1] - 1];
  const li = ent && ent.querySelectorAll('li')[+b[2] - 1];
  if (li) li.classList.add('best');
}

// ---- 對時訊息列（點行對時用） ----
let syncUndo = null, syncVid = null;
const fmtOff = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} 秒`;
function showSync(msg, opt = {}) {
  syncVid = videoId;
  $('#syncBox').hidden = false;
  $('#syncMsg').textContent = msg;
  $('#syncUndo').hidden = !opt.undo;
}
function hideSync() { $('#syncBox').hidden = true; }
$('#syncClose').onclick = hideSync;
$('#syncUndo').onclick = () => {
  if (!syncUndo) return;
  if (syncUndo.lines !== lines) setLines(syncUndo.lines);
  setOffset(syncUndo.offset);
  syncUndo = null;
  showSync('已復原成原本的時間。');
};
// ============ 點行對時：在某一行開始唱的瞬間點那一行，整首歌詞就對準 ============
let tapMode = false;
function setTap(on) {
  tapMode = on;
  $('#tapSync').classList.toggle('on', on);
  $('#tapSync').textContent = on ? '⏱ 點行對時中…（Esc 取消）' : '⏱ 點行對時';
  document.body.classList.toggle('tapping', on);
}
$('#tapSync').onclick = (e) => {
  blurSoon(e);
  if (tapMode) { setTap(false); hideSync(); return; }
  if (!videoId || !lines.length) { toast('先載入影片和歌詞。'); return; }
  if (lines[0].time === null) { toast('這份歌詞沒有時間軸，請到 ⚙設定 →「打拍對時」。'); return; }
  setTap(true);
  if ($('#view') && !$('#view').classList.contains('active')) showTab('view');
  showSync('⏱ 播放歌曲，聽到某一行「開始唱」的瞬間，點右邊歌詞串裡的那一行（點錯了可以再按一次「點行對時」重來）。');
};
// 用 window 的捕捉階段，比「點行跳轉」「點詞查字典」先處理
window.addEventListener('click', (e) => {
  if (!tapMode || !e.target.closest) return;
  const li = e.target.closest('#lyrics li');
  if (!li) return;
  e.stopPropagation(); e.preventDefault();
  const i = Array.prototype.indexOf.call($('#lyrics').children, li);
  const l = lines[i];
  if (!l || l.time === null) return;
  const old = offset;
  setOffset(now() - l.time);
  syncUndo = { lines, offset: old };
  setTap(false);
  showSync(`⏱ 已對準：「${(l.text || '').slice(0, 20)}」從現在開始，整首歌詞時間 ${fmtOff(offset)}。要保留的話記得按上面的「儲存」。`, { undo: true });
}, true);
document.addEventListener('keydown', (e) => { if (tapMode && e.key === 'Escape') { setTap(false); hideSync(); } });
// 換歌時收起對時訊息
setInterval(() => {
  if (syncVid && syncVid !== videoId) { hideSync(); syncVid = null; syncUndo = null; }
}, 2000);
