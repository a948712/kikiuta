// 聽寫
import * as Dictation from '../../core/dictation.ts';
import * as Furigana from '../../core/furigana.ts';
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { dictStatOf, dictStats, playable, saveStat } from './scores.ts';
import { furiFixes } from '../lyrics/readings.ts';
import { tkReady, tokenizeAsync, tokenizer } from '../lyrics/tokenizer.ts';
import { scheduleTick } from '../lyrics/view.ts';
import { wantRate } from '../player/speed.ts';
import { now, pause, seek, setRate } from '../player/youtube.ts';
import { logTry } from '../stats/record.ts';

export let dict = null;        // { idx, blocks, pool:[{text,used}], answer:[poolIndex|null], locked:[bool], tries }
export let segEnd = null, segStart = 0, segAt = 0, segStarted = false;
let dictTimer = 0;   // 聽寫答對後自動跳下一行的計時器
export let slow = false;
const DSTAT = { ok: '一次就對', retry: '重試後答對', shown: '看了答案' };
/** 聽寫的片段不用再管停止的時間 */
export function stopSegment() { segEnd = null; segStarted = false; }
/** 歌詞換了：目前的題目作廢 */
export function dropQuestion() { dict = null; stopSegment(); stopAutoNext(); }
export function dictActive() { return $('#dict').classList.contains('active'); }
export function dictOpen() {
  const list = playable();
  $('#dEmpty').style.display = list.length && song.id ? 'none' : '';
  if (!list.length || !song.id) {
    dict = null;
    $('#dAnswer').innerHTML = $('#dPool').innerHTML = $('#dProgress').innerHTML = '';
    for (const id of ['#dLineNo', '#dScore', '#dResult', '#dPoints']) $(id).textContent = '';
    $('#dResult').className = '';
    $('#dChoices').innerHTML = ''; $('#dChoices').hidden = true;
    return;
  }
  if (!dict || !list.includes(dict.idx)) {
    const cur = LRC.indexAt(song.lines, now() - song.offset);
    dictLoad(list.find(i => i >= cur) ?? list[0], false);
  } else dictRender();
}
let wrongTimer = 0;
function flushWrong() {
  if (!wrongTimer) return;
  clearTimeout(wrongTimer);
  wrongTimer = 0;
  if (!dict || dict.done) return;
  dict.answer.forEach((p, s) => { if (p !== null && !dict.locked[s]) { dict.pool[p].used = false; dict.answer[s] = null; } });
  dict.wrong = null;
}
// 難度（每行挖空多少）與作答方式（點方塊／自己打字）
let dLevel = store.oneOf('dLevel', ['1', '0.5', '0.25', '0.1']);
let dInput = store.oneOf('dInput', ['blocks', 'type', 'choice']);
const D_INPUT_NAME = { blocks: '點方塊', type: '打字', choice: '四選一' };
const D_LEVEL_NAME = { 1: '整行', 0.5: '挖空一半', 0.25: '挖空 25%', 0.1: '挖空 10%' };
// 這次練習的分數（換歌、換難度或作答方式就重新算）；每首歌每種玩法的最高分存在 'dictBest'
let dPts = { key: '', lines: {} };
const ptsKey = () => `${song.id || ''}|${dLevel}|${dInput}`;
function lineReadingSegs(text) {
  if (!tokenizer || !tkReady) return null;
  try { const toks = tokenizer.tokenize(text); return toks && toks.length ? fixedSegs(Furigana.annotate(toks, text)) : null; } catch { return null; }
}
// 使用者改過讀音的字（宇宙→そら），打改過的讀音才算對（跟畫面上的振假名一樣）
function fixedSegs(segs) {
  const fixes = furiFixes();
  return segs.map(s => (s.ruby && fixes[s.text] ? { ...s, ruby: fixes[s.text] } : s));
}
// 答對後自動跳下一行：記住是哪一行設的，換行了就取消（不然會跳過剛答完的下一行）
function autoNext() {
  if (dictTimer) clearTimeout(dictTimer);
  const idx = dict && dict.idx;
  dictTimer = setTimeout(() => { dictTimer = 0; if (dict && dict.idx === idx && dict.done && dictActive()) dictMove(1); }, 1300);
}
export function stopAutoNext() { if (dictTimer) { clearTimeout(dictTimer); dictTimer = 0; } }   // 按了 AI 講解也先不要跳
function dictLoad(i, play = true) {
  if (!song.lines[i] || song.lines[i].time === null) return;
  stopAutoNext();
  if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = 0; }
  let blocks = Dictation.split(song.lines[i].text, $('#dMode').value);
  blocks = Dictation.pickBlanks(blocks, parseFloat(dLevel));
  const typing = dInput === 'type', choice = dInput === 'choice';
  let needReadings = false;
  if (typing) {
    const segs = lineReadingSegs(song.lines[i].text);
    if (segs) blocks = Dictation.attachReadings(blocks, song.lines[i].text, segs);
    else needReadings = tkReady;   // 這行還沒斷詞過：等一下斷完再補上讀音（打假名也算對）
  }
  const pool = Dictation.shuffle(blocks.filter(b => !b.fixed).map(b => b.text)).map(text => ({ text, used: false }));
  const n = blocks.filter(b => !b.fixed).length;
  dict = {
    idx: i, blocks, pool, answer: Array(n).fill(null), locked: Array(n).fill(false), tries: 0, done: false,
    typing, typed: Array(n).fill(''), choice, misses: {},
  };
  if (choice) {
    const others = songBlockTexts();
    dict.opts = blocks.filter(b => !b.fixed).map(b => Dictation.choicesFor(b.text, others));
    dict.picked = dict.opts.map(() => new Set());   // 每格選錯過的選項
  }
  $('#dResult').textContent = ''; $('#dResult').className = '';
  App.emit('dictLoad', i);
  dictRender(true);
  if (play) playSeg();
  if (needReadings) {
    const d0 = dict, text = song.lines[i].text;
    tokenizeAsync(text).then((toks) => {
      if (dict !== d0 || !toks || !toks.length) return;
      const segs = fixedSegs(Furigana.annotate(toks, text));
      const withR = Dictation.attachReadings(d0.blocks, text, segs);
      // 只補讀音，不重排：已經打的字、方塊順序都不動
      d0.blocks.forEach((b, k) => { if (withR[k] && withR[k].reading) b.reading = withR[k].reading; });
    }).catch(() => {});
  }
}
// 四選一的錯誤選項：這首歌所有行的方塊（同一份歌詞只算一次）
let blockTextMemo = { src: null, list: [] };
function songBlockTexts() {
  if (blockTextMemo.src !== song.lines) {
    const set = new Set();
    for (const l of song.lines) for (const b of Dictation.split(l.text || '')) if (!b.fixed) set.add(b.text);
    blockTextMemo = { src: song.lines, list: [...set] };
  }
  return blockTextMemo.list;
}
// 記下答錯的字（給「AI 講解」用）：misses[第幾格] = [答過的錯答案…]
function addMiss(slot, val) {
  if (!dict) return;
  const v = String(val || '').trim();
  const arr = dict.misses[slot] || (dict.misses[slot] = []);
  if (v && !arr.includes(v)) arr.push(v);
}
// 答完一行：記分數（同一行重做只取最高分，不能刷分）
function dictScore(how) {
  if (!dict || !song.id) return 0;
  if (dPts.key !== ptsKey()) dPts = { key: ptsKey(), lines: {} };
  const n = dict.blocks.filter(b => !b.fixed).length;
  const early = segEnd !== null && segStarted && now() <= segEnd;
  const pts = Dictation.linePoints(n, how, dict.choice ? 'choice' : dict.typing, early);
  const k = dict.idx + '|' + song.lines[dict.idx].text;   // 不用時間當鍵：中途調過這行時間再重做，不能算兩次分
  dPts.lines[k] = Math.max(dPts.lines[k] || 0, pts);
  const total = Object.values(dPts.lines).reduce((a, b) => a + b, 0);
  const best = store.get('dictBest', {});
  if (total > (best[dPts.key] || 0)) { best[dPts.key] = total; store.set('dictBest', best); }
  dict.pts = pts; dict.early = early && how === 'ok';
  return pts;
}
function paintPoints() {
  const el = $('#dPoints');
  if (!song.id) { el.textContent = ''; return; }
  const total = dPts.key === ptsKey() ? Object.values(dPts.lines).reduce((a, b) => a + b, 0) : 0;
  const best = store.peek('dictBest', {})[ptsKey()] || 0;
  el.textContent = `分數 ${total}　｜　${D_LEVEL_NAME[dLevel]}・${D_INPUT_NAME[dInput]}的最高分 ${best}`;
}
function playSeg() {
  if (!dict) return;
  const i = dict.idx;
  const nextT = song.lines.slice(i + 1).find(l => l.time !== null && l.time > song.lines[i].time);
  segStart = Math.max(0, song.lines[i].time + song.offset - 0.2);
  segEnd = (nextT ? nextT.time : song.lines[i].time + 8) + song.offset;
  segAt = performance.now();
  segStarted = false;
  setRate(wantRate());
  seek(segStart);
  scheduleTick();
}
export function dictTick() {
  if (segEnd === null || !dictActive()) return;
  const t = now();
  if (t >= segStart - 0.5 && t <= segEnd) segStarted = true;
  if (performance.now() - segAt < (segStarted ? 500 : 2500)) return;
  if (t >= segEnd || (segStarted && t < segStart - 1)) { pause(); segEnd = null; }
}
function dictRender(focus) {
  if (!dict) return;
  $('#dPool').hidden = dict.typing || dict.choice;
  $('#dHelpBlocks').hidden = dict.typing || dict.choice; $('#dHelpType').hidden = !dict.typing; $('#dHelpChoice').hidden = !dict.choice;
  $('#dExplain').disabled = !(dict.done || Object.keys(dict.misses).length);
  $('#dCheck').hidden = dict.choice;     // 四選一點了就算，不用「對答案」
  paintPoints();
  const list = playable();
  const pos = list.indexOf(dict.idx);
  $('#dLineNo').textContent = `第 ${pos + 1} / ${list.length} 行`;

  const s = dictStats();
  const prog = $('#dProgress'); prog.innerHTML = '';
  list.forEach((i, k) => {
    const d = document.createElement('span');
    const st = dictStatOf(s, i);
    d.className = 'dot' + (st ? ' ' + st : '') + (i === dict.idx ? ' cur' : '');
    d.title = `第 ${k + 1} 行${st ? '：' + DSTAT[st] : ''}`;
    d.onclick = () => dictLoad(i);
    prog.appendChild(d);
  });

  const ans = $('#dAnswer'); ans.innerHTML = '';
  let k = 0;
  for (const b of dict.blocks) {
    if (b.fixed) { const sp = document.createElement('span'); sp.className = b.given ? 'fixed given' : 'fixed'; sp.textContent = b.text; ans.appendChild(sp); continue; }
    const slot = k++;
    if (dict.typing) { ans.appendChild(typeSlot(b, slot)); continue; }
    if (dict.choice) {
      const el = document.createElement('span');
      const cur = !dict.done && slot === dict.locked.indexOf(false);
      el.className = 'slot' + (dict.locked[slot] ? ' good' : ' empty') + (cur ? ' cur' : '');
      el.textContent = dict.locked[slot] ? b.text : (cur ? '？' : '');
      ans.appendChild(el);
      continue;
    }
    const el = document.createElement('button');
    const p = dict.answer[slot];
    el.className = 'slot' + (p === null ? ' empty' : '') + (dict.locked[slot] ? ' good' : '') + (dict.wrong && dict.wrong[slot] ? ' bad' : '');
    el.textContent = p === null ? '' : dict.pool[p].text;
    el.onclick = () => {
      flushWrong();
      const curP = dict.answer[slot];
      if (curP === null || dict.locked[slot] || dict.done) return;
      dict.pool[curP].used = false; dict.answer[slot] = null; dict.wrong = null; dictRender();
    };
    ans.appendChild(el);
  }

  renderChoices();
  const pl = $('#dPool'); pl.innerHTML = '';
  dict.pool.forEach((p, pi) => {
    const el = document.createElement('button');
    el.className = 'block' + (p.used ? ' used' : '');
    el.textContent = p.text;
    el.disabled = p.used || dict.done;
    el.onclick = () => dictPick(pi);
    pl.appendChild(el);
  });

  if (focus && dict.typing && !dict.done) {
    const inp = [...ans.querySelectorAll('input.slot')].find(x => !x.disabled && (x.classList.contains('bad') || !x.value)) || ans.querySelector('input.slot:not([disabled])');
    if (inp && $('#dict').classList.contains('active')) { inp.focus(); if (inp.classList.contains('bad')) inp.select(); }
  }
  const vals = list.map(i => dictStatOf(s, i));
  const ok = vals.filter(v => v === 'ok').length, retry = vals.filter(v => v === 'retry').length, shown = vals.filter(v => v === 'shown').length;
  $('#dScore').textContent = `這首歌：一次就對 ${ok} 行、重試後答對 ${retry} 行、看答案 ${shown} 行，還沒練 ${list.length - ok - retry - shown} 行。`;
}
// 四選一：目前這格（第一個還沒答對的）的四個選項
function renderChoices() {
  const box = $('#dChoices');
  box.hidden = !dict.choice;
  box.innerHTML = '';
  if (!dict.choice || dict.done) return;
  const slot = dict.locked.indexOf(false);
  if (slot < 0) return;
  dict.opts[slot].forEach((t, k) => {
    const b = document.createElement('button');
    const bad = dict.picked[slot].has(t);
    b.className = 'choice' + (bad ? ' bad' : '');
    b.disabled = bad;
    b.innerHTML = `<kbd>${k + 1}</kbd> `;
    b.appendChild(document.createTextNode(t));
    b.onclick = () => dictChoose(k);
    box.appendChild(b);
  });
}
function dictChoose(k) {
  if (!dict || !dict.choice || dict.done) return;
  const slot = dict.locked.indexOf(false);
  if (slot < 0) return;
  const t = dict.opts[slot][k];
  if (t === undefined || dict.picked[slot].has(t)) return;
  const slots = dict.blocks.filter(b => !b.fixed);
  if (Dictation.norm(t) === Dictation.norm(slots[slot].text)) {
    dict.locked[slot] = true;
    if (dict.locked.every(Boolean)) {
      dict.done = true;
      dict.tries = Object.keys(dict.misses).length ? 2 : 1;
      logTry();
      const how = dict.tries === 1 ? 'ok' : 'retry';
      saveStat(dict.idx, how); dictScore(how);
      $('#dResult').textContent = (how === 'ok' ? '◎ 全部一次選對！' : '○ 選對了（中間有選錯）') + ptsText();
      $('#dResult').className = 'good';
      dictRender();
      if ($('#dAuto').checked) autoNext();
      return;
    }
    $('#dResult').textContent = ''; $('#dResult').className = '';
  } else {
    dict.picked[slot].add(t); addMiss(slot, t);
    $('#dResult').textContent = `× 不是「${t}」，再聽一次試試。`; $('#dResult').className = 'bad';
  }
  dictRender();
}
// 手打模式的一格：打字時不要整個重畫（會丟掉輸入法正在組的字和游標）
function typeSlot(b, slot) {
  const el = document.createElement('input');
  el.className = 'slot typ' + (dict.locked[slot] ? ' good' : '') + (dict.wrong && dict.wrong[slot] ? ' bad' : '');
  el.value = dict.typed[slot] || '';
  el.disabled = dict.locked[slot] || dict.done;
  el.spellcheck = false; el.autocomplete = 'off';
  el.setAttribute('aria-label', `第 ${slot + 1} 格`);
  el.style.width = `${Math.min(14, Math.max(2.2, Math.max([...b.text].length, [...(b.reading || '')].length) * 1.15 + 1))}em`;
  el.oninput = () => { dict.typed[slot] = el.value; el.classList.remove('bad'); };
  el.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;   // 輸入法選字中按的 Enter 不算
    if (e.key === 'Enter') { e.preventDefault(); dictCheck(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); playSeg(); }
    else if (e.key === 'Escape') { e.preventDefault(); el.blur(); }
  };
  return el;
}
function dictPick(pi) {
  flushWrong();
  if (!dict || dict.done || dict.pool[pi].used) return;
  const slot = dict.answer.indexOf(null);
  if (slot < 0) return;
  dict.pool[pi].used = true; dict.answer[slot] = pi; dict.wrong = null;
  dictRender();
  if (!dict.answer.includes(null)) dictCheck();
}
function dictBack() {
  flushWrong();
  if (!dict || dict.done || dict.typing || dict.choice) return;
  for (let s = dict.answer.length - 1; s >= 0; s--) {
    if (dict.answer[s] !== null && !dict.locked[s]) { dict.pool[dict.answer[s]].used = false; dict.answer[s] = null; dict.wrong = null; break; }
  }
  dictRender();
}
function dictCheck() {
  flushWrong();
  if (!dict || dict.done) return;
  if (dict.typing) return dictCheckTyped();
  if (dict.choice) return;
  if (dict.answer.includes(null)) { $('#dResult').textContent = '還有空格沒填。'; $('#dResult').className = 'warn'; return; }
  dict.tries++;
  logTry();
  const res = Dictation.check(dict.blocks, dict.answer.map(p => dict.pool[p].text));
  if (res.every(Boolean)) {
    dict.done = true; dict.locked = res; dict.wrong = null;
    saveStat(dict.idx, dict.tries === 1 ? 'ok' : 'retry');
    dictScore(dict.tries === 1 ? 'ok' : 'retry');
    $('#dResult').textContent = (dict.tries === 1 ? '◎ 一次就答對！' : `○ 答對了（第 ${dict.tries} 次）`) + ptsText();
    $('#dResult').className = 'good';
    dictRender();
    if ($('#dAuto').checked) autoNext();
    return;
  }
  res.forEach((r, i) => { if (!r) addMiss(i, dict.pool[dict.answer[i]].text); });
  dict.locked = res.map((r, i) => r || dict.locked[i]);
  dict.wrong = res.map(r => !r);
  $('#dResult').textContent = `× 有 ${res.filter(r => !r).length} 格不對，紅色的會退回去，再聽一次試試。`;
  $('#dResult').className = 'bad';
  dictRender();
  const idx = dict.idx;
  wrongTimer = setTimeout(() => {
    wrongTimer = 0;
    if (!dict || dict.idx !== idx || dict.done) return;
    dict.answer.forEach((p, s) => { if (p !== null && !dict.locked[s]) { dict.pool[p].used = false; dict.answer[s] = null; } });
    dict.wrong = null; dictRender();
  }, 900);
}
const ptsText = () => (dict && dict.pts ? `　+${dict.pts} 分${dict.early ? '（搶答加分）' : ''}` : '');
function dictCheckTyped() {
  const slots = dict.blocks.filter(b => !b.fixed);
  // 用畫面上輸入框的值（輸入法剛組好的字可能還沒觸發 input 事件）
  $('#dAnswer').querySelectorAll('input.slot').forEach((el, i) => { if (!dict.locked[i]) dict.typed[i] = el.value; });
  if (slots.some((b, i) => !dict.locked[i] && !Dictation.norm(dict.typed[i]))) {
    $('#dResult').textContent = '還有空格沒填。'; $('#dResult').className = 'warn'; return;
  }
  dict.tries++;
  logTry();
  const res = slots.map((b, i) => dict.locked[i] || Dictation.typedOk(dict.typed[i], b));
  res.forEach((r, i) => { if (!r) addMiss(i, dict.typed[i]); });
  if (res.every(Boolean)) {
    dict.done = true; dict.locked = res; dict.wrong = null;
    dict.typed = slots.map(b => b.text);   // 打假名答對的，顯示回原本的寫法
    const how = dict.tries === 1 ? 'ok' : 'retry';
    saveStat(dict.idx, how); dictScore(how);
    $('#dResult').textContent = (dict.tries === 1 ? '◎ 一次就答對！' : `○ 答對了（第 ${dict.tries} 次）`) + ptsText();
    $('#dResult').className = 'good';
    dictRender();
    if ($('#dAuto').checked) autoNext();
    return;
  }
  dict.locked = res.map((r, i) => r || dict.locked[i]);
  dict.wrong = res.map(r => !r);
  $('#dResult').textContent = `× 有 ${res.filter(r => !r).length} 格不對（紅色），改好再按 Enter。按 ↑ 重播。`;
  $('#dResult').className = 'bad';
  dictRender(true);
}
export function dictReveal() {
  flushWrong();
  if (!dict || dict.done) return;
  const slots = dict.blocks.filter(b => !b.fixed);
  if (dict.typing || dict.choice) {
    dict.typed = slots.map(b => b.text); dict.locked = slots.map(() => true); dict.wrong = null; dict.done = true;
    saveStat(dict.idx, 'shown'); dictScore('shown');
    $('#dResult').textContent = `答案：${song.lines[dict.idx].text}`; $('#dResult').className = 'warn';
    dictRender();
    return;
  }
  dict.pool.forEach(p => { p.used = false; });
  dict.answer = slots.map(b => {
    const pi = dict.pool.findIndex(p => !p.used && p.text === b.text);
    if (pi >= 0) { dict.pool[pi].used = true; return pi; }
    return null;
  });
  dict.locked = slots.map(() => true); dict.wrong = null; dict.done = true;
  saveStat(dict.idx, 'shown'); dictScore('shown');
  $('#dResult').textContent = `答案：${song.lines[dict.idx].text}`; $('#dResult').className = 'warn';
  dictRender();
}
function dictMove(step) {
  if (!dict) return;
  const list = playable(); const pos = list.indexOf(dict.idx) + step;
  if (pos >= list.length) { $('#dResult').textContent = '整首練完了！點上面的小點可以重練。'; $('#dResult').className = 'good'; segEnd = null; return; }
  if (pos >= 0) dictLoad(list[pos]);
}
export function dictKey(e) {
  if (keyTaken(e)) return;
  const k = e.key;
  if (k === 'r' || k === 'R' || k === ' ') { e.preventDefault(); playSeg(); }
  else if (dict && dict.choice && /^[1-4]$/.test(k)) { e.preventDefault(); dictChoose(Number(k) - 1); }
  else if (k === 'Enter') { e.preventDefault(); dictCheck(); }
  else if (k === 'Backspace') { e.preventDefault(); dictBack(); }
  else if (k === 'ArrowRight') { e.preventDefault(); dictMove(1); }
  else if (k === 'ArrowLeft') { e.preventDefault(); dictMove(-1); }
}

