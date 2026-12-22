// 本機對時：呼叫使用者自己安裝的 lyric-align（https://github.com/ijuinryukichi/lyric-align，MIT）。
// 畫面播放影片時錄下程式裡的聲音（見 main.js 的 setDisplayMediaRequestHandler），錄完把音檔和歌詞交給這裡；
// 這裡把它們寫進暫存資料夾、在背景執行 lyric-align（faster-whisper 聽歌聲，再用字元比對把已知的歌詞放上時間軸），
// 畫面每秒問一次進度（/la/status），可以取消（/la/cancel）。lyric-align 是 Python 程式，不內建在 Kikiuta 裡。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { sendJson } = require('./web');

const MODELS = new Set(['small', 'medium', 'large-v3']);
const MIME_EXT = { 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/wav': '.wav', 'audio/mp4': '.m4a' };
const MAX_AUDIO = 120 * 1024 * 1024;      // 錄音檔上限（opus 一小時也才幾十 MB）
const MAX_RUN_MS = 90 * 60 * 1000;         // 第一次會下載模型（medium 約 1.5 GB），給久一點
// 在 Windows（台灣是 cp950）上，Python 讀寫檔案預設不是 UTF-8，日文歌詞會變亂碼或直接出錯
const pyEnv = () => ({ ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1', HF_HUB_DISABLE_TELEMETRY: '1' });

const INSTALL_FIX = 'uv tool install --force --python 3.12 "lyric-align[asr]" --with "av<19"';
// lyric-align 的錯誤訊息 → 使用者看得懂的說明
function explain(log, code) {
  const t = log.join('\n');
  // faster-whisper 1.2.1 呼叫 av.open(metadata_errors=…)，PyAV 19 拿掉了這個參數 → 任何音檔都讀不了（faster-whisper 下一版才修）
  if (/metadata_errors/.test(t))
    return '語音辨識套件（faster-whisper）和新版 PyAV 不相容。請在命令提示字元執行：' + INSTALL_FIX + '，再試一次。';
  if (/faster-whisper is required|No module named ['"]?faster_whisper/i.test(t) || code === 3 && !/demucs/i.test(t))
    return '這個 lyric-align 沒有裝語音辨識（faster-whisper）。請在命令提示字元執行：' + INSTALL_FIX + '，再試一次。';
  if (/demucs is required|No module named ['"]?demucs/i.test(t))
    return '「先分離人聲」要另外安裝 Demucs（很大，會裝 torch）：' + INSTALL_FIX.replace('[asr]', '[asr,separate]') + '。不想裝的話把「先分離人聲」取消勾選。';
  if (/ffmpeg is required/i.test(t)) return '「先分離人聲」需要 ffmpeg：請先安裝 ffmpeg（例如 winget install ffmpeg），或取消勾選「先分離人聲」。';
  if (/produced no segments/i.test(t)) return 'lyric-align 聽不到歌聲（錄到的聲音可能太小或沒有聲音）。請確認錄音時音量條有在動，或勾選「先分離人聲」再試。';
  if (/no lyric lines found/i.test(t)) return '沒有可以對時的歌詞。';
  // 要在「下載失敗」前面檢查：huggingface_hub 的警告和路徑也會出現在紀錄裡
  if (/(out of memory|MemoryError|bad_alloc|failed to allocate memory)/i.test(t)) return '記憶體不夠。請把「辨識模型」改成 small 再試。';
  if (/(ConnectionError|MaxRetryError|huggingface|hf_hub|LocalEntryNotFoundError)/i.test(t))
    return '第一次使用要下載語音辨識模型（Hugging Face），但下載失敗。請確認網路可以連到 huggingface.co，再試一次。';
  const last = log.filter(l => l.trim()).slice(-3).join(' ／ ');
  return `lyric-align 執行失敗（代碼 ${code}）${last ? '：' + last.slice(0, 400) : ''}`;
}

function createLyricAlignService({ getUserDataDir, dialog, getMainWin, platform = process.platform }) {
  const cfgFile = () => path.join(getUserDataDir(), 'lyric-align.json');
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) || {}; } catch { return {}; } };
  const writeCfg = (c) => { try { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); } catch (err) { console.error('[lyric-align] 存設定失敗', err && err.code); } };

  // ---- 找 lyric-align ----
  // cmd = { file, pre: [], version }：file 是執行檔（或 python），pre 是放在參數前面的東西（python -m lyric_align.cli）
  let found = null, foundAt = 0;
  function candidates() {
    const out = [];
    const env = process.env;
    if (env.KK_LYRIC_ALIGN) out.push({ file: env.KK_LYRIC_ALIGN, pre: [] });   // 測試或進階使用者自己指定
    const saved = readCfg().exe;
    if (saved) out.push({ file: saved, pre: [] });
    const exe = platform === 'win32' ? 'lyric-align.exe' : 'lyric-align';
    const sep = platform === 'win32' ? ';' : ':';
    for (const d of String(env.PATH || env.Path || '').split(sep).filter(Boolean)) out.push({ file: path.join(d, exe), pre: [] });
    const home = os.homedir();
    out.push({ file: path.join(home, '.local', 'bin', exe), pre: [] });   // uv tool install、pipx 的預設位置
    if (platform === 'win32') {
      // python.org 安裝的 Python：pip install 的指令在 Scripts 資料夾（不一定有加進 PATH）
      const roots = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Python'), env.APPDATA && path.join(env.APPDATA, 'Python')].filter(Boolean);
      for (const r of roots) {
        let subs = [];
        try { subs = fs.readdirSync(r).filter(n => /^Python3\d+/i.test(n)).sort().reverse(); } catch {}
        for (const s of subs) out.push({ file: path.join(r, s, 'Scripts', exe), pre: [] });
      }
      out.push({ file: 'py', pre: ['-3', '-m', 'lyric_align.cli'], module: true });
      out.push({ file: 'python', pre: ['-m', 'lyric_align.cli'], module: true });
    } else {
      out.push({ file: 'python3', pre: ['-m', 'lyric_align.cli'], module: true });
    }
    return out;
  }
  function tryVersion(c) {
    return new Promise((resolve) => {
      if (!c.module && !fs.existsSync(c.file)) return resolve(null);
      // 檔案壞掉、不是執行檔時 execFile 會直接丟例外（不是走 callback）：當成不是，繼續找下一個
      try {
        execFile(c.file, [...c.pre, '--version'], { timeout: 30000, windowsHide: true, env: pyEnv() }, (err, stdout, stderr) => {
          const v = String(stdout || stderr || '').trim();
          if (err || !/lyric[-_]align/i.test(v)) return resolve(null);
          resolve({ ...c, version: v.split(/\r?\n/)[0].slice(0, 80) });
        });
      } catch { resolve(null); }
    });
  }
  async function find(force = false) {
    if (!force && found && Date.now() - foundAt < 5 * 60 * 1000) return found;
    found = null;
    const seen = new Set();
    for (const c of candidates()) {
      const k = c.file + ' ' + c.pre.join(' ');
      if (seen.has(k)) continue;
      seen.add(k);
      const ok = await tryVersion(c);
      if (ok) { found = ok; foundAt = Date.now(); return ok; }
    }
    foundAt = Date.now();
    return null;
  }

  // ---- 錄音的允許 ----
  // 畫面要錄音前先呼叫 /la/arm，主程式的 setDisplayMediaRequestHandler 10 秒內只放行一次（其他網頁、其他時間要求都拒絕）
  let armed = null;
  const takeArm = () => { const a = armed; armed = null; return a && Date.now() < a.until ? a : null; };

  // ---- 執行 ----
  let job = null;   // { id, proc, dir, t0, log, state, result, error }
  function killTree(p) {
    if (!p || p.exitCode !== null) return;
    try {
      // 叫不到 taskkill 時是用 error 事件通知，沒接住的話整個主程式會當掉
      if (platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => p.kill());
      else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
    } catch (err) { console.error('[lyric-align] 停不掉', err && err.message); }
  }
  const rmDir = (d) => { if (d) fs.rm(d, { recursive: true, force: true, maxRetries: 5 }, () => {}); };
  // 對時中關掉程式（或當掉）時來不及刪的錄音：下次開程式清掉。只刪比最長執行時間還舊的
  fs.readdir(os.tmpdir(), (err, names) => {
    for (const n of err ? [] : names) {
      if (!n.startsWith('kikiuta-la-')) continue;
      const d = path.join(os.tmpdir(), n);
      fs.stat(d, (e, st) => { if (!e && Date.now() - st.mtimeMs > MAX_RUN_MS + 10 * 60 * 1000) rmDir(d); });
    }
  });

  async function start(b) {
    if (job && job.state === 'running') throw new Error('已經有一首在對時了，請等它做完或按取消。');
    const lines = (Array.isArray(b.lines) ? b.lines : []).map(x => String(x || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 400);
    if (!lines.length) throw new Error('沒有歌詞');
    const mime = String(b.mime || '').split(';')[0].trim();
    const ext = MIME_EXT[mime];
    if (!ext) throw new Error('錄音格式不支援：' + mime);
    const audio = Buffer.from(String(b.audio || ''), 'base64');
    if (audio.length < 1000) throw new Error('錄音是空的（沒有錄到聲音）');
    if (audio.length > MAX_AUDIO) throw new Error('錄音太長了');
    const model = MODELS.has(b.model) ? b.model : 'medium';
    const cmd = await find();
    if (!cmd) throw new Error('找不到 lyric-align，請先安裝（看 AI 對時頁的說明）。');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-la-'));
    const audioFile = path.join(dir, 'audio' + ext), lyricFile = path.join(dir, 'lyrics.txt'), outFile = path.join(dir, 'out.json');
    const args = [...cmd.pre, audioFile, lyricFile, '-f', 'json', '-o', outFile, '--language', 'ja', '--model', model, '--device', 'cpu'];
    if (b.vad === false) args.push('--no-vad');
    if (b.separate === true) args.push('--separate');
    const id = crypto.randomBytes(8).toString('hex');
    let proc;
    try {
      fs.writeFileSync(audioFile, audio);
      fs.writeFileSync(lyricFile, lines.join('\n') + '\n', 'utf8');
      proc = spawn(cmd.file, args, { cwd: dir, env: pyEnv(), windowsHide: true, detached: platform !== 'win32' });
    } catch (err) { rmDir(dir); throw err; }   // 硬碟滿了、執行檔壞掉：錄音不要留在暫存資料夾
    const j = job = { id, proc, dir, t0: Date.now(), log: [], state: 'running', result: null, error: '', model, cmd: cmd.version };
    const take = (d) => {
      // tqdm 的下載進度用 \r 更新同一行：每段都當成一行，只留最後 60 行
      for (const ln of String(d).split(/[\r\n]+/)) { const t = ln.trim(); if (t) j.log.push(t.slice(0, 300)); }
      if (j.log.length > 60) j.log.splice(0, j.log.length - 60);
    };
    proc.stdout.setEncoding('utf8'); proc.stderr.setEncoding('utf8');   // 一個字被切成兩段時不要變亂碼
    proc.stdout.on('data', take);
    proc.stderr.on('data', take);
    const timer = setTimeout(() => { if (j.state === 'running') { j.state = 'error'; j.error = 'lyric-align 跑太久（超過 90 分鐘），已經停止。'; killTree(proc); } }, MAX_RUN_MS);
    proc.on('error', (err) => {
      clearTimeout(timer);
      if (j.state !== 'running') return;
      j.state = 'error'; j.error = '沒辦法執行 lyric-align：' + err.message; rmDir(dir);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (j.state !== 'running') { rmDir(dir); return; }   // 已取消或逾時
      if (code === 0) {
        try {
          const r = JSON.parse(fs.readFileSync(outFile, 'utf8'));
          if (!Array.isArray(r)) throw new Error('格式不對');
          j.result = r.slice(0, 1000).map(x => ({
            line: String(x && x.line || '').slice(0, 300),
            start: typeof (x && x.start) === 'number' ? x.start : null,
            end: typeof (x && x.end) === 'number' ? x.end : null,
            score: typeof (x && x.score) === 'number' ? x.score : null,
            matched: !!(x && x.matched),
          }));
          j.state = 'done';
        } catch (err) { j.state = 'error'; j.error = '讀不懂 lyric-align 的結果：' + err.message; }
      } else { j.state = 'error'; j.error = explain(j.log, code); }
      rmDir(dir);
    });
    return { id, model, cmd: cmd.version };
  }

  function status() {
    if (!job) return { state: 'idle' };
    const j = job;
    return {
      id: j.id, state: j.state, elapsed: Math.round((Date.now() - j.t0) / 1000), model: j.model, cmd: j.cmd,
      log: j.log.slice(-1)[0] || '', error: j.error || undefined, result: j.state === 'done' ? j.result : undefined,
    };
  }
  // id：只取消那一個（晚回來的取消不要停到後來重新開始的）；沒給就取消目前的
  function cancel(id) {
    if (!job || job.state !== 'running' || (id && id !== job.id)) return { ok: true };
    job.state = 'cancelled';
    killTree(job.proc);
    return { ok: true };
  }
  // 關程式：等不到 close 事件了，錄音盡量馬上刪（Windows 上檔案還被占用的話，下次開程式再清）
  function cleanup() {
    if (!job || job.state !== 'running') return;
    job.state = 'cancelled';
    killTree(job.proc);
    try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch { /* 下次開程式再清 */ }
  }

  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      let n = 0; const parts = [];
      req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
  }

  async function route(p, req, res) {
    try {
      if (p === '/la/status' && req.method === 'GET') return sendJson(res, 200, status());
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      if (p === '/la/check') {
        const c = await find(true);
        return sendJson(res, 200, c ? { ok: true, version: c.version, path: c.module ? `${c.file} ${c.pre.join(' ')}` : c.file } : { ok: false });
      }
      if (p === '/la/locate') {
        const win = getMainWin();
        const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
          title: '選擇 lyric-align 執行檔', properties: ['openFile'],
          filters: platform === 'win32' ? [{ name: 'lyric-align', extensions: ['exe'] }] : [],
        });
        if (r.canceled || !r.filePaths[0]) return sendJson(res, 200, { ok: false, canceled: true });
        const c = await tryVersion({ file: r.filePaths[0], pre: [] });
        if (!c) return sendJson(res, 200, { ok: false, error: '這個檔案不是 lyric-align（執行 --version 沒有回應）。' });
        writeCfg({ ...readCfg(), exe: r.filePaths[0] });
        found = c; foundAt = Date.now();
        return sendJson(res, 200, { ok: true, version: c.version, path: c.file });
      }
      if (p === '/la/arm') {
        const b = await readBody(req, 4096);
        armed = { target: b.target === 'page' ? 'page' : 'embed', source: b.source === 'system' ? 'system' : 'app', until: Date.now() + 10000 };
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/la/start') {
        let b;
        try { b = await readBody(req, Math.ceil(MAX_AUDIO * 1.4) + 1024 * 1024); } catch { return sendJson(res, 400, { error: '錄音太大或格式錯誤' }); }
        return sendJson(res, 200, await start(b));
      }
      if (p === '/la/cancel') return sendJson(res, 200, cancel((await readBody(req, 4096).catch(() => ({}))).id));
      res.writeHead(404); res.end();
    } catch (err) {
      sendJson(res, 200, { error: err.message || String(err) });
    }
  }

  return { route, takeArm, cleanup, find, status };
}

module.exports = { createLyricAlignService, explain };
