// 下載並解壓 Electron 主程式。
// Windows 上不用 Electron 自帶的解壓套件（在部分電腦上載入失敗），
// 改用 Windows 內建的 tar.exe，失敗再用 PowerShell 的 Expand-Archive。
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { pathToFileURL } = require('url');

// 建置和測試的程式需要 Node.js 22.18 以上（直接讀 TypeScript）；太舊時給看得懂的說明，不要丟出一大串錯誤
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`[ERROR] Node.js ${process.versions.node} is too old. Please install the latest LTS from https://nodejs.org (22.18 or newer).`);
  console.error(`[錯誤] 你的 Node.js 版本是 ${process.versions.node}，太舊了。請到 https://nodejs.org 下載安裝最新的 LTS 版（需要 22.18 以上），再重新執行。`);
  process.exit(1);
}

const dir = path.join(__dirname, 'node_modules', 'electron');
const dist = path.join(dir, 'dist');
const pkg = require(path.join(dir, 'package.json'));
const platformPath = process.platform === 'win32' ? 'electron.exe'
  : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';

function installed() {
  try {
    return fs.readFileSync(path.join(dist, 'version'), 'utf8').replace(/^v/, '') === pkg.version
      && fs.readFileSync(path.join(dir, 'path.txt'), 'utf8') === platformPath
      && fs.existsSync(path.join(dist, platformPath));
  } catch { return false; }
}

function extract(zip) {
  if (process.platform !== 'win32' && !process.env.FORCE_TEST_EXTRACT) {
    cp.execFileSync('unzip', ['-q', '-o', zip, '-d', dist], { stdio: 'inherit' });
    return;
  }
  const tar = process.env.FORCE_TEST_EXTRACT || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  try {
    // 用 cwd 指定目的地，避免把含中文的路徑當參數傳給 tar
    cp.execFileSync(tar, ['-xf', zip], { cwd: dist, stdio: 'inherit' });
  } catch (e) {
    console.log('tar failed, trying PowerShell Expand-Archive...');
    cp.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Expand-Archive -LiteralPath $env:EZ_ZIP -DestinationPath $env:EZ_DEST -Force'],
      { stdio: 'inherit', env: { ...process.env, EZ_ZIP: zip, EZ_DEST: dist } });
  }
}

// 有些工具（例如會把資料夾開放給沙箱使用的 AI 程式）會把整個專案資料夾標成「低完整性」（Low Mandatory Level）。
// 裡面的 electron.exe 就會用低權限啟動，Chromium 的沙箱初始化失敗，程式一開就當掉（結束代碼 0x80000003），沒有任何訊息。
// 只把程式自己的資料夾改回一般的 Medium；不動專案資料夾的其他權限。
function fixIntegrity(target) {
  if (process.platform !== 'win32' || !fs.existsSync(target)) return;
  const icacls = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
  try {
    cp.execFileSync(icacls, [target, '/setintegritylevel', '(OI)(CI)M', '/Q'], { stdio: 'ignore' });
  } catch (e) {
    console.warn('[warning] Could not reset the integrity level of', target, '-', e.message);
  }
}
// 開發模式（start.bat）也打開 cookie 加密，跟安裝版一樣：兩邊共用同一個資料夾，
// 不一致的話輪流開會讀不到對方存的 YouTube 登入（看起來像被登出）。
async function cookieFuse() {
  try {
    const { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options } = require('@electron/fuses');
    const exe = path.join(dist, platformPath);
    const ENABLE = 49;   // FuseState.ENABLE
    const cur = await getCurrentFuseWire(exe);
    if (cur[FuseV1Options.EnableCookieEncryption] === ENABLE) return;
    await flipFuses(exe, {
      version: FuseVersion.V1,
      resetAdHocDarwinSignature: process.platform === 'darwin',
      [FuseV1Options.EnableCookieEncryption]: true,
    });
    console.log('Cookie encryption enabled (same as the installed app).');
  } catch (e) {
    console.warn('[warning] Could not enable cookie encryption for start.bat:', e.message);
  }
}

(async () => {
  // build.bat 打包完再呼叫一次：安裝檔和 win-unpacked 也會繼承到 Low，不改的話一樣打不開
  if (process.argv.includes('--after-build')) return fixIntegrity(path.join(__dirname, 'release'));
  if (installed()) { fixIntegrity(dist); return cookieFuse(); }
  // @electron/get 是 ES Module：用 import() 載入（require 只有較新的 Node 才能載入 ES Module）
  const { downloadArtifact } = await import(pathToFileURL(require.resolve('@electron/get', { paths: [dir] })).href);
  console.log(`Downloading Electron ${pkg.version} (about 120 MB, first run only)...`);
  const zip = await downloadArtifact({
    version: pkg.version,
    artifactName: 'electron',
    platform: process.platform,
    arch: process.arch,
    checksums: require(path.join(dir, 'checksums.json')),
  });
  console.log('Extracting...');
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  extract(zip);
  const dts = path.join(dist, 'electron.d.ts');
  if (fs.existsSync(dts)) fs.renameSync(dts, path.join(dir, 'electron.d.ts'));
  fs.writeFileSync(path.join(dir, 'path.txt'), platformPath);
  if (!installed()) throw new Error('Electron files are incomplete after extraction.');
  fixIntegrity(dist);
  await cookieFuse();
  console.log('Electron is ready.');
})().catch((e) => { console.error(e); process.exit(1); });