export function initDictation() {
  // 歌詞換了（換歌、自動找到歌詞、套用貼上的歌詞）：正在聽寫分頁就換成新歌詞的題目，不要留著上一首的
  App.on('linesChange', () => { if (dictActive()) dictOpen(); });
  $('#dReplay').onclick = () => playSeg();
  $('#dCheck').onclick = () => dictCheck();
  $('#dReveal').onclick = () => dictReveal();
  $('#dPrev').onclick = () => dictMove(-1);
  $('#dNext').onclick = () => dictMove(1);
  $('#dSlow').onclick = () => { slow = !slow; $('#dSlow').classList.toggle('on', slow); setRate(wantRate()); };
  $('#dMode').value = store.get('dMode', 'word') === 'char' ? 'char' : 'word';
  $('#dAuto').checked = store.get('dAuto', true) !== false;
  $('#dMode').onchange = (e) => { store.set('dMode', e.target.value); if (dict) dictLoad(dict.idx, false); };
  $('#dAuto').onchange = (e) => store.set('dAuto', e.target.checked);
  $('#dLevel').value = dLevel;
   $('#dInput').value = dInput;
  $('#dLevel').onchange = (e) => { dLevel = e.target.value; store.set('dLevel', dLevel); if (dict) dictLoad(dict.idx, false); else paintPoints(); e.target.blur(); };
  $('#dInput').onchange = (e) => { dInput = e.target.value; store.set('dInput', dInput); if (dict) dictLoad(dict.idx, false); else paintPoints(); e.target.blur(); };
  $('#dict').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') e.target.blur(); });
}
