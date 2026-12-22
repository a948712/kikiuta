// 本機對時（lyric-align）：主程式這邊找執行檔、執行、取消（lib/lyricalign.js），以及結果對回每一行、錄音時間換影片時間（src/aialign-core.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { createLyricAlignService, explain } = require('../lib/lyricalign.js');
const A = require('../src/aialign-core.js');

test('fromLyricAlign：照文字對回每一行（空白行、lyric-align 跳過的行、沒對到的行）', () => {
  const lines = [{ text: 'あ' }, { text: '' }, { text: '[Chorus]' }, { text: 'い' }, { text: 'う' }, { text: 'あ' }];
  const items = [
    { line: 'あ', start: 1, score: 0.9, matched: true },
    { line: 'い', start: 5, score: 0.3, matched: false },
    { line: 'う', start: 9, score: 0.7, matched: true },
    { line: 'あ', start: 20, score: 1.2, matched: true },
  ];
  const r = A.fromLyricAlign(lines, items);
  assert.deepEqual(r.times, [1, null, null, null, 9, 20]);
  assert.deepEqual(r.sure, [0.9, null, null, null, 0.7, 1]);
  assert.equal(r.hit, 3);
});

test('mapTime：錄音時間換影片時間（中間停住、前後延伸）', () => {
  const s = [[1, 0.5], [11, 10.5], [13, 10.5], [23, 20.5]];
  assert.equal(A.mapTime(s, 6), 5.5);
  assert.equal(A.mapTime(s, 12), 10.5);   // 緩衝／暫停：影片時間停住
  assert.equal(A.mapTime(s, 18), 15.5);
  assert.equal(A.mapTime(s, 0.5), 0);
  assert.equal(A.mapTime(s, 30), 27.5);
  assert.equal(A.mapTime([], 3), null);
});

test('explain：常見錯誤翻成看得懂的說明', () => {
  assert.match(explain(['error: faster-whisper is required'], 3), /faster-whisper/);
  assert.match(explain(['error: demucs is required for vocal separation'], 3), /Demucs/);
  assert.match(explain(['error: transcription produced no segments.'], 1), /聽不到歌聲/);
  assert.match(explain(["TypeError: open() got an unexpected keyword argument 'metadata_errors'"], 1), /不相容.*av<19/);
  assert.match(explain(['ImportError: faster-whisper is required for transcription.'], 1), /--python 3\.12 "lyric-align\[asr\]" --with "av<19"/);
  assert.match(explain(['boom'], 7), /代碼 7.*boom/);
  // 記憶體不夠，但前面有 huggingface_hub 的警告：不要說成下載失敗
  assert.match(explain(['site-packages/huggingface_hub/file_download.py:143: UserWarning: …', 'RuntimeError: mkl_malloc: failed to allocate memory'], 1), /記憶體不夠/);
});

function harness(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-la-'));
  const old = { ...process.env };
  // PATH 只留 node、家目錄換成暫存資料夾：電腦上真的裝了 lyric-align 也不會被找到
  Object.assign(process.env, { KK_LYRIC_ALIGN: path.join(__dirname, 'fixtures', 'fake-lyric-align.js'), PATH: path.dirname(process.execPath), HOME: dir, USERPROFILE: dir }, env);
  const svc = createLyricAlignService({ getUserDataDir: () => dir, dialog: null, getMainWin: () => null, platform: 'linux' });
  const call = (route, body, method = 'POST') => new Promise((resolve) => {
    const { Readable } = require('stream');
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]); req.method = method;
    const res = { writeHead(c) { this.code = c; }, setHeader() {}, on() {}, writableEnded: false, end(d) { this.writableEnded = true; resolve(d ? JSON.parse(d) : { code: this.code }); } };
    svc.route(route, req, res);
  });
  const done = () => { svc.cleanup(); for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k]; Object.assign(process.env, old); fs.rmSync(dir, { recursive: true, force: true }); };
  return { svc, call, done };
}
const waitState = async (call, want, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    const st = await call('/la/status', undefined, 'GET');
    if (want.includes(st.state) || Date.now() - t0 > ms) return st;
    await new Promise(r => setTimeout(r, 100));
  }
};
const AUDIO = Buffer.alloc(4000, 1).toString('base64');

test('lyric-align：找到執行檔、執行、把結果傳回來', { skip: process.platform === 'win32' }, async () => {
  const h = harness();
  try {
    const c = await h.call('/la/check', {});
    assert.equal(c.ok, true);
    assert.match(c.version, /lyric-align 0\.4\.2/);
    const s = await h.call('/la/start', { lines: ['あ', '', 'い', 'う'], audio: AUDIO, mime: 'audio/webm', model: 'small' });
    assert.ok(s.id, JSON.stringify(s));
    const st = await waitState(h.call, ['done', 'error']);
    assert.equal(st.state, 'done', st.error);
    assert.deepEqual(st.result.map(x => [x.line, x.start, x.matched]), [['あ', 2, true], ['い', null, false], ['う', 12, true]]);
    // 錄音太小、格式不對
    assert.match((await h.call('/la/start', { lines: ['あ'], audio: 'AAAA', mime: 'audio/webm' })).error, /空的/);
    assert.match((await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'video/mp4' })).error, /格式/);
  } finally { h.done(); }
});

