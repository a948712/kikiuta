// 建置瀏覽器擴充功能：src/extension（跟電腦版、手機版共用 src/core、src/ai、src/shared）＋振假名字典，
// 產生 dist/edge、dist/chrome、dist/firefox 三個資料夾，各自可以直接「載入未封裝的擴充功能」。
// 用法：node build.js            （三個都建）
//       node build.js edge       （只建 Edge）
const fs = require('fs');
const path = require('path');
const { ROOT, packageDir, clean, copy, bundle, copyLicenses } = require('../scripts/bundle.js');

const pkg = require('./package.json');
const HERE = [__dirname, path.join(ROOT, 'web'), ROOT], ALL = ['edge', 'chrome', 'firefox'];
const TARGETS = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
const bad = TARGETS.find(t => !ALL.includes(t));
if (bad) { console.error('不認得的瀏覽器：' + bad); process.exit(1); }

const HOSTS = [
  'https://www.youtube.com/*', 'https://music.youtube.com/*',
  'https://lrclib.net/*', 'https://jisho.org/*', 'https://jotoba.de/*', 'https://translate.googleapis.com/*',
  // AI（使用者自己填金鑰才會用到）
  'https://generativelanguage.googleapis.com/*', 'https://api.deepseek.com/*', 'https://api.anthropic.com/*',
];
const PAGES = ['https://www.youtube.com/*', 'https://music.youtube.com/*'];

function manifest(target) {
  const icons = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' };
  const m = {
    manifest_version: 3,
    name: 'Kikiuta 聴き歌',
    short_name: '聴き歌',
    version: pkg.version,
    description: '在 YouTube／YouTube Music 上看同步日文歌詞：振假名、點字查字典、單字本、中文翻譯、JLPT 顏色。',
    icons,
    action: { default_title: 'Kikiuta 聴き歌：完整面板（歌詞串、單字本、設定）', default_icon: icons },
    permissions: ['storage', 'unlimitedStorage', 'scripting', 'declarativeNetRequestWithHostAccess'],
    host_permissions: HOSTS,
    content_scripts: [{ matches: PAGES, js: ['content.js'], run_at: 'document_idle' }],
  };
  if (target === 'firefox') {
    m.background = { scripts: ['background.js'] };
    m.sidebar_action = { default_panel: 'panel.html', default_title: 'Kikiuta 聴き歌', default_icon: icons, open_at_install: false };
    m.browser_specific_settings = { gecko: { id: 'kikiuta@a948712.github.io', strict_min_version: '128.0', data_collection_permissions: { required: ['none'] } } };
  } else {
    m.background = { service_worker: 'background.js' };
    m.side_panel = { default_path: 'panel.html' };
    m.permissions.push('sidePanel');
    m.minimum_chrome_version = '116';
  }
  return m;
}

async function build(target, esbuild, km) {
  const SRC = path.join(ROOT, 'src', 'extension'), OUT = path.join(__dirname, 'dist', target);
  clean(OUT);
  const entry = Object.fromEntries(['background', 'content', 'panel'].map(n => [n, path.join(SRC, n + '.ts')]));
  await bundle(esbuild, entry, OUT, { format: 'iife', target: ['chrome116', 'firefox128'] });
  for (const f of ['panel.html', 'panel.css']) copy(path.join(SRC, f), path.join(OUT, f));
  for (const f of fs.readdirSync(path.join(__dirname, 'icons'))) copy(path.join(__dirname, 'icons', f), path.join(OUT, 'icons', f));
  for (const f of fs.readdirSync(path.join(km, 'dict'))) if (/^[a-z_]+\.dat\.gz$/.test(f)) copy(path.join(km, 'dict', f), path.join(OUT, 'dict', f));
  copyLicenses(km, path.join(OUT, 'licenses'));
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest(target), null, 2));
  console.log(`${target}：${OUT}`);
}

(async () => {
  const km = packageDir('kuromoji', HERE), esbuild = require(packageDir('esbuild', HERE));
  await Promise.all(TARGETS.map(t => build(t, esbuild, km)));
  console.log('完成。Edge：edge://extensions → 開發人員模式 → 載入解壓縮 → 選 dist\\edge');
})().catch((err) => { console.error(err.errors ? '建置失敗' : err); process.exit(1); });
