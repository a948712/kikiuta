/* global LRC, Romaji */
import {
  $, store, App, videoId, lines, offset, now, seek, pause, play, tokenizer, tkReady, tokenizeAsync,
  repaintLyrics, dictActive, syncing, confirmAsk, furiFixes,
} from './app.js';
import { vocabAll, toast, ab } from './study.js';
// 2026-12-17 加的學習功能（在 extra.js 之後載入，跟其他檔案只透過 App 事件／掛鉤溝通）：
//  1. 單字熟悉度（不會／學習中／已會）標示＋歌曲難度   2. 每行自動暫停   3. 羅馬拼音

// ============ 1. 單字熟悉度 ============
// 'wordStatus' = { 原形: 'known' | 'learning' | 'unknown' }（自己在字典視窗標的，優先）
// 沒標的字：在單字本裡 → 學習中（複習間隔 ≥ 21 天算已會）；famAuto 設定的 JLPT 等級以下 → 已會；其他 → 不會
let famOn = store.get('famOn', false);
let famSub = store.get('famSub', false);
let famAuto = String(store.get('famAuto', '5'));
if (!['off', '5', '4', '3'].includes(famAuto)) famAuto = '5';
const KNOWN_IVL = 21;
const SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
const SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
const JP = /[ぁ-ゖァ-ヺ一-鿿々]/;
const isKana = (s) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
const baseOf = (t) => (t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form);
// 要算進熟悉度／難度的詞（跟 JLPT 顏色一樣跳過助詞、助動詞、一個假名等）
function countable(t) {
  if (SKIP_POS.has(t.pos) || SKIP_DETAIL.has(t.pos_detail_1)) return false;
  const b = baseOf(t);
  if (!JP.test(b)) return false;
  return !(b.length < 2 && isKana(b));
}
const jlptOf = (t) => (typeof App.jlptOfToken === 'function' && window.JLPT ? App.jlptOfToken(t) : 0);

// 單字本、自己標的狀態有變才重算（比對存檔的原始字串）
let memo = null;
function famData() {
  const a = store.raw('wordStatus'), b = store.raw('vocab');
  if (memo && memo.a === a && memo.b === b && memo.auto === famAuto && memo.jl === !!window.JLPT) return memo;
  const vocab = new Map();
  for (const c of Object.values(vocabAll())) {
    if (!c || !c.w) continue;
    const st = (c.ivl || 0) >= KNOWN_IVL ? 'known' : 'learning';
    if (vocab.get(c.w) !== 'learning') vocab.set(c.w, st);   // 同形異音有兩張卡：有一張還在學就算學習中
  }
  memo = { a, b, auto: famAuto, jl: !!window.JLPT, marks: store.get('wordStatus', {}), vocab, cache: new Map(), ver: (memo ? memo.ver : 0) + 1 };
  return memo;
}
// 一個詞的熟悉度；why：'mark'（自己標的）、'vocab'（單字本）、'jlpt'（依等級自動）、''（預設不會）
function statusOf(base, jl) {
  const d = famData();
  if (d.marks[base]) return { st: d.marks[base], why: 'mark' };
  if (d.vocab.has(base)) return { st: d.vocab.get(base), why: 'vocab' };
  if (famAuto !== 'off' && jl && jl >= Number(famAuto)) return { st: 'known', why: 'jlpt' };
  return { st: 'unknown', why: '' };
}
const tokStatus = (t) => statusOf(baseOf(t), jlptOf(t)).st;

// 給 app.js 的 paintText：每個字回傳 'fam-u:第幾個詞'（不會）／'fam-l:…'（學習中），已會的字是 ''
function famChars(text) {
  if (!famOn && !famSub) return null;
  if (!tokenizer || !tkReady) return null;
  const d = famData();
  if (d.cache.has(text)) return d.cache.get(text);
  let r = null;
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks || !toks.length) return null;   // 背景斷詞還沒好：先不快取
    r = new Array(text.length).fill('');
    let pos = 0, k = 0, any = false;
    for (const t of toks) {
      const len = t.surface_form.length;
      if (countable(t)) {
        const st = tokStatus(t);
        if (st !== 'known') { const c = st === 'learning' ? 'fam-l' : 'fam-u'; for (let i = 0; i < len; i++) r[pos + i] = c + ':' + k; any = true; }
      }
      pos += len; k++;
    }
    if (!any) r = null;
  } catch { return null; }
  App.trimCache(d.cache, 2000);
  d.cache.set(text, r);
  return r;
}
App.famChars = famChars;

