// 量速度：真的 Electron＋假資料（很多歌、很多單字），YouTube 換成假的播放器。
//   node scripts/build.js --bench，再 node test/perf/bench.js [--root 舊版的資料夾] [--songs 500] [--vocab 3000] [--runs 3] [--only 啟動｜名稱裡的字] [--out 結果.json]
// Linux 沒有螢幕時前面加 xvfb-run -a。要先 npm install 和 node setup-electron.js，並裝 playwright。
// --root 可以指到還沒改成 TypeScript 的舊版資料夾（main aed6317 以前），同一台電腦前後各量一次就能比。
const { _electron } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const { writeData, vid } = require('./data');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const ROOT = path.resolve(arg('root', path.join(__dirname, '..', '..')));
const SONGS = +arg('songs', 500), VOCAB = +arg('vocab', 3000), OUT = arg('out', ''), ONLY = arg('only', '');
const RUNS = +arg('runs', 3);
const APP = fs.existsSync(path.join(ROOT, 'src', 'desktop')) ? path.join(ROOT, 'out', 'bench', 'main.js') : ROOT;
const EXE = require(path.join(__dirname, '..', '..', 'node_modules', 'electron'));

const FAKE_YT = `(() => {
window.YT = { loaded: 1, Player: class {
  constructor(id, o) { window.__yt = this; this.o = o; this.t = 0; this.st = -1; this.at = 0;
    const el = document.getElementById(id), f = document.createElement('iframe'); f.id = id; el.replaceWith(f);
    setTimeout(() => o.events.onReady({ target: this }), 0); }
  _set(s) { this.st = s; this.at = performance.now(); this.o.events.onStateChange({ data: s }); }
  cueVideoById(v) { this.vid = v; this.t = 0; setTimeout(() => this._set(5), 0); }
  playVideo() { if (this.st !== 1) this._set(1); } pauseVideo() { this.t = this.getCurrentTime(); this._set(2); } stopVideo() { this._set(-1); }
  seekTo(t) { this.t = t; this.at = performance.now(); }
  getCurrentTime() { return this.st === 1 && !this.hold ? this.t + (performance.now() - this.at) / 1000 : this.t; }
  getPlayerState() { return this.st; }
  getDuration() { return 250; } getVideoData() { return { title: 'YOASOBI「アイドル」 Official Music Video', author: 'YOASOBI', video_id: this.vid }; }
  setPlaybackRate(r) { this.rate = r; } getPlaybackRate() { return this.rate || 1; } destroy() {}
} };
window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); })()`;

