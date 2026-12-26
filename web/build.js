// 建置手機網頁版：把電腦版的畫面（src/ui）＋手機專用的程式（src/web）＋振假名字典，組成 public/ 資料夾。
// 兩邊永遠用同一份畫面程式。--test：給 test/smoke/mobile.js 用的版本，建到 out/web-test/（不會混進要部署的 public/）
const fs = require('fs');
const path = require('path');
const { ROOT, packageDir, clean, copy, bundle, buildUi, copyKuromoji, copyLicenses } = require('../scripts/bundle.js');

const TEST = process.argv.includes('--test'), OUT = TEST ? path.join(ROOT, 'out', 'web-test') : path.join(__dirname, 'public'), HERE = [__dirname, ROOT];
const esbuild = require(require.resolve('esbuild', { paths: HERE }));
const km = packageDir('kuromoji', HERE);
const need = (cond, what) => { if (!cond) { console.error('檔案格式變了（index.html），找不到：' + what); process.exit(1); } };

const head = [
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<meta name="theme-color" content="#171a21">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="聴き歌">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="icon" href="icon-192.png">',
  '<link rel="apple-touch-icon" href="apple-touch-icon.png">',
].join('\n');

// index.html：手機版面、加入主畫面；轉接層（web.js）要比其他程式早，才接得到它們的 fetch
function mobileHtml(html) {
  const css = '<link rel="stylesheet" href="style.css">', main = '<script type="module" src="main.js"></script>';
  need(html.includes(css), css); need(html.includes(main), main);
  return html.replace(css, `${head}\n${css}\n<link rel="stylesheet" href="mobile.css">`).replace(main, `<script src="web.js"></script>\n${main}`);
}

async function build() {
  clean(OUT);
  const src = path.join(ROOT, 'src', 'web'), version = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const app = `${require(path.join(ROOT, 'package.json')).version}（網頁版 ${version}）`;   // 設定頁最下面：看得出網頁版更新了沒
  const define = { __APP_VERSION__: JSON.stringify(app), __BUILD__: JSON.stringify(version), __DICT__: JSON.stringify(require(path.join(km, 'package.json')).version) };
  await Promise.all([
    buildUi(esbuild, { outdir: OUT, main: path.join(src, 'main.ts'), test: TEST, web: true, html: mobileHtml }),
    bundle(esbuild, { web: path.join(src, 'shim.ts') }, OUT, { format: 'iife', define }),
  ]);
  copy(path.join(src, 'mobile.css'), path.join(OUT, 'mobile.css'));
  for (const f of fs.readdirSync(path.join(__dirname, 'static'))) copy(path.join(__dirname, 'static', f), path.join(OUT, f));
  // 離線快取：這時候 OUT 裡的就是畫面用到的全部檔案（字典很大，另外存）
  const files = fs.readdirSync(OUT).filter(f => f !== 'index.html');
  await bundle(esbuild, { sw: path.join(src, 'sw.ts') }, OUT, { format: 'iife', define: { ...define, __FILES__: JSON.stringify(files) } });
  copyKuromoji(km, path.join(OUT, 'kuromoji'));
  copyLicenses(km, path.join(OUT, 'licenses'));
  await writeHeaders();
  console.log(`網頁版建置完成：${OUT}（版本 ${version}）`);
}

// 安全標頭：畫面檔案由 Cloudflare 直接提供、不經過 src/worker，所以要用 _headers 檔另外加上（同一份 src/worker/security.ts）
async function writeHeaders() {
  const r = await esbuild.build({ entryPoints: [path.join(ROOT, 'src', 'worker', 'security.ts')], bundle: true, write: false, format: 'cjs' });
  const mod = { exports: {} };
  new Function('module', r.outputFiles[0].text)(mod);
  fs.writeFileSync(path.join(OUT, '_headers'), ['/*', ...Object.entries(mod.exports.SECURITY).map(([k, v]) => `  ${k}: ${v}`), ''].join('\n'));
}

build().catch((err) => { console.error(err.errors ? '建置失敗' : err); process.exit(1); });
