// 演唱進度（測試功能，卡拉 OK 效果）：唱到哪個字就標示那個字（樣子看「字幕樣式」）
// 有逐字時間（Lyricsfile、Enhanced LRC、逐字打拍）就照真正的時間；沒有就用 core/karaoke.ts 估計：
// 從整首歌算出一拍唱多久，每句照這個速度依拍數亮字，唱完停在最後一個字等下一句。
import * as K from '../../core/karaoke.ts';
import type { Line } from '../../core/types.ts';
import { scheduleTick } from '../base/clock.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { videoDuration } from '../player/youtube.ts';

let progOn = store.get('progOn', true);
let progEl = null;   // 上一次畫進度的歌詞串那一行
let nowSpan = null;  // 正在唱的這行：{ idx, start, gap, rate, dur }，換行、歌詞重畫才重算
let ratesOf: Line[] | null = null, rates: (number | null)[] = [];
function rateAt(idx: number) {
  if (ratesOf !== song.lines) { ratesOf = song.lines; rates = K.songRates(song.lines); }
  return rates[idx] ?? null;
}
// 把一行拆成會亮的單位：振假名整組（ruby）、只顯示讀音的假名、其他每個字各包一個 span.kc
// （walkLine 查字典時照樣讀得到文字，因為 span 裡還是原本的文字）
function karaokeUnits(el) {
  if (el._ku && el._kuFirst === el.firstChild && el._kuLen === el.childNodes.length) return el._ku;
  const units = [];
  let pos = 0;   // 每個單位對應到這行文字的第幾個字（逐字時間要用）
  const add = (u, len) => { u.a = pos; pos += len; u.b = pos; units.push(u); };
  (function walk(n) {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const ch of c.nodeValue) {
          const sp = document.createElement('span'); sp.className = 'kc'; sp.textContent = ch;
          frag.appendChild(sp); add({ el: sp, w: K.charBeats(ch), pause: K.isPause(ch) }, ch.length);
        }
        c.replaceWith(frag);
      } else if (c.nodeType === 1) {
        if (c.tagName === 'RT' || c.classList.contains('zhline') || c.classList.contains('roline')) continue;
        if (c.tagName === 'RUBY') {
          // 底下的小線畫在包住漢字的 span.kb 上：直接在 ruby 加 ::after 會讓 Chrome 重排振假名，字會變寬、後面的字跳動
          const base = [...c.childNodes].find(x => x.nodeType === 3);
          const kbOld = c.querySelector('.kb');
          const baseLen = (c.dataset.base || (base ? base.nodeValue : kbOld ? kbOld.textContent : '')).length;
          if (base) { const kb = document.createElement('span'); kb.className = 'kb'; base.replaceWith(kb); kb.appendChild(base); }
          const rt = c.querySelector('rt');
          add({ el: c, w: Math.max(1, K.readingBeats(rt ? rt.textContent : c.textContent)) }, baseLen);
          continue;
        }
        if (c.classList.contains('kana')) { add({ el: c, w: Math.max(1, K.readingBeats(c.textContent)) }, (c.dataset.base || c.textContent).length); continue; }
        // 已經包過的字（之後這行又加了中文翻譯／羅馬拼音、要重新整理一次）：照樣算進去
        if (c.classList.contains('kc')) { add({ el: c, w: K.charBeats(c.textContent), pause: K.isPause(c.textContent) }, c.textContent.length); continue; }
        walk(c);
      }
    }
  })(el);
  // 句中的空格、逗號算一小段停頓（連續好幾個只算一次）；句首、句尾的不算
  let first = units.findIndex(u => u.w > 0 && !u.pause), last = -1;
  for (let i = units.length - 1; i >= 0; i--) if (units[i].w > 0 && !units[i].pause) { last = i; break; }
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u.pause) continue;
    u.w = first >= 0 && i > first && i < last && !units[i - 1].pause ? K.PAUSE_BEATS : 0;
  }
  el._ku = units; el._kuFirst = el.firstChild; el._kuLen = el.childNodes.length;
  el._kuTotal = units.reduce((n, u) => n + u.w, 0);
  return units;
}
// 一個單位的樣子：唱過了（1）、正在唱（kp＝唱到幾成）、還沒唱（0）。每一格畫面都會叫，沒變就不要動 DOM
function setUnit(u, s, kp) {
  if (u.s !== s) {
    u.s = s;
    u.el.classList.toggle('k-done', s === 1);
    u.el.classList.toggle('k-now', s === 2);
    if (s !== 2 && u.el.style.length) u.el.style.removeProperty('--kp');
    u.kp = '';
  }
  if (s === 2 && u.kp !== (kp = kp.toFixed(3))) u.el.style.setProperty('--kp', u.kp = kp);
}
function paintKaraoke(el, p, c) {
  if (!el) return;
  const units = karaokeUnits(el);
  el._kOn = true;
  if (c !== null && c !== undefined) {   // 有逐字時間：c＝唱到這行文字的第幾個字（可以是小數）
    for (const u of units) {
      const done = u.b <= c, nowOn = !done && u.a <= c && u.b > u.a;
      setUnit(u, done ? 1 : nowOn ? 2 : 0, nowOn ? (c - u.a) / (u.b - u.a) : 0);
    }
    return;
  }
  let total = 0; for (const u of units) total += u.w;
  if (!total) return;
  const sung = p * total;
  let acc = 0;
  for (const u of units) {
    const a = acc; acc += u.w;
    const done = u.w > 0 ? acc <= sung : a < sung;
    const nowOn = !done && u.w > 0 && a <= sung && sung < acc;
    setUnit(u, done ? 1 : nowOn ? 2 : 0, nowOn ? (sung - a) / u.w : 0);
  }
}
function clearKaraoke(el) {
  if (!el || !el._kOn) return;   // 沒亮過字：不用找
  el._kOn = false;
  for (const u of el._ku || []) u.s = undefined;
  for (const x of el.querySelectorAll('.k-done, .k-now')) { x.classList.remove('k-done', 'k-now'); x.style.removeProperty('--kp'); }
}
/** 換行、歌詞重畫：這行的時間重新算 */
export function newSpan() { nowSpan = null; }
export function stopProgress() {
  if (progEl) { clearKaraoke($('#nowLine')); clearKaraoke(progEl); progEl = null; }
}
export function paintProgress(idx, t) {
  const nl = $('#nowLine');
  const li = idx >= 0 ? $('#lyrics').children[idx] : null;
  const txt = li ? (li.querySelector('.txt') || li) : null;
  if (progEl && progEl !== txt) clearKaraoke(progEl);
  progEl = txt;
  if (!progOn || idx < 0 || !song.lines[idx] || song.lines[idx].time === null || !String(song.lines[idx].text || '').trim()) {
    clearKaraoke(nl); clearKaraoke(txt);
    return;
  }
  if (!nowSpan || nowSpan.idx !== idx || !song.lines[idx + 1]) {   // 最後一行要看影片多長，長度可能晚一點才知道
    const line = song.lines[idx];
    const gap = K.lineGap(song.lines, idx, videoDuration());
    const rate = rateAt(idx);
    const unitsEl = txt || nl;
    const beats = unitsEl ? (karaokeUnits(unitsEl), unitsEl._kuTotal) : K.textBeats(line.text);
    const dur = K.singDur(gap, beats || K.textBeats(line.text), rate);
    // 逐字時間的最後一個字唱到哪：照這首歌的速度估，不超過下一句
    let lastEnd = dur;
    if (line.words && line.words.length) {
      const lw = line.words[line.words.length - 1];
      lastEnd = lw.t + Math.max(0.3, K.textBeats(lw.text) * (rate || 0.3) * 1.1);
      if (gap !== null) lastEnd = Math.min(lastEnd, gap * 0.97);
    }
    nowSpan = { idx, start: line.time, dur, lastEnd };
  }
  const { start, dur, lastEnd } = nowSpan;
  const line = song.lines[idx];
  const c = K.wordPos(line.words, line.text, t - start, lastEnd);
  const p = Math.min(1, Math.max(0, (t - start) / dur));
  paintKaraoke(nl, p, c);
  paintKaraoke(txt, p, c);
}
function setProgOn(v) {
  progOn = !!v; store.set('progOn', progOn);
  document.body.classList.toggle('prog-on', progOn);
  const cb = $('#progOn'); if (cb) cb.checked = progOn;
  if (!progOn) { clearKaraoke($('#nowLine')); clearKaraoke(progEl); }
  scheduleTick();
}

export function initProgress() {
  document.body.classList.toggle('prog-on', progOn);
  { const cb = $('#progOn'); if (cb) { cb.checked = progOn; cb.onchange = (e) => setProgOn(e.target.checked); } }
}