function paintFamSet() {
  $('#famOn').checked = famOn; $('#famSub').checked = famSub; $('#famAuto').value = famAuto;
  document.body.classList.toggle('fam-no-list', !famOn);
  document.body.classList.toggle('fam-no-sub', !famSub);
}
// 等級資料（jlpt.js）由 extra.js 需要時才載入：熟悉度依等級自動算、歌曲難度都要用
function needJlpt() {
  if (window.JLPT || typeof App.ensureJlpt !== 'function') return;
  App.ensureJlpt().then((ok) => { if (ok) { memo = null; refreshFam(); } });
}
function refreshFam() { memo = null; repaintLyrics(); songLevelSoon(); }
$('#famOn').onchange = (e) => { famOn = e.target.checked; store.set('famOn', famOn); paintFamSet(); needJlpt(); refreshFam(); };
$('#famSub').onchange = (e) => { famSub = e.target.checked; store.set('famSub', famSub); paintFamSet(); needJlpt(); refreshFam(); };
$('#famAuto').onchange = (e) => { famAuto = e.target.value; store.set('famAuto', famAuto); needJlpt(); refreshFam(); };
$('#famClear').onclick = async () => {
  const n = Object.keys(store.get('wordStatus', {})).length;
  if (!n) { toast('還沒有自己標過熟悉度的字。'); return; }
  if (!await confirmAsk(`要清除自己標的 ${n} 個字的熟悉度嗎？（單字本不受影響）`, '清除')) return;
  store.remove('wordStatus'); refreshFam(); toast('已清除。');
};
paintFamSet();
if (famOn || famSub || famAuto !== 'off') needJlpt();

// 字典視窗裡的「這個字我：不會／學習中／已會」
const FAM_NAME = { unknown: '不會', learning: '學習中', known: '已會' };
let famWord = null;
function paintDictFam() {
  if (!famWord) return;
  const { st, why } = statusOf(famWord.base, famWord.jl);
  for (const b of $('#dpFam').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.fam === st);
    b.setAttribute('aria-pressed', String(b.dataset.fam === st));
  }
  $('#dpFamAuto').textContent = why === 'vocab' ? '（依單字本）' : why === 'jlpt' ? `（N${famWord.jl}，依設定當作已會）` : '';
}
App.on('dictOpen', (w) => {
  const base = (w && (w.basic || w.surface)) || '';
  $('#dpFam').hidden = !base || !JP.test(base);
  famWord = { base, jl: 0 };
  paintDictFam();
  // 等級要用 kuromoji token 才查得準：用原形查一次
  if (base && window.JLPT && typeof App.jlptOfToken === 'function') {
    famWord.jl = App.jlptOfToken({ basic_form: base, surface_form: w.surface || base, pos: '', pos_detail_1: '' });
    paintDictFam();
  }
});
$('#dpFam').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-fam]');
  if (!b || !famWord) return;
  e.stopPropagation();
  const m = store.get('wordStatus', {});
  // 點自己標過的同一個狀態＝取消自己標的（回到依單字本／等級自動判斷）
  if (m[famWord.base] === b.dataset.fam) delete m[famWord.base]; else m[famWord.base] = b.dataset.fam;
  store.set('wordStatus', m);
  memo = null;
  paintDictFam();
  repaintLyrics(); songLevelSoon();
  const now2 = statusOf(famWord.base, famWord.jl);
  toast(`「${famWord.base}」：${FAM_NAME[now2.st]}${now2.why === 'mark' ? '' : '（回到自動判斷）'}`);
  b.blur();
});