const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function launch(home) {
  const t0 = Date.now();
  const app = await _electron.launch({ executablePath: EXE, args: ['--no-sandbox', APP], env: { ...process.env, XDG_CONFIG_HOME: home } });
  const p = await app.firstWindow();
  return { app, p, t0 };
}
// 開程式 → 畫面可以操作（歌曲清單列好）→ 振假名字典載好 → 第一首歌的振假名出現
async function startup(home) {
  const { app, p, t0 } = await launch(home);
  await p.waitForFunction(() => document.querySelectorAll('#library option').length > 1 && document.readyState === 'complete', null, { polling: 5, timeout: 60000 });
  const m = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { origin: performance.timeOrigin, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
  const r = { nav: m.origin - t0, ready: m.origin + m.dcl - t0, page: m.dcl };
  return { app, p, t0, r };
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-bench-'));
  const ud = path.join(home, 'jp-lyrics-player');
  const size = writeData(ud, { songs: SONGS, vocab: VOCAB });
  const res = { root: ROOT, songs: SONGS, vocab: VOCAB, ...size, ms: {} };
  const put = (k, v) => { res.ms[k] = Math.round(v * 1000) / 1000; console.log(k.padEnd(34), res.ms[k]); };

  // 先開一次讓程式把背景的準備做完（新版會整理振假名字典），之後量的才是平常開程式的樣子
  if (!ONLY || ONLY === '啟動') { const w = await startup(home); await sleep(14000); await close(w); }

  // ---- 啟動 ----
  const first = [], later = [], page = [], furi = [];
  for (let i = 0; i < RUNS; i++) {
    fs.rmSync(path.join(ud, 'backups'), { recursive: true, force: true });
    const a = await startup(home); first.push(a.r.ready); await close(a);
    const b = await startup(home); later.push(b.r.ready); page.push(b.r.page);
    // 一開好就打開第一首存好的歌：多久看到振假名
    const f = await b.p.evaluate(async (id) => {
      const sel = document.querySelector('#library'); sel.value = id; const t = performance.now(); sel.dispatchEvent(new Event('change'));
      while (!document.querySelector('#lyrics ruby')) { await new Promise(r => setTimeout(r, 1)); if (performance.now() - t > 60000) return NaN; }
      return performance.timeOrigin + performance.now();
    }, vid(3));
    furi.push(f - b.t0); await close(b);
  }
  put('啟動：當天第一次開（含自動備份）', med(first)); put('啟動：之後再開', med(later)); put('  其中畫面本身', med(page)); put('啟動到第一首出現振假名', med(furi));

  if (ONLY === '啟動') { if (OUT) fs.writeFileSync(OUT, JSON.stringify(res, null, 1)); return fs.rmSync(home, { recursive: true, force: true }); }

  // ---- 操作 ----
  const { app, p } = await startup(home);
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.evaluate(FAKE_YT);
  await p.waitForFunction(() => document.querySelector('#furiState').textContent === '', null, { timeout: 60000 });
  await sleep(1500);
  // 程式裡的函式：新版在 window.__test，舊版從網址匯入
  await p.evaluate(`(async () => { window.__m = window.__test ? __test.app : { ...await import('/app.js'), ...await import('/study.js') }; })()`);
  await p.evaluate(() => {
    const frame = () => new Promise(r => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
    window.__b = {
      frame,
      // 做一件事 → 主執行緒忙多久（同步的部分，含強制排版）
      sync: async (fn, n = 5, before) => {
        const a = [];
        for (let i = 0; i < n; i++) { if (before) await before(i); await frame(); const t = performance.now(); fn(i); document.body.offsetHeight; a.push(performance.now() - t); await frame(); }
        return a.sort((x, y) => x - y)[Math.floor(n / 2)];
      },
      until: async (fn, ok, n, id) => {
        const a = [];
        for (let i = 0; i < n; i++) { await frame(); const t = performance.now(); await fn(i); while (!ok(i)) { await new Promise(r => setTimeout(r, 0)); if (performance.now() - t > 30000) return NaN; } document.body.offsetHeight; a.push(performance.now() - t); await new Promise(r => setTimeout(r, 400)); }
        return a.sort((x, y) => x - y)[Math.floor(n / 2)];
      },
    };
  });
  const open = `(id) => { const s = document.querySelector('#library'); s.value = id; s.dispatchEvent(new Event('change')); }`;
  // 換到別的分頁，停一下再回來（平常使用也是這樣，不會一直連點）
  await p.evaluate(() => { window.away = async () => { document.querySelector('.tab[data-tab=view]').click(); await new Promise(r => setTimeout(r, 250)); }; });
  const step = async (name, js, a) => { if (ONLY && !name.includes(ONLY)) return; try { put(name, await p.evaluate(js, a)); } catch (e) { console.log('✗', name, e.message.split('\n')[0]); } };
  await step('打開歌曲到出現振假名（沒開過）', `window.__b.until((i) => (${open})('song' + String(100 + i).padStart(7, '0')), () => document.querySelectorAll('#lyrics ruby').length > 60 && document.querySelectorAll('#lyrics .zh').length > 50, 7)`);
  await step('打開歌曲到出現振假名（開過）', `window.__b.until((i) => (${open})('song' + String(100 + i).padStart(7, '0')), () => document.querySelectorAll('#lyrics ruby').length > 60 && document.querySelectorAll('#lyrics .zh').length > 50, 7)`);
  await step('換歌時主執行緒忙多久', `window.__b.sync((i) => (${open})('song' + String(100 + i).padStart(7, '0')), 7)`);
  await step('儲存歌曲（含送去寫檔）', `(async () => { const m = window.__m; return window.__b.sync((i) => { m.setOffset(i / 10 + 0.1); m.saveSong(); m.flushData(); }, 7, () => new Promise(r => setTimeout(r, 200))); })()`);
  await step('打開單字本', `window.__b.sync(() => document.querySelector('.subtab[data-tab=vocab]').click(), 5, away)`);
  await step('單字本搜尋打一個字', `window.__b.sync((i) => { const f = document.querySelector('#vFilter'); f.value = ['愛', '意', '', '名', ''][i]; f.dispatchEvent(new Event('input')); }, 5)`);
  await step('單字卡評分一張', `(async () => { document.querySelector('#vFilter').value = ''; document.querySelector('#vReview').click(); const m = window.__m; const r = await window.__b.sync(() => { m.showBack(); m.grade(3); }, 9); m.endReview(); return r; })()`);
  await step('打開學習紀錄', `window.__b.sync(() => document.querySelector('.subtab[data-tab=stats]').click(), 5, away)`);
  await step('打開歌單', `window.__b.sync(() => document.querySelector('.subtab[data-tab=plist]').click(), 5, away)`);
  // 整個歌庫的難度（歌單上的 N1～N5、幾個生字）：第一次、改過單字熟悉度之後
  const level = `(async () => { const m = window.__m; await (m.ensureJlpt || App.ensureJlpt)(); const v = m.store.get('vocab'); for (const k of Object.keys(v).slice(0, 5)) v[k].ivl = v[k].ivl >= 21 ? 1 : 30; m.store.set('vocab', v);
    await window.away(); const was = m.store.raw('songLevel'), t = performance.now(); document.querySelector('.subtab[data-tab=plist]').click();
    while (m.store.raw('songLevel') === was) { await new Promise(r => setTimeout(r, 5)); if (performance.now() - t > 60000) return NaN; } return performance.now() - t; })()`;
  await sleep(ONLY ? 0 : 3000);
  await step('改過單字後，歌單的難度全部重算完', level);
  await step('加入單字本', `(async () => { const m = window.__m; document.querySelector('.tab[data-tab=view]').click();
    return window.__b.sync(() => document.querySelector('#dpAdd').click(), 5, async (i) => { m.openDict({ surface: '試' + i, basic: '試' + i, reading: 'し' }, null, 300, 300); await new Promise(r => setTimeout(r, 50)); }); })()`);
  await p.evaluate(() => { document.querySelector('#dpClose').click(); document.querySelector('.tab[data-tab=view]').click(); });

  // ---- 播放時的負擔：主執行緒每播 1 秒要忙幾毫秒（程式＋算樣式＋排版＋畫）----
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  for (const [name, lay] of [['原版', 'classic'], ['劇院', 'b'], ['深夜卡拉 OK', 'k']]) {
    if (ONLY && !('播放：' + name).includes(ONLY)) continue;
    await p.evaluate((v) => { const s = document.querySelector('#layout'); s.value = v; s.dispatchEvent(new Event('change')); }, lay);
    await p.evaluate(`(${open})('song0000105')`); await sleep(1200);
    await p.evaluate(() => { window.__yt.playVideo(); window.__yt.seekTo(20); }); await sleep(800);
    const a = await metrics(); await sleep(6000); const b = await metrics();
    const sec = b.Timestamp - a.Timestamp, d = (k) => (b[k] - a[k]) / sec * 1000;
    put(`播放：${name}（主執行緒 ms／秒）`, d('TaskDuration'));
    put(`  ${name} 程式`, d('ScriptDuration')); put(`  ${name} 樣式＋排版`, d('RecalcStyleDuration') + d('LayoutDuration'));
    // 不等畫面更新，連續叫 tick：一格要多少時間
    put(`  ${name} 一格 tick（µs）`, await p.evaluate(async () => {
      const m = window.__m, tick = m.tick || (() => { App.emit('tick'); App.emit('paint'); }); window.__yt.hold = true; const t = performance.now(), N = 3000;
      for (let i = 0; i < N; i++) { window.__yt.t = 20 + i / 60; tick(); }
      const r = (performance.now() - t) / N * 1000; window.__yt.hold = false; return r;
    }));
    await p.evaluate(() => window.__yt.pauseVideo()); await sleep(300);
  }
  await p.evaluate(() => { const s = document.querySelector('#layout'); s.value = 'classic'; s.dispatchEvent(new Event('change')); });
  await close({ app, p });
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
  fs.rmSync(home, { recursive: true, force: true });
}
async function close({ app, p }) {
  await p.evaluate('window.__kkBeforeClose && window.__kkBeforeClose("discard")').catch(() => {});
  const pid = app.process();
  await Promise.race([app.evaluate(({ app: a }) => { setTimeout(() => a.exit(0), 10); }).catch(() => {}), sleep(3000)]);
  await Promise.race([new Promise(r => pid.once('exit', r)), sleep(3000)]);
  if (pid.exitCode === null) pid.kill('SIGKILL');
}
main().catch((e) => { console.error(e); process.exit(1); });
