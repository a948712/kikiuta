// 逐字打拍：在「打拍對時」選「每個字」，播放時每個字開始唱就按空白鍵，記下真正的時間（存成逐字時間，Enhanced LRC）。
// 演唱進度有逐字時間的行就照這個時間亮字，不再用拍數估計。可以放慢速度、只打幾行。
// 「AI 逐字對時」：請 Gemini 聽影片寫出每個字的時間，只取行內節奏、對齊原本的行時間（core/karaoke.ts 的 aiWordTaps），直接套用、可以復原。
import * as K from '../../core/karaoke.ts';
import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { confirmAsk, notify } from '../base/dialog.ts';
import { $, panelOpen, showToast } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { markDirty, song } from '../song.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { userPicked } from '../find/state.ts';
import { aiConfig, provCfg } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { spentText } from './aialign.ts';
import { setLines } from './view.ts';
import { info } from '../player/info.ts';
import { setTapRate } from '../player/speed.ts';
import { now, onEnd, play, seek, videoDuration } from '../player/youtube.ts';

let wordMode = false;
/** 正在打：lines＝打的那份歌詞（換了就作廢），i＝第幾行，u＝這行第幾個單位，done＝已經打好的行 */
let ws: { lines: typeof song.lines; id: string; i: number; u: number; taps: number[]; units: string[]; done: Map<number, { units: string[]; taps: number[] }> } | null = null;
let pick = -1;          // 選好要從哪一行開始
let undo: { id: string; before: typeof song.lines; after: typeof song.lines } | null = null;
let aiJob: { ac: AbortController; t0: number; timer: number } | null = null;   // AI 逐字對時進行中

export const isWordMode = () => wordMode;
const hasText = (i: number) => !!(song.lines[i] && String(song.lines[i].text || '').trim());
const markOf = (i: number) => {
  const l = song.lines[i];
  return ws && ws.done.has(i) ? '✓ 打好了' : LRC.wordsOk(l) ? '已有逐字' : l.time !== null ? LRC.fmt(l.time).slice(1, -1) : '--:--.--';
};
const copyLines = (ls: typeof song.lines) => ls.map(l => (l.words ? { ...l, words: l.words.map(w => ({ ...w })) } : { ...l }));

function paintUnits(body: HTMLElement) {
  if (!ws) return;
  ws.units.forEach((u, k) => {
    const s = document.createElement('span'); s.className = 'wu' + (k < ws!.u ? ' on' : k === ws!.u ? ' cur' : '');
    s.textContent = u; body.appendChild(s);
  });
}
function setState(msg: string) { $('#wordState').textContent = msg; }
function paintButtons() {
  $('#wordStart').textContent = ws ? '停止' : '從選的這行開始';
  $('#wordStart').classList.toggle('primary', !ws);
  $('#wordStart').disabled = !!aiJob;
  $('#wordAi').hidden = !!aiJob;
  $('#wordAi').disabled = !!ws;
  $('#wordAiCancel').hidden = !aiJob;
  $('#syncUnit').disabled = !!ws || (!wordMode && song.tapping);
  $('#wordUndo').hidden = !(undo && undo.id === song.id && undo.after === song.lines);
  $('#wordClear').hidden = !!ws || !song.lines.some(l => LRC.wordsOk(l));
}

