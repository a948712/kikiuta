// 電腦版：真的把程式打開（Electron 或安裝好的 .exe），確認打包後的檔案都在、資料存得進去、重開還在。
// 用法：node test/smoke/desktop.js [--exe 程式的路徑]（沒寫就用 npm start 的方式開；Linux 沒有螢幕時前面加 xvfb-run -a）
// 不連網路：外部網站全部擋掉。資料放在暫存資料夾；Windows 改不了資料夾的位置，所以只在自動測試的電腦上跑，不碰使用者的資料。
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const ROOT = path.join(__dirname, '..', '..'), at = process.argv.indexOf('--exe'), exe = at > 0 ? path.resolve(process.argv[at + 1]) : '';
if (process.platform === 'win32' && !process.env.CI) { console.error('這個測試會用到真正的學習資料夾，在自己的 Windows 電腦上不要跑'); process.exit(1); }
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-desktop-'));
const userData = path.join(process.platform === 'win32' ? process.env.APPDATA : home, 'jp-lyrics-player');
const must = (v, msg) => { if (!v) throw new Error(msg); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await fn(); if (v) return v; } throw new Error('等不到' + what); };

async function open() {
  const portFile = path.join(userData, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const flags = ['--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
  const cp = spawn(exe || require('electron'), [...flags, ...(exe ? [] : [ROOT])], { env: { ...process.env, XDG_CONFIG_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const s of [cp.stdout, cp.stderr]) s.on('data', (d) => { log += d; });
  const gone = new Promise(r => cp.on('exit', r)); let exited = false; gone.then(() => { exited = true; });
  try {
    const port = await until('程式打開', () => { must(!exited, '程式一開就關了：' + log.slice(-800)); return fs.existsSync(portFile) && +fs.readFileSync(portFile, 'utf8').split('\n')[0]; });
    const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`), ctx = b.contexts()[0];
    const p = await until('視窗', () => ctx.pages().find(x => x.url().startsWith('http://127.0.0.1:')));
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
    await p.waitForSelector('#lyrics', { state: 'attached' });
    return { p, errors, log: () => log, close: async () => { await p.evaluate(() => window.close()).catch(() => {}); must(await Promise.race([gone.then(() => true), sleep(20000)]), '關不掉'); } , kill: () => cp.kill() };
  } catch (e) { cp.kill(); throw e; }
}

let bad = 0;
const step = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { bad++; console.log('✗', name, e.message.split('\n')[0]); } };
(async () => {
  let a = await open();
  const url = new URL(a.p.url()), ID = 'zzzzzzzzzzz';
  await step('視窗打得開，版本號正確', async () => {
    const v = await a.p.evaluate(() => fetch('/version', { headers: { 'X-App': 'lyrics-player' } }).then(r => r.json()));
    must(v.version === require('../../package.json').version, JSON.stringify(v));
  });
  await step('畫面需要的檔案都有打包進去', async () => {
    const miss = await a.p.evaluate(async () => { const out = []; for (const u of ['/', '/style.css', '/dark.css', '/main.js', '/kuromoji-worker.js', '/kuromoji/build/kuromoji.js', '/kuromoji/dict/base.dat.gz']) if (!(await fetch(u)).ok) out.push(u); return out; });
    must(!miss.length, '找不到 ' + miss);
  });
  await step('本機 API 只有自己的視窗能用', async () => {
    for (const p of ['/version', '/data/all', '/ai/config']) must((await fetch(url.origin + p, { headers: { 'X-App': 'lyrics-player' } })).status === 403, p + ' 沒有擋');
  });
  await step('打開一首歌：振假名字典讀得到', async () => {
    await a.p.evaluate(async ({ id }) => {
      const song = { lrc: '[00:01.00]夜空を見上げた\n[00:03.00]君の声が聞こえる', title: 'テスト', offset: 0 };
      await fetch('/data/set', { method: 'POST', headers: { 'X-App': 'lyrics-player', 'Content-Type': 'application/json' }, body: JSON.stringify({ sets: { library: JSON.stringify({ [id]: song }) } }) });
    }, { id: ID });
    await a.p.reload(); await a.p.waitForSelector(`#library option[value="${ID}"]`, { state: 'attached', timeout: 10000 });
    await a.p.selectOption('#library', ID); await a.p.waitForSelector('#lyrics li ruby', { timeout: 30000 });
    must(/よぞら/.test(await a.p.textContent('#lyrics')), await a.p.textContent('#lyrics'));
  });
  await step('Claude 的程式有打包進去（用到才讀）', async () => {
    const r = await a.p.evaluate(async () => {
      const call = (path, body) => fetch(path, { method: 'POST', headers: { 'X-App': 'lyrics-player', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json());
      await call('/ai/config', { provider: 'claude', claudeKey: 'not a key\u0000' });   // 標頭不能有的字：還沒連網路就會失敗
      const out = await call('/ai/dict', { word: { surface: '夢' }, line: '夢' }); await call('/ai/config', { claudeKey: '' });
      return out;
    });
    must(r.error && !/module|claude\.js/i.test(r.error), JSON.stringify(r));
  });
  await step('畫面沒有錯誤', async () => must(!a.errors.length, a.errors.join('；')));
  if (process.env.SHOT) await a.p.screenshot({ path: path.join(process.env.SHOT, 'desktop.png') });
  await step('關閉再打開：歌還在', async () => {
    await a.close(); a = await open();
    await a.p.waitForSelector(`#library option[value="${ID}"]`, { state: 'attached', timeout: 10000 }); await a.close();
  });
  a.kill(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(bad ? `desktop：${bad} 個問題` : 'desktop ok'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('✗', e.message); process.exit(1); });
