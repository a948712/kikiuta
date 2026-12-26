// 全部的冒煙測試分成幾份同時跑（各用自己的連接埠和資料夾）：npm run smoke
const { spawn } = require('child_process'), path = require('path');
const SHARDS = Number(process.env.SMOKE_SHARDS) || 5;
const jobs = [...[1, 2, 3, 4].map((n) => ['run.js', { SMOKE_PART: String(n) }]), ...Array.from({ length: SHARDS }, (_, i) => ['more.js', { SMOKE_SHARD: `${i}/${SHARDS}` }])];
const run = ([file, env], i) => new Promise((done) => {
  const t0 = Date.now();
  let out = '';
  const p = spawn(process.execPath, [path.join(__dirname, file)], { env: { ...process.env, SMOKE_PORT: String(48100 + i), ...env } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => { process.stdout.write(`${out}— ${file} ${env.SMOKE_SHARD || env.SMOKE_PART} ${Math.round((Date.now() - t0) / 1000)} 秒\n`); done(code || 0); });
});
Promise.all(jobs.map(run)).then((codes) => {
  const bad = codes.filter(Boolean).length;
  console.log(bad ? `\n✗ ${bad} 份沒有通過` : '\n✓ 冒煙測試全部通過');
  process.exit(bad ? 1 : 0);
});
