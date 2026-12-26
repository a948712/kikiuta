import * as LRC from '../core/lrc.ts';
import * as SRS from '../core/srs.ts';
import * as LRCLIB from '../core/lrclib.ts';
import * as Furigana from '../core/furigana.ts';
import * as LyricClean from '../core/lyricclean.ts';
import * as ZhTw from '../core/zhtw.ts';
import * as TransAlign from '../core/transalign.ts';
import {
  wantRate, loadVideo, now, seek, jump, pause, togglePlay, keyTaken, setRate, setLines, tick,
  tokenizeAsync, repaintLyrics, setOffset, showTab, setInfo, dictActive, $, store,
  confirmAsk, App, player, playerReady, videoId, lines, offset, syncing,
  dict, speed, singMode, mode, webview, pageState, lyricSig, tokenizer,
  tokenCache, info, ccZh, videoDuration, remapDictKeys, furiFixes,
  setIcon, icoHtml, CN_NOTE, fillList,
} from './app.ts';
// 學習功能：查字典、單字本（間隔重複）、段落重複與速度、跟唱模式、學習紀錄。
// 這個檔案在 app.js 之後載入，直接使用 app.js 裡的變數和函式。

export const pad2 = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
export const blurSoon = (e) => { if (e && e.target && e.target.blur) e.target.blur(); };

// ============ 播放速度 ============
(() => {
  const sel = $('#speed');
  if (![...sel.options].some(o => parseFloat(o.value) === speed)) App.setSpeed(1);
  sel.value = String(speed);
  sel.onchange = (e) => { App.setSpeed(parseFloat(e.target.value)); store.set('speed', speed); setRate(wantRate()); blurSoon(e); };
  // YouTube 換影片時會把速度重設成 1：播放中（tick 有在跑）時每 0.7 秒檢查一次，拉回選好的速度
  let rateAt = 0;
  const fixRate = () => {
    const r = wantRate();
    if (mode === 'page') { if (webview && pageState.rate && Math.abs(pageState.rate - r) > 0.01) setRate(r); }
    else if (playerReady && player.getPlaybackRate && player.getPlayerState && player.getPlayerState() === 1
      && Math.abs(player.getPlaybackRate() - r) > 0.01) setRate(r);
  };
  App.on('tick', () => { const t = performance.now(); if (t - rateAt > 700) { rateAt = t; fixRate(); } });
  App.on('playerState', (st) => { if (st === 1) fixRate(); });
})();

// ============ AB 段落重複 ============
export let ab = null;          // { a, b }（影片時間，秒）
export let abVid = null, abSeekAt = 0;
export let playStop = null;    // 單字卡「聽例句」：播到這個時間就暫停
// 給 extra.js 用：從 t 開始播，播到 end 就停（取代直接改全域變數）
export let playStopAt = 0;     // 跳轉的時間：剛跳轉時播放器回報的可能還是舊時間，先不要判斷要不要停
let playStart = 0;
export function playRange(t, end) { seek(t); playStart = t; playStop = end; playStopAt = performance.now(); }
App.setPlayStop = playRange;
App.on('videoChange', () => { playStop = null; });

export function abShow() {
  $('#abState').textContent = !ab ? '' : ab.b === null ? `A ${fmtT(ab.a)}，到終點按 B` : `${fmtT(ab.a)} ↔ ${fmtT(ab.b)} 重複中`;
  $('#abA').classList.toggle('on', !!ab);
  $('#abB').classList.toggle('on', !!ab && ab.b !== null);
}
export function abStart(a, b) {
  // 終點在影片結尾之後（例如重複最後一行）：會先播完、停住或換下一首，永遠不會重複。改成結尾前一點點
  const d = videoDuration();
  if (d && b > d - 0.6 && d - 0.6 > a) b = d - 0.6;
  ab = { a: Math.max(0, a), b }; abVid = videoId; abSeekAt = performance.now(); seek(ab.a); abShow();
}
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
  // 加 0.3 秒：剛按「下一行」時會停在那行開始前一點點，要算那一行；還在前奏就重複第一行
  const i = Math.max(0, LRC.indexAt(lines, now() - offset + 0.3));
  const next = lines.slice(i + 1).find(l => l.time !== null && l.time > lines[i].time);
  abStart(lines[i].time + offset - 0.2, (next ? next.time : lines[i].time + 8) + offset);
};
// 段落和整首都在重複時，先取消段落
$('#abOff').onclick = (e) => { blurSoon(e); if (ab) { ab = null; abShow(); } else if (loopOne) setLoop(false); };

// ============ 單首重播（「整首」） ============
let loopOne = false, loopAt = -Infinity;
function setLoop(on) { loopOne = on; $('#loopOne').classList.toggle('on', on); $('#loopOne').setAttribute('aria-pressed', String(on)); store.set('loopOne', on); }
$('#loopOne').onclick = (e) => {
  setLoop(!loopOne); blurSoon(e);
  if (loopOne) App.toast('單首重播：播完會從頭再播同一首，再按一次關掉。');
};
if (store.get('loopOne', false)) setLoop(true);
App.looping = () => loopOne;
// app.js 在一首播完時先問這裡；回傳 true＝已經從頭再播
App.loopSong = () => {
  if (!loopOne || playStop !== null) return false;   // 單字卡「聽例句」剛好播到影片結尾：不是把歌聽完
  if (performance.now() - loopAt < 1000) return true;   // 同一次播完只處理一次
  loopAt = performance.now(); playedVid = null;   // 學習紀錄：再播一遍算多聽一次
  seek(0);
  return true;
};