/** 對時分頁的歌詞清單（每個字模式） */
export function renderWords() {
  const ol = $('#syncList'); ol.innerHTML = '';
  if (pick < 0 || pick >= song.lines.length) pick = Math.max(0, LRC.indexAt(song.lines, now() - song.offset));
  song.lines.forEach((l, i) => {
    const li = document.createElement('li');
    const sp = document.createElement('span'); sp.className = 't';
    sp.textContent = markOf(i);
    if (ws && ws.done.has(i)) li.classList.add('done');
    li.appendChild(sp);
    const body = document.createElement('span'); body.className = 'wtxt';
    if (ws && i === ws.i) {
      li.classList.add('next');
      paintUnits(body);
    } else {
      body.textContent = l.text;
      if (!ws && i === pick) li.classList.add('next');
    }
    li.appendChild(body);
    li.dataset.i = String(i);
    ol.appendChild(li);
  });
  const nx = ol.querySelector('.next'); if (nx) nx.scrollIntoView({ block: 'center' });
  paintButtons();
}
// 打完一個字或換行：只重畫這一行和上一行，不用每按一下就重建整份清單
function repaintRows(...rows: number[]) {
  if (!panelOpen('sync')) return;
  const ol = $('#syncList');
  if (ol.children.length !== song.lines.length) { renderWords(); return; }
  for (const i of rows) {
    const li = ol.children[i];
    if (!li) continue;
    li.classList.toggle('done', !!(ws && ws.done.has(i)));
    li.classList.toggle('next', !!ws && i === ws.i);
    li.querySelector('.t').textContent = markOf(i);
    const body = li.querySelector('.wtxt');
    body.textContent = '';
    if (ws && i === ws.i) paintUnits(body);
    else body.textContent = song.lines[i].text;
  }
}

function startLine(i: number) {
  while (i < song.lines.length && !hasText(i)) i++;
  if (!ws) return;
  if (i >= song.lines.length) { ws.i = song.lines.length; ws.units = []; ws.taps = []; ws.u = 0; setState('打到最後一行了，按「完成並套用」。'); return; }
  ws.i = i; ws.u = 0; ws.taps = []; ws.units = K.tapUnits(song.lines[i].text);
  setState(`第 ${i + 1} 行，打好 ${ws.done.size} 行`);
}
function begin() {
  if (aiJob) return;
  if (!song.id) return notify('請先載入影片。');
  if (!song.lines.some(l => l.time !== null)) return notify('這份歌詞還沒有時間，請先用「每一行」對時，或用 AI 對時。');
  let i = pick >= 0 ? pick : 0;
  while (i < song.lines.length && !hasText(i)) i++;
  if (i >= song.lines.length) return notify('選的這行後面沒有歌詞。');
  ws = { lines: song.lines, id: song.id, i, u: 0, taps: [], units: [], done: new Map() };
  song.tapping = true;   // 不要自動暫停、換下一首、AB 重複
  userPicked();          // 打到一半不要被自動找到的歌詞換掉
  startLine(i);
  setTapRate(parseFloat($('#wordRate').value) || 1);
  // 從這行前 2 秒開始播（有時間的話）；影片時間＝歌詞時間＋微調
  let t = null;
  for (let j = i; j >= 0; j--) if (song.lines[j].time !== null) { t = song.lines[j].time; break; }
  if (t !== null) seek(Math.max(0, t + song.offset - 2));
  play();
  renderWords();
  (document.activeElement as HTMLElement | null)?.blur();
}
function stop() {
  ws = null; song.tapping = false; setTapRate(0); setState('');
  if (panelOpen('sync')) renderWords(); else paintButtons();
}
async function finish() {
  if (!ws) return;
  const cur = ws;
  if (!cur.done.size) { stop(); showToast('一行都沒有打完，歌詞沒有改。'); return; }
  if (cur.u > 0 && !await confirmAsk('正在打的這行還沒打完，這行不會存。確定完成？', '完成')) return;
  if (ws !== cur) return;
  if (cur.lines !== song.lines || cur.id !== song.id) { stop(); notify('歌詞或影片換過了，這次打的不能套用。'); return; }
  const n = cur.done.size;
  stop();
  applyDone(cur.done);
  setState(`已套用 ${n} 行的逐字時間，記得按「儲存」。`);
  renderWords();
  showToast(`已套用 ${n} 行的逐字時間`);
}
function tap() {
  if (!ws || ws.i >= song.lines.length) return;
  ws.taps.push(Math.round((now() - song.offset) * 100) / 100);
  ws.u++;
  const row = ws.i;
  if (ws.u >= ws.units.length) {
    ws.done.set(row, { units: ws.units, taps: ws.taps });
    startLine(row + 1);
    repaintRows(row, ws.i);
    const nx = $('#syncList').children[ws.i]; if (nx) nx.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } else repaintRows(row);
}
function back() {
  if (!ws) return;
  if (ws.u > 0) { ws.u--; ws.taps.pop(); repaintRows(ws.i); return; }
  // 這行一個都還沒打：回到上一個打好的行的最後一個字
  let p = -1;
  for (const k of ws.done.keys()) if (k < ws.i && k > p) p = k;
  if (p < 0) return;
  const d = ws.done.get(p)!; ws.done.delete(p);
  const row = ws.i;
  ws.i = p; ws.units = d.units; ws.taps = d.taps.slice(0, -1); ws.u = ws.taps.length;
  setState(`第 ${p + 1} 行，打好 ${ws.done.size} 行`);
  repaintRows(row, p);
}
function skip() {
  if (!ws || ws.i >= song.lines.length) return;
  const row = ws.i;
  startLine(row + 1);
  repaintRows(row, ws.i);
}