// ---------- 歌曲難度 ----------
// 依 JLPT 等級：表裡有等級的詞，涵蓋 90% 要到哪一級（N5 最簡單）；另外算生字（不會）數和已懂比例
const LV_COVER = 0.9;
export function analyzeTokens(tokLines) {
  const seen = new Map();   // 原形 → { jl, st }
  for (const toks of tokLines) {
    for (const t of toks || []) {
      if (!countable(t)) continue;
      const b = baseOf(t);
      if (!seen.has(b)) seen.set(b, { jl: jlptOf(t), st: tokStatus(t) });
    }
  }
  const all = [...seen.values()];
  const total = all.length;
  const unk = all.filter(x => x.st === 'unknown').length, learning = all.filter(x => x.st === 'learning').length;
  const listed = all.filter(x => x.jl).map(x => x.jl);
  let lv = 0;
  if (listed.length >= 5) {
    for (let L = 5; L >= 1; L--) { if (listed.filter(n => n >= L).length / listed.length >= LV_COVER) { lv = L; break; } }
  }
  return { total, unk, learning, known: total - unk - learning, lv, at: Date.now() };
}
async function analyzeLines(ls) {
  const texts = [...new Set(ls.map(l => l.text).filter(Boolean))];
  const toks = [];
  for (const t of texts) { const r = await tokenizeAsync(t); if (!r) return null; toks.push(r); }
  return analyzeTokens(toks);
}
const lvName = (r) => (r.lv ? `N${r.lv}` : '—');
const pct = (r) => (r.total ? Math.round(r.known / r.total * 100) : 0);
function paintSongLevel(r) {
  const el = $('#songLevel');
  if (!r || !r.total) { el.hidden = true; return; }
  el.hidden = false; el.innerHTML = '';
  const b = document.createElement('b'); b.className = 'lvbadge' + (r.lv ? ' jlbadge jl' + r.lv : '');
  b.textContent = r.lv ? `難度約 N${r.lv}` : '難度：等級資料不足';
  b.title = `表裡有 JLPT 等級的詞，九成在 ${lvName(r)} 以下（數字越小越難；N5 最簡單）`;
  const t = document.createElement('span');
  t.textContent = `生字 ${r.unk} 個・學習中 ${r.learning} 個・已懂 ${pct(r)}%（共 ${r.total} 個詞）`;
  el.append(b, ' ', t);
  if (r.unk) {
    const btn = document.createElement('button'); btn.className = 'link'; btn.textContent = '其他字都標為已會';
    btn.title = '把這首歌裡還是「不會」的字全部標成已會（學習中的字不變），之後可在設定清除';
    btn.onclick = markRestKnown;
    el.append(' ', btn);
  }
}
let levelTimer = 0, levelFor = '';
function songLevelSoon() {
  clearTimeout(levelTimer);
  levelTimer = setTimeout(updateSongLevel, 300);
}
async function updateSongLevel() {
  const vid = videoId, src = lines;
  if (!vid || !src.length) { paintSongLevel(null); return; }
  if (!tkReady) { levelTimer = setTimeout(updateSongLevel, 1500); return; }
  if (!window.JLPT) needJlpt();
  const r = await analyzeLines(src);
  if (vid !== videoId || src !== lines) return;   // 算到一半換歌了
  paintSongLevel(r);
  if (r && r.total) saveLevel(vid, r);
  levelFor = vid;
}
// 存起來給「學習 → 歌單」顯示：'songLevel' = { 影片ID: { lv, unk, learning, known, total, at } }
function saveLevel(vid, r) {
  const m = store.get('songLevel', {});
  const old = m[vid];
  if (old && old.lv === r.lv && old.unk === r.unk && old.total === r.total && old.learning === r.learning) return;
  m[vid] = r; store.set('songLevel', m);
}
async function markRestKnown() {
  const src = lines;
  const texts = [...new Set(src.map(l => l.text).filter(Boolean))];
  const words = new Set();
  for (const t of texts) {
    const toks = await tokenizeAsync(t);
    for (const k of toks || []) if (countable(k) && tokStatus(k) === 'unknown') words.add(baseOf(k));
  }
  if (!words.size) return;
  const sample = [...words].slice(0, 12).join('、');
  if (!await confirmAsk(`把這首歌裡 ${words.size} 個「不會」的字標成已會？\n${sample}${words.size > 12 ? '…' : ''}\n\n（之後可以在字典視窗個別改回來，或到「設定 → 字幕顯示」清除）`, '標為已會')) return;
  const m = store.get('wordStatus', {});
  for (const w of words) m[w] = 'known';
  store.set('wordStatus', m);
  refreshFam();
}
App.on('linesChange', () => { paintSongLevel(null); songLevelSoon(); });
App.on('videoChange', () => { paintSongLevel(null); songLevelSoon(); });
App.on('tabChange', (n) => { if (n === 'view' && levelFor !== videoId) songLevelSoon(); });

