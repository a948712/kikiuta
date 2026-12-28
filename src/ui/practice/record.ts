// 錄音跟唱：聽原唱、錄自己唱的，再放在一起比較。錄音只放在記憶體，不存檔；
// 只有自己按「哪裡沒唱清楚」時，才會把那一句傳給 Gemini 辨識（singcheck.ts）
import { App } from '../base/bus.ts';
import { $, panelOpen, setIcon, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';
import { lineCtx } from '../dictionary/pick.ts';
import { paintText } from '../lyrics/text.ts';
import { playRange } from '../player/repeat.ts';
import { now, pause } from '../player/youtube.ts';
import * as LRC from '../../core/lrc.ts';
import { song } from '../song.ts';
import { isPlaying, logDay } from '../stats/record.ts';
import { checkTake, type Heard, maySend, paintHeard } from './singcheck.ts';
import { hush } from '../vocab/speak.ts';

const QUIET = 0.02;   // 音量最大都不到這個：當成沒有錄到聲音
let line = -1;
interface Take { url: string; blob: Blob; heard?: Heard }
const takes = new Map<number, Take>();   // 第幾行 → 錄音
let checking: AbortController | null = null;
interface Rec { mr: MediaRecorder; stream: MediaStream; ctx: AudioContext | null; timer: number; loud: number; at: number }
let rec: Rec | null = null, asking = false;
let mine: HTMLAudioElement | null = null, playSeq = 0;

const singable = () => song.lines.map((l, i) => (l.text && l.text.trim() ? i : -1)).filter((i) => i >= 0);
const state = (text: string) => { $('#recState').textContent = text; };
/** 這一行在影片裡的時間；沒有時間軸就是 null */
const span = () => { const c = lineCtx(line); return c && c.t !== null ? { t: c.t, end: c.end! } : null; };

function paint() {
  const list = singable(), k = list.indexOf(line), has = k >= 0, timed = has && !!span();
  $('#recBody').hidden = !has; $('#recEmpty').hidden = has;
  if (!has) return;
  $('#recNo').textContent = `第 ${k + 1} / ${list.length} 行`;
  $('#recPrev').disabled = k <= 0; $('#recNext').disabled = k >= list.length - 1;
  paintText($('#recLine'), song.lines[line]!.text);
  const take = takes.has(line), on = !!rec;
  $('#recCheck').disabled = on || !take || !!checking;
  paintHeard($('#recHeard'), takes.get(line)?.heard);
  setIcon($('#recBtn'), on ? 'stop' : 'mic', on ? '停止' : take ? '重錄' : '開始錄音');
  $('#recBtn').classList.toggle('going', on);
  $('#recSong').hidden = !timed; $('#recBoth').hidden = !timed;
  $('#recSong').disabled = on; $('#recMine').disabled = $('#recBoth').disabled = on || !take;
  $('#recWithRow').hidden = !timed;
}
function goLine(i: number) {
  if (i === line) return;
  stopRec(false); stopCheck(); quiet(); line = i; state(''); paint();
}
function step(d: number) {
  const list = singable(), k = list.indexOf(line) + d;
  if (list[k] !== undefined) goLine(list[k]!);
}
// 打開時從正在唱的那一行開始
function open() {
  const list = singable(), at = song.lines[0]?.time != null ? LRC.indexAt(song.lines, now() - song.offset + 0.3) : -1;
  if (!list.includes(line) || at >= 0) line = list.find((i) => i >= at) ?? list[0] ?? -1;
  state(''); paint();
}
function clear() {
  stopRec(false); stopCheck(); quiet();
  for (const t of takes.values()) URL.revokeObjectURL(t.url);
  takes.clear(); line = -1;
  if (panelOpen('rec')) open();
}

// ---- 錄音 ----
const WHY: Record<string, string> = {
  NotAllowedError: '沒有使用麥克風的權限，請在瀏覽器或系統設定裡打開。', NotFoundError: '找不到麥克風，請接上再試一次。',
  NotReadableError: '麥克風正在被別的程式使用。',
};
async function startRec() {
  if (rec || asking || line < 0) return;
  stopCheck(); quiet();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { state('這個瀏覽器不能錄音。'); return; }
  asking = true;
  const forLine = line;
  let stream: MediaStream;
  try {
    // 降噪和回音消除是給講話用的，會把歌聲修掉
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  } catch (err) { state(WHY[(err as Error).name] || `不能錄音：${(err as Error).message}`); return; } finally { asking = false; }
  if (!panelOpen('rec') || forLine !== line) { stream.getTracks().forEach((t) => t.stop()); return; }
  const chunks: Blob[] = [], mr = new MediaRecorder(stream), me: Rec = rec = { mr, stream, ctx: null, timer: 0, loud: 0, at: performance.now() };
  mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  mr.onstop = () => { if (keep.has(me)) finish(me, forLine, new Blob(chunks, { type: mr.mimeType })); };
  mr.start();
  meter(me);
  const s = span(), withSong = !!s && store.peek('recWith', false), speed = Number($('#speed').value) || 1;
  if (withSong) playRange(s!.t, s!.end);
  // 忘記按停止也會自己停：跟著原唱就多留一點尾巴，自己唱的給一倍半的時間
  const len = s ? (s.end - s.t) / (withSong ? speed : 1) : 10;
  me.timer = window.setTimeout(() => stopRec(true), Math.min(40, Math.max(4, withSong ? len + 1.5 : len * 1.5 + 2)) * 1000);
  state(withSong ? '錄音中，跟著原唱一起唱。' : '錄音中，唱完按「停止」。');
  paint();
}
const keep = new WeakSet<Rec>();   // 停下來之後要留著的錄音（換行、離開時停下來的不要）
function stopRec(save: boolean) {
  const r = rec; if (!r) return;
  rec = null; clearTimeout(r.timer);
  if (save) { keep.add(r); if (isPlaying()) pause(); }
  if (r.mr.state !== 'inactive') r.mr.stop();
  r.stream.getTracks().forEach((t) => t.stop());   // 錄完就放開麥克風
  r.ctx?.close().catch(() => {});
  $('#recMeter').style.setProperty('--v', '0');
  paint();
}
function finish(r: Rec, i: number, blob: Blob) {
  if (r.ctx && r.loud < QUIET) { state('沒有錄到聲音，請檢查麥克風有沒有靜音。'); return; }
  const old = takes.get(i); if (old) URL.revokeObjectURL(old.url);
  takes.set(i, { url: URL.createObjectURL(blob), blob });
  logDay('sings');
  if (song.id) App.emit('practice', song.id);
  if (i === line) { state(span() ? '錄好了。按「對照」先聽原唱，再聽自己的。' : '錄好了。'); paint(); }
}
// 音量條：看得出來有沒有收到聲音
function meter(r: Rec) {
  try {
    r.ctx = new AudioContext();
    const an = r.ctx.createAnalyser(), buf = new Float32Array(an.fftSize = 1024);
    r.ctx.createMediaStreamSource(r.stream).connect(an);
    const tick = () => {
      if (rec !== r) return;
      an.getFloatTimeDomainData(buf);
      let top = 0; for (const v of buf) top = Math.max(top, Math.abs(v));
      r.loud = Math.max(r.loud, top);
      $('#recMeter').style.setProperty('--v', Math.min(1, Math.sqrt(top)).toFixed(2));
      requestAnimationFrame(tick);
    };
    tick();
  } catch { r.ctx = null; }
}

// ---- 播放 ----
function quiet() { playSeq++; hush(); if (mine) mine.pause(); if (isPlaying()) pause(); }
function playSong(then?: () => void) {
  const s = span(); if (!s) return;
  quiet(); playRange(s.t, s.end, then);
}
async function playMine() {
  const url = takes.get(line)?.url; if (!url) return;
  quiet();
  mine ??= new Audio();
  mine.src = url; mine.onended = () => state('');
  try { await mine.play(); state('正在放你的錄音。'); } catch { state('錄音放不出來，請重錄一次。'); }
}
function compare() {
  playSong(() => { if (seq === playSeq && panelOpen('rec')) playMine(); });
  const seq = playSeq;
  state('正在放原唱，接著是你的錄音。');
}
// ---- 哪裡沒唱清楚 ----
function stopCheck() { checking?.abort(); checking = null; }
async function check() {
  const take = takes.get(line), text = song.lines[line]?.text;
  if (!take || !text || checking || rec) return;
  quiet();
  const me = checking = new AbortController(); paint();
  try {
    const why = await maySend();
    if (checking !== me) return;
    if (why) { state(why); return; }
    state('AI 正在聽你的錄音…');
    const heard = await checkTake(take.blob, text, me.signal);
    if (checking !== me) return;
    take.heard = heard; state('');
  } catch (err) { if (checking === me) state((err as Error).message); } finally { if (checking === me) { checking = null; paint(); } }
}
const toggle = () => { if (rec) stopRec(true); else startRec(); };

export function initRecord() {
  App.on('tabChange', (n) => { if (n === 'rec') open(); else if (rec || (mine && !mine.paused)) { stopRec(false); mine?.pause(); } });
  App.on('tabChange', (n) => { if (n !== 'rec' && checking) { stopCheck(); state(''); } });
  App.on('linesChange', clear);
  App.on('videoChange', clear);
  App.on('textStyle', () => { if (panelOpen('rec') && line >= 0 && song.lines[line]) paintText($('#recLine'), song.lines[line]!.text); });
  $('#recWith').checked = store.peek('recWith', false);
  $('#recWith').onchange = (e) => { store.set('recWith', e.target.checked); if (e.target.checked) showToast('請戴耳機，不然會把原唱也錄進去。'); };
  for (const [id, fn] of [['#recPrev', () => step(-1)], ['#recNext', () => step(1)], ['#recSong', () => { state(''); playSong(); }], ['#recBtn', toggle], ['#recMine', playMine], ['#recBoth', compare], ['#recCheck', check]] as const) $(id).onclick = (e) => { blurSoon(e); fn(); };
  document.addEventListener('keydown', (e) => {
    if (!panelOpen('rec') || line < 0 || keyTaken(e) || e.ctrlKey || e.altKey || e.metaKey) return;
    const fn = { ' ': toggle, ArrowLeft: () => step(-1), ArrowRight: () => step(1), r: playSong, p: playMine }[e.key.length > 1 ? e.key : e.key.toLowerCase()];
    if (!fn || e.repeat) return;
    e.preventDefault(); fn();
  });
}
