// 本機對時（lyric-align）：從頭播放這首歌，同時錄下 Kikiuta 裡的聲音，錄完交給主程式執行使用者自己安裝的 lyric-align。
// 錄音時每 0.2 秒記一組 [錄音秒數, 影片秒數]，lyric-align 回來的「錄音時間」用它換成影片時間（緩衝、暫停也扣得掉）。
// 結果放進 AI 對時頁同一個預覽（aialign.js 的 showAlignResult），一樣要按「套用」才會改，套用後可以復原。
import {
  $, store, App, videoId, lines, now, seek, pause, setRate, wantRate, mode, lyricSig, notify, confirmAsk, videoDuration, info,
} from './app.js';
import { showAlignResult, clearAlignResult } from './aialign.js';

const LA_HEADERS = { 'X-App': 'lyrics-player' };
const isWeb = () => document.documentElement.classList.contains('web');
const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
let laOk = null;   // /la/check 的結果
let rec = null;    // 錄音中
let run = null;    // lyric-align 執行中
let starting = false;   // 按下開始到真的錄音之間（檢查、要錄音許可）不要再開第二個

async function api(path, body) {
  try {
    const r = await fetch(path, body === undefined ? { headers: LA_HEADERS } : { method: 'POST', headers: { ...LA_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return { error: `主程式回應 ${r.status}（舊版主程式沒有這個功能的話，請關掉程式重新開）` };
    return await r.json();
  } catch (err) { return { error: '連不到程式本身：' + err.message }; }
}
function setStatus(msg, cls = '') { const s = $('#laStatus'); s.textContent = msg; s.className = 'muted' + (cls ? ' ' + cls : ''); }
function paint() {
  $('#laStart').hidden = !!(rec || run);
  $('#laStop').hidden = !rec;
  $('#laCancel').hidden = !(rec || run);
  $('#laLevel').hidden = !rec;
  for (const id of ['#laModel', '#laNoVad', '#laSep', '#laSrc']) $(id).disabled = !!(rec || run);
  $('#laInstall').hidden = !(laOk && !laOk.ok);
  $('#laVer').textContent = laOk && laOk.ok ? `找到 ${laOk.version}（${laOk.path}）` : '';
}

// 設定記住
const laSaved = store.get('laOpts', {});
if (['small', 'medium', 'large-v3'].includes(laSaved.model)) $('#laModel').value = laSaved.model;
$('#laNoVad').checked = !!laSaved.noVad;
$('#laSep').checked = !!laSaved.sep;
if (laSaved.src === 'system') $('#laSrc').value = 'system';
const saveOpts = () => store.set('laOpts', { model: $('#laModel').value, noVad: $('#laNoVad').checked, sep: $('#laSep').checked, src: $('#laSrc').value });
for (const id of ['#laModel', '#laNoVad', '#laSep', '#laSrc']) $(id).onchange = saveOpts;

async function check() {
  if (isWeb()) { laOk = null; $('#laBox').hidden = true; return null; }
  const r = await api('/la/check', {});
  laOk = r.error ? { ok: false, error: r.error } : r;
  paint();
  return laOk;
}
$('#laRecheck').onclick = async () => {
  setStatus('檢查中…');
  const r = await check();
  setStatus(r && r.ok ? '找到 lyric-align 了，可以開始錄音。' : `還是找不到 lyric-align${r && r.error ? '：' + r.error : ''}。裝好之後要關掉命令提示字元再按一次；或按「指定位置…」。`, r && r.ok ? 'ok' : 'warn');
};
$('#laCopy').onclick = async (e) => {
  e.target.blur();
  try { await navigator.clipboard.writeText($('#laCmd').textContent); setStatus('已複製安裝指令，貼到命令提示字元（按右鍵就能貼上）再按 Enter。', 'ok'); }
  catch { setStatus('複製不了，請自己選取上面的指令複製。', 'warn'); }
};
$('#laLocate').onclick = async () => {
  const r = await api('/la/locate', {});
  if (r.canceled) return;
  if (r.ok) { laOk = r; paint(); setStatus('找到 lyric-align 了，可以開始錄音。', 'ok'); }
  else setStatus(r.error || '沒有選到 lyric-align。', 'bad');
};

// ---- 錄音 ----
async function startRec() {
  if (rec || run || starting) return;
  starting = true;
  try { await startRec0(); } finally { starting = false; }
}
async function startRec0() {
  if (isWeb()) return notify('網頁版不能用本機對時，請用電腦版 Kikiuta。');
  if (!videoId) return notify('請先載入影片。');
  if (!lines.some(l => (l.text || '').trim())) return notify('這首還沒有歌詞。請先在「找歌詞」選一筆，或到「設定 → 編輯／貼上歌詞」貼上歌詞。');
  const id = videoId;
  if (!laOk || !laOk.ok) {
    setStatus('檢查 lyric-align…');
    await check();
    if (!laOk || !laOk.ok) { setStatus('還沒找到 lyric-align，請照上面的步驟安裝。', 'warn'); return; }
    if (id !== videoId) { setStatus(''); return; }   // 檢查時換了歌：不要自己錄起另一首
    // 瀏覽器規定按下按鈕 5 秒內才能要求錄音；檢查比較久時要請使用者再按一次
    if (navigator.userActivation && !navigator.userActivation.isActive) { setStatus('找到 lyric-align 了，請再按一次「從頭播放並錄音」。', 'ok'); return; }
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || typeof MediaRecorder === 'undefined') return notify('這個版本的程式不能錄音，請更新 Kikiuta。');
  clearAlignResult();
  setStatus('準備錄音…');
  const recMode = mode;
  const armed = await api('/la/arm', { target: recMode === 'page' ? 'page' : 'embed', source: $('#laSrc').value });
  if (armed.error) { setStatus('沒辦法錄音：' + armed.error, 'bad'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); } catch (err) {
    setStatus(`沒辦法錄音（${err.name || err.message}）。請關掉程式重新開一次再試${$('#laSrc').value === 'app' ? '，或把「錄音來源」改成「電腦所有聲音」' : ''}。`, 'bad');
    return;
  }
  if (id !== videoId) { stream.getTracks().forEach(t => t.stop()); setStatus(''); return; }
  stream.getVideoTracks().forEach(t => t.stop());   // 只要聲音
  const track = stream.getAudioTracks()[0];
  if (!track) { stream.getTracks().forEach(t => t.stop()); setStatus('沒有拿到聲音。請把「錄音來源」改成另一個再試。', 'bad'); return; }
  const audio = new MediaStream([track]);
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(m => MediaRecorder.isTypeSupported(m)) || '';
  let mr;
  try { mr = new MediaRecorder(audio, mime ? { mimeType: mime, audioBitsPerSecond: 96000 } : {}); } catch (err) {
    stream.getTracks().forEach(t => t.stop()); setStatus('沒辦法錄音：' + err.message, 'bad'); return;
  }
  let ac = null, an = null;
  try { ac = new AudioContext(); an = ac.createAnalyser(); an.fftSize = 1024; ac.createMediaStreamSource(audio).connect(an); } catch { /* 沒有音量條也能錄 */ }
  const dur = videoDuration() || info.lyricDur || 0;
  rec = {
    id, mode: recMode, sig: lyricSig(), stream, mr, chunks: [], ac, an, buf: an ? new Float32Array(an.fftSize) : null,
    samples: [], recMs: 0, last: 0, heard: false, waitSeek: true, dur, timer: 0, mime: mr.mimeType || mime || 'audio/webm', stopping: false,
  };
  mr.ondataavailable = (e) => { if (rec && e.data && e.data.size) rec.chunks.push(e.data); };
  App.recording = true;
  setRate(1);   // 照原速錄（聽寫的 0.75 倍等設定錄完會恢復）
  seek(0);      // seek 會順便開始播放
  mr.start(1000);
  rec.last = performance.now();
  rec.timer = setInterval(tickRec, 200);
  paint();
}

function tickRec() {
  if (!rec || rec.stopping) return;
  // 不能內嵌的影片：按播放才跳錯、改成 YouTube 網頁播放，聲音已經不在原本錄的地方了
  if (rec.mode !== mode) return stopRec(false, '這部影片改用 YouTube 網頁播放了，請再按一次「從頭播放並錄音」。');
  // 聲音來源斷了（例如換了喇叭、拔掉耳機），錄音機會自己停：不要假裝還在錄
  if (rec.mr.state === 'inactive') return stopRec(false, '錄音中斷了（聲音來源被關掉，例如換了喇叭或耳機），請重新錄一次。');
  const p = performance.now();
  if (rec.mr.state === 'recording') rec.recMs += p - rec.last;
  rec.last = p;
  const v = now();
  // 剛按下去時播放器可能還停在原本的位置：等它真的跳回開頭才開始記對照
  // （等了 10 秒都沒有，例如一開始就被點到後面：照目前的位置記，不然播完也不會停）
  if (rec.waitSeek && (v < 3 || rec.recMs > 10000)) rec.waitSeek = false;
  if (!rec.waitSeek) rec.samples.push([Math.round(rec.recMs) / 1000, Math.round(v * 100) / 100]);
  // 剛開始影片長度可能還沒出來（先用歌詞庫的長度，MV 常常比較長）：知道實際長度就換掉，不然會提早停
  const d = videoDuration();
  if (d > rec.dur) rec.dur = d;
  if (rec.an) {
    rec.an.getFloatTimeDomainData(rec.buf);
    let sum = 0; for (const x of rec.buf) sum += x * x;
    const rms = Math.sqrt(sum / rec.buf.length);
    if (rms > 0.005) rec.heard = true;
    $('#laLevel i').style.width = Math.min(100, Math.round(rms * 400)) + '%';
  }
  const quiet = !rec.heard && rec.recMs > 8000 && v > 5;
  setStatus(quiet
    ? `錄不到聲音（音量條沒有動）。請確認影片有在播、沒有靜音；還是不行就按「取消」，把「錄音來源」改成「電腦所有聲音」再試。`
    : `錄音中 ${mmss(v)}${rec.dur ? ' / ' + mmss(rec.dur) : ''}。請讓它播完、不要拖動進度條；播完會自動開始對時。`, quiet ? 'warn' : '');
  if (rec.dur && v >= rec.dur - 0.5 && !rec.waitSeek) stopRec(true);
}

async function stopRec(go, why = '') {
  if (!rec || rec.stopping) return;
  const r = rec;
  r.stopping = true;
  clearInterval(r.timer);
  await new Promise((res) => { if (r.mr.state === 'inactive') return res(); r.mr.onstop = res; try { r.mr.stop(); } catch { res(); } });
  r.stream.getTracks().forEach(t => t.stop());
  if (r.ac) r.ac.close().catch(() => {});
  rec = null;
  App.recording = false;
  if (r.mode === mode) {   // 剛換成 YouTube 網頁播放時，webview 還沒準備好，叫它做事會丟例外
    if (r.id === videoId) pause();   // 換歌才停的：不要把剛開始播的下一首暫停
    setRate(wantRate());
  }
  paint();
  if (!go) { setStatus(why || '已取消錄音，原本的時間沒有改。', why ? 'warn' : ''); return; }
  if (r.id !== videoId) { setStatus(''); return; }
  if (r.sig !== lyricSig()) { setStatus('錄音期間歌詞換過了，請重新錄一次。', 'warn'); return; }
  const blob = new Blob(r.chunks, { type: r.mime });
  if (blob.size < 2000 || r.recMs < 5000 || !r.samples.length) { setStatus('錄音太短了，請讓歌播久一點（最好整首）。', 'warn'); return; }
  if (!r.heard && !await confirmAsk('這次錄音好像沒有錄到聲音（音量條一直沒有動），還要交給 lyric-align 嗎？', '還是要對時')) { setStatus('沒有送出。可以把「錄音來源」改成「電腦所有聲音」再錄一次。'); return; }
  await sendToLyricAlign(r, blob);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

// 「先分離人聲」用的 Demucs 讀 webm 要另外裝 ffmpeg：先在這裡轉成 WAV（44.1 kHz、16 位元），就不用 ffmpeg
async function toWav(blob) {
  const ctx = new AudioContext();
  let buf;
  try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close().catch(() => {}); }
  const rate = 44100;
  const ch = buf.duration * rate * 4 < 100 * 1024 * 1024 ? Math.min(2, buf.numberOfChannels) : 1;   // 太長就用單聲道，檔案小一半
  const off = new OfflineAudioContext(ch, Math.ceil(buf.duration * rate), rate);
  const src = off.createBufferSource();
  src.buffer = buf; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  const n = out.length, data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, t) => { for (let i = 0; i < t.length; i++) data.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); data.setUint16(22, ch, true); data.setUint32(24, rate, true); data.setUint32(28, rate * ch * 2, true);
  data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true); str(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => out.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([data.buffer], { type: 'audio/wav' });
}

async function sendToLyricAlign(r, blob) {
  const model = $('#laModel').value, sep = $('#laSep').checked;
  setStatus('把錄音交給 lyric-align…');
  const cur = run = { id: r.id, sig: r.sig, samples: r.samples, model, job: null, timer: 0, polling: false };
  paint();
  let b64, mime = r.mime.split(';')[0];
  try {
    if (sep) {
      setStatus('把錄音轉成 WAV（分離人聲用）…');
      try { blob = await toWav(blob); mime = 'audio/wav'; } catch { /* 轉不了就照原本的送，lyric-align 會說要 ffmpeg */ }
    }
    b64 = await blobToBase64(blob);
  } catch (err) { if (run !== cur) return; run = null; paint(); setStatus('讀不到錄音：' + err.message, 'bad'); return; }
  if (run !== cur) return;   // 這段時間按了取消（可能又開始了下一次）
  setStatus('把錄音交給 lyric-align…');
  // 畫面重新載入過（還原備份、畫面當掉）時，主程式可能還在跑上一次的：這裡已經沒有「取消」可以按，先停掉它
  await api('/la/cancel', {});
  if (run !== cur) return;
  const resp = await api('/la/start', {
    lines: AiAlign.request(lines), audio: b64, mime, model,
    vad: !$('#laNoVad').checked, separate: sep,
  });
  if (run !== cur) { if (resp.id) api('/la/cancel', { id: resp.id }); return; }
  if (resp.error) { run = null; paint(); setStatus('lyric-align 沒有開始：' + resp.error, 'bad'); return; }
  run.job = resp.id;
  run.timer = setInterval(poll, 1000);
  poll();
}

async function poll() {
  if (!run || run.polling) return;
  run.polling = true;
  const st = await api('/la/status');
  const cur = run;
  if (!cur) return;
  cur.polling = false;
  if (st.error && !st.state) { setStatus('問不到 lyric-align 的進度：' + st.error, 'bad'); return; }
  if (st.id !== cur.job) return;
  if (st.state === 'running') {
    setStatus(`lyric-align 正在聽錄音、對時間…（已 ${mmss(st.elapsed || 0)}${st.elapsed > 20 ? '；第一次會先下載語音辨識模型，比較久' : ''}）${st.log ? '｜' + st.log : ''}`);
    return;
  }
  clearInterval(cur.timer);
  run = null;
  paint();
  if (st.state === 'cancelled') { setStatus('已取消，原本的時間沒有改。'); return; }
  if (st.state === 'error') { setStatus(st.error || 'lyric-align 執行失敗。', 'bad'); return; }
  if (st.state !== 'done') return;
  if (cur.id !== videoId) return;
  if (cur.sig !== lyricSig()) { setStatus('對時期間歌詞換過了，這次的結果不能用，請重新錄一次。', 'warn'); return; }
  const raw = AiAlign.fromLyricAlign(lines, st.result);
  if (!raw.hit) { setStatus('lyric-align 一行都沒對到。可以試試勾選「慢歌」或「先分離人聲」，或換大一點的辨識模型再錄一次。', 'warn'); return; }
  const times = raw.times.map(t => (t === null ? null : Math.max(0, Math.round(AiAlign.mapTime(cur.samples, t) * 100) / 100)));
  showAlignResult({
    id: cur.id, sig: cur.sig, res: { times, sure: raw.sure }, who: 'la',
    msg: `lyric-align 對時完成（模型 ${cur.model}，花了 ${mmss(st.elapsed || 0)}；在你的電腦上處理，不花錢）。請先看下面的結果，點一行可以跳到那裡試聽；沒問題再按「套用」。`,
  });
  setStatus(`完成：對到 ${raw.hit} 行，結果在下面。`, 'ok');
}

async function cancelAll() {
  if (rec) return stopRec(false);
  if (run) {
    const cur = run;
    clearInterval(cur.timer);
    run = null;
    paint();
    if (cur.job) await api('/la/cancel', {});
    setStatus('已取消，原本的時間沒有改。');
  }
}

$('#laStart').onclick = (e) => { e.target.blur(); startRec(); };
$('#laStop').onclick = (e) => { e.target.blur(); stopRec(true); };
$('#laCancel').onclick = (e) => { e.target.blur(); cancelAll(); };
App.on('songEnd', () => { if (rec && !rec.waitSeek) stopRec(true); });
App.on('videoChange', () => { if (rec || run) cancelAll(); });
App.on('tabChange', (n) => { if (n === 'aialign' && laOk === null) check(); });
paint();
