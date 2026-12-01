// 下載並解壓 Electron 主程式。
// Windows 上不用 Electron 自帶的解壓套件（在部分電腦上載入失敗），
// 改用 Windows 內建的 tar.exe，失敗再用 PowerShell 的 Expand-Archive。
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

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

(async () => {
  if (installed()) return;
  const { downloadArtifact } = require(require.resolve('@electron/get', { paths: [dir] }));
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
  console.log('Electron is ready.');
})().catch((e) => { console.error(e); process.exit(1); });