/** 套用一份逐字時間（打拍或 AI），可以復原 */
function applyDone(done: Map<number, { units: string[]; taps: number[] }>) {
  const before = copyLines(song.lines);
  setLines(K.applyWordTaps(song.lines, done));
  remapDictKeys(before, song.lines);
  $('#lrcText').value = LRC.stringify(song.lines);
  markDirty();
  undo = { id: song.id, before, after: song.lines };
}

/** AI 逐字對時：只送還沒有逐字時間、而且有時間的行 */
async function aiWords() {
  if (aiJob || ws) return;
  if (!song.id) return notify('請先載入影片。');
  if (!song.lines.some(l => l.time !== null)) return notify('這份歌詞還沒有時間，請先用「每一行」對時，或用 AI 對時。');
  await aiConfig();
  if (!provCfg('gemini').has) return notify('只有 Gemini 聽得到影片的聲音。請先到「設定 → AI 翻譯服務」選 Gemini 並填金鑰（有免費額度）。');
  const rows = song.lines.map((l, i) => ({ i, l }))
    .filter(({ l }) => l.time !== null && String(l.text || '').trim() && !LRC.wordsOk(l))
    .map(({ i, l }) => ({ i, units: K.tapUnits(l.text) })).filter(r => r.units.length >= 2);
  if (!rows.length) {
    return notify(song.lines.some(l => LRC.wordsOk(l)) ? '每一行都已經有逐字時間了。要重做，請先按「清除這首的逐字時間」。' : '沒有可以逐字對時的歌詞。');
  }
  const id = song.id, lines = song.lines, ac = new AbortController();
  const job = aiJob = { ac, t0: Date.now(), timer: 0 };
  const web = document.documentElement.classList.contains('web');
  const tick = () => setState(`Gemini 正在聽影片…（${rows.length} 行，已 ${Math.round((Date.now() - job.t0) / 1000)} 秒，通常要 1～3 分鐘）${web ? '請讓這個畫面開著。' : ''}`);
  tick(); job.timer = window.setInterval(tick, 1000);
  paintButtons();
  const body = {
    videoId: id, duration: Math.round(videoDuration() || info.lyricDur || 0), title: info.title || info.track || '',
    lines: rows.map(r => ({ n: r.i + 1, start: Math.round((song.lines[r.i].time! + song.offset) * 100) / 100, units: r.units })),
  };
  let r: any;
  try { r = await postAI('/ai/words', body, ac.signal); }
  finally { clearInterval(job.timer); if (aiJob === job) aiJob = null; paintButtons(); }
  if (r.cancelled) { if (id === song.id) setState('已取消，歌詞沒有改。'); return; }
  if (r.error) { if (id === song.id) setState('AI 逐字對時失敗：' + r.error); return; }
  logSpend(r, 'align');
  if (id !== song.id || lines !== song.lines) { setState('歌詞或影片換過了，這次的結果不能用，請再試一次。'); return; }
  const unitsOf = new Map(rows.map(x => [x.i, x.units]));
  const got = (Array.isArray(r.lines) ? r.lines : []).map((x: any) => ({ i: x.n - 1, units: unitsOf.get(x.n - 1)!, t: x.t })).filter((x: any) => x.units && Array.isArray(x.t));
  const { done } = K.aiWordTaps(song.lines, got, song.offset);
  const spent = spentText(r);
  if (!done.size) { setState(`Gemini 這次聽得不夠準，歌詞沒有改（${spent}）。可以再試一次，或自己打拍。`); return; }
  applyDone(done);
  const miss = rows.length - done.size;
  setState(`已套用 ${done.size} 行（${spent}）。${miss ? `另外 ${miss} 行 AI 聽得不夠準，維持估計。` : ''}播放看看，不準的行點一下再按「從選的這行開始」重打，或按「復原」。記得按「儲存」。`);
  renderWords();
  showToast(`AI 逐字對時：已套用 ${done.size} 行`);
}