// ============ 播放快捷鍵：空白鍵 播放／暫停、← → 倒退／快轉 5 秒 ============
// 掛在 window，最後才輪到：對話框、每行暫停、歌詞自己用掉的按鍵不會再來一次。
// 聽寫、打拍對時、單字本複習的空白鍵和方向鍵是別的功能，在那些畫面都不處理
let jumpedAt = 0;
window.addEventListener('keydown', (e) => {
  const d = { ' ': 0, ArrowLeft: -5, ArrowRight: 5 }[e.key];
  if (d === undefined || !videoId || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (dictActive() || $('#sync').classList.contains('active') || (review && $('#vocab').classList.contains('active'))) return;
  if (keyTaken(e)) return;
  e.preventDefault();
  if (d === 0) { if (!e.repeat) togglePlay(); return; }
  if (e.repeat && performance.now() - jumpedAt < 200) return;   // 按住不放：一秒最多跳 5 次
  jumpedAt = performance.now(); jump(d);
});

// 每個畫面更新都會由 app.js 的 tick() 發出 'tick' 事件
export function studyTick() {
  if (ab && abVid !== videoId) { ab = null; abShow(); }
  if (playStop !== null && performance.now() - playStopAt >= 700) {
    const t = now();
    // 使用者自己跳到別的地方（點歌詞、AB 重複、聽寫）：不再管這個停止點，免得之後莫名其妙暫停
    if (t > playStop + 1.5 || t < playStart - 1) playStop = null;
    else if (t >= playStop) { playStop = null; pause(); }
  }
  if (!ab || ab.b === null || dictActive() || syncing) return;
  if (performance.now() - abSeekAt < 600) return;   // 剛跳轉時播放器回報的時間可能還是舊的
  if (now() >= ab.b) { abSeekAt = performance.now(); seek(ab.a); }
}

// ============ 跟唱模式 ============
export function applySing() {
  $('#singMode').value = singMode;
  document.body.classList.toggle('sing-hide', singMode === 'hide');
  repaintLyrics();
}
$('#singMode').onchange = (e) => { App.setSingMode(e.target.value); store.set('sing', singMode); applySing(); blurSoon(e); };
applySing();

// ============ 查字典（在歌詞上按右鍵） ============
// 找出滑鼠指到的是這行的第幾個字（振假名不算，ruby 和「只顯示讀音」的假名當成原本的漢字）
export function walkLine(el, stopAt) {
  let text = '', found = -1;
  (function walk(n) {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        if (stopAt && found < 0 && c === stopAt.node) found = text.length + stopAt.off;
        text += c.nodeValue;
      } else if (c.nodeType === 1) {
        if (c.tagName === 'RT' || (c.classList && (c.classList.contains('zhline') || c.classList.contains('roline')))) continue;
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
export function charAtPoint(el, x, y) {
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
  // 點在文字右邊／行尾的空白時，caretRangeFromPoint 仍會回傳最後一個字：確認滑鼠真的落在那個字上
  if (!pointOnChar(node, off, x, y)) return -1;
  return walkLine(el, { node, off }).found;
}
export function pointOnChar(node, off, x, y) {
  let rects;
  if (node.nodeType === 3) {
    if (!node.nodeValue.length) return false;
    const r = document.createRange(); r.setStart(node, off); r.setEnd(node, Math.min(node.nodeValue.length, off + 1));
    rects = r.getClientRects();
  } else if (node.getClientRects) rects = node.getClientRects();
  if (!rects || !rects.length) return true;   // 量不到位置（例如測試環境）就照舊
  return [...rects].some(b => x >= b.left - 3 && x <= b.right + 3 && y >= b.top - 6 && y <= b.bottom + 6);
}

// 依位置斷詞，回傳那個詞（含原形、詞性）
export function wordAt(text, pos) {
  if (pos < 0 || !text) return null;
  if (tokenizer) {
    for (const t of tokenizer.tokenize(text)) {
      const s = t.word_position - 1, e = s + t.surface_form.length;
      if (pos >= s && pos < e) {
        if (t.pos === '記号' || !t.surface_form.trim()) return null;
        const own = Furigana.withFixes(t.surface_form, t.reading, furiFixes());   // 自己改過讀音的照改過的
        return {
          surface: t.surface_form,
          basic: t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form,
          reading: own || (t.reading && t.reading !== '*' ? Furigana.toHira(t.reading) : ''), own: !!own,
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

// 背景斷詞還沒斷過這句（例如單字卡上的例句、快取剛被清掉）：先等斷詞好再找詞，不要直接當成「沒點到詞」
export async function wordAtAsync(text, pos) {
  if (pos >= 0 && text && tokenizer && typeof tokenizeAsync === 'function' && !tokenCache.has(text)) {
    try { await tokenizeAsync(text); } catch {}
  }
  return wordAt(text, pos);
}

// 這行歌詞在第幾行（用來記例句的時間）
export function lineOf(el) {
  const li = el.closest('#lyrics li');
  if (li) return [...li.parentElement.children].indexOf(li);
  if (el.id === 'nowLine') return LRC.indexAt(lines, now() - offset);
  return -1;
}

export let popCtx = null;       // { word, line, vid, t, end, title }
export const jishoCache = new Map();

document.addEventListener('contextmenu', async (e) => {
  const target = e.target.closest && e.target.closest('#lyrics li, #nowLine, #vLine');
  if (!target) return;
  const el = target.matches('#lyrics li') ? target.querySelector('.txt') : target;
  if (!el) return;
  e.preventDefault();
  const pos = charAtPoint(el, e.clientX, e.clientY);
  const { text } = walkLine(el), ctx = el.id === 'vLine' ? null : lineCtx(lineOf(el));   // 先記下是哪一行：等斷詞的時候可能換到下一行、歌詞重畫
  const w = await wordAtAsync(text, pos);
  if (!w) {   // 點在單字以外（時間、空白、標點）：講解整句文法（extra.js）
    if (el.id !== 'vLine' && typeof App.openGrammar === 'function') App.openGrammar(ctx, e.clientX, e.clientY);
    return;
  }
  openDict(w, ctx, e.clientX, e.clientY);
});

export function lineCtx(i) {
  if (i < 0 || !lines[i]) return null;
  const next = lines.slice(i + 1).find(l => l.time !== null && l.time > (lines[i].time || 0));
  return {
    i, line: lines[i].text, vid: videoId,
    t: lines[i].time !== null ? Math.max(0, lines[i].time + offset - 0.2) : null,
    end: lines[i].time !== null ? (next ? next.time : lines[i].time + 8) + offset : null,
    title: info.track || info.title || '',
  };
}

// 給 AI 看的前一句、後一句。字典開著時可能已經換了歌、換了歌詞：那時候的 lines 不是這一句的，寧可空白
export function nearLines(ctx) {
  const i = ctx && typeof ctx.i === 'number' ? ctx.i : -1;
  if (i < 0 || ctx.vid !== videoId || !lines[i] || lines[i].text !== ctx.line) return { prev: '', next: '' };
  return { prev: i > 0 ? lines[i - 1].text : '', next: lines[i + 1] ? lines[i + 1].text : '' };
}

// 改讀音的小視窗裡的「查字典」
export let lastRuby = null;
document.addEventListener('click', (e) => {
  const r = e.target.closest && e.target.closest('ruby[data-base]');
  if (r) lastRuby = r;
  const pop = $('#dictPop');
  if (!pop.hidden && !App.dictDock && !e.target.closest('#dictPop') && !e.target.closest('#feLookup')) closeDict();
}, true);
$('#feLookup').onclick = async () => {
  const r = lastRuby; if (!r || !r.isConnected) return;
  const el = r.closest('.txt, #nowLine'); if (!el) return;
  const { text, found } = walkLine(el, { node: r, off: 0 }), ctx = lineCtx(lineOf(el)), b = r.getBoundingClientRect();
  const w = (await wordAtAsync(text, found)) || { surface: r.dataset.base, basic: r.dataset.base, reading: r.dataset.orig || '' };
  $('#feCancel').click();
  openDict(w, ctx, b.left + b.width / 2, b.bottom);
};

export const POS_ZH = [
  ['Noun', '名詞'], ['Godan verb', '五段動詞'], ['Ichidan verb', '一段動詞'], ['Suru verb', 'する動詞'],
  ['Kuru verb', 'くる動詞'], ['Transitive verb', '他動詞'], ['Intransitive verb', '自動詞'],
  ['I-adjective', 'い形容詞'], ['Na-adjective', 'な形容詞'], ['No-adjective', '可接「の」'],
  ['Pre-noun adjectival', '連體詞'], ['Adverb', '副詞'], ['Particle', '助詞'], ['Auxiliary verb', '助動詞'],
  ['Auxiliary adjective', '補助形容詞'], ['Expressions', '慣用語'], ['Pronoun', '代名詞'], ['Conjunction', '連接詞'],
  ['Interjection', '感嘆詞'], ['Suffix', '接尾詞'], ['Prefix', '接頭詞'], ['Counter', '量詞'], ['Numeric', '數詞'],
  ['Place', '地名'], ['Wikipedia definition', '維基百科'], ['Auxiliary', '補助'],
];
export const posZh = (p) => { const m = POS_ZH.find(([en]) => p.startsWith(en)); return m ? m[1] : p; };

export function openDict(w, ctx, x, y) {
  const pop = $('#dictPop');
  if (popCtx && popCtx.aiAbort) popCtx.aiAbort.abort();   // 換查別的字：上一個字的 AI 校驗停掉
  popCtx = { ...(ctx || {}), word: w };
  $('#dpWord').textContent = w.basic;
  $('#dpRead').textContent = w.reading && w.basic === w.surface ? w.reading : '';
  const morph = [];
  if (w.surface !== w.basic) morph.push(`歌詞裡是「${w.surface}」`);
  if (w.pos) morph.push(`詞性：${w.pos}${w.detail ? '（' + w.detail + '）' : ''}`);
  if (w.form) morph.push(`活用：${w.form}`);
  $('#dpMorph').textContent = morph.join('　');
  $('#dpNote').value = '';
  setAddBtn();   // 也會把這張卡（真正的卡片鍵）的筆記填進筆記欄
  $('#dpBody').innerHTML = '<p class="muted">查詢中…</p>';
  pop.hidden = false;
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
  logDay('lookups');
  const show = (res) => { if (popCtx && popCtx.word === w) { Object.assign(popCtx, res); renderDict(res); setAddBtn(); } };
  $('#dpAi').hidden = true;
  lookupAll(w, show).then((res) => { show(res); aiCheckDict(w); });   // 先顯示字典，英文解釋的中文翻譯好了再補上，最後 AI 校驗
  App.emit('dictOpen', w);
}
// 視窗打開後內容才變多（字典結果、AI 校驗）：下緣超出畫面就往上移，不然「加入單字本」那排按鈕會按不到。文法解說也一樣。
{
  const keepIn = (pop) => {
    if (pop.hidden) return;
    const r = pop.getBoundingClientRect();
    if (r.bottom > innerHeight - 8) pop.style.top = Math.max(8, innerHeight - 8 - r.height) + 'px';
  };
  const pops = [$('#dictPop'), $('#gramPop')], ro = new ResizeObserver(() => pops.forEach(keepIn));
  for (const pop of pops) ro.observe(pop);
  window.addEventListener('resize', () => pops.forEach(keepIn));
}
export function closeDict() {
  if (popCtx && popCtx.aiAbort) popCtx.aiAbort.abort();   // 視窗關了：AI 校驗不用再跑（不再計費）
  $('#dictPop').hidden = true; popCtx = null;
}

// ---- 字典資料 ----
// Jisho（日英，JMdict）＋ Google 翻譯的辭典結果（日→繁中）；英文解釋也翻成中文。
export const zhCache = new Map();
export const API_HEADERS = { 'X-App': 'lyrics-player' };   // 本機 API 會檢查這個標頭，擋掉其他網頁借用
export async function getJSON(url) {
  const res = await fetch(url, { headers: API_HEADERS });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
export async function fetchJisho(word) {
  if (jishoCache.has(word)) return jishoCache.get(word);
  try {
    const j = await getJSON('/jisho?keyword=' + encodeURIComponent(word));
    const data = (j.data || []).slice(0, 6);
    App.trimCache(jishoCache, 500);
    jishoCache.set(word, data);
    return data;
  } catch (err) {
    return { error: err.message };
  }
}
// 回傳 { text: 整體翻譯, dict: [{ pos, terms:[…] }] }；sl='en' 時翻英文
// Google 翻譯的非官方介面太密集會被限流（429）：全程式同時最多 2 個請求；被限流就暫停一段時間
export let zhActive = 0, zhPauseUntil = 0;
export const zhWaiters = [];
// 名額直接交給排隊的人（不先減再加），中間插進來的請求才不會讓同時數量超過 2
export async function zhSlot() {
  if (zhActive >= 2) await new Promise(r => zhWaiters.push(r));
  else zhActive++;
  // 等的時候別的請求可能又被限流、把時間往後延：醒來要再看一次
  for (let wait; (wait = zhPauseUntil - Date.now()) > 0;) await new Promise(r => setTimeout(r, wait));
}
export function zhRelease() { const n = zhWaiters.shift(); if (n) n(); else zhActive--; }
export async function fetchZh(text, sl = 'ja') {
  const key = sl + '|' + text;
  if (zhCache.has(key)) return zhCache.get(key);
  await zhSlot();
  try {
    const res = await fetch(`/zh?sl=${sl}&q=${encodeURIComponent(text)}`, { headers: API_HEADERS });
    if (res.status === 429) { zhPauseUntil = Date.now() + 60 * 1000; App.toast('Google 翻譯暫時限制使用次數，1 分鐘後再繼續。'); throw new Error('429'); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const out = {
      text: Array.isArray(d && d[0]) ? d[0].map(x => (x && x[0]) || '').join('') : '',
      dict: Array.isArray(d && d[1]) ? d[1].filter(e => Array.isArray(e) && Array.isArray(e[1]))
        .map(e => ({ pos: String(e[0] || ''), terms: e[1].slice(0, 6) })) : [],
    };
    if (zhCache.size > 500) zhCache.delete(zhCache.keys().next().value);
    zhCache.set(key, out);
    return out;
  } catch {
    return null;
  } finally { zhRelease(); }
}

export const hira = (s) => Furigana.toHira(s || '');
// Jisho 的結果裡，字形或讀音完全相同的排前面（避免「踊れる」跑出「踊らされる」）
export function exactFirst(data, word) {
  if (!Array.isArray(data)) return data;
  const hit = (e) => (e.japanese || []).some(j => j.word === word || (!j.word && hira(j.reading) === hira(word)) || (j.reading && hira(j.reading) === hira(word) && !/[一-鿿]/.test(word)));
  return [...data.filter(hit), ...data.filter(e => !hit(e))];
}
export const hasExact = (data, word) => Array.isArray(data) && data.length && exactFirst(data, word)[0] !== undefined
  && (exactFirst(data, word)[0].japanese || []).some(j => j.word === word || hira(j.reading) === hira(word));

// 可能形（踊れる、書ける）→ 原本的五段動詞（踊る、書く）
export const E2U = { え: 'う', け: 'く', げ: 'ぐ', せ: 'す', て: 'つ', ね: 'ぬ', べ: 'ぶ', め: 'む', れ: 'る' };
export function potentialBase(w) {
  if (w.pos !== '動詞' || !/[えけげせてねべめれ]る$/.test(w.basic)) return null;
  const b = w.basic;
  return b.slice(0, -2) + E2U[b.slice(-2, -1)];
}

export let dictZh = store.get('dictZh', true);   // 設定：字典顯示中文（Google 翻譯）
export async function lookupAll(w, onBase) {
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
  // 同一個寫法有好幾種讀音（辛い＝からい／つらい）：跟歌詞唸法一樣的那一筆排到最前面。
  // Google 只看得到寫法，翻的是最常見的那個意思，所以不用它的，中文意思改用這一筆自己的解釋
  const moved = pickSense({ word: w, lookWord: word, jisho }).i;
  if (moved) { jisho = [jisho[moved], ...jisho.filter((e, k) => k !== moved)]; zh = null; }
  const hasDefs = Array.isArray(jisho) && jisho.length;
  if (onBase) onBase({ jisho, zh, zhSenses: null, lookWord: word, note, moved, pending: useZh && hasDefs });
  if (!useZh) return { jisho, zh: null, zhSenses: null, lookWord: word, note, moved, pending: false };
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
  return { jisho, zh, zhSenses, lookWord: word, note, moved, pending: false };
}
// 這個詞在這句唸什麼 → 是字典的哪一筆。前面的優先：自己改過的讀音 → AI 看整句判斷的 → 斷詞的讀音
function pickSense(ctx) {
  const w = ctx.word, ai = ctx.ai || {}, base = ctx.lookWord || w.basic;
  const here = { s: w.surface, r: w.reading };
  const byAi = [!ai.base || ai.base === base ? { s: base, r: ai.reading } : null, { s: ai.word || w.surface, r: ai.surfaceReading }];
  return Furigana.pickEntry(ctx.jisho, base, w.own ? [here, ...byAi] : [...byAi, here]);
}

export function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

export function renderDict(res) {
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
    if (!zh) body.appendChild(el('p', 'muted', '連不到字典，請檢查網路，或按下面的按鈕開網頁查。'));
    return;
  }
  if (!jisho.length) {
    if (!zh) body.appendChild(el('p', 'muted', '查不到這個詞，可以按下面的按鈕開網頁查。'));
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
  if (zh || zhSenses) body.appendChild(el('p', 'dpsrc', '中文由 Google 翻譯，僅供參考。'));
  markBest();
}

export function meaningOf(res) {
  if (!res) return '';
  if (res.ai && res.ai.meaning) return res.ai.meaning;
  if (res.zh && res.zh.dict && res.zh.dict.length) return res.zh.dict.slice(0, 2).map(d => d.terms.slice(0, 4).join('、')).join('；');
  const data = res.jisho;
  if (!Array.isArray(data) || !data.length) return res.zh && res.zh.text || '';
  const zs = res.zhSenses;
  return (data[0].senses || []).slice(0, 3).map((s, k) => (zs && zs['0:' + k]) || (s.english_definitions || []).join('; ')).join(' / ');
}
// 字典視窗對應到單字本的哪張卡：從單字本點開的就是那張；否則依原形＋讀音算（可能形存成原形、同形異音加【讀音】）
export function popCardKey(voc) {
  if (popCtx.cardKey && voc[popCtx.cardKey]) return popCtx.cardKey;
  const base = popCtx.lookWord || popCtx.word.basic, key = vocabKeyFor(voc, base, readingFor(popCtx));
  // 寂しい（さびしい／さみしい）這種同一筆字典的不同唸法是同一個詞：已經有卡就用那張
  const old = voc[base], ent = !voc[key] && old && Array.isArray(popCtx.jisho) && popCtx.jisho[pickSense(popCtx).i];
  return ent && (ent.japanese || []).some(j => j.word === base && hira(j.reading) === hira(old.r)) ? base : key;
}
export function setAddBtn() {
  if (!popCtx) return;
  const voc = store.peek('vocab', {});
  const key = popCardKey(voc);
  setIcon($('#dpAdd'), voc[key] ? 'check' : 'plus', voc[key] ? '已在單字本（更新筆記）' : '加入單字本');
  // 筆記欄顯示「這張卡」的筆記（查字典結果回來後卡片鍵可能會變）；使用者已經在打字就不要蓋掉
  if (!popCtx.noteTouched && popCtx.noteKey !== key) {
    popCtx.noteKey = key;
    $('#dpNote').value = (voc[key] && voc[key].note) || '';
  }
}
$('#dpClose').onclick = () => closeDict();
$('#dpJisho').onclick = () => { if (popCtx) window.open('https://jisho.org/search/' + encodeURIComponent(popCtx.word.basic)); };
$('#dpWeblio').onclick = () => { if (popCtx) window.open('https://cjjc.weblio.jp/content/' + encodeURIComponent(popCtx.lookWord || popCtx.word.basic)); };
$('#dpNote').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('#dpAdd').click(); if (e.key === 'Escape') closeDict(); };
$('#dpNote').oninput = () => { if (popCtx) popCtx.noteTouched = true; };
$('#dpAdd').onclick = () => {
  if (!popCtx) return;
  const w = popCtx.word;
  const voc = store.peek('vocab', {});   // 只讀：要改的那張是另外複製的
  const base = popCtx.lookWord || w.basic;   // 可能形會存成原形（踊れる → 踊る）
  const key = popCardKey(voc);
  const old = voc[key];
  const card = old ? { ...old } : {
    w: base, added: Date.now(), due: Date.now(), ivl: 0, ease: 2.5, reps: 0, lapses: 0,
  };
  if (key !== base) card.k = key;
  card.r = card.r || readingFor(popCtx);
  card.m = old && /[一-鿿]/.test(old.m || '') ? old.m : (meaningOf(popCtx) || card.m || '');
  card.pos = card.pos || w.pos || '';
  // 沒動過筆記欄就保留原本的筆記（不要因為筆記欄沒顯示到而清空）
  card.note = popCtx.noteTouched || !old ? $('#dpNote').value.trim() : (old.note || '');
  popCtx.noteKey = key; popCtx.noteTouched = false;
  card.upd = Date.now();
  if (!card.line && popCtx.line) Object.assign(card, { line: popCtx.line, vid: popCtx.vid, t: popCtx.t, end: popCtx.end, title: popCtx.title });
  store.put('vocab', key, card);
  if (!old) logDay('words');
  setAddBtn();
  updateDueBadge();
  if ($('#vocab').classList.contains('active')) renderVocab();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#dictPop').hidden && !e.target.closest('#furiEdit')) { closeDict(); e.stopPropagation(); }   // 正在改讀音：先關改讀音的小視窗
}, true);

// ============ 單字本＋間隔重複 ============
export const DAY = 864e5;
// 單字本搜尋：不分英文大小寫（extra.js 匯出 Anki 也用）
export function cardMatches(c, q) {
  const k = String(q || '').toLowerCase();
  return [c.w, c.r, c.m, c.note, c.line, c.title].some(v => v && String(v).toLowerCase().includes(k));
}
// 在例句裡找單字的位置：單字本存的是原形（踊る），歌詞裡常是活用形（踊っている），
// 找不到原形時改找詞幹（去掉詞尾的假名），回傳 { k, len }，找不到回 null
export function locateWord(line, w) {
  if (!line || !w) return null;
  let k = line.indexOf(w);
  if (k >= 0) return { k, len: w.length };
  const kh = Furigana.toHira(w), lh = Furigana.toHira(line);
  if (kh !== w && (k = lh.indexOf(kh)) >= 0) return { k, len: w.length };
  for (let n = w.length - 1; n >= 1; n--) {
    const stem = w.slice(0, n);
    if (!/[一-鿿々]/.test(stem) && stem.length < 2) break;   // 只剩一個假名太容易認錯
    k = line.indexOf(stem);
    if (k < 0) continue;
    let len = stem.length;
    // 詞幹後面接著的平假名（活用語尾）一起標起來，最多 4 個字
    while (len < stem.length + 4 && k + len < line.length && /[ぁ-ゖ]/.test(line[k + len])) len++;
    return { k, len };
  }
  return null;
}
export const vocabAll = () => store.get('vocab', {});
// 單字本的鍵：通常就是原形（c.w）；同形異音（今日 きょう／こんにち）第二個以後存成「原形【讀音】」，鍵記在 c.k
export const cardKey = (c) => c.k || c.w;
// 這個字典小視窗裡的詞，原形的讀音是什麼（字典裡跟歌詞唸法一樣的那個讀音）
export function readingFor(ctx) {
  return pickSense(ctx).reading || ((ctx.lookWord || ctx.word.basic) === ctx.word.surface ? ctx.word.reading : '') || '';
}
export function vocabKeyFor(voc, base, reading) {
  // 這個讀音已經有自己的卡（例如「辛い【つらい】」）：用那張，不要因為原形那張被刪了又建一張重複的
  const rk = reading ? `${base}【${Furigana.toHira(reading)}】` : '';
  if (rk && voc[rk]) return rk;
  const old = voc[base];
  if (!old || !reading || !old.r || Furigana.toHira(old.r) === Furigana.toHira(reading)) return base;
  return `${base}【${Furigana.toHira(reading)}】`;
}
export function dueCards() {
  const t = Date.now();
  return Object.values(store.peek('vocab', {})).filter(c => c.due <= t).sort((a, b) => a.due - b.due);
}
let lastDue = -1;
export function updateDueBadge() {
  const at = Date.now();
  let n = 0;
  for (const c of Object.values(store.peek('vocab', {}))) if (c.due <= at) n++;
  // 單字本開著（沒在複習、沒在改卡片）時，該複習的數量變了：面板上的「開始複習」和剩餘時間也要跟著更新
  if (n !== lastDue && lastDue !== -1 && $('#vocab').classList.contains('active') && !review && !$('#vList .vedit')) { lastDue = n; renderVocab(); }
  lastDue = n;
  $('#vocabTab').textContent = n ? `單字本 (${n})` : '單字本';
  $('#studyTab').textContent = n ? `學習 (${n})` : '學習';
  $('#studyTab').title = n ? `聽寫、單字本、學習紀錄｜有 ${n} 個單字該複習了` : '聽寫、單字本、學習紀錄';
}
setInterval(updateDueBadge, 30000);
updateDueBadge();

// 依回答排下次複習：邏輯在 srs.js（純函式，有單元測試）
export function schedule(c, g, load = dueLoad(c)) { return SRS.schedule(c, g, Date.now(), load); }
// 幾天後的那天已經排了幾張別的卡：同一天加的單字才會分散到不同天複習，不會每次都擠在同一天
function dueLoad(card) {
  const byDay = dueDays(), at = Date.now(), mine = store.peek('vocab', {})[cardKey(card)], own = mine ? SRS.dayStart(mine.due, 0) : null;
  return (days) => { const d = SRS.dayStart(at, days); return (byDay.get(d) || 0) - (d === own ? 1 : 0); };
}
// 每一天有幾張卡要複習（全部的卡）。評分只動一張，跟著加減就好，不用整本重算
let dayMemo = { voc: null, map: null };
function dueDays() {
  const voc = store.peek('vocab', {});
  if (dayMemo.voc !== voc) {
    const map = new Map(), start = new Map();   // start：每 15 分鐘 → 那天的 0 點（換算日期很慢，同一段時間只算一次）
    for (const c of Object.values(voc)) {
      const k = Math.floor(c.due / 9e5);
      let d = start.get(k); if (d === undefined) start.set(k, d = SRS.dayStart(c.due, 0));
      map.set(d, (map.get(d) || 0) + 1);
    }
    dayMemo = { voc, map };
  }
  return dayMemo.map;
}
function putCard(old, card) {
  const map = dueDays();
  store.put('vocab', cardKey(card), card);
  const a = SRS.dayStart(old.due, 0), b = SRS.dayStart(card.due, 0);
  map.set(a, map.get(a) - 1); map.set(b, (map.get(b) || 0) + 1);
  dayMemo.voc = store.peek('vocab', {});
}
export const ivlText = (c) => c.ivl ? `${c.ivl} 天` : '10 分';

export function dueText(c) {
  const d = c.due - Date.now();
  if (d <= 0) return '該複習了';
  if (d < DAY) return d < 3600e3 ? `${Math.ceil(d / 60000)} 分鐘後` : `${Math.round(d / 3600e3)} 小時後`;
  return `${Math.round(d / DAY)} 天後`;
}

// 單字本的卡片，新加的在前面；資料沒變就用上次排好的（只讀不改）
let vocMemo = { raw: null, all: [], hay: new Map() };
function vocabSorted() {
  const raw = store.raw('vocab');
  if (vocMemo.raw !== raw) vocMemo = { raw, all: Object.values(store.peek('vocab', {})).sort((a, b) => b.added - a.added), hay: new Map() };
  return vocMemo.all;
}
// 搜尋用的文字：每張卡只轉一次小寫（比對的規則跟 cardMatches 一樣，欄位之間用換行隔開才不會跨欄位比對到）
function vocabSearch(all, q) {
  const k = q.toLowerCase(), hay = vocMemo.hay;
  if (k.includes('\n')) return all.filter(c => cardMatches(c, q));
  if (!hay.size) for (const c of all) hay.set(c, [c.w, c.r, c.m, c.note, c.line, c.title].filter(Boolean).join('\n').toLowerCase());
  return all.filter(c => hay.get(c).includes(k));
}
export function renderVocab() {
  const all = vocabSorted();
  const q = $('#vFilter').value.trim();
  const list = q ? vocabSearch(all, q) : all;
  const now = Date.now(), due = all.reduce((n, c) => n + (c.due <= now), 0);
  $('#vDue').textContent = all.length ? `共 ${all.length} 個，${due ? `${due} 個該複習` : '目前沒有要複習的'}` : '';
  $('#vReview').disabled = !due;
  $('#vEmpty').style.display = all.length ? 'none' : '';
  fillList($('#vList'), list.map(c => ({
    key: cardKey(c), sig: [c.w, c.r, c.m, c.note, c.line, c.title].join('\0'), make: () => vocabRow(c),
    update: (li) => {
      const e = li.firstChild.children[2], t = dueText(c), cls = 'vdue' + (c.due <= Date.now() ? ' now' : '');
      if (e.textContent !== t) e.textContent = t;
      if (e.className !== cls) e.className = cls;
    },
  })));
}
function vocabRow(c) {
  const li = document.createElement('li'); li.dataset.k = cardKey(c);
  const head = document.createElement('div'); head.className = 'vh';
  const b = document.createElement('b'); b.textContent = c.w;
  const r = document.createElement('span'); r.className = 'vr'; r.textContent = c.r && c.r !== c.w ? c.r : '';
  const due2 = document.createElement('span');   // 內容由 renderVocab 的 update 填
  const del = document.createElement('button'); del.className = 'vdel'; setIcon(del, 'x'); del.title = '從單字本刪除';
  del.setAttribute('aria-label', `從單字本刪除 ${c.w}`);
  del.onclick = async (e) => {
    e.stopPropagation();
    if (!await confirmAsk(`從單字本刪除「${c.w}」？`, '刪除')) return;
    const v = vocabAll(); delete v[cardKey(c)]; store.set('vocab', v); renderVocab(); updateDueBadge();
  };
  const edit = document.createElement('button'); edit.className = 'vpen'; setIcon(edit, 'pencil'); edit.title = '改讀音、意思、筆記';
  edit.setAttribute('aria-label', `修改 ${c.w}`);
  edit.onclick = (e) => { e.stopPropagation(); editCard(li, cardKey(c)); };
  head.append(b, r, due2, edit, del);
  li.appendChild(head);
  const m = document.createElement('div'); m.className = 'vm';
  m.textContent = [c.note, c.m].filter(Boolean).join('　｜　');
  li.appendChild(m);
  if (c.line) { const l = document.createElement('div'); l.className = 'vl'; l.textContent = `「${c.line}」${c.title ? ' — ' + c.title : ''}`; li.appendChild(l); }
  li.onclick = () => { const rc = li.getBoundingClientRect(); openDict({ surface: c.w, basic: c.w, reading: c.r }, { cardKey: cardKey(c) }, rc.left + 120, rc.top + 20); };
  return li;
}
// 改單字卡：讀音、意思、筆記（查字典時抓錯的可以自己改）
export function editCard(li, key) {
  const c = store.peek('vocab', {})[key];
  if (!c || li.querySelector('.vedit')) return;
  const box = el('div', 'vedit'), err = el('p', 'verr'), inputs = {};
  err.setAttribute('role', 'alert');
  const close = () => { renderVocab(); const n = [...$('#vList').children].find(x => x.dataset.k === key); if (n) n.querySelector('.vpen').focus({ preventScroll: true }); };
  const save = () => {
    const to = saveCard(key, { r: inputs.r.value, m: inputs.m.value, note: inputs.note.value });
    if (!to) { err.textContent = `單字本裡已經有「${c.w}${inputs.r.value.trim() ? `（${inputs.r.value.trim()}）` : ''}」這張卡了。`; inputs.r.focus(); return; }
    key = to; close(); updateDueBadge();
  };
  for (const [k, name] of [['r', '讀音'], ['m', '意思'], ['note', '筆記']]) {
    const lab = el('label', '', name), i = el(k === 'm' ? 'textarea' : 'input');
    i.value = c[k] || ''; i.spellcheck = false; if (k === 'm') i.rows = 2;
    lab.appendChild(i); box.appendChild(lab); inputs[k] = i;
  }
  const row = el('div', 'row'), ok = el('button', 'primary', '儲存'), no = el('button', '', '取消');
  ok.onclick = save; no.onclick = close;
  row.append(ok, no); box.append(err, row);
  box.onclick = (e) => e.stopPropagation();   // 點表單不要打開字典
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;   // 中文、日文輸入法選字中的 Enter／Esc
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); save(); }
  };
  li.classList.add('editing'); li.appendChild(box);
  inputs.r.focus(); inputs.r.select();
}
// 存改過的卡片，回傳卡片的鍵。讀音改了，鍵也可能要換（同形異音第二張以後是「原形【讀音】」）；
// 改成的讀音已經有另一張卡：不存，回傳 ''
export function saveCard(key, { r, m, note }) {
  const voc = vocabAll(), c = { ...voc[key] };
  if (!voc[key]) return '';
  const reading = String(r || '').trim();
  let to = key;
  if (hira(reading) !== hira(c.r)) {
    delete voc[key];
    to = vocabKeyFor(voc, c.w, reading);
    if (voc[to]) return '';
    if (to !== c.w) c.k = to; else delete c.k;
  }
  Object.assign(c, { r: reading, m: String(m || '').trim(), note: String(note || '').trim(), upd: Date.now() });
  voc[to] = c;
  store.set('vocab', voc);
  return to;
}
$('#vFilter').oninput = () => renderVocab();
App.on('tabChange', (n) => { if (n === 'vocab') renderVocab(); if (n === 'stats') renderStats(); });
$('#vFilter').onkeydown = (e) => e.stopPropagation();

export let review = null;    // { queue:[word], cur, back }
$('#vReview').onclick = (e) => {
  blurSoon(e);
  const q = dueCards().map(cardKey);
  if (!q.length) return;
  review = { queue: q, done: 0 };
  $('#vCard').hidden = false; $('#vList').hidden = true;
  nextCard();
};
$('#vQuit').onclick = () => endReview();
export function endReview(msg) {
  review = null; $('#vCard').hidden = true; $('#vList').hidden = false;
  renderVocab(); updateDueBadge();
  if (msg) $('#vDue').textContent = msg;
}
export function nextCard() {
  if (!review) return;
  const voc = store.peek('vocab', {});
  while (review.queue.length && !voc[review.queue[0]]) review.queue.shift();
  if (!review.queue.length) return endReview(`複習完了！這次複習 ${review.done} 張。`);
  const c = voc[review.queue[0]];
  review.cur = cardKey(c); review.back = false;
  $('#vLeft').textContent = `還有 ${review.queue.length} 張`;
  $('#vWord').textContent = c.w;
  const ln = $('#vLine'); ln.innerHTML = '';
  if (c.line) {
    const hit = locateWord(c.line, c.w);
    if (hit) {
      ln.append(c.line.slice(0, hit.k));
      const mk = document.createElement('mark'); mk.textContent = c.line.slice(hit.k, hit.k + hit.len); ln.appendChild(mk);
      ln.append(c.line.slice(hit.k + hit.len));
    } else ln.textContent = c.line;
  }
  $('#vRead').textContent = c.r && c.r !== c.w ? c.r : '';
  $('#vMean').innerHTML = '';
  if (c.note) { const n = document.createElement('div'); n.className = 'vnote'; n.textContent = c.note; $('#vMean').appendChild(n); }
  if (c.m) { const n = document.createElement('div'); n.textContent = c.m; $('#vMean').appendChild(n); }
  if (c.title) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = `出自：${c.title}`; $('#vMean').appendChild(n); }
  const load = dueLoad(c);
  for (let g = 1; g <= 4; g++) $('#vI' + g).textContent = ivlText(schedule(c, g, load));
  $('#vBack').hidden = true; $('#vGrade').hidden = true; $('#vShow').hidden = false;
  $('#vPlay').hidden = !(c.line && c.vid && c.t !== null && c.t !== undefined);
}
export function showBack() {
  if (!review || review.back) return;
  review.back = true;
  $('#vBack').hidden = false; $('#vGrade').hidden = false; $('#vShow').hidden = true;
}
export function grade(g) {
  if (!review || !review.back) return;
  const c = store.peek('vocab', {})[review.cur];
  review.queue.shift();
  if (c) {
    putCard(c, schedule(c, g));
    if (g === 1) review.queue.push(cardKey(c));      // 忘記的這一輪最後再考一次
    logDay('reviews');
  }
  review.done++;
  nextCard();
}
$('#vShow').onclick = (e) => { blurSoon(e); showBack(); };
document.querySelectorAll('#vGrade [data-grade]').forEach(b => b.onclick = (e) => { blurSoon(e); grade(+b.dataset.grade); });
$('#vPlay').onclick = async (e) => {
  blurSoon(e);
  if (!review) return;
  const c = store.peek('vocab', {})[review.cur]; if (!c || !c.vid) return;
  if (c.vid !== videoId) {
    const s = store.peek('library', {})[c.vid];
    if (!s) { App.toast(`要先載入這首歌${c.title ? `（${c.title}）` : ''}才能聽例句。`); return; }
    await App.saveIfDirty();
    loadVideo(c.vid); setLines(LRC.parse(s.lrc)); setOffset(s.offset || 0);
    setInfo({ ...(s.info || {}), title: s.title, source: '歌曲清單' });
    $('#library').value = c.vid;   // 歌曲清單也要跟著換，不然「刪除」會刪到上一首
    setIcon($('#vPlay'), 'play', '影片載入中，稍後再按一次');
    setTimeout(() => { setIcon($('#vPlay'), 'play', '聽例句'); }, 3000);
    return;
  }
  playRange(c.t, c.end || c.t + 8);
};
document.addEventListener('keydown', (e) => {
  if (!review || !$('#vocab').classList.contains('active')) return;
  if (keyTaken(e)) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!review.back) showBack(); else grade(3); }
  else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); if (!review.back) showBack(); else grade(+e.key); }
  else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); $('#vPlay').click(); }
});

