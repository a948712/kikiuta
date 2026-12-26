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
// 只留程式碼：註解、字串、正則的內容拿掉（換行留著，行號才對），樣板字串 `…${這裡}…` 裡的程式碼留著
function stripCode(src) {
  let out = '', i = 0;
  const nl = (s) => s.replace(/[^\n]/g, '');
  const tpl = [];   // 還沒結束的樣板字串：每層記住 ${ 之後開了幾個 {
  const template = () => {   // i 在樣板字串的內容裡：跳到結尾的 ` 或下一個 ${
    for (; i < src.length; i++) {
      if (src[i] === '\\') i++;
      else if (src[i] === '`') { i++; out += '``'; return; }
      else if (src[i] === '$' && src[i + 1] === '{') { i += 2; tpl.push(0); out += '(('; return; }
      else if (src[i] === '\n') out += '\n';
    }
  };
  while (i < src.length) {
    const ch = src[i], two = src.slice(i, i + 2);
    if (two === '//') { while (i < src.length && src[i] !== '\n') i++; }
    else if (two === '/*') { const e = src.indexOf('*/', i + 2), end = e < 0 ? src.length : e + 2; out += ' ' + nl(src.slice(i, end)); i = end; }
    else if (ch === "'" || ch === '"') { const m = /(['"])(?:\\[\s\S]|(?!\1)[^\\\n])*\1?/y; m.lastIndex = i; const t = m.exec(src)[0]; out += "''" + nl(t); i += t.length; }
    else if (ch === '`') { i++; template(); }
    // 「/」前面是值（名稱、數字、右括號）就是除號，不然是正則
    else if (ch === '/' && (/(?:^|[^\w$)\]'`}\s])\s*$/.test(out.slice(-40)) || /(?:^|[^\w$.])(?:return|typeof|case|in|of|else|do|void|delete)\s*$/.test(out.slice(-40)) || /[;{}]\s*$/.test(out.slice(-40)))) {
      const m = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/\w*/y; m.lastIndex = i;
      const t = m.exec(src);
      if (t) { out += "''"; i += t[0].length; } else { out += ch; i++; }
    } else {
      if (tpl.length && ch === '{') tpl[tpl.length - 1]++;
      if (tpl.length && ch === '}' && tpl[tpl.length - 1]-- === 0) { tpl.pop(); out += '))'; i++; template(); continue; }
      out += ch; i++;
    }
  }
  return out;
}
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
// 呼叫了沒有定義的函式（漏了 import／解構、或定義被刪掉）：語法沒錯，要跑到那一行才會出錯。
// 做法：收集檔案裡宣告的所有名稱（不分範圍），再找「名稱(」；兩邊都沒有、也不是內建的就報錯。只看呼叫，不看一般變數。
const BUILTIN = new Set([...Object.getOwnPropertyNames(globalThis), 'require', 'import', 'super',
  // 瀏覽器有、Node 沒有的
  'alert', 'confirm', 'getComputedStyle', 'getSelection', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'addEventListener', 'removeEventListener', 'Audio', 'AudioContext', 'OfflineAudioContext', 'MediaRecorder', 'MediaStream', 'Image', 'FileReader',
  'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'IntersectionObserver', 'MutationObserver', 'ResizeObserver', 'Worker', 'XMLHttpRequest', 'DOMParser', 'importScripts']);
const KEYWORD = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'await', 'function', 'async', 'of', 'in', 'new', 'void', 'delete', 'else', 'do', 'case', 'throw', 'yield', 'instanceof']);
const IDENT = /[A-Za-z_$][\w$]*/g;
// 開頭的括號在 i，回傳對應的結尾括號
function closeOf(code, i) {
  for (let k = i, d = 0; k < code.length; k++) {
    if ('([{'.includes(code[k])) d++;
    else if (')]}'.includes(code[k]) && --d === 0) return k;
  }
  return code.length;
}
function openOf(code, i) {
  for (let k = i, d = 0; k >= 0; k--) {
    if (')]}'.includes(code[k])) d++;
    else if ('([{'.includes(code[k]) && --d === 0) return k;
  }
  return 0;
}
function declared(code) {
  const names = new Set();
  const add = (s) => { for (const m of s.matchAll(IDENT)) names.add(m[0]); };
  for (const m of code.matchAll(/\bimport\s+([^;()]*?)\s+from\b/g)) add(m[1]);
  for (const m of code.matchAll(/\b(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) names.add(m[1]);
  for (const m of code.matchAll(/\)\s*=>/g)) add(code.slice(openOf(code, m.index), m.index));
  for (const m of code.matchAll(/\)\s*\{/g)) {   // 函式、方法、catch 的參數（if／for／while 的條件不算宣告）
    const o = openOf(code, m.index), word = (code.slice(Math.max(0, o - 60), o).match(/([\w$]+)\s*$/) || [])[1];
    if (!['if', 'for', 'while', 'switch', 'with'].includes(word)) add(code.slice(o, m.index));
  }
  // let／const／var：每個逗號隔開的宣告，取「=」左邊的名稱
  for (const m of code.matchAll(/\b(?:let|const|var)\s+/g)) {
    let k = m.index + m[0].length, from = k, left = true;
    for (; k < code.length; k++) {
      const ch = code[k];
      if ('([{'.includes(ch)) { k = closeOf(code, k); continue; }
      if (left && (ch === '=' || /^\s(?:of|in)\s/.test(code.slice(k, k + 4)))) { add(code.slice(from, k)); left = false; }
      else if (ch === ',') { if (left) add(code.slice(from, k)); from = k + 1; left = true; }
      else if (ch === ';' || ')]}'.includes(ch)) break;
    }
    if (left) add(code.slice(from, k));
  }
  return names;
}
for (const f of files) {
  const code = stripCode(fs.readFileSync(path.join(root, f), 'utf8'));
  const names = declared(code);
  for (const m of code.matchAll(/(^|[^\w$.#]|\.\.\.)([A-Za-z_$][\w$]*)\s*\(/gm)) {
    const name = m[2], at = m.index + m[1].length;
    if (names.has(name) || BUILTIN.has(name) || KEYWORD.has(name)) continue;
    const end = closeOf(code, m.index + m[0].length - 1);
    if (/^\s*\{/.test(code.slice(end + 1, end + 20))) continue;   // 物件或類別的方法定義：name(…) { … }
    bad++; console.error(`✗ ${f}:${code.slice(0, at).split('\n').length}：呼叫了沒有定義的「${name}」（漏了 import 或解構？）`);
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