// 歌單裡每首歌的難度：沒算過、或熟悉度改過之後，在背景重算已存歌曲
App.songLevelText = (id) => {
  const r = store.peek('songLevel', {})[id];
  return r && r.total ? `${r.lv ? '難度 N' + r.lv : '難度 —'}・生字 ${r.unk}` : '';
};
let plBusy = false;
async function levelLibrary() {
  if (plBusy || !tkReady) return;
  plBusy = true;
  try {
    const lib = store.peek('library', {}), m = store.get('songLevel', {});
    let changed = false;
    for (const [id, s] of Object.entries(lib)) {
      if (!s || !s.lrc) continue;
      let ls; try { ls = LRC.parse(s.lrc); } catch { continue; }
      const r = await analyzeLines(ls);
      if (!r || !r.total) continue;
      const o = m[id];
      if (!o || o.lv !== r.lv || o.unk !== r.unk || o.total !== r.total || o.learning !== r.learning) { m[id] = r; changed = true; }
      await new Promise(res => setTimeout(res, 0));   // 讓畫面有機會更新
    }
    for (const id of Object.keys(m)) if (!lib[id]) { delete m[id]; changed = true; }
    if (changed) { store.set('songLevel', m); if (typeof App.renderPlist === 'function' && $('#plist') && $('#plist').classList.contains('active')) App.renderPlist(); }
  } finally { plBusy = false; }
}
App.on('tabChange', (n) => { if (n === 'plist') { if (!window.JLPT) needJlpt(); setTimeout(levelLibrary, 50); } });

// ============ 2. 每行自動暫停 ============
let apOn = store.get('autoPause', false);
let apLast = -2, apWait = null;   // apWait = 停在第幾行的結尾（等使用者繼續）
let apSkip = -1;                   // 剛按繼續：這個邊界不要再停一次
function paintAp() {
  $('#autoPause').textContent = `每行暫停：${apOn ? '開' : '關'}`;
  $('#autoPause').classList.toggle('on', apOn);
  $('#autoPause').setAttribute('aria-pressed', String(apOn));
  $('#apState').textContent = apOn && apWait !== null ? '已暫停：空白鍵繼續、R 重聽這行' : '';
}
$('#autoPause').onclick = (e) => {
  apOn = !apOn; store.set('autoPause', apOn); apWait = null; apLast = -2; paintAp(); e.target.blur();
  if (apOn) toast('每唱完一行會自動暫停：按空白鍵繼續，按 R 重聽這一行。');
};
const hasTimes = () => lines.length && lines[0].time !== null;
// 下一行（時間比這行晚的第一行）的開始時間
function nextStart(i) {
  const n = lines.slice(i + 1).find(l => l.time !== null && l.time > lines[i].time);
  return n ? n.time : null;
}
App.on('tick', () => {
  if (!apOn || !videoId || !hasTimes() || dictActive() || syncing || (ab && ab.b !== null)) { apLast = -2; return; }
  const playing = typeof App.isPlaying === 'function' && App.isPlaying();
  if (!playing) return;
  if (apWait !== null) { apWait = null; paintAp(); }   // 使用者自己按了播放
  const t = now() - offset;
  const i = LRC.indexAt(lines, t);
  if (i < 0) { apLast = i; return; }
  const ns = nextStart(i);
  // 快唱到下一行（提早 0.12 秒，免得下一行的第一個音被播出來）就停；跳轉造成的換行不算
  if (ns !== null && t >= ns - 0.12 && t < ns + 0.5 && apLast === i && apSkip !== i) {
    pause(); apWait = i; apSkip = i; paintAp();
    return;
  }
  if (i !== apLast) { if (apSkip !== i) apSkip = -1; apLast = i; }
});
function apContinue() { if (apWait === null) return; apWait = null; paintAp(); play(); }
function apReplay() {
  if (apWait === null || !lines[apWait]) return;
  const i = apWait;
  apWait = null; apSkip = -1; apLast = i; paintAp();
  seek(Math.max(0, lines[i].time + offset - 0.2));
}
document.addEventListener('keydown', (e) => {
  if (!apOn || apWait === null || dictActive()) return;
  if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target.tagName) || e.target.isContentEditable || e.ctrlKey || e.altKey || e.metaKey) return;
  if (!$('#dictPop').hidden || !$('#gramPop').hidden) return;
  if (e.key === ' ') { e.preventDefault(); apContinue(); }
  else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); apReplay(); }
});
App.on('videoChange', () => { apWait = null; apLast = -2; apSkip = -1; paintAp(); });
paintAp();

