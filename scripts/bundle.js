// 建置的共用部分：電腦版（scripts/build.js）、手機網頁版（web/build.js）、擴充功能（extension/build.js）都用這裡。
// 給 Node 直接跑，不能用 TypeScript：Cloudflare 建網頁版的 Node 版本不一定認得。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const UI = path.join(ROOT, 'src', 'ui');
const STYLES = path.join(UI, 'styles');

/** 在 dirs 裡找套件的資料夾（網頁版和擴充功能各自有 node_modules） */
function packageDir(name, dirs = [ROOT]) {
  try { return path.dirname(require.resolve(name + '/package.json', { paths: dirs })); }
  catch { console.error(`找不到 ${name}，請先執行 npm install`); process.exit(1); }
}

function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

/** esbuild 的共同設定。name → 進入點的檔案 */
function bundle(esbuild, entryPoints, outdir, options = {}) {
  return esbuild.build({
    absWorkingDir: ROOT, entryPoints, outdir, bundle: true, charset: 'utf8', legalComments: 'none', logLevel: 'warning',
    target: ['es2022'], ...options,
  });
}

/** 振假名字典（kuromoji）：程式本身只在備用時才載，平常用的是 dict/ 裡的檔案 */
function copyKuromoji(km, to) {
  copy(path.join(km, 'build', 'kuromoji.js'), path.join(to, 'build', 'kuromoji.js'));
  for (const f of fs.readdirSync(path.join(km, 'dict'))) if (/^[a-z_]+\.dat\.gz$/.test(f)) copy(path.join(km, 'dict', f), path.join(to, 'dict', f));
}

/** 授權聲明：kuromoji（Apache-2.0，要附 NOTICE）與 JLPT 單字表（MIT） */
function copyLicenses(km, to) {
  copy(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), path.join(to, 'THIRD_PARTY_NOTICES.md'));
  for (const f of ['LICENSE-2.0.txt', 'NOTICE.md']) if (fs.existsSync(path.join(km, f))) copy(path.join(km, f), path.join(to, 'kuromoji-' + f));
}

/**
 * 畫面（電腦版、手機網頁版共用）。main：進入點；test：留一個 window.__test 給畫面測試用，出貨的版本沒有。web：手機網頁版。
 */
async function buildUi(esbuild, { outdir, main, test = false, web = false, html = (s) => s }) {
  const define = { __TEST__: String(!!test), __WEB__: String(!!web) };
  await Promise.all([
    bundle(esbuild, { main }, outdir, { format: 'esm', splitting: true, chunkNames: 'chunk-[hash]', define }),
    bundle(esbuild, { boot: path.join(UI, 'boot.ts'), 'kuromoji-worker': path.join(UI, 'kuromoji-worker.ts') }, outdir, { format: 'iife' }),
  ]);
  for (const f of fs.readdirSync(STYLES)) copy(path.join(STYLES, f), path.join(outdir, f));
  fs.writeFileSync(path.join(outdir, 'index.html'), html(fs.readFileSync(path.join(UI, 'index.html'), 'utf8')));
}

module.exports = { ROOT, packageDir, clean, copy, bundle, buildUi, copyKuromoji, copyLicenses };