test('lyric-align：錯誤訊息、取消', { skip: process.platform === 'win32' }, async () => {
  const h = harness({ FAKE_LA: 'fail' });
  try {
    await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'audio/webm' });
    const st = await waitState(h.call, ['done', 'error']);
    assert.equal(st.state, 'error');
    assert.match(st.error, /faster-whisper/);
    process.env.FAKE_LA = 'slow';
    await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'audio/webm' });
    const run = await waitState(h.call, ['running']);
    assert.equal(run.state, 'running');
    assert.match((await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'audio/webm' })).error, /已經有一首/);
    await h.call('/la/cancel', {});
    assert.equal((await h.call('/la/status', undefined, 'GET')).state, 'cancelled');
  } finally { h.done(); }
});

test('lyric-align：沒裝的時候 check 回 ok:false；錄音允許只能用一次、10 秒內', async () => {
  const h = harness({ KK_LYRIC_ALIGN: '/nonexistent/lyric-align' });
  try {
    const c = await h.call('/la/check', {});
    assert.equal(c.ok, false);
    assert.equal(h.svc.takeArm(), null);
    await h.call('/la/arm', { target: 'page', source: 'system' });
    assert.deepEqual((({ target, source }) => ({ target, source }))(h.svc.takeArm()), { target: 'page', source: 'system' });
    assert.equal(h.svc.takeArm(), null);
  } finally { h.done(); }
});

// Windows 上執行壞掉的 .exe（spawn UNKNOWN）是直接丟例外，不是走 callback／error 事件；Linux 造不出來，用假的 child_process 模擬
function withThrowingSpawn(badFile, fn) {
  const cp = require('child_process'), key = require.resolve('../lib/lyricalign.js');
  const { execFile, spawn } = cp, cached = require.cache[key];
  const wrap = (f) => (file, ...a) => { if (file === badFile) throw new Error('spawn UNKNOWN'); return f(file, ...a); };
  cp.execFile = wrap(execFile); cp.spawn = wrap(spawn);
  delete require.cache[key];
  try { return fn(require(key).createLyricAlignService); } finally { cp.execFile = execFile; cp.spawn = spawn; require.cache[key] = cached; }
}

test('lyric-align：前面的候選檔壞掉（執行時直接丟例外）時繼續找下一個', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-la-bad-'));
  const junk = path.join(dir, 'junk'); fs.writeFileSync(junk, '');
  fs.symlinkSync(path.join(__dirname, 'fixtures', 'fake-lyric-align.js'), path.join(dir, 'lyric-align'));
  const h = harness({ KK_LYRIC_ALIGN: junk, PATH: [dir, path.dirname(process.execPath)].join(':') });
  try {
    const svc = withThrowingSpawn(junk, (create) => create({ getUserDataDir: () => dir, dialog: null, getMainWin: () => null, platform: 'linux' }));
    const c = await svc.find(true);
    assert.equal(c && c.file, path.join(dir, 'lyric-align'));
  } finally { h.done(); fs.rmSync(dir, { recursive: true }); }
});

test('lyric-align：錄音暫存檔——沒跑起來、對時中關程式都會刪掉；上次留下的舊檔開程式時清掉', { skip: process.platform === 'win32' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-la-tmp-'));
  const left = () => fs.readdirSync(tmp).filter(n => n.startsWith('kikiuta-la-'));
  const stale = path.join(tmp, 'kikiuta-la-old'), fresh = path.join(tmp, 'kikiuta-la-new');
  for (const d of [stale, fresh]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'audio.webm'), 'x'); }
  const t = new Date(Date.now() - 3 * 3600 * 1000); fs.utimesSync(stale, t, t);
  const exe = path.join(tmp, 'la'); fs.symlinkSync(path.join(__dirname, 'fixtures', 'fake-lyric-align.js'), exe);
  const h = harness({ TMPDIR: tmp, KK_LYRIC_ALIGN: exe, FAKE_LA: 'slow' });
  try {
    for (let i = 0; i < 50 && left().length > 1; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(left(), ['kikiuta-la-new']);
    fs.rmSync(fresh, { recursive: true });
    const s = await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'audio/webm' });
    assert.ok(s.id, JSON.stringify(s));
    assert.equal(left().length, 1);
    // 別的編號的取消不會停到這一個
    await h.call('/la/cancel', { id: 'other' });
    assert.equal((await h.call('/la/status', undefined, 'GET')).state, 'running');
    h.svc.cleanup();
    assert.deepEqual(left(), []);
    // 寫到一半硬碟滿了：已經寫進去的錄音也要刪
    const real = fs.writeFileSync;
    fs.writeFileSync = (f, ...a) => { if (String(f).endsWith('lyrics.txt')) throw new Error('ENOSPC'); return real(f, ...a); };
    try { assert.match((await h.call('/la/start', { lines: ['あ'], audio: AUDIO, mime: 'audio/webm' })).error, /ENOSPC/); } finally { fs.writeFileSync = real; }
    for (let i = 0; i < 50 && left().length; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(left(), []);
  } finally { h.done(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
