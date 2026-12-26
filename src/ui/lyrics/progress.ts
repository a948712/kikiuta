// 演唱進度（測試功能，卡拉 OK 效果）：唱到哪個字就標示那個字（樣子看「字幕樣式」）
// 這行從自己的時間開始，到下一行的時間結束；中間空很久（間奏）時，用字數估計這行大概唱多久。
// 這行裡每個字分到的時間依「拍數」分配：漢字看振假名有幾個假名、拗音小字（ゃゅょ）和標點不佔時間。
import * as LRC from '../../core/lrc.ts';
import { scheduleTick } from '../base/clock.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { videoDuration } from '../player/youtube.ts';

let progOn = store.get('progOn', true);
let progEl = null;   // 上一次畫進度的歌詞串那一行
let nowSpan = null;  // 正在唱的這行：{ idx, start, dur }，換行、歌詞重畫才重算
const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/;
const NO_BEAT = /[\s、。，．,.!?！？「」『』（）()\[\]・…〜~―ー\-♪☆★"'“”‘’]/;
function beats(str) {
  let n = 0;
  for (const c of String(str || '')) if (!SMALL_KANA.test(c) && !NO_BEAT.test(c)) n++;
  return n;
}
function lineSpan(idx) {
  const start = song.lines[idx].time;
  let end = null;
  for (let j = idx + 1; j < song.lines.length; j++) if (song.lines[j].time !== null && song.lines[j].time > start) { end = song.lines[j].time; break; }
  if (end === null) { const d = videoDuration(); end = d > start ? d : start + 8; }
  const guess = Math.min(12, Math.max(3, beats(song.lines[idx].text) * 0.3 + 1));
  let dur = end - start;
  if (dur > 12) dur = Math.min(dur, guess);   // 間奏前的最後一句：不要讓字慢慢亮到間奏結束
  return { start, dur: Math.max(0.3, dur) };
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
          frag.appendChild(sp); add({ el: sp, w: beats(ch) }, ch.length);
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
          add({ el: c, w: Math.max(1, beats(rt ? rt.textContent : c.textContent)) }, baseLen);
          continue;
        }
        if (c.classList.contains('kana')) { add({ el: c, w: Math.max(1, beats(c.textContent)) }, (c.dataset.base || c.textContent).length); continue; }
        // 已經包過的字（之後這行又加了中文翻譯／羅馬拼音、要重新整理一次）：照樣算進去
        if (c.classList.contains('kc')) { add({ el: c, w: beats(c.textContent) }, c.textContent.length); continue; }
        walk(c);
      }
    }
  })(el);
  el._ku = units; el._kuFirst = el.firstChild; el._kuLen = el.childNodes.length;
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
  if (!nowSpan || nowSpan.idx !== idx || !song.lines[idx + 1]) nowSpan = { idx, ...lineSpan(idx) };   // 最後一行要看影片多長，長度可能晚一點才知道
  const { start, dur } = nowSpan;
  const c = wordPos(song.lines[idx], t - start, dur);
  const p = Math.min(1, Math.max(0, (t - start) / dur));
  paintKaraoke(nl, p, c);
  paintKaraoke(txt, p, c);
}
// 逐字時間（Lyricsfile、Enhanced LRC 帶來的）：rel 秒時唱到這行文字的第幾個字；沒有逐字時間傳回 null（改用依拍數估計）
function wordPos(line, rel, dur) {
  if (!LRC.wordsOk(line)) return null;
  const ws = line.words;
  let k = -1;
  for (let j = 0; j < ws.length; j++) if (ws[j].t <= rel) k = j; else break;
  if (k < 0) return 0;
  let a = 0;
  for (let j = 0; j < k; j++) a += ws[j].text.length;
  const w = ws[k], b = a + w.text.length;
  let end = w.e !== null && w.e !== undefined ? w.e : ws[k + 1] ? ws[k + 1].t : Math.max(w.t + 0.3, dur);
  if (end <= w.t) end = w.t + 0.05;
  if (rel >= end) return b;
  return a + (b - a) * ((rel - w.t) / (end - w.t));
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
