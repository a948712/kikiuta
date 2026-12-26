// 電腦版的畫面（瀏覽器＋假的主程式）：分成幾份同時跑，各用自己的連接埠和資料夾。
// run.js 固定分四份；more.js 的每一項互不相關，幾份一起從同一份清單拿來做。
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const WORKERS = Number(process.env.SMOKE_WORKERS) || 5, QUEUE = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-queue-'));
const jobs = [...[1, 2, 3, 4].map((n) => ['run.js', `第 ${n} 份`, { SMOKE_PART: String(n) }]), ...Array.from({ length: WORKERS }, (_, i) => ['more.js', `第 ${i + 1} 份`, { SMOKE_QUEUE: QUEUE }])];
const run = ([file, title, env], i) => new Promise((done) => {
  const t0 = Date.now();
  let out = '';
  const p = spawn(process.execPath, [path.join(__dirname, file)], { env: { ...process.env, SMOKE_PORT: String(48100 + i), ...env } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => { process.stdout.write(`${out}— ${file} ${title} ${Math.round((Date.now() - t0) / 1000)} 秒\n`); done(code || 0); });
});
Promise.all(jobs.map(run)).then((codes) => {
  fs.rmSync(QUEUE, { recursive: true, force: true });
  const bad = codes.filter(Boolean).length;
  console.log(bad ? `\n✗ ${bad} 份沒有通過` : '\n✓ 冒煙測試全部通過');
  process.exit(bad ? 1 : 0);
});
