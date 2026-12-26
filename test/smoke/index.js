// 冒煙測試：建好測試用的版本，再把每一種真的打開來操作一遍。
//   npm run smoke               全部
//   npm run smoke -- ui mobile  只跑這幾種（ui 電腦版畫面、mobile 手機網頁版、extension 擴充功能、desktop 真的 Electron）
const { spawn } = require('child_process'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), WIN = process.platform === 'win32';
const SUITES = {
  extension: { build: ['extension/build.js', 'chrome'], run: 'extension.js' },
  mobile: { build: ['web/build.js', '--test'], run: 'mobile.js', parts: ['iPhone 13', 'Pixel 7'] },
  desktop: { build: ['scripts/build.js'], run: 'desktop.js', screen: true },
  ui: { build: ['scripts/build.js', '--test'], run: 'all.js', alone: true },   // 自己就會開很多個瀏覽器，不跟別的一起跑
};
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SUITES);
const unknown = names.filter((n) => !SUITES[n]);
if (unknown.length) { console.error(`沒有這種測試：${unknown.join('、')}（有 ${Object.keys(SUITES).join('、')}）`); process.exit(1); }

/** 跑一個程式，跑完再一次印出來（同時跑好幾個時才不會混在一起） */
const node = (title, args, { screen = false, env = {} } = {}) => new Promise((done) => {
  const t0 = Date.now(), xvfb = screen && process.platform === 'linux' && !process.env.DISPLAY, opt = { cwd: ROOT, env: { ...process.env, ...env } };
  let out = '';
  const p = xvfb ? spawn('xvfb-run', ['-a', process.execPath, ...args], opt) : spawn(process.execPath, args, opt);
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('error', (e) => { console.error(`✗ ${title}：${e.message}`); done(false); });
  p.on('close', (code) => { console.log(`\n${code ? '✗' : '✓'} ${title}（${Math.round((Date.now() - t0) / 1000)} 秒）\n${out.trim()}`); done(!code); });
});

(async () => {
  const run = names.filter((n) => {
    if (n !== 'desktop' || !WIN || process.env.CI) return true;
    console.log('略過 desktop：它會用到真正的學習資料夾，只在自動測試的 Windows 上跑'); return false;
  });
  const built = await Promise.all(run.map((n) => node('建置 ' + n, SUITES[n].build)));
  if (built.includes(false)) process.exit(1);
  const go = (n) => { const { run: file, parts = [''], screen } = SUITES[n]; return parts.map((part, i) => node(`${n} ${part}`.trim(), [path.join('test', 'smoke', file), ...(part ? [part] : [])], { screen, env: { SMOKE_PORT: String(48000 + i) } })); };
  const ok = await Promise.all(run.filter((n) => !SUITES[n].alone).flatMap(go));
  for (const n of run.filter((x) => SUITES[x].alone)) ok.push(...await Promise.all(go(n)));
  console.log(ok.includes(false) ? '\n✗ 有沒通過的' : '\n✓ 冒煙測試全部通過');
  process.exit(ok.includes(false) ? 1 : 0);
})();