// ============ 3. 羅馬拼音 ============
let roOn = store.get('romaji', false);
let roWhere = store.get('roWhere', 'both');
if (!['both', 'sub', 'list'].includes(roWhere)) roWhere = 'both';
const roCache = new Map();
let roFixSig = null;
App.romajiOf = (text) => {
  if (!roOn || !text || !tokenizer || !tkReady || typeof Romaji === 'undefined') return '';
  const fixes = furiFixes();
  if (roFixSig !== fixes) { roFixSig = fixes; roCache.clear(); }
  if (roCache.has(text)) return roCache.get(text);
  let r = '';
  try {
    const toks = tokenizer.tokenize(text);
    if (!toks || !toks.length) return '';
    const fix = (surf) => fixes[surf] || ROMA_FIXED[surf] || '';
    r = Romaji.fromTokens(mergeFixed(toks, fix), fix);
  } catch { return ''; }
  App.trimCache(roCache, 3000);
  roCache.set(text, r);
  return r;
};
// 「二|人」這種被切開、合起來才是熟字訓（或使用者改過讀音）的詞：先併成一個詞再轉羅馬字
function mergeFixed(toks, fix) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    let hit = 0;
    for (let len = 3; len >= 2 && !hit; len--) {
      if (i + len > toks.length) continue;
      if (fix(toks.slice(i, i + len).map(t => t.surface_form).join(''))) hit = len;
    }
    if (!hit) { out.push(toks[i]); continue; }
    const surf = toks.slice(i, i + hit).map(t => t.surface_form).join('');
    out.push({ surface_form: surf, reading: fix(surf), pos: '名詞', pos_detail_1: '一般' });
    i += hit - 1;
  }
  return out;
}
// 斷詞常唸錯的熟字訓（跟振假名用的同一份）
const ROMA_FIXED = {
  一人: 'ひとり', 二人: 'ふたり', 大人: 'おとな', 今朝: 'けさ', 昨日: 'きのう',
  明後日: 'あさって', 一昨日: 'おととい', 今年: 'ことし', 眼鏡: 'めがね', 景色: 'けしき',
};
function paintRo() {
  $('#roOn').checked = roOn; $('#roWhere').value = roWhere; $('#roWhere').disabled = !roOn;
  document.body.classList.toggle('ro-no-sub', roWhere === 'list');
  document.body.classList.toggle('ro-no-list', roWhere === 'sub');
}
$('#roOn').onchange = (e) => { roOn = e.target.checked; store.set('romaji', roOn); paintRo(); repaintLyrics(); };
$('#roWhere').onchange = (e) => { roWhere = e.target.value; store.set('roWhere', roWhere); paintRo(); };
paintRo();
if (roOn) repaintLyrics();
