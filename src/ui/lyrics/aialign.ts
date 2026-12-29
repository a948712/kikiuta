// 花費預估（開始前）和實際花費（跑完）
// AI 對時一定用 Gemini：使用者在設定選了模型就用那個；「自動」時後端先用一般的 Flash（不是 Lite）
import * as AiAlign from '../../core/aialign-core.ts';
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { notify } from '../base/dialog.ts';
import { $, $$, setIcon, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { lyricSig, markDirty, song } from '../song.ts';
import { aiCfg, aiConfig, modelText, provCfg } from '../ai/config.ts';
import { fmtTWD, logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { setOffset } from './offset.ts';
import { setLines } from './view.ts';
import { info } from '../player/info.ts';
import { now, play, seek, videoDuration } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';

const timeSig = (ls) => ls.map(l => l.time).join(',');
const fmt = (t) => (t === null || t === undefined ? '--:--.--' : LRC.fmt(t).slice(1, -1));
let job = null;        // 進行中：{ ac, id, sig, t0, timer }
let result = null;     // 預覽中：{ id, sig, rows, res, shift, model, usage }
let lastApply = null;    // 剛套用：{ id, before, beforeOffset, after }
let curTimer = 0;
let starting = false;    // 開始到真的送出之間（等設定）不要再開第二個
const isWeb = () => document.documentElement.classList.contains('web');
// 手機切到別的 App 或關螢幕，瀏覽器會把連線斷掉，結果就收不到（但一樣會花錢）
const KEEP = () => (isWeb() ? '請讓這個畫面開著，不要切到別的 App。' : '');
const autoOn = () => store.get('aiAlignAuto', true);
function setStatus(msg, cls = '') {
  const s = $('#aaStatus');
  s.textContent = msg; s.className = 'muted' + (cls ? ' ' + cls : '');
}
function paintButtons() {
  $('#aaStart').hidden = !!job;
  $('#aaCancel').hidden = !job;
  $('#aaStart').textContent = result ? '重新對時' : '開始 AI 對時';
  $('#aiAlignBtn').classList.toggle('on', !!job);
  setIcon($('#aiAlignBtn'), 'ai', job ? '對時中…' : 'AI 對時');
}
async function hasGemini() {
  await aiConfig();
  return !!provCfg('gemini').has;
}
function alignModel() {
  const pick = provCfg('gemini').model || 'auto';
  if (pick !== 'auto') return pick;
  // 跟後端一樣：只用 Flash／Flash Lite，先非 Lite
  const ms = ((aiCfg && aiCfg.models && aiCfg.models.gemini) || []).filter(m => /-flash(-lite)?(-preview)?$/.test(m));
  return ms.find(m => !/-lite/.test(m)) || ms[0] || '';
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const usdText = (usd) => `${fmtTWD(usd)}（US$${usd < 0.0001 ? usd.toFixed(6) : usd.toFixed(4)}）`;
async function paintCost() {
  const box = $('#aaCost');
  if (!await hasGemini() || !aiCfg) { box.textContent = '要先到「設定 → AI 翻譯服務」選 Gemini 並填金鑰。'; return; }
  const model = alignModel(), price = (aiCfg.prices || {})[model] || null;
  const sec = Math.round(videoDuration() || info.lyricDur || 0);
  const texts = AiAlign.request(song.lines).filter(Boolean);
  const e = AiAlign.estimate({ sec, n: texts.length, chars: texts.join('').length, model, price, last: store.get('aiAlignLast', null) });
  box.textContent = `預估消耗：${sec ? `這部影片（${mmss(sec)}）` : '一首一般長度的歌（約 4 分鐘）'}約 ${(e.inTok + e.outTok).toLocaleString()} tokens（模型 ${model ? modelText(model) : '自動'}）` +
    (e.usd != null ? `，每次 ${usdText(e.usd)}` : '，價格請看官網') +
    (price && price.free ? '；在 Gemini 免費額度內不收費' : '') + (e.tuned ? '。已依上次實際用量校正。' : '。');
}
/** 跑完的花費說明（AI 逐字對時也用） */
export function spentText(r) {
  const u = r.usage || {};
  const tok = (u.inTok || 0) + (u.outTok || 0);
  const parts = [`模型 ${modelText(r.model)}`];
  if (tok) parts.push(`用了約 ${tok.toLocaleString()} tokens`);
  if (u.usd != null) parts.push(`大約花了 ${usdText(u.usd)}${u.free ? '，在 Gemini 免費額度內的話不收費' : ''}`);
  else parts.push('花費請看官網');
  return parts.join('，');
}
async function startAlign(opt?: { auto?: boolean }) {
  if (job || starting) return;
  starting = true;
  try { await startAlign0(opt); } finally { starting = false; }
}
async function startAlign0({ auto = false } = {}) {
  if (!song.id) return notify('請先載入影片。');
  if (!song.lines.some(l => (l.text || '').trim())) return notify('還沒有歌詞。請先到「找歌詞」選一筆，或到「設定 → 編輯／貼上歌詞」貼上。');
  if (!await hasGemini()) {
    paintCost();
    if (auto) return;
    return notify('只有 Gemini 聽得到影片的聲音。請先到「設定 → AI 翻譯服務」選 Gemini 並填金鑰（有免費額度）。');
  }
  paintCost();
  const id = song.id, sig = lyricSig();
  const ac = new AbortController();
  result = null; $('#aaResult').hidden = true; stopCur();
  job = { ac, id, sig, t0: Date.now(), timer: 0 };
  const tick = () => {
    const s = Math.round((Date.now() - job.t0) / 1000);
    setStatus(`Gemini 正在聽影片…（已 ${s} 秒，通常要 1～3 分鐘）${KEEP()}`);
  };
  tick(); job.timer = setInterval(tick, 1000);
  paintButtons();
  const body = {
    videoId: id, lines: AiAlign.request(song.lines),
    duration: Math.round(videoDuration() || info.lyricDur || 0), title: info.title || info.track || '',
  };
  let r;
  try { r = await postAI('/ai/align', body, ac.signal); }
  finally { clearInterval(job.timer); job = null; paintButtons(); }
  if (r.cancelled) { if (id === song.id) setStatus('已取消，原本的時間沒有改。'); return; }
  if (r.error) { if (id === song.id) setStatus('AI 對時失敗：' + r.error, 'bad'); return; }
  logSpend(r, 'align');
  if (r.usage && r.usage.inTok) store.set('aiAlignLast', { model: r.model, sec: body.duration || 0, lines: body.lines.filter(Boolean).length, inTok: r.usage.inTok, outTok: r.usage.outTok || 0 });
  paintCost();
  if (id !== song.id) return;
  if (sig !== lyricSig()) { setStatus('歌詞換過了，這次的結果不能用，請重新對時。', 'warn'); return; }
  showAlignResult({ id, sig, res: r, msg: `完成（${spentText(r)}）。請檢查結果，沒問題再按「套用」。` });
}
// 把一份對時結果（res = { times, sure }，時間是影片的秒數）放進預覽。歌詞或影片換過就不用（回傳 false）
function showAlignResult({ id, sig, res, msg = '' }) {
  if (id !== song.id || sig !== lyricSig()) return false;
  result = { id, sig, res, rows: AiAlign.rows(song.lines, res, song.offset), shift: 0 };
  if (msg) setStatus(msg, 'ok');
  renderResult();
  paintButtons();
  if (App.currentTab !== 'aialign') showToast('AI 對時完成，請到「設定 → AI 對時」檢查後套用。');
  return true;
}
// 收起預覽、丟掉這次的結果
function clearAlignResult() { result = null; stopCur(); $('#aaResult').hidden = true; paintButtons(); }
function renderResult() {
  if (!result) { $('#aaResult').hidden = true; return; }
  const rs = result.rows;
  const keepOld = $('#aaKeepOld').checked;
  const b = AiAlign.build(song.lines, rs, { shift: result.shift, keepOld });
  result.built = b;
  const withText = rs.filter(r => r.text.trim()).length;
  const ok = rs.filter(r => r.ok).length;
  const bad = rs.filter(r => r.why === 'order').length;
  const low = rs.filter(r => r.ok && r.sure !== null && r.sure < 0.5).length;
  const cmp = AiAlign.compare(rs);
  const parts = [`AI 對到 ${ok}／${withText} 行`];
  if (bad) parts.push(`${bad} 行時間順序不對，不採用`);
  if (low) parts.push(`${low} 行 AI 沒什麼把握（橘色）`);
  if (b.old) parts.push(`${b.old} 行保留原本的時間`);
  if (b.guess) parts.push(`${b.guess} 行用前後平均估計（灰色）`);
  let tip = '';
  if (cmp) tip = Math.abs(cmp.diff) < 0.3 ? '和原本的時間差不多。'
    : `整體來說 AI 的時間比原本${cmp.diff > 0 ? '晚' : '早'} ${Math.abs(cmp.diff).toFixed(1)} 秒（${cmp.n} 行比較）。`;
  $('#aaSummary').textContent = parts.join('，') + '。' + tip;
  $('#aaShiftVal').textContent = `${result.shift > 0 ? '+' : ''}${result.shift.toFixed(1)} 秒`;
  $('#aaApply').disabled = !ok;
  const ol = $('#aaList'); ol.innerHTML = '';
  rs.forEach((r, i) => {
    const li = document.createElement('li');
    const how = b.how[i];
    li.className = how === 'ai' ? (r.sure !== null && r.sure < 0.5 ? 'low' : 'ai') : how || 'none';
    li.dataset.i = i;
    const tNew = document.createElement('span'); tNew.className = 't'; tNew.textContent = fmt(b.lines[i].time);
    const tOld = document.createElement('span'); tOld.className = 'o'; tOld.textContent = r.old === null ? '' : '原本 ' + fmt(r.old);
    const tag = document.createElement('span'); tag.className = 'tag';
    tag.textContent = how === 'ai' ? (r.sure !== null ? `把握 ${Math.round(r.sure * 100)}%` : '')
      : how === 'old' ? (r.why === 'order' ? '順序不對，用原本的' : '沒對到，用原本的')
      : how === 'guess' ? (r.why === 'order' ? '順序不對，估計' : r.why === 'blank' ? '間奏，估計' : '沒對到，估計') : '';
    const txt = document.createElement('span'); txt.className = 'x'; txt.textContent = r.text || '♪';
    li.append(tNew, txt, tOld, tag);
    li.title = '點一下跳到這裡試聽';
    ol.appendChild(li);
  });
  $('#aaResult').hidden = false;
  startCur();
}
// 預覽時，照著新的時間標出目前唱到哪一行（只在 AI 對時頁開著時跑）
function startCur() {
  stopCur();
  curTimer = setInterval(() => {
    if (!result || !result.built || App.currentTab !== 'aialign') return;
    const t = now(), ls = result.built.lines;
    let k = -1;
    for (let i = 0; i < ls.length; i++) { if (ls[i].time !== null && ls[i].time <= t) k = i; else if (ls[i].time !== null) break; }
    const ol = $('#aaList');
    const prev = ol.querySelector('li.cur');
    const cur = k >= 0 ? ol.children[k] : null;
    if (prev === cur) return;
    if (prev) prev.classList.remove('cur');
    if (cur) { cur.classList.add('cur'); cur.scrollIntoView({ block: 'nearest' }); }
  }, 250);
}
function stopCur() { if (curTimer) { clearInterval(curTimer); curTimer = 0; } }

export function initAiAlign() {
  $('#setAiAlign').checked = autoOn();
  $('#setAiAlign').onchange = (e) => store.set('aiAlignAuto', e.target.checked);
  $('#aaList').onclick = (e) => {
    const li = e.target.closest('li'); if (!li || !result || !result.built) return;
    const t = result.built.lines[+li.dataset.i].time;
    if (t === null) return;
    seek(Math.max(0, t - 1)); play();
  };
  $('#aaStart').onclick = (e) => { e.target.blur(); startAlign(); };
  $('#aaCancel').onclick = () => { if (job) job.ac.abort(); };
  $('#aaKeepOld').onchange = () => renderResult();
  $$('[data-aash]').forEach(b => b.onclick = () => {
    if (!result) return;
    result.shift = Math.round((result.shift + parseFloat(b.dataset.aash)) * 10) / 10;
    renderResult();
  });
  $('#aaDiscard').onclick = () => { clearAlignResult(); setStatus('已放棄這次的結果，原本的時間沒有改。'); };
  $('#aaApply').onclick = () => {
    if (!result || !result.built) return;
    if (result.id !== song.id || result.sig !== lyricSig()) { notify('歌詞或影片換過了，請重新對時。'); return; }
    const before = song.lines.map(l => (l.words ? { ...l, words: l.words.map(w => ({ ...w })) } : { ...l }));
    const beforeOffset = song.offset;
    setLines(result.built.lines);
    setOffset(0);    // 原本的微調已經算進時間裡
    remapDictKeys(before, song.lines);
    $('#lrcText').value = LRC.stringify(song.lines);
    markDirty();
    lastApply = { id: song.id, before, beforeOffset, after: song.lines, afterSig: timeSig(song.lines) };
    result = null; stopCur();
    $('#aaResult').hidden = true;
    $('#aaApplied').hidden = false;
    setStatus('已套用，記得按「儲存」。還不準的話，整首用「點行對時」，幾行用「逐行調時間」。', 'ok');
    paintButtons();
    showTab('view');
    showToast('已套用 AI 對時，可以到「AI 對時」復原。');
  };
  $('#aaUndo').onclick = () => {
    if (!lastApply || lastApply.id !== song.id) { $('#aaApplied').hidden = true; return; }
    // 「點行對時」「逐行調時間」會直接改 lines 裡的時間（陣列沒換），所以也比對每行的時間
    if (song.lines !== lastApply.after || timeSig(song.lines) !== lastApply.afterSig) { notify('套用之後歌詞或時間又改過了，不能復原。'); return; }
    const cur = song.lines;
    setLines(lastApply.before);
    setOffset(lastApply.beforeOffset);
    remapDictKeys(cur, song.lines);
    $('#lrcText').value = LRC.stringify(song.lines);
    markDirty();
    lastApply = null;
    $('#aaApplied').hidden = true;
    setStatus('已復原成原本的時間。');
  };
  $('#aiAlignBtn').onclick = (e) => {
    e.target.blur();
    showTab('aialign');
    if (!job && !result) startAlign();
  };
  // 換歌：停掉進行中的對時、丟掉預覽
  App.on('videoChange', () => {
    if (job) job.ac.abort();
    result = null; lastApply = null; stopCur();
    $('#aaResult').hidden = true; $('#aaApplied').hidden = true;
    setStatus('');
    paintButtons();
    if (App.currentTab === 'aialign') paintCost();
  });
  // 預覽還開著就換了歌詞：那份結果是照舊歌詞排的，收起來（不然改「整體調整」會對不上行數而出錯）
  App.on('linesChange', () => {
    if (!result || result.sig === lyricSig()) return;
    clearAlignResult(); setStatus('歌詞換過了，請重新對時。', 'warn');
  });
  App.on('tabChange', (n) => { if (n !== 'aialign') { stopCur(); return; } paintCost(); if (result) startCur(); });
  // 選好的歌詞沒有時間軸（'needTiming' 事件）：有 Gemini 金鑰又開著「自動 AI 對時」，就直接開始
  App.on('needTiming', async () => {
    if (!autoOn() || job || starting) return;
    const id = song.id, sig = lyricSig();
    if (!await hasGemini() || id !== song.id || sig !== lyricSig()) return;   // 等的時候換了歌、換了歌詞
    showTab('aialign');
    startAlign({ auto: true });
  });
  paintButtons();
}
