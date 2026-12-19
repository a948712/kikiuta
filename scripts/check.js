// 零依賴的靜態檢查：每個 .js 檔做語法檢查（node --check），並抓幾種跨檔案常見錯誤。
// 用法：npm run check
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const listJs = (dir) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => dir + '/' + f) : []);
const files = [
  'main.js', 'setup-electron.js',
  ...fs.readdirSync(path.join(root, 'lib')).filter(f => f.endsWith('.js')).map(f => 'lib/' + f),
  ...fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js') && f !== 'jlpt.js').map(f => 'src/' + f),
  // 網頁版與擴充功能：只做語法檢查（下面 X-App、跨檔案寫入等檢查只針對 src/）
  'web/worker.js', 'web/build.js', 'extension/build.js',
  ...listJs('web/static'), ...listJs('extension/src'),
].filter(f => fs.existsSync(path.join(root, f)));

let bad = 0;
// 前端的 ES Module 檔（有 import／export）：複製成 .mjs 再檢查。
// 直接 node --check 要 Node 22.7 以上才會自動看出是模組，Node 20 會誤報「Cannot use import statement」。
const os = require('os');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-check-'));
const isEsm = (src) => /^\s*(import\s[^(]|export\s)/m.test(src);
for (const f of files) {
  const abs = path.join(root, f);
  const src = fs.readFileSync(abs, 'utf8');
  const target = isEsm(src) ? path.join(tmpDir, f.replace(/[\\/]/g, '__').replace(/\.js$/, '.mjs')) : abs;
  if (target !== abs) fs.writeFileSync(target, src);
  try { execFileSync(process.execPath, ['--check', target], { stdio: 'pipe' }); }
  catch (err) { bad++; console.error(`✗ ${f}\n${String(err.stderr || err.message).split(target).join(f)}`); }
}
fs.rmSync(tmpDir, { recursive: true, force: true });
// 前端檔案不准改別的檔案的頂層變數或覆寫它的函式（改用 App.on／App.xxx 掛鉤）
// 做法：收集每個前端檔案頂層宣告的名稱（let／const／var／function），在其他檔案裡找「名稱 = …」「名稱++」這種寫入
const stripCode = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
  .replace(/`(?:[^`\\]|\\.)*`/g, '``').replace(/'(?:[^'\\\n]|\\.)*'/g, "''").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
const srcFiles = files.filter(x => x.startsWith('src/') && !/worker/.test(x));
const owner = new Map();
for (const f of srcFiles) {
  const code = stripCode(fs.readFileSync(path.join(root, f), 'utf8'));
  for (const m of code.matchAll(/^(?:export\s+)?(?:let|var|const)\s+([^=;]+?)\s*(?:=|;)/gm))
    for (const name of m[1].split(',').map(x => x.trim().split(/\s|=/)[0]).filter(x => /^[A-Za-z_$][\w$]*$/.test(x))) owner.set(name, f);
  for (const m of code.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) owner.set(m[1], f);
}
// 從 i 開始往後找，目前這一層 { } 在哪裡結束（宣告的有效範圍）
function blockEnd(code, i) {
  let depth = 0;
  for (let k = i; k < code.length; k++) {
    const ch = code[k];
    if (ch === '{') depth++;
    else if (ch === '}') { if (depth === 0) return k; depth--; }
  }
  return code.length;
}
for (const f of srcFiles) {
  const code = stripCode(fs.readFileSync(path.join(root, f), 'utf8'));
  for (const [name, from] of owner) {
    if (from === f) continue;
    const esc = name.replace(/\$/g, '\\$');
    // 這個檔案自己宣告的同名變數：在它的有效範圍（所在的那一層 { }）裡寫入不算；範圍外的寫入照樣抓
    const scopes = [...code.matchAll(new RegExp(`\\b(?:let|var|const)\\s+${esc}\\b`, 'g'))]
      .map(m => [m.index, blockEnd(code, m.index)]);
    const re = new RegExp(`(^|[^.\\w$])${esc}\\s*(=(?!=)|\\+\\+|--|[+\\-*/|&]=)`, 'gm');
    for (const m of code.matchAll(re)) {
      const at = m.index + m[1].length;
      if (scopes.some(([a, b]) => at >= a && at <= b)) continue;
      const line = code.slice(0, at).split('\n').length;
      bad++; console.error(`✗ ${f}:${line}：直接改了 ${from} 的「${name}」，請改用 App.xxx 掛鉤`);
    }
  }
}
// 本機 API 都要帶 X-App 標頭，不然主程式會回 403
for (const f of files.filter(x => x.startsWith('src/'))) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  // 網址寫在變數裡的 fetch(url) 也要檢查：同一個 fetch 呼叫裡要看得到 headers
  // （不管變數叫什麼名字；只有直接寫 https:// 外部網址的不用）
  for (const m of src.matchAll(/fetch\(\s*(?!['`]https?:)(?!['`])[^)]*\)/g)) {
    const call = src.slice(m.index, m.index + 260);
    if (!/X-App|API_HEADERS|headers/.test(call.split('\n').slice(0, 3).join('\n'))) {
      const line = src.slice(0, m.index).split('\n').length;
      bad++; console.error(`✗ ${f}:${line}：fetch(變數) 沒有帶 X-App 標頭`);
    }
  }
  for (const m of src.matchAll(/fetch\(\s*['`](\/(?:jisho|zh|web|lrclib|yt|ai|data)[^'`?]*)/g)) {
    const call = src.slice(m.index, m.index + 260).split('\n').slice(0, 3).join('\n');
    if (!/X-App|API_HEADERS|headers/.test(call)) { bad++; console.error(`✗ ${f}：${m[1]} 沒有帶 X-App 標頭`); }
  }
}
console.log(bad ? `\n${bad} 個問題` : `✓ ${files.length} 個檔案都通過檢查`);
process.exit(bad ? 1 : 0);
