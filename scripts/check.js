// 零依賴的靜態檢查：每個 .js 檔做語法檢查（node --check），並抓幾種跨檔案常見錯誤。
// 用法：npm run check
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [
  'main.js', 'setup-electron.js',
  ...fs.readdirSync(path.join(root, 'lib')).filter(f => f.endsWith('.js')).map(f => 'lib/' + f),
  ...fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js') && f !== 'jlpt.js').map(f => 'src/' + f),
].filter(f => fs.existsSync(path.join(root, f)));

let bad = 0;
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); }
  catch (err) { bad++; console.error(`✗ ${f}\n${String(err.stderr || err.message)}`); }
}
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
for (const f of srcFiles) {
  const code = stripCode(fs.readFileSync(path.join(root, f), 'utf8'));
  // 自己檔案裡宣告的同名區域變數不算
  const local = new Set([...code.matchAll(/\b(?:let|var|const)\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
  for (const [name, from] of owner) {
    if (from === f || local.has(name)) continue;
    const re = new RegExp(`(^|[^.\\w$])${name.replace(/\$/g, '\\$')}\\s*(=(?!=)|\\+\\+|--|[+\\-*/|&]=)`, 'm');
    if (re.test(code)) { bad++; console.error(`✗ ${f}：直接改了 ${from} 的「${name}」，請改用 App.xxx 掛鉤`); }
  }
}
// 本機 API 都要帶 X-App 標頭，不然主程式會回 403
for (const f of files.filter(x => x.startsWith('src/'))) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  // 網址寫在變數裡的 fetch(url) 也要檢查：同一個 fetch 呼叫裡要看得到 headers
  for (const m of src.matchAll(/fetch\(\s*(?!['`])[^)]*\)/g)) {
    const call = src.slice(m.index, m.index + 260);
    if (/fetch\(\s*(u|url|path|p)\b/.test(call) && !/X-App|API_HEADERS|headers/.test(call.split('\n').slice(0, 3).join('\n'))) {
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