export function initTapWords() {
  $('#syncUnit').onchange = (e) => {
    if (song.tapping && !ws) { e.target.value = 'line'; notify('正在用「每一行」對時，先按「完成並套用」。'); return; }
    wordMode = e.target.value === 'word';
    $('#syncLineBox').hidden = wordMode;
    $('#syncWordBox').hidden = !wordMode;
    if (!wordMode && ws) stop();
    if (wordMode) renderWords();   // 每一行模式的清單由 tapsync.ts 重畫（它也聽這個 change）
  };
  $('#wordStart').onclick = () => { if (ws) stop(); else begin(); };
  $('#wordDone').onclick = () => finish();
  $('#wordAi').onclick = (e) => { (e.currentTarget as HTMLElement).blur(); aiWords(); };
  $('#wordAiCancel').onclick = () => { if (aiJob) aiJob.ac.abort(); };
  $('#wordRate').onchange = (e) => { if (ws) setTapRate(parseFloat(e.target.value) || 1); (e.target as HTMLElement).blur(); };
  $('#wordUndo').onclick = () => {
    if (!undo || undo.id !== song.id || undo.after !== song.lines) { paintButtons(); return; }
    const cur = song.lines;
    setLines(undo.before);
    remapDictKeys(cur, song.lines);
    $('#lrcText').value = LRC.stringify(song.lines);
    markDirty();
    undo = null;
    setState('已復原。');
    renderWords();
  };
  $('#wordClear').onclick = async () => {
    if (!await confirmAsk('清除這首歌的逐字時間？演唱進度會改回用估計的。（清除後可以按「復原」）', '清除')) return;
    const before = copyLines(song.lines);
    setLines(song.lines.map(l => ({ time: l.time, text: l.text })));
    $('#lrcText').value = LRC.stringify(song.lines);
    markDirty();
    undo = { id: song.id, before, after: song.lines };
    setState('已清除逐字時間，記得按「儲存」。');
    renderWords();
  };
  // 還沒開始時點一行：從這行開始
  $('#syncList').addEventListener('click', (e) => {
    if (!wordMode || ws) return;
    const li = e.target instanceof Element ? e.target.closest('li') : null;
    if (!li || li.dataset.i === undefined) return;
    pick = Number(li.dataset.i);
    renderWords();
  });
  for (const ev of ['videoChange', 'linesChange'] as const) App.on(ev, () => { if (ws) stop(); pick = -1; });
  App.on('videoChange', () => { if (aiJob) aiJob.ac.abort(); });
  App.on('tabChange', (n) => { if (n !== 'sync' && ws) stop(); });
  onEnd(() => (ws ? 'stay' : undefined));   // 不要換下一首，不然打好的會不見
  document.addEventListener('keydown', (e) => {
    if (!ws || !panelOpen('sync') || keyTaken(e)) return;
    if (e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (!e.repeat) tap();   // 按住不放的自動重複不算
    } else if (e.key === 'Backspace') { e.preventDefault(); back(); }
    else if (e.key === 'Enter') { e.preventDefault(); skip(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(now() - 3); }
  });
}