// ============ 學習紀錄 ============
// 存檔 'stats' = { days: { 'YYYY-MM-DD': { listen 秒, dictLines, dictOk, tries, reviews, lookups, words } },
//                          songs: { 影片ID: { title, listen 秒, plays, lines, last } } }
export let stats = store.get('stats', { days: {}, songs: {} });
stats.days = stats.days || {}; stats.songs = stats.songs || {};
export let statsDirty = false;
export const today = () => (stats.days[dayKey()] = stats.days[dayKey()] || {});
export function song() {
  if (!videoId) return null;
  const s = (stats.songs[videoId] = stats.songs[videoId] || { listen: 0, plays: 0 });
  const t = info.track ? `${info.track}${info.artist ? ' / ' + info.artist : ''}` : info.title;
  if (t) s.title = t;
  s.last = Date.now();
  return s;
}
export function logDay(k, n = 1) { const d = today(); d[k] = (d[k] || 0) + n; statsDirty = true; }
export function logTry() { logDay('tries'); const s = song(); if (s) s.tries = (s.tries || 0) + 1; }
export function logDict(v, total) {
  logDay('dictLines'); if (v === 'ok') logDay('dictOk');
  const s = song(); if (s && total) s.lines = total;
}
App.logTry = logTry;
App.logDict = logDict;
export function isPlaying() {
  if (mode === 'page') return !!webview && !pageState.paused;
  return playerReady && player.getPlayerState && player.getPlayerState() === 1;
}
export let playedVid = null, listenAt = performance.now(), listenAcc = 0;
// 用實際經過的時間累加（計時器在視窗縮小時可能被降速，不能假設每次剛好 1 秒）
setInterval(() => {
  const t = performance.now(), dt = Math.min(10, (t - listenAt) / 1000);
  listenAt = t;
  if (!videoId || !isPlaying()) return;
  listenAcc += dt;
  const sec = Math.floor(listenAcc);
  if (!sec) return;
  listenAcc -= sec;
  logDay('listen', sec);
  const s = song(); if (!s) return;
  s.listen = (s.listen || 0) + sec;
  if (playedVid !== videoId) { playedVid = videoId; s.plays = (s.plays || 0) + 1; }
}, 1000);
// 每首歌的紀錄不要無限長大：超過 800 首時，不在歌曲清單、又最久沒聽的先刪（每日紀錄不動）
export const STATS_SONGS_MAX = 800;
export function pruneStatsSongs() {
  const ids = Object.keys(stats.songs);
  if (ids.length <= STATS_SONGS_MAX) return;
  const lib = store.peek('library', {});
  const drop = ids.filter(id => !lib[id] && id !== videoId)
    .sort((a, b) => (stats.songs[a].last || 0) - (stats.songs[b].last || 0))
    .slice(0, ids.length - Math.round(STATS_SONGS_MAX * 0.9));
  for (const id of drop) delete stats.songs[id];
}
export function flushStats() { if (statsDirty) { pruneStatsSongs(); store.set('stats', stats); statsDirty = false; } }
// 每 30 秒寫一次就好（關程式前會再寫一次，不會少算）
setInterval(flushStats, 30000);
window.addEventListener('beforeunload', flushStats);
App.on('beforeClose', flushStats);
App.isPlaying = isPlaying;
// 備份還原後重新讀紀錄（取代 extra.js 直接改全域變數）
export function reloadStats() {
  stats = store.get('stats', { days: {}, songs: {} });
  stats.days = stats.days || {}; stats.songs = stats.songs || {};
  statsDirty = false;
}

