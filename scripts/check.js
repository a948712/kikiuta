// 程式碼檢查：型別（TypeScript，五份設定）＋常見錯誤（Biome），同時跑。用法：npm run check
const { spawn } = require('child_process');
const path = require('path');
const { ROOT } = require('./bundle.js');

const bin = (name) => path.join(ROOT, 'node_modules', '.bin', name + (process.platform === 'win32' ? '.cmd' : ''));
const PROJECTS = ['.', 'src/ui', 'src/ui/tsconfig.workers.json', 'src/desktop', 'src/extension'];
const jobs = [
  ...PROJECTS.map((p) => ['型別 ' + p, bin('tsc'), ['--noEmit', '-p', p]]),
  ['Biome', bin('biome'), ['lint', '--error-on-warnings', '.']],
];

const run = ([name, cmd, args]) => new Promise((done) => {
  let out = '';
  const p = spawn(cmd, args, { cwd: ROOT, shell: process.platform === 'win32' });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('error', (e) => { console.error(`✗ ${name}：${e.message}（先執行 npm install）`); done(false); });
  p.on('close', (code) => {
    if (code) console.error(`✗ ${name}\n${out.trim()}\n`); else console.log(`✓ ${name}`);
    done(!code);
  });
});
Promise.all(jobs.map(run)).then((ok) => { process.exitCode = ok.every(Boolean) ? 0 : 1; });
