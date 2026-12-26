// 建置瀏覽器擴充功能：把桌面版共用的程式（../src、../lib/ytparse.js）、振假名字典與 extension/src 組成
// dist/edge、dist/chrome、dist/firefox 三個資料夾，各自可以直接「載入未封裝的擴充功能」。
// 用法：node build.js            （三個都建）
//       node build.js edge       （只建 Edge）
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pkg = require('./package.json');
const TARGETS = process.argv.slice(2).length ? process.argv.slice(2) : ['edge', 'chrome', 'firefox'];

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
    content_scripts: [{ matches: PAGES, js: ['dictview.js', 'engine.js', 'content.js'], run_at: 'document_idle' }],
  };
  if (target === 'firefox') {
    m.background = { scripts: ['lib/lrc.js', 'lib/lyricclean.js', 'lib/zhtw.js', 'lib/furigana.js', 'lib/romaji.js', 'lib/jlpt.js', 'lib/kuromoji/build/kuromoji.js',
      'lib/lrclib.js', 'lib/ytparse.js', 'lib/ai.js', 'api.js', 'engine.js', 'background.js'] };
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

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    if (f.isDirectory()) copyDir(path.join(from, f.name), path.join(to, f.name));
    else fs.copyFileSync(path.join(from, f.name), path.join(to, f.name));
  }
}

let km;
try { km = path.dirname(require.resolve('kuromoji/package.json', { paths: [__dirname, path.join(ROOT, 'web'), ROOT] })); }
catch { console.error('找不到 kuromoji，請先在 extension 資料夾執行 npm install'); process.exit(1); }

for (const target of TARGETS) {
  if (!['edge', 'chrome', 'firefox'].includes(target)) { console.error('不認得的瀏覽器：' + target); process.exit(1); }
  const OUT = path.join(__dirname, 'dist', target);
  fs.rmSync(OUT, { recursive: true, force: true });
  copyDir(path.join(__dirname, 'src'), OUT);
  copyDir(path.join(__dirname, 'icons'), path.join(OUT, 'icons'));
  // 桌面版共用的程式（不修改，直接複製）
  const LIB = path.join(OUT, 'lib');
  fs.mkdirSync(LIB, { recursive: true });
  for (const f of ['lrc.js', 'lrclib.js', 'lyricclean.js', 'zhtw.js', 'furigana.js', 'romaji.js']) fs.copyFileSync(path.join(ROOT, 'src', f), path.join(LIB, f));
  // JLPT 單字表寫的是 window.JLPT；背景程式（service worker）沒有 window，改成 self（網頁裡 self 就是 window）
  const jl = fs.readFileSync(path.join(ROOT, 'src', 'jlpt.js'), 'utf8');
  if (!jl.includes('window.JLPT =')) { console.error('src/jlpt.js 的格式變了，找不到 window.JLPT'); process.exit(1); }
  fs.writeFileSync(path.join(LIB, 'jlpt.js'), jl.replace('window.JLPT =', 'self.JLPT ='));
  // YouTube 資料解析（桌面版在 main.js 用 require）：包成全域 YTParse
  const yt = fs.readFileSync(path.join(ROOT, 'lib', 'ytparse.js'), 'utf8');
  fs.writeFileSync(path.join(LIB, 'ytparse.js'), `(() => { const module = { exports: {} };\n${yt}\nself.YTParse = module.exports; })();\n`);
  // AI（Gemini／DeepSeek／Claude）：直接沿用網頁版 worker.js 的 AI 段落（從「// ============ AI」到檔案結尾），包成全域 KikiutaAI
  const worker = fs.readFileSync(path.join(ROOT, 'web', 'worker.js'), 'utf8');
  const at = worker.indexOf('// ============ AI');
  if (at < 0 || !worker.includes('async function aiRoute(')) { console.error('web/worker.js 的格式變了，找不到 AI 段落'); process.exit(1); }
  fs.writeFileSync(path.join(LIB, 'ai.js'), `// 由 build.js 從 web/worker.js 複製，不要直接修改\n(() => {\n${worker.slice(at)}\nself.KikiutaAI = { aiRoute };\n})();\n`);
  // 振假名字典
  fs.mkdirSync(path.join(LIB, 'kuromoji', 'build'), { recursive: true });
  fs.mkdirSync(path.join(LIB, 'kuromoji', 'dict'), { recursive: true });
  fs.copyFileSync(path.join(km, 'build', 'kuromoji.js'), path.join(LIB, 'kuromoji', 'build', 'kuromoji.js'));
  for (const f of fs.readdirSync(path.join(km, 'dict'))) {
    if (/^[a-z_]+\.dat\.gz$/.test(f)) fs.copyFileSync(path.join(km, 'dict', f), path.join(LIB, 'kuromoji', 'dict', f));
  }
  // 授權聲明：kuromoji（Apache-2.0，要附 NOTICE）與 JLPT 單字表（MIT）
  const LIC = path.join(OUT, 'licenses');
  fs.mkdirSync(LIC, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), path.join(LIC, 'THIRD_PARTY_NOTICES.md'));
  for (const f of ['LICENSE-2.0.txt', 'NOTICE.md']) {
    if (fs.existsSync(path.join(km, f))) fs.copyFileSync(path.join(km, f), path.join(LIC, 'kuromoji-' + f));
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest(target), null, 2));
  console.log(`${target}：${OUT}`);
}
console.log('完成。Edge：edge://extensions → 開發人員模式 → 載入解壓縮 → 選 dist\\edge');