export const mins = (sec) => sec >= 3600 ? `${(sec / 3600).toFixed(1)} 小時` : `${Math.round(sec / 60)} 分`;
export function streak() {
  const active = (k) => { const d = stats.days[k]; return d && Object.values(d).some(v => v > 0); };
  const d = new Date(); let n = 0;
  if (!active(dayKey(d))) d.setDate(d.getDate() - 1);
  while (active(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
// 這首歌目前歌詞的「時間|歌詞」（聽寫成績用這個當鍵）；調過時間後舊的鍵就不算，避免「已練 45/40 行」
export const dictKeyCache = new Map();
export function validDictLines(id) {
  const cur = id === videoId && lines.length;
  const s = cur ? null : store.peek('library', {})[id];
  if (!cur && !s) return null;
  const sig = cur ? lyricSig() + '|' + lines.map(l => l.time).join(',') : s.lrc;
  const hit = dictKeyCache.get(id);
  if (hit && hit.sig === sig) return hit.map;
  const map = new Map();   // 歌詞 → [時間…]
  for (const l of (cur ? lines : LRC.parse(s.lrc || ''))) {
    if (l.time === null) continue;
    if (!map.has(l.text)) map.set(l.text, []);
    map.get(l.text).push(l.time);
  }
  if (dictKeyCache.size > 3000) dictKeyCache.clear();
  dictKeyCache.set(id, { sig, map });
  return map;
}
export function dictKeyValid(map, key) {
  const bar = key.indexOf('|');
  const t = parseFloat(key.slice(0, bar)), text = key.slice(bar + 1);
  const ts = map.get(text);
  return !!ts && ts.some(x => Math.abs(x - t) < 0.02);   // 存檔時時間會四捨五入到 0.01 秒
}
// 每首歌的聽寫成績；成績和歌詞都沒變的歌用上次算好的
const totalsCache = new Map();   // 影片 ID → { raw, valid, r }
function totalOf(id) {
  const k = 'dict:' + id, raw = store.raw(k), valid = validDictLines(id), old = totalsCache.get(id);
  if (old && old.raw === raw && old.valid === valid) return old.r;
  const r = { ok: 0, retry: 0, shown: 0 }, entries = Object.entries(store.peek(k, {}));
  // 一行都對不上（例如舊資料格式）就全部照算，不要把紀錄算成 0
  const useValid = valid && valid.size && entries.some(([key]) => dictKeyValid(valid, key));
  for (const [key, v] of entries) {
    if (useValid && !dictKeyValid(valid, key)) continue;
    if (r[v] !== undefined) r[v]++;
  }
  totalsCache.set(id, { raw, valid, r });
  return r;
}
const dictIds = () => store.keys().filter(k => k.startsWith('dict:') && k !== 'dict:').map(k => k.slice(5));
export function dictTotals() { return Object.fromEntries(dictIds().map(id => [id, totalOf(id)])); }
// 開程式之後趁空檔先算好，第一次打開學習紀錄、歌單才不用等
App.on('dataReady', () => {
  const ids = dictIds(), step = (d) => {
    do { if (!ids.length) return; totalOf(ids.pop()); } while (d.timeRemaining() > 2);
    requestIdleCallback(step);
  };
  requestIdleCallback(step);
});

export function renderStats() {
  flushStats();
  const t = stats.days[dayKey()] || {};
  const cards = [
    ['今天聽歌', mins(t.listen || 0)],
    ['今天聽寫', `${t.dictLines || 0} 行`],
    ['今天複習單字', `${t.reviews || 0} 張`],
    ['連續學習', `${streak()} 天`],
    ['單字本', `${vocabSorted().length} 個`],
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
    ? `練過 ${done} 行（一次就對 ${ok}、重試後對 ${retry}、看答案 ${shown}），一次答對率 ${Math.round(ok / done * 100)}%，對答案 ${tries} 次。`
    : '還沒有聽寫紀錄。';

  const lib = store.peek('library', {});
  const ids = new Set([...Object.keys(stats.songs), ...Object.keys(dt)]);
  const rows = [...ids].map(id => ({ id, s: stats.songs[id] || {}, d: dt[id] }))
    .sort((a, b) => (b.s.last || 0) - (a.s.last || 0));
  fillList($('#sSongs tbody'), rows.length ? rows.map(({ id, s, d }) => {
    const n = d ? d.ok + d.retry + d.shown : 0;
    const cells = [
      s.title || (lib[id] && lib[id].title) || id,
      typeof App.progressName === 'function' ? App.progressName(id) : '',
      s.listen ? mins(s.listen) : '—',
      s.plays ? `${s.plays} 次` : '—',
      n ? `${s.lines ? Math.min(n, s.lines) + '/' + s.lines : n} 行，一次對 ${Math.round(d.ok / n * 100)}%` : '—',
      s.last ? localDate(s.last) : '—',
    ];
    return { key: id, sig: cells.join('\0'), make: () => {
      const tr = document.createElement('tr');
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
      return tr;
    } };
  }) : [{ key: '', sig: '', make: () => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="6" class="muted">還沒有紀錄，播一首歌就會開始記。</td>';
    return tr;
  } }], 40, Infinity);
}
// toLocaleDateString 很慢（每次都重新準備格式）：共用一個，同一天只算一次
const dateFmt = new Intl.DateTimeFormat(), dateMemo = new Map();
function localDate(ms) {
  const d = new Date(ms), k = d.getFullYear() * 400 + d.getMonth() * 31 + d.getDate();
  if (!dateMemo.has(k)) dateMemo.set(k, dateFmt.format(d));
  return dateMemo.get(k);
}
$('#sReset').onclick = async () => {
  if (!await confirmAsk('清除聽歌時間、播放次數和每日紀錄？（聽寫成績和單字本會保留）', '清除')) return;
  // 保留每首歌的總行數（聽寫進度的分母），其他清掉
  const songs = {};
  for (const [id, s] of Object.entries(stats.songs || {})) if (s && s.lines) songs[id] = { lines: s.lines, title: s.title };
  stats = { days: {}, songs }; store.set('stats', stats); statsDirty = false; renderStats();
};


// ============ 點單字看意思（左鍵） ============
// 目前唱到的那一行（右邊歌詞串）和影片下方／疊在影片上的字幕：左鍵點詞就查字典。
// 其他行點了照舊是跳到那一行；漢字上的振假名點了照舊是改讀音（小視窗裡也有查字典）。
export let downAt = null;
document.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
document.addEventListener('click', async (e) => {
  if (e.button !== 0 || !e.target.closest) return;
  if (!App.wordClick && e.target.closest('ruby[data-base]')) return;
  const li = e.target.closest(App.wordClick ? '#lyrics li' : '#lyrics li.current');
  const el = li ? li.querySelector('.txt') : e.target.closest('#nowLine');
  if (!el || (li && !e.target.closest('.txt'))) return;
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;   // 是拖動字幕，不是點
  const pos = charAtPoint(el, e.clientX, e.clientY);
  const text = walkLine(el).text;
  // 跟右鍵一樣：這句還沒斷詞（剛換歌、快取被清掉）就等斷詞好再查，不要當成沒點到詞
  if (pos < 0 || !text[pos] || /[\s\p{P}\p{S}]/u.test(text[pos])) return;
  e.stopPropagation(); e.preventDefault();
  const ctx = lineCtx(lineOf(el)), x = e.clientX, y = e.clientY;
  const w = wordAt(text, pos) || await wordAtAsync(text, pos);
  if (w) openDict(w, ctx, x, y);
}, true);

// ============ 整首歌詞中文翻譯（可開關） ============
// 用 Google 翻譯（機器翻譯，僅供參考）；翻過的存在 'zh:<影片ID>'，下次不用再翻。
export let transOn = store.get('trans', false);
export let transFor = null;
// 正在翻譯的影片（以影片為單位：上一首還在翻時換歌，新歌照樣可以開始翻）
// AI 翻譯可能同時有好幾首在跑（A 翻到一半換 B、再換回 A）：每首各記一個工作，
// 同一首還在翻就等同一個結果，不會再送一次付費請求；取消鍵只停目前這首，關掉翻譯就全部停。
export let transBusyVid = null;
export const aiJobs = new Map();   // 影片 ID → { ac: AbortController, promise }
export const transBusyNow = () => !!videoId && (transBusyVid === videoId || aiJobs.has(videoId));
export function paintAiCancel() { $('#trAiCancel').hidden = !(videoId && aiJobs.has(videoId)); }
export function abortAllAi() { for (const j of aiJobs.values()) j.ac.abort(); }
export const transKey = () => 'zh:' + (videoId || '');
// 以前存的翻譯可能是簡體：讀出來一律先轉成繁體（沒有簡體就是原本那份）
export function transMap() { return videoId ? ZhTw.map(store.get(transKey(), {})) : {}; }

export let transProg = '';
export let transGen = 0;          // 每次換翻譯來源 +1：還在跑的 Google 翻譯發現代數變了就不要再寫入
export function setTransBtn() {
  const b = $('#transBtn');
  b.classList.toggle('on', transOn);
  b.setAttribute('aria-pressed', String(transOn));
  setIcon(b, transOn ? 'check' : 'trans', '中文翻譯');
  $('#transState').textContent = transOn && transProg ? `中文翻譯：${transProg}` : '';
  $('#setTrans').checked = transOn;
  $('#setTransState').textContent = transOn && transProg ? transProg : '';
}
// 畫面中間跳出幾秒的提示
export const toast = (msg) => App.toast(msg);
export function setTrans(on) {
  transOn = on; store.set('trans', on);
  if (!on) abortAllAi();     // 關掉翻譯：正在跑的 AI 翻譯也停掉，不再花錢
  document.body.classList.toggle('trans-on', on);
  if (on) toast(aiReady() ? '已開啟中文翻譯（AI 翻譯，僅供參考）。'
    : '已開啟中文翻譯（Google 翻譯，僅供參考）。到「設定」填金鑰可改用 AI。');
  transFor = null;          // 重新選翻譯來源
  setTransBtn(); paintTrans(); showSrc();
  checkTrans();
}
$('#transBtn').onclick = (e) => { blurSoon(e); setTrans(!transOn); };
$('#setTrans').onchange = (e) => setTrans(e.target.checked);
$('#setDictZh').checked = dictZh;
$('#setDictZh').onchange = (e) => {
  dictZh = e.target.checked; store.set('dictZh', dictZh);
  if (dictZh) toast('字典會顯示中文意思（Google 翻譯，僅供參考）。');
};
document.body.classList.toggle('trans-on', transOn);
setTransBtn();

// 翻譯整首：從目前唱到的地方開始，分成小批、同時送 4 批，翻好一批就先顯示
export async function translateAll() {
  if (!videoId || transBusyVid === videoId) return;
  const srcInfo = transSrc();
  if (!srcInfo || srcInfo.type !== 'google') return;   // 只有選了 Google 翻譯才用機器翻譯補
  const vid = videoId, src = lines, gen = transGen;
  const map = transMap();
  const still = () => vid === videoId && transOn && gen === transGen && (transSrc() || {}).type === 'google';
  const cur = Math.max(0, LRC.indexAt(src, now() - offset));
  const order = src.map((l, i) => i).sort((a, b) => {
    const da = a >= cur ? a - cur : (a - cur) * -3, db = b >= cur ? b - cur : (b - cur) * -3;   // 先翻後面要唱的
    return da - db;
  });
  const todo = [...new Set(order.map(i => (src[i].text || '').trim()).filter(t => t && !(t in map)))];
  if (!todo.length) { transProg = ''; setTransBtn(); return paintTrans(); }
  transBusyVid = vid;
  const batches = []; let b = [];
  for (const t of todo) {
    const size = batches.length === 0 ? 120 : 300;       // 第一批小一點，最快出來
    if (b.length && (b.join('\n') + '\n' + t).length > size) { batches.push(b); b = []; }
    b.push(t);
  }
  if (b.length) batches.push(b);
  let done = 0, failed = false, next = 0, stop = false;
  // 連不上或被限流（fetchZh 回 null）：同一批等一下再送，最多送 3 次；還是不行就整首先停，不要一直占著、一直送
  const ask = async (text) => {
    for (let k = 1; !stop && still(); k++) {
      const r = await fetchZh(text, 'ja');
      if (r) return r;
      if (k >= 3) {
        if (!stop && still()) toast('Google 翻譯暫時不能用。晚點把中文翻譯關掉再打開，就會接著翻。');
        stop = true;
      } else if (zhPauseUntil <= Date.now()) await new Promise(res => setTimeout(res, k * 2000));   // 被限流時 fetchZh 自己會等
    }
    return null;
  };
  transProg = `翻譯中 0/${todo.length} 行`; setTransBtn(); paintTrans();
  const work = async () => {
    while (next < batches.length && !stop && still()) {
      const batch = batches[next++];
      const r = await ask(batch.join('\n'));
      if (!r) { failed = true; return; }
      const out = r.text ? r.text.split('\n') : [];
      if (out.length === batch.length) batch.forEach((t, i) => { map[t] = out[i].trim(); });
      else {
        // 行數對不上：一行一行翻
        for (const t of batch) {     // 一行一行慢慢補，不要一次噴出幾十個請求（Google 會限流）
          if (!still()) return;
          const r1 = await ask(t);
          if (r1 && r1.text) map[t] = r1.text.trim(); else failed = true;
          if (!r1) break;   // 已經停了：這批翻好的幾行還是要存
        }
      }
      done += batch.length;
      if (!still()) return;   // 翻到一半換了影片或改用 AI／貼上的翻譯：不要蓋掉新的
      store.set('zh:' + vid, map);
      transProg = done < todo.length ? `翻譯中 ${done}/${todo.length} 行` : '';
      setTransBtn();
      if (src === lines) paintTrans();
    }
  };
  await Promise.all([work(), work()]);
  if (transBusyVid === vid) transBusyVid = null;
  if (vid !== videoId) {   // 翻到一半換了歌：替新歌重新檢查；按鈕上不要留著上一首的進度
    if (!transBusyNow()) { transProg = ''; setTransBtn(); }
    transFor = null; checkTrans(); return;
  }
  // 翻到一半換了歌詞、或又按了一次「改用 Google 翻譯」：剛才因為還在翻而沒開始的，現在補翻
  if ((src !== lines || gen !== transGen) && transOn && !aiJobs.has(vid) && (transSrc() || {}).type === 'google') return translateAll();
  transProg = failed && still() ? '部分沒翻成功' : '';
  setTransBtn();
  if (src === lines) paintTrans();
}

export function paintTrans() {
  const items = $('#lyrics').children;
  const map = transOn ? transMap() : {};
  for (let i = 0; i < items.length && i < lines.length; i++) {
    let z = items[i].querySelector('.zh');
    const key = (lines[i].text || '').trim();
    const t = map[key] || (transBusyNow() && key ? '翻譯中…' : '');
    if (!transOn || !t) { if (z) z.remove(); continue; }
    if (!z) { z = document.createElement('div'); z.className = 'zh'; items[i].appendChild(z); }
    z.textContent = t;
    z.classList.toggle('wait', !map[key]);
  }
  paintNowZh(true);
}
export let nowZhIdx = -3, nowZhShow = null, nowZhHas = false;
// 每格畫面都會呼叫：同一行、同樣顯示狀態就什麼都不做（翻譯更新時 paintTrans 會用 force 重畫）
export function paintNowZh(force) {
  const nl = $('#nowLine');
  const idx = lines.length && lines[0].time !== null ? LRC.indexAt(lines, now() - offset) : -1;
  let z = nl.querySelector('.zhline');
  const show = transOn && idx >= 0 && !dictActive();   // 聽寫時不顯示中文，免得洩漏答案
  if (!force && idx === nowZhIdx && show === nowZhShow && !!z === nowZhHas) return;
  nowZhIdx = idx; nowZhShow = show; nowZhHas = false;
  const t = show ? transMap()[(lines[idx].text || '').trim()] : '';
  if (!t) { if (z) z.remove(); return; }
  if (!z) { z = document.createElement('div'); z.className = 'zhline'; nl.appendChild(z); }
  z.textContent = t;
  nowZhHas = true;
}
// 換歌、換歌詞、歌詞串重畫時重新套上翻譯（由 app.js 的事件觸發，取代每 0.5 秒輪詢）
export let transCheckQueued = false;
let transLyrics = '';   // 上次自動選來源時的歌詞
export function checkTrans() {
  if (transCheckQueued) return;
  transCheckQueued = true;
  // 等同一輪的 loadVideo＋setLines 都做完再檢查，避免拿新影片 ID 配上一首的歌詞
  setTimeout(() => {
    transCheckQueued = false;
    if (!transOn) return;
    const sig = videoId + '|' + lines.length + '|' + (lines[0] ? lines[0].text : '');
    const was = transLyrics; transLyrics = videoId + '|' + lyricSig();
    // 換成行數、第一行都一樣的另一份歌詞：原本附的中文不能用了，也要重新選來源
    if (sig !== transFor || (was !== transLyrics && !transSrc() && !aiJobs.has(videoId))) { transFor = sig; autoTranslate(); }
    else {
      paintTrans();
      // 只改了中間幾行（行數、第一行都沒變）：Google 翻譯只補沒翻過的行
      if (!aiJobs.has(videoId)) translateAll();
    }
  }, 0);
}
App.on('videoChange', checkTrans);
App.on('linesChange', checkTrans);
App.on('tick', () => {
  studyTick();
  if (transOn) paintNowZh(false); else if ($('#nowLine .zhline')) $('#nowLine .zhline').remove();
});
// 切到聽寫或離開聽寫時，馬上把字幕上的中文藏起來／放回去
App.on('tabChange', () => { if (transOn) paintNowZh(true); });


// ============ 翻譯來源：現成人工翻譯優先 ============
// 'zhsrc:<影片ID>' = { type: 'lrclib'|'ytcc'|'web'|'paste'|'google'|'ai', label, url?, hit?, total?, sig?, user? }
// ytcc＝影片上傳者附的中文字幕（不含自動翻譯），照時間對到歌詞
// lrclib＝歌詞本身附的中文（LRCLIB／貼上的歌詞裡日文後面帶的中文），由 app.js 的 cleanLyrics 存，另存一份在 'zhlrc:<影片ID>'
export const srcKey = () => 'zhsrc:' + (videoId || '');
export function transSrc() {
  const s = videoId ? store.get(srcKey(), null) : null;
  if (!s) return null;
  if (s.type === 'yt' || s.type === 'ytauto') return null;          // 「用影片的中文字幕」已拿掉，舊的當作沒有
  if ((s.type === 'lrclib' || s.type === 'ytcc') && s.sig !== lyricSig()) return null;     // 換了歌詞，原本附的翻譯不適用
  return s;
}
// 這份歌詞本身附的中文翻譯（沒有就回 null）
export function lrcZh() {
  const z = videoId ? store.get('zhlrc:' + videoId, null) : null;
  return z && z.src && z.src.sig === lyricSig() ? z : null;
}
export let trCands = [];       // 網路翻譯候選
export let finding = false;

export function showSrc() {
  const s = transSrc();
  const cov = s && s.total ? `（對到 ${s.hit}/${s.total} 行）` : '';
  $('#trSrc').textContent = s ? `目前使用：${srcText(s.label)}${cov}` : (videoId ? '這首歌還沒有中文翻譯。' : '');
  const z = lrcZh();
  $('#trLrc').hidden = !z || (s && s.type === 'lrclib');
  const cz = ccZhNow();
  $('#trCc').hidden = !cz || (s && s.type === 'ytcc');
  $('#trClear').hidden = !s || !['web', 'paste'].includes(s.type);
  $('#trSrcView').textContent = transOn && s ? `中文翻譯來源：${s.label}${s.type === 'google' ? '' : cov}　（到「找歌詞」分頁可以換）` : '';
}
// 所有來源的翻譯都從這裡套用：簡體先轉成繁體再存
export function setTranslation(raw, from) {
  if (!videoId) return;
  const map = ZhTw.map(raw), src = map === raw ? from : { ...from, label: from.label + CN_NOTE };
  transGen++;
  const job = aiJobs.get(videoId);
  if (job) job.other = true;   // AI 還在翻時選了別的翻譯：AI 翻好只存起來，不要蓋掉
  store.set(transKey(), map); store.set(srcKey(), src);
  showSrc(); renderCands(); paintTrans();
  if (src.type === 'google') translateAll();
}
export const lyricTexts = () => lines.map(l => l.text || '');
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// 沒有歌名資料時，用跟找歌詞一樣的方式從影片標題拆出歌名／歌手（不要整段亂刪：「Official髭男dism」是團名）
export function searchQuery() {
  let t = info.track, a = info.track ? info.artist || '' : '';
  if (!t) {
    const p = LRCLIB.parseTitle(info.title || '', info.author || info.artist || '');
    t = (p && p.track) || (info.title || '').replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）|\bofficial\s*(music\s*)?video\b|\bmusic\s*video\b|\bM\/?V\b/ig, ' ');
    a = (p && p.artist) || '';
  }
  return `${t} ${a} 中文 歌詞 翻譯`.replace(/\s+/g, ' ').trim();
}
export async function findWeb() {
  if (!videoId || !lines.length) return [];
  const vid = videoId, src = lines;
  const q = searchQuery();
  $('#trStatus').textContent = `搜尋中：${q}…`;
  let results = [], why = '';
  try { const j = await (await fetch('/web/search?q=' + encodeURIComponent(q), { headers: API_HEADERS })).json(); results = j.results || []; why = j.why || ''; } catch { /* 沒網路 */ }
  if (vid !== videoId) return [];
  if (!results.length) { $('#trStatus').textContent = why ? `搜尋失敗：${why}。可以自己貼上翻譯。` : '沒搜到翻譯文章，可以自己貼上翻譯。'; trCands = []; renderCands(); return []; }
  $('#trStatus').textContent = `找到 ${results.length} 個網頁，正在比對歌詞…`;
  const texts = lyricTexts();
  const cands = [];
  let next = 0;
  const work = async () => {
    while (next < Math.min(results.length, 10)) {
      const r = results[next++];
      try {
        const pg = await (await fetch('/web/page?url=' + encodeURIComponent(r.url), { headers: API_HEADERS })).json();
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
    ? `有 ${cands.length} 篇對得上歌詞，點一篇套用（數字＝對到幾行）。`
    : '搜到的網頁都對不上歌詞。可以自己貼上，或用 Google 翻譯。';
  renderCands();
  return cands;
}
export function renderCands() {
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
    peek.textContent = Object.entries(ZhTw.map(c.map)).slice(0, 2).map(([j, z]) => `${j} → ${z}`).join('\n');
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

// 影片的人工中文字幕做成的翻譯（同一首、同一份歌詞、同樣的時間微調只算一次）
export const ccZhCache = new Map();   // 影片 ID → { key, val }
const ccZhKey = () => lyricSig() + '|' + offset;
export function ccZhNow() { const c = videoId && ccZhCache.get(videoId); return c && c.key === ccZhKey() ? c.val : null; }
export async function ccZhLoad(vid) {
  const key = ccZhKey(), c = ccZhCache.get(vid);
  if (c && c.key === key) return c.val;
  const val = await ccZh(vid).catch(() => null);
  if (vid === videoId && key === ccZhKey()) ccZhCache.set(vid, { key, val });
  return val;
}

// 改用 Google 翻譯。Google 只翻還沒有翻譯的行：歌詞附的那幾行（像句子的才算）照樣用
function useGoogle() {
  const z = lrcZh();
  const part = z ? Object.fromEntries(Object.entries(z.map).filter(([, t]) => LyricClean.zhLike(t))) : {};
  setTranslation(part, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）' });
}

// 打開翻譯時自動選來源：已選過就沿用；沒有的話用 AI 翻譯（有金鑰）→ 沒金鑰用 Google
export async function autoTranslate() {
  if (!transOn || !videoId || !lines.length) { showSrc(); return; }
  await aiConfig();
  let s = transSrc();
  // 歌詞只附了少數幾行中文（以前的版本會存成整首的翻譯，其他行就一直空白）：當作還沒有翻譯。自己選的（user）不動
  if (s && s.type === 'lrclib' && !s.user && !LyricClean.enough(lyricTexts(), transMap())) { store.set(srcKey(), null); store.set(transKey(), {}); s = null; }
  showSrc();
  // 背景先看影片有沒有人工中文字幕：就算這次不自動用，也要讓「用影片的中文字幕」按鈕出現
  { const v0 = videoId; ccZhLoad(v0).then(() => { if (v0 === videoId) showSrc(); }, () => {}); }
  if (s && s.type === 'ai') {
    const map = transMap();
    const tried = aiTried[videoId] || new Set();
    // 歌詞改過、有新的行才重翻；純符號（♪）和 AI 翻過但漏掉的行不算，避免一直重翻白花錢
    if (!aiFailed[videoId] && lyricTexts().some(t => t.trim() && norm2(t) && !(t.trim() in map) && !tried.has(t.trim()))) translateAI(false);
    else paintTrans();
    return;
  }
  if (s && s.type !== 'google') { paintTrans(); return; }
  const z = lrcZh();
  if (!s && z && LyricClean.enough(lyricTexts(), z.map)) { setTranslation(z.map, z.src); return; }
  // 影片有人工上傳的中文字幕：直接當中文翻譯，不用 AI、Google
  const vid = videoId, sig = lyricSig();
  const cz = await ccZhLoad(vid);
  if (vid !== videoId || sig !== lyricSig() || !transOn) return;
  // 等字幕的時候使用者可能自己選了來源（改用 Google、網路翻譯、貼上、AI）：不要蓋掉，也不要自動花錢跑 AI
  const s2 = transSrc();
  if ((s2 && s2.type) !== (s && s.type) || (s2 && s2.user && !(s && s.user))) { showSrc(); paintTrans(); return; }
  showSrc();
  // 這裡的 s 只會是沒有或 Google；使用者自己按「改用 Google 翻譯」的（user）就不換掉
  if (cz && !(s && s.user)) { setTranslation(cz.map, cz.src); return; }
  const ai = store.get('zhai:' + videoId, null);
  if (!s && ai && ai.map && !lyricTexts().some(t => t.trim() && norm2(t) && !(t.trim() in ai.map))) { setTranslation(ai.map, ai.src); return; }
  // 自己選了 Google 的歌，下次打開也不要自動改用（付費的）AI
  if (!(s && s.user) && aiReady() && !aiFailed[videoId]) { translateAI(false); return; }
  if (!s) useGoogle(); else translateAll();
}

// ============ AI 翻譯（Gemini / DeepSeek / Claude，金鑰在 ⚙設定） ============
export let aiCfg = null;
export const aiFailed = {};          // 這次開程式 AI 翻失敗的影片，不要一直重試
export const aiTried = {};           // 影片 ID → 這次開程式已經送去 AI 翻過的行（AI 漏翻的行不要一直重送）
export const AI_NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
export const AI_INFO = {
  gemini: { ph: '貼上 AIza… 開頭的金鑰', how: '申請：<a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a> → Create API key。免費額度內不用錢。' },
  deepseek: { ph: '貼上 sk-… 開頭的金鑰', how: '申請：<a href="https://platform.deepseek.com/api_keys" target="_blank">platform.deepseek.com</a> 註冊、儲值 → Create new API key。' },
  claude: { ph: '貼上 sk-ant-… 開頭的金鑰', how: '申請：<a href="https://platform.claude.com/settings/keys" target="_blank">platform.claude.com</a> 註冊、儲值 → Create Key。' },
};
export const MODEL_NAME = {
  'claude-opus-5-5': 'Opus 5.5（最準）', 'claude-sonnet-5-5': 'Sonnet 5.5（準、便宜一半）', 'claude-haiku-5-5': 'Haiku 5.5（最便宜、最快）',
  'deepseek-flash': 'DeepSeek Flash（快、便宜）', 'deepseek-v4-pro': 'DeepSeek V4 Pro（較準、較貴）',
};
// 畫面上的模型名稱：claude-opus-5-5 → Claude Opus 5.5、gemini-3.8-flash → Gemini 3.8 Flash（設定的選單另外用 MODEL_NAME，有寫哪個比較準）
export function modelText(id) {
  return String(id || '').replace(/-\d{8}$/, '').replace(/(\d)-(?=\d)/g, '$1.').split('-')
    .map(w => (w === 'deepseek' ? 'DeepSeek' : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
// 錯誤說明裡的模型代號也換成名稱
export const nameModels = (t) => t.replace(/(^|[^\w./-])(?:models\/)?((?:claude|gemini|deepseek)-[\w.-]*\w)/g, (_, a, m) => a + modelText(m));
const aiLabel = (prov, model) => `AI 翻譯（${model ? modelText(model) : prov}，僅供參考）`;
// 以前存的來源寫的是模型代號（AI 翻譯（Claude claude-opus-5-5，僅供參考）），顯示時換成名稱
const srcText = (label) => String(label || '').replace(/(?:Claude|Gemini|DeepSeek) ((?:claude|gemini|deepseek)-[\w.-]+)/, (_, m) => modelText(m));
export const AUTO_NOTE = {
  claude: '自動（翻譯用 Sonnet 5.5，查字典用 Haiku 5.5）',
  gemini: '自動（最新的 Flash，忙碌時換別的）',
  deepseek: '自動（Flash，忙碌時換 V4 Pro）',
};
// 大約的匯率，只用來顯示（主程式的 /ai/config 會給 usdTwd）
export const usdTwd = () => (aiCfg && aiCfg.usdTwd) || 32;

let aiCfgErr = '';   // 最近一次存設定失敗的原因（例如 ai.json 被防毒軟體鎖住）；成功就是 ''
export async function aiConfig(body) {
  if (aiCfg && !body) return aiCfg;
  aiCfgErr = '';
  try {
    const r = await fetch('/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body || {}) });
    if (r.ok) { const j = await r.json(); if (j.models) aiCfg = j; else aiCfgErr = j.error || '讀不懂程式的回應'; }
    else aiCfgErr = 'HTTP ' + r.status;
  } catch (err) { aiCfgErr = err.message; /* 舊版主程式沒有這個功能 */ }
  paintAiSettings();
  return aiCfg;
}
export const provCfg = (p) => (aiCfg && aiCfg[p]) || {};
export function aiReady() { return !!aiCfg && !!provCfg(aiCfg.provider).has; }

// ---- 花費預估 ----
export const fmtTWD = (usd) => {
  const t = usd * usdTwd();
  return t < 0.01 ? '不到 NT$0.01' : `約 NT$${t < 1 ? t.toFixed(2) : t < 10 ? t.toFixed(1) : Math.round(t)}`;
};
// 這首歌（或一般長度的歌）大概要多少 tokens
export function songSize() {
  const texts = [...new Set(lyricTexts().map(t => t.trim()).filter(Boolean))];
  return texts.length ? { lines: texts.length, chars: texts.join('').length, real: true } : { lines: 40, chars: 600, real: false };
}
export function estTokens(prov, model, size) {
  const last = aiCfg && aiCfg.last && aiCfg.last[prov];
  if (last && last.chars > 0 && last.model === model && (last.lines || 0) >= 5) {
    const k = size.chars / last.chars;
    return { inTok: Math.round(last.inTok * k), outTok: Math.round(last.outTok * k) };
  }
  const think = /opus|sonnet/.test(model) ? 2000 : /haiku/.test(model) ? 800 : prov === 'gemini' ? 1500 : 1000;
  return { inTok: Math.round(450 + size.chars * 1.2 + size.lines * 4), outTok: Math.round(size.chars * 1.1 + size.lines * 4 + think) };
}
export function firstModel(prov) {
  const pick = provCfg(prov).model || 'auto';
  if (pick !== 'auto') return pick;
  return (aiCfg.auto && aiCfg.auto[prov]) || (aiCfg.models[prov] || [])[0];
}
export function spend() { const s = store.get('aiSpend', { by: {} }); s.by = s.by || {}; return s; }
export const escH = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function renderCost() {
  const box = $('#aiCost');
  if (!aiCfg) { box.innerHTML = ''; return; }
  const prov = aiCfg.provider, model = firstModel(prov), price = aiCfg.prices[model];
  const size = songSize(), t = estTokens(prov, model, size);
  const who = size.real ? `這首歌（${size.lines} 行）` : '一首一般長度的歌（約 40 行）';
  const tuned = aiCfg.last && aiCfg.last[prov] && aiCfg.last[prov].model === model && aiCfg.last[prov].chars > 0 && (aiCfg.last[prov].lines || 0) >= 5;
  let html = `<div class="ctitle">預估消耗 <span class="muted">${escH(MODEL_NAME[model] || model)}</span></div>`;
  html += `<div>${who}：約 ${(t.inTok + t.outTok).toLocaleString()} tokens（送出 ${t.inTok.toLocaleString()}＋回傳 ${t.outTok.toLocaleString()}）</div>`;
  if (price) {
    const usd = (t.inTok * price.in + t.outTok * price.out) / 1e6;
    html += `<div class="cbig">每首 ${fmtTWD(usd)} <span class="muted">（US$${usd.toFixed(4)}）</span>｜100 首 ${fmtTWD(usd * 100)}</div>`;
    if (price.free) html += '<div class="cfree">免費額度內不收費；沒綁信用卡的話，超過只會暫時不能用。</div>';
    if (prov === 'deepseek') html += `<div class="muted">${aiCfg.peak ? '現在是尖峰時段（2 倍價格）' : '現在是離峰時段（半價）'}。尖峰：平日 09:00–12:00、14:00–18:00（台灣時間）。</div>`;
  } else html += '<div class="muted">這個模型的價格請看官網。</div>';
  html += `<div class="muted small">每百萬 tokens：輸入 ${price ? 'US$' + escH(price.in) : '?'}／輸出 ${price ? 'US$' + escH(price.out) : '?'}（${escH(aiCfg.pricesChecked || '2026-11')} 的價格，以官網為準；1 美元＝${usdTwd()} 台幣）。${tuned ? '已依上次實際用量校正。' : ''}</div>`;
  const mine = spend().by[prov];
  if (mine && (mine.songs || mine.calls || mine.aligns)) html += `<div class="cspent">${AI_NAME[prov]} ${[mine.songs ? `已翻 ${mine.songs} 首` : '', mine.calls ? `查字典／文法解說 ${mine.calls} 次` : '', mine.aligns ? `AI 對時 ${mine.aligns} 次` : ''].filter(Boolean).join('、')}，實際花費 ${mine.usd ? fmtTWD(mine.usd) : 'NT$0'}${mine.free ? `（其中 ${mine.free} 首在免費額度內可能不收費）` : ''} <button id="aiSpendReset" class="link">歸零</button></div>`;
  box.innerHTML = html;
  const rb = $('#aiSpendReset');
  if (rb) rb.onclick = () => { const s = spend(); delete s.by[prov]; store.set('aiSpend', s); renderCost(); };
}
export function logSpend(r, kind = 'song') {
  if (!r || !r.usage) return '';
  const s = spend();
  const m = s.by[r.provider] || (s.by[r.provider] = { songs: 0, usd: 0, free: 0 });
  if (kind === 'song') m.songs++; else if (kind === 'align') m.aligns = (m.aligns || 0) + 1; else m.calls = (m.calls || 0) + 1;
  if (r.usage.usd) m.usd += r.usage.usd;
  if (r.usage.free && kind === 'song') m.free++;
  store.set('aiSpend', s);
  if (kind === 'song') aiConfig({});      // 重新讀主程式記下的實際用量，校正預估（讀好前沿用舊設定，不然這時候開始翻的歌會以為沒有金鑰）
  return r.usage.usd != null ? `花了 ${fmtTWD(r.usage.usd)}${r.usage.free ? '，免費額度內不收費' : ''}` : '';
}

let paintedProv = null;
export function paintAiSettings() {
  const c = aiCfg;
  if (!c) { $('#aiState').textContent = '讀不到 AI 設定，請重新開啟程式'; return; }
  const prov = c.provider, pc = provCfg(prov);
  document.querySelectorAll('#aiProvs button').forEach(b => {
    const p = b.dataset.prov;
    b.classList.toggle('sel', p === prov);
    const st = b.querySelector('i');
    if (provCfg(p).has) setIcon(st, 'check', '已填金鑰'); else st.textContent = '';
  });
  // 只有換了服務才清空金鑰欄（背景翻譯完成也會重新整理這裡，不要把正在貼的金鑰清掉）
  if (paintedProv !== prov) { $('#aiKey').value = ''; paintedProv = prov; }
  $('#aiKey').placeholder = pc.has ? `已儲存（${pc.hint}），要換才重新貼上`
    : pc.locked ? '之前存的金鑰讀不出來，請重新貼上' : AI_INFO[prov].ph;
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
  $('#aiState').textContent = (aiReady() ? `整首翻譯會用 ${AI_NAME[prov]}` : '還沒填金鑰，先用 Google 翻譯') +
    (c.encrypted === false ? '｜注意：這台電腦不能加密，金鑰會以明文儲存' : '');
  $('#aiState').classList.toggle('ok', aiReady());
  renderCost();
}

// 讀主程式回傳的 JSON；不是 JSON 時（例如主程式出錯回了一段文字）給看得懂的錯誤，不要說成「連不到」
export async function readJson(res) {
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    if (j && typeof j.error === 'string') j.error = nameModels(j.error);
    return j;
  } catch {
    return { error: `程式回傳的資料讀不懂（HTTP ${res.status}${text ? '：' + text.slice(0, 80) : ''}）` };
  }
}
export function translateAI(manual) {
  if (!videoId || !lines.length) return Promise.resolve(null);
  const cur = aiJobs.get(videoId);
  if (cur) { if (manual) cur.other = false; return cur.promise; }   // 這首已經在翻：等同一個結果，不要再付一次錢
  const job = { vid: videoId, ac: new AbortController() };
  aiJobs.set(job.vid, job);
  paintAiCancel();
  job.promise = runAI(job, manual).finally(() => {
    if (aiJobs.get(job.vid) === job) aiJobs.delete(job.vid);
    paintAiCancel();
  });
  return job.promise;
}
async function runAI(job, manual) {
  const { vid, ac } = job;
  await aiConfig();
  if (!aiReady()) { toast('還沒設定 AI 金鑰：請到「設定」→「中文翻譯」填入。'); return null; }
  if (ac.signal.aborted || vid !== videoId) return null;
  const src = lines;
  const textsNow = () => [...new Set(lyricTexts().map(t => t.trim()).filter(t => t && norm2(t)))];
  const texts = textsNow();
  if (!texts.length) return null;
  const prov = AI_NAME[aiCfg.provider];
  const usedCfg = aiCfgSig();
  transProg = `${prov} 翻譯中…`; setTransBtn(); paintTrans();
  const t0 = Date.now();
  const tick = setInterval(() => {
    if (aiJobs.get(vid) !== job) return clearInterval(tick);
    if (vid !== videoId) return;
    transProg = `${prov} 翻譯中…${Math.round((Date.now() - t0) / 1000)} 秒`; setTransBtn();
  }, 1000);
  if (manual) $('#trStatus').textContent = `${prov} 翻譯整首歌中，大約要 10～60 秒…`;
  let r;
  try {
    const res = await fetch('/ai/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
      body: JSON.stringify({ lines: texts, title: info.track || info.title || '', artist: info.artist || '' }),
      signal: ac.signal,
    });
    r = await readJson(res);
  } catch (err) { r = { error: ac.signal.aborted ? '已取消' : '連不到程式本身：' + err.message, cancelled: ac.signal.aborted }; }
  if (ac.signal.aborted && !r.cancelled) r = { error: '已取消', cancelled: true };
  if (aiJobs.get(vid) === job) aiJobs.delete(vid);
  paintAiCancel();
  clearInterval(tick);
  // 不能直接套用時，結果照樣另存一份、記花費（已經付過錢）
  const keep = () => {
    if (r.error || !Array.isArray(r.lines)) return null;
    const map = {};
    texts.forEach((t, i) => { if (r.lines[i]) map[t] = r.lines[i]; });
    const aiSrc = { type: 'ai', label: aiLabel(AI_NAME[r.provider] || prov, r.model), hit: Object.keys(map).length, total: texts.length };
    store.set('zhai:' + vid, { map, src: aiSrc });
    logSpend(r);
    return { map, aiSrc };
  };
  if (vid !== videoId) {
    // 翻好時已經換歌了：結果照樣存給原本那首，下次播那首直接用；再替現在這首重新檢查
    const k = keep();
    if (k) {
      const oldSrc = store.get('zhsrc:' + vid, null);
      if (!job.other && (!oldSrc || oldSrc.type === 'ai' || oldSrc.type === 'google')) { store.set('zh:' + vid, k.map); store.set('zhsrc:' + vid, k.aiSrc); }
    }
    if (!transBusyNow()) { transProg = ''; setTransBtn(); }
    transFor = null; checkTrans();
    return null;
  }
  transProg = '';
  if (r.cancelled) { setTransBtn(); paintTrans(); $('#trStatus').textContent = 'AI 翻譯已取消。'; return null; }
  if (job.other) {   // 等的時候已經選了別的翻譯：不要蓋掉
    const k = keep();
    setTransBtn(); paintTrans();
    if (manual) $('#trStatus').textContent = k ? 'AI 翻譯完成，但你已改選別的翻譯，沒有套用。' : 'AI 翻譯失敗：' + r.error;
    return null;
  }
  // 歌詞真的換了才重翻；只是重新載入同一首、改了時間（文字都一樣）就照樣套用，不要再付一次錢
  if (src !== lines && textsNow().some(t => !texts.includes(t))) {
    keep();
    setTransBtn(); transFor = null; checkTrans(); return null;
  }
  if (r.error) {
    // 翻譯途中到設定換了服務或模型：直接用新選的再翻一次
    if (aiCfgSig() !== usedCfg) {
      $('#trStatus').textContent = `剛才的模型失敗了（${r.error}），改用新選的 ${aiModelLabel()} 重新翻譯…`;
      setTransBtn(); return translateAI(true);   // 上面已經把這首的工作移掉，這裡會開一個新的
    }
    aiFailed[vid] = true;
    // 只在一個地方說：自己按的看「找歌詞」分頁的狀態列，自動翻的跳提示
    if (manual) $('#trStatus').textContent = 'AI 翻譯失敗：' + r.error + '　可以再試一次，或到「設定」換模型。';
    else toast('AI 翻譯失敗：' + r.error + '。先用 Google 翻譯；到「設定」換模型會自動重翻。');
    if (!manual && !Object.keys(transMap()).length) useGoogle();
    setTransBtn(); paintTrans();
    return null;
  }
  aiTried[vid] = new Set([...(aiTried[vid] || []), ...texts]);
  const old = (transSrc() || {}).type === 'ai' ? transMap() : {};
  const map = { ...old };
  texts.forEach((t, i) => { if (r.lines[i]) map[t] = r.lines[i]; });
  const total = texts.length, hit = texts.filter(t => map[t]).length;
  const aiSrc = { type: 'ai', label: aiLabel(AI_NAME[r.provider] || prov, r.model), hit, total };
  setTranslation(map, aiSrc);
  store.set('zhai:' + vid, { map, src: aiSrc });     // 另存一份：取消網路翻譯後改回 AI 時不用再花錢翻
  setTransBtn();
  const cost = logSpend(r);
  if (manual) $('#trStatus').textContent = `AI 翻譯完成（${hit}/${total} 行${cost ? '，' + cost : ''}）。`;
  else toast(`${AI_NAME[r.provider] || prov} 翻譯完成${cost ? '（' + cost + '）' : ''}`);
  return r;
}
export const norm2 = (t) => TransAlign.norm(t);
// 目前選的服務＋模型（用來判斷翻譯途中有沒有換）
export const aiCfgSig = () => (aiCfg ? aiCfg.provider + ':' + (provCfg(aiCfg.provider).model || 'auto') : '');
export function aiModelLabel() {
  if (!aiCfg) return 'AI';
  const m = provCfg(aiCfg.provider).model || 'auto';
  return `${AI_NAME[aiCfg.provider]} ${m === 'auto' ? '（自動選模型）' : (MODEL_NAME[m] || m)}`;
}
// 換了服務或模型：這首剛才 AI 翻失敗的話，用新的設定重翻
export function aiSwitched() {
  const failed = videoId && aiFailed[videoId];
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  if (failed && transOn && !aiJobs.has(videoId) && aiReady()) {
    toast(`已換成 ${aiModelLabel()}，重新翻譯這首歌…`);
    translateAI(true);
  } else { transFor = null; checkTrans(); }
}

document.querySelectorAll('#aiProvs button').forEach(b => {
  b.onclick = async () => { $('#aiTestState').textContent = ''; await aiConfig({ provider: b.dataset.prov }); aiSwitched(); };
});
// 主程式的 AI 設定讀不到（例如初始化失敗）時，不要直接拋錯
export async function needCfg() {
  if (!aiCfg) await aiConfig();
  if (!aiCfg) { $('#aiTestState').className = 'bad'; $('#aiTestState').textContent = '讀不到 AI 設定，請重新開啟程式。'; return false; }
  return true;
}
$('#aiModel').onchange = async (e) => { if (!await needCfg()) return; await aiConfig({ [aiCfg.provider + 'Model']: e.target.value }); aiSwitched(); };
export async function saveKey() {
  const v = $('#aiKey').value.trim();
  if (!v) { $('#aiTestState').textContent = '請先貼上金鑰。'; return; }
  if (!await needCfg()) return;
  await aiConfig({ [aiCfg.provider + 'Key']: v });
  if (aiCfgErr) { $('#aiTestState').className = 'bad'; setIcon($('#aiTestState'), 'x', '金鑰沒有存進去：' + aiCfgErr); return; }
  $('#aiKey').value = '';
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  transFor = null;          // 目前這首如果還在用 Google 翻譯，改用 AI 重翻
  checkTrans();
  $('#aiTestState').className = 'muted';
  $('#aiTestState').textContent = '已儲存。可以按「測試金鑰」確認能不能用。';
}
$('#aiKeySave').onclick = saveKey;
$('#aiKey').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') saveKey(); };
$('#aiKeyDel').onclick = async () => {
  if (!await needCfg()) return;
  if (!await confirmAsk(`刪除已儲存的 ${AI_NAME[aiCfg.provider]} 金鑰？之後要用得重新貼上。`, '刪除')) return;
  await aiConfig({ [aiCfg.provider + 'Key']: '' });
  if (aiCfgErr) { $('#aiTestState').className = 'bad'; setIcon($('#aiTestState'), 'x', '金鑰沒有刪掉：' + aiCfgErr); return; }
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
    const r = await readJson(await fetch('/ai/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
      body: JSON.stringify({ lines: ['夜空に光る星を見ていた'], test: true }),
    }));
    const out = Array.isArray(r.lines) && r.lines[0];
    if (!r.error && !out) r.error = 'AI 沒有回傳翻譯，請換個模型再試';
    setIcon(st, r.error ? 'x' : 'check', r.error ? r.error : `可以用（${modelText(r.model)}）：「夜空に光る星を見ていた」→「${out}」`);
    st.className = r.error ? 'bad' : 'ok';
    // 模型被 Google 停用時，主程式會把它從清單拿掉、改回「自動」：重新讀設定，選單跟著更新
    if (r.error && /已經停用/.test(r.error)) { aiCfg = null; await aiConfig(); }
  } catch (err) { st.className = 'bad'; setIcon(st, 'x', err.message); }
};
// 換歌、換歌詞、打開設定頁時更新預估（事件觸發，取代輪詢）
export const costRefresh = () => { if (aiCfg && $('#settings').classList.contains('active')) renderCost(); };
App.on('tabChange', (n) => { if (n === 'settings') costRefresh(); });
App.on('linesChange', costRefresh);
App.on('videoChange', costRefresh);
aiConfig();

$('#trAi').onclick = (e) => { blurSoon(e); delete aiFailed[videoId]; translateAI(true); };
$('#trAiCancel').onclick = (e) => { blurSoon(e); const j = videoId && aiJobs.get(videoId); if (j) j.ac.abort(); };
App.on('videoChange', paintAiCancel);
$('#trFind').onclick = (e) => { blurSoon(e); findWeb(); };
// 取消套用網路／貼上的翻譯：清掉，改回自動選（歌詞附的中文 → AI → Google）
export function clearTranslation() {
  if (!videoId) return;
  store.set(srcKey(), null); store.set(transKey(), {});
  { const job = aiJobs.get(videoId); if (job) job.other = false; }
  showSrc(); renderCands(); paintTrans();
  $('#trStatus').textContent = '已取消套用這篇翻譯' + (transOn ? '，改回自動選的翻譯。' : '。');
  transGen++;
  transFor = null;          // 重新自動選
  checkTrans();
}
$('#trClear').onclick = (e) => { blurSoon(e); clearTranslation(); };
$('#trLrc').onclick = (e) => {
  blurSoon(e);
  const z = lrcZh();
  if (!z) return;
  setTranslation(z.map, { ...z.src, user: true });
  $('#trStatus').textContent = `已改回歌詞附的中文翻譯（對到 ${z.src.hit}/${z.src.total} 行）。`;
};
$('#trCc').onclick = (e) => {
  blurSoon(e);
  const c = ccZhNow();
  if (!c) return;
  setTranslation(c.map, c.src);
  $('#trStatus').textContent = `已改用影片的中文字幕（對到 ${c.src.hit}/${c.src.total} 行）。`;
};
$('#trGoogle').onclick = (e) => { blurSoon(e); setTranslation({}, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）', user: true }); };
$('#trPasteApply').onclick = () => {
  const pasted = $('#trPaste').value.split(/\r?\n/);
  const a = TransAlign.alignPage(lyricTexts(), pasted);
  if (!a.hit) { $('#trStatus').textContent = '對不上歌詞：日文要跟歌詞一樣，或中文行數要差不多。'; return; }
  setTranslation(a.map, { type: 'paste', label: '自己貼上的翻譯', hit: a.hit, total: a.total });
  $('#trStatus').textContent = `已套用貼上的翻譯（對到 ${a.hit}/${a.total} 行）。`;
};
$('#trPaste').onkeydown = (e) => e.stopPropagation();
// 換影片時清掉上一首的候選
App.on('videoChange', () => { trCands = []; renderCands(); $('#trStatus').textContent = ''; showSrc(); });
showSrc();


// ============ AI：查字典校驗 ============
// signal：字典／文法視窗關掉時取消（主程式也會停掉對 AI 的請求，不再計費）
export async function postAI(path, body, signal) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body), signal });
    const j = await readJson(r);
    return /^\/ai\/(dict|grammar|explain)$/.test(path) ? ZhTw.answer(j) : j;   // 中文說明偶爾會夾簡體；歌名是日文，不能轉
  } catch (err) {
    if (signal && signal.aborted) return { error: '已取消', cancelled: true };
    return { error: '連不到程式本身：' + err.message };
  }
}
// ---- 找歌詞：AI 從影片標題認出歌名、歌手（app.js 的 autoFind／手動搜尋會呼叫 App.aiSongName） ----
export let titleAi = store.get('titleAi', true);
$('#setTitleAi').checked = titleAi;
$('#setTitleAi').onchange = (e) => { titleAi = e.target.checked; store.set('titleAi', titleAi); };
export const AI_TITLE_MAX = 300;
App.aiSongName = async (title, author, duration, signal) => {
  if (!titleAi || !title) return null;
  await aiConfig();
  if (!aiReady() || (signal && signal.aborted)) return null;
  const key = title + '|' + (author || '');
  // 'aiTitle2'：給 AI 的指示改過（日文原名優先），以前存的回答（'aiTitle'）不再用
  const cached = aiCacheGet('aiTitle2', key, AI_TITLE_MAX);
  if (cached) return { ...cached.t, model: cached.model, cached: true };
  $('#fStatus').textContent = `${AI_NAME[aiCfg.provider] || 'AI'} 正在從影片標題認出歌名和歌手…`;
  const r = await postAI('/ai/title', { title, author: author || '', duration: duration || 0 }, signal);
  if (r.error || !r.t || !r.t.track) { if (!r.cancelled) console.warn('[AI 認歌名]', r.error || '沒有結果'); return null; }
  logSpend(r, 'call');
  aiCachePut('aiTitle2', key, { t: r.t, model: r.model }, AI_TITLE_MAX);
  return { ...r.t, model: r.model };
};

export let dictAi = store.get('dictAi', true);
$('#setDictAi').checked = dictAi;
$('#setDictAi').onchange = (e) => { dictAi = e.target.checked; store.set('dictAi', dictAi); };

// ---- 查字典：AI 依照這句歌詞校驗 ----
export const AI_DICT_MAX = 400;
// AI 結果快取（查字典、文法解說共用的做法）：
//  - 最近用過的排到最後，滿了先刪最久沒用的（不是最早加入的）
//  - 自己選了特定模型時，別的模型的舊結果不算（「自動」就都可以用）
export const aiRecent = {};   // storeKey → 上次寫入後用過的 key（照使用順序）
export function aiCacheGet(storeKey, key, max) {
  const peek = store.peek(storeKey, {});
  const v = peek[key];
  if (!v) return undefined;
  const want = aiCfg ? provCfg(aiCfg.provider).model : 'auto';
  if (want && want !== 'auto' && v.model && v.model !== want) return undefined;
  // 讀的時候不要整份重寫到硬碟：先記在記憶體，下次 aiCachePut 寫入時再一起排到最後
  const r = aiRecent[storeKey] || (aiRecent[storeKey] = new Set());
  r.delete(key); r.add(key);
  return storeKey === 'aiTitle2' ? v : ZhTw.answer(v);   // 以前存的說明也轉成繁體（歌名是日文，不能轉）
}
export function aiCachePut(storeKey, key, val, max) {
  const all = store.get(storeKey, {});
  for (const k of aiRecent[storeKey] || []) if (k in all) { const v = all[k]; delete all[k]; all[k] = v; }
  delete aiRecent[storeKey];
  delete all[key]; all[key] = val;
  const keys = Object.keys(all);
  if (keys.length > max) keys.slice(0, keys.length - max).forEach(k => delete all[k]);
  store.set(storeKey, all);
}
export function aiDictCache(key, val) {
  if (val === undefined) return aiCacheGet('aiDict', key, AI_DICT_MAX);
  aiCachePut('aiDict', key, val, AI_DICT_MAX);
}
export async function aiCheckDict(w) {
  if (!dictAi || !popCtx || popCtx.word !== w) return;
  await aiConfig();
  if (!aiReady() || !popCtx || popCtx.word !== w) return;
  const ctx = popCtx;
  const key = w.surface + '|' + (ctx.line || '');
  const box = $('#dpAi');
  const cached = aiDictCache(key), moved = ctx.moved || 0;
  // AI 說的「第幾筆」是照當時字典的順序：順序不一樣的舊回答不用
  if (cached && (cached.mv || 0) === moved) { ctx.ai = cached.ai; renderAi(cached.ai, cached.model, true); setAddBtn(); return; }
  box.hidden = false;
  box.innerHTML = '';
  box.appendChild(aiHead('AI 依照歌詞校驗'));
  box.appendChild(el('div', 'wait', `${AI_NAME[aiCfg.provider]} 正在看這句歌詞確認意思…`));
  const jisho = Array.isArray(ctx.jisho) ? ctx.jisho.slice(0, 3).map(e => {
    const jp = (e.japanese || [])[0] || {};
    return { word: jp.word || jp.reading || e.slug, reading: jp.reading || '', senses: (e.senses || []).slice(0, 4).map(s => (s.english_definitions || []).join('; ')) };
  }) : [];
  ctx.aiAbort = new AbortController();
  const r = await postAI('/ai/dict', {
    word: { surface: w.surface, basic: w.basic, reading: w.reading, pos: w.pos, detail: w.detail, form: w.form },
    line: ctx.line || '', ...nearLines(ctx),
    lookWord: ctx.lookWord, jisho,
    zh: ctx.zh && ctx.zh.dict ? ctx.zh.dict.slice(0, 3).map(d => d.terms.slice(0, 4).join('、')).join('；') : (ctx.zh && ctx.zh.text) || '',
  }, ctx.aiAbort.signal);
  if (popCtx !== ctx || r.cancelled) return;
  if (!r.error && !r.ai) r.error = 'AI 回傳的內容看不懂';
  if (r.error) {
    box.innerHTML = '';
    box.appendChild(aiHead('AI 校驗'));
    box.appendChild(el('div', 'aiwarn', '沒有成功：' + r.error));
    return;
  }
  logSpend(r, 'call');
  ctx.ai = r.ai;
  aiDictCache(key, { ai: r.ai, model: r.model, ...(moved ? { mv: moved } : {}) });
  renderAi(r.ai, r.model, false);
  setAddBtn();
}
const aiHead = (text) => { const d = el('div', 'ait'); setIcon(d, 'ai', text); return d; };
export function renderAi(ai, model, cached) {
  const box = $('#dpAi');
  box.innerHTML = '';
  box.hidden = false;
  const t = aiHead('AI 依照這句歌詞校驗');
  t.appendChild(el('span', 'muted', modelText(model) + (cached ? '（之前查過）' : '')));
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
  const chk = el('div', ok ? 'aiok' : 'aiwarn'); setIcon(chk, ok ? 'check' : 'warn', ok ? '字典結果沒有問題' : ai.check); box.appendChild(chk);
  if (rd && w && !w.own && w.surface === w.basic && hira(rd) !== hira($('#dpRead').textContent || rd)) $('#dpRead').textContent = rd;
  markBest();
}
// 把 AI 認為最符合的解釋標出來（例如 "1-2" = 第 1 筆第 2 個解釋）
export function markBest() {
  document.querySelectorAll('#dpBody li.best').forEach(li => li.classList.remove('best'));
  const b = popCtx && popCtx.ai && String(popCtx.ai.best || '').match(/(\d+)\D+(\d+)/);
  if (!b) return;
  const ent = document.querySelectorAll('#dpBody .dpent')[+b[1] - 1];
  const li = ent && ent.querySelectorAll('li')[+b[2] - 1];
  if (li) li.classList.add('best');
}

// ---- 對時訊息列（點行對時用） ----
export let syncUndo = null, syncVid = null;
export const fmtOff = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} 秒`;
export function showSync(msg, opt = {}) {
  syncVid = videoId;
  $('#syncBox').hidden = false;
  $('#syncMsg').textContent = msg;
  $('#syncUndo').hidden = !opt.undo;
}
export function hideSync() { $('#syncBox').hidden = true; }
$('#syncClose').onclick = hideSync;
$('#syncUndo').onclick = () => {
  if (!syncUndo) return;
  // 存的是對時當下每一行的複本：之後逐行調整過（會直接改 lines 裡的時間）也能改回來
  const cur = lines;
  if (syncUndo.vid === videoId) { setLines(syncUndo.lines.map(l => ({ ...l }))); remapDictKeys(cur, lines); }
  setOffset(syncUndo.offset);
  App.markDirty();   // 對時後可能已經存過：復原也要算修改，換歌時才會存
  syncUndo = null;
  showSync('已復原成原本的時間。');
};
// ============ 點行對時：在某一行開始唱的瞬間點那一行，整首歌詞就對準 ============
export let tapMode = false;
export function setTap(on) {
  tapMode = on;
  $('#tapSync').classList.toggle('on', on);
  setIcon($('#tapSync'), on ? 'x' : 'timer', on ? '取消對時' : '點行對時');
  document.body.classList.toggle('tapping', on);
}
$('#tapSync').onclick = (e) => {
  blurSoon(e);
  if (tapMode) { setTap(false); hideSync(); return; }
  if (!videoId || !lines.length) { toast('先載入影片和歌詞。'); return; }
  if (lines[0].time === null) { toast('這份歌詞沒有時間軸，請到「設定」→「打拍對時」。'); return; }
  setTap(true);
  if ($('#view') && !$('#view').classList.contains('active')) showTab('view');
  showSync('播放歌曲，某一行「開始唱」時，點右邊的那一行歌詞。按 Esc 取消。');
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
  App.markDirty();
  syncUndo = { vid: videoId, lines: lines.map(x => ({ ...x })), offset: old };
  setTap(false);
  showSync(`已對準：「${(l.text || '').slice(0, 20)}」，整首歌詞時間 ${fmtOff(offset)}。要保留請按「儲存」。`, { undo: true });
}, true);
document.addEventListener('keydown', (e) => { if (tapMode && e.key === 'Escape') { setTap(false); hideSync(); } });
// 換歌時收起對時訊息
App.on('videoChange', () => {
  if (syncVid && syncVid !== videoId) { hideSync(); syncVid = null; syncUndo = null; }
  if (tapMode) setTap(false);
});
App.showSync = showSync;
App.hideSync = hideSync;
