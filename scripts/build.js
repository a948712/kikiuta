// 建置電腦版：src/ → out/desktop/（Electron 從 out/desktop/main.js 開始）。npm start、npm run dist 都會先跑這個。
// --test：給畫面測試用的版本（只有畫面，留 window.__test），建到 out/test/；--bench：整個程式＋window.__test，建到 out/bench/，量速度用
const path = require('path');
const esbuild = require('esbuild');
const { ROOT, packageDir, clean, copy, bundle, buildUi, copyKuromoji, copyLicenses } = require('./bundle.js');

async function build() {
  const test = process.argv.includes('--test'), bench = process.argv.includes('--bench');
  const out = path.join(ROOT, 'out', test ? 'test' : bench ? 'bench' : 'desktop'), km = packageDir('kuromoji');
  clean(out);
  const ui = buildUi(esbuild, { outdir: path.join(out, 'app'), main: path.join(ROOT, 'src', 'ui', 'main.ts'), test: test || bench });
  if (test) return ui;
  // Claude 的官方套件很大（1.5 MB），另外放一個檔案，第一次用 Claude 時才讀，不拖慢啟動
  const SDK = '@anthropic-ai/sdk', node = { platform: 'node', format: 'cjs', target: ['node24'], supported: { 'dynamic-import': false } };
  await Promise.all([
    ui,
    bundle(esbuild, { main: path.join(ROOT, 'src', 'desktop', 'main.ts') }, out, {
      ...node, external: ['electron', './claude.js'], alias: { [SDK]: './claude.js' },
      define: { __KM_VERSION__: JSON.stringify(require(path.join(km, 'package.json')).version) },
    }),
    bundle(esbuild, { claude: SDK }, out, node),
  ]);
  copyKuromoji(km, path.join(out, 'kuromoji'));
  copyLicenses(km, path.join(out, 'licenses'));
  copy(path.join(packageDir(SDK), 'LICENSE'), path.join(out, 'licenses', 'anthropic-sdk-LICENSE'));
  copy(path.join(ROOT, 'build', 'icon.png'), path.join(out, 'icon.png'));
}
build().catch((err) => { console.error(err.errors ? '建置失敗' : err); process.exit(1); });
