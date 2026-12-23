// 建置網頁版：把桌面版的畫面（../src）＋網頁版專用檔（static/）＋振假名字典，組成 public/ 資料夾。
// 桌面版的檔案不用改，兩邊永遠用同一份畫面程式。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1. 桌面版畫面
for (const f of fs.readdirSync(path.join(ROOT, 'src'))) fs.copyFileSync(path.join(ROOT, 'src', f), path.join(OUT, f));
// 振假名字典（kuromoji）的位置；版本號也用在手機的字典快取名稱
let km;
try { km = path.dirname(require.resolve('kuromoji/package.json', { paths: [__dirname, ROOT] })); }
catch { console.error('找不到 kuromoji，請先在 web 資料夾執行 npm install'); process.exit(1); }
const KM_VERSION = require(path.join(km, 'package.json')).version;
// 2. 網頁版專用檔
const VERSION = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
for (const f of fs.readdirSync(path.join(__dirname, 'static'))) {
  const from = path.join(__dirname, 'static', f);
  if (f === 'sw.js') fs.writeFileSync(path.join(OUT, f), fs.readFileSync(from, 'utf8').replace('__BUILD__', VERSION).replace('__DICT__', KM_VERSION));
  else if (f === 'web.js') {   // 設定頁最下面的版本號：桌面版的版本＋建置時間（看得出網頁版更新了沒）
    const v = `${require(path.join(ROOT, 'package.json')).version}（網頁版 ${VERSION}）`;
    fs.writeFileSync(path.join(OUT, f), fs.readFileSync(from, 'utf8').replace('__APP_VERSION__', v));
  } else fs.copyFileSync(from, path.join(OUT, f));
}
// 3. YouTube 搜尋結果解析（桌面版在 main.js 用；網頁版改在手機上跑）。
//    YouTube 播放器自己會用到全域的 YT，所以這裡叫 YTParse。
const yt = fs.readFileSync(path.join(ROOT, 'lib', 'ytparse.js'), 'utf8');
fs.writeFileSync(path.join(OUT, 'ytparse.js'), `(() => { const module = { exports: {} };\n${yt}\nwindow.YTParse = module.exports; })();\n`);
// 4. 振假名字典（kuromoji）
fs.mkdirSync(path.join(OUT, 'kuromoji', 'build'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'kuromoji', 'dict'), { recursive: true });
fs.copyFileSync(path.join(km, 'build', 'kuromoji.js'), path.join(OUT, 'kuromoji', 'build', 'kuromoji.js'));
for (const f of fs.readdirSync(path.join(km, 'dict'))) {
  if (/^[a-z_]+\.dat\.gz$/.test(f)) fs.copyFileSync(path.join(km, 'dict', f), path.join(OUT, 'kuromoji', 'dict', f));
}
// 5. index.html：手機版面、加入主畫面、轉接層
let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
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
const need = (cond, what) => { if (!cond) { console.error('檔案格式變了（index.html 或 worker.js），找不到：' + what); process.exit(1); } };
need(html.includes('<link rel="stylesheet" href="style.css">'), 'style.css');
html = html.replace('<link rel="stylesheet" href="style.css">', `${head}\n<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="mobile.css">`);
need(html.includes('<script src="lrc.js"></script>'), 'lrc.js');
html = html.replace('<script src="lrc.js"></script>', '<script src="ytparse.js"></script>\n<script src="web.js"></script>\n<script src="lrc.js"></script>');
// 桌面版的 app／study／extra／learn 是 ES Modules；mobile.js 也是（從 app.js import），放在 extra.js 後面
const EXTRA = /<script type="module" src="extra\.js"><\/script>/;
need(EXTRA.test(html), 'extra.js');
html = html.replace(EXTRA, (m) => `${m}\n<script type="module" src="mobile.js"></script>`);
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// 6. 授權聲明：kuromoji（Apache-2.0，要附 NOTICE）與 JLPT 單字表（MIT）
const LIC = path.join(OUT, 'licenses');
fs.mkdirSync(LIC, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), path.join(LIC, 'THIRD_PARTY_NOTICES.md'));
for (const f of ['LICENSE-2.0.txt', 'NOTICE.md']) {
  if (fs.existsSync(path.join(km, f))) fs.copyFileSync(path.join(km, f), path.join(LIC, 'kuromoji-' + f));
}
// 7. 安全標頭：畫面檔案由 Cloudflare 直接提供、不經過 worker.js，所以要用 _headers 檔另外加上
//    （和 worker.js 的 withSecurity 同一份 CSP，從 worker.js 讀出來，避免兩邊不一致）
const worker = fs.readFileSync(path.join(__dirname, 'worker.js'), 'utf8');
const cspMatch = worker.match(/const CSP = (\[[\s\S]*?\])\.join\('; '\);/);
need(cspMatch, 'worker.js 的 CSP');
const csp = Function('return ' + cspMatch[1])().join('; ');
fs.writeFileSync(path.join(OUT, '_headers'), [
  '/*',
  '  Content-Security-Policy: ' + csp,
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '',
].join('\n'));

console.log('網頁版建置完成：' + OUT + '（版本 ' + VERSION + '）');
