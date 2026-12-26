// 架構的規則：哪個資料夾可以用哪個、檔案之間不繞圈、本機程式只從一個地方問、畫面上找的元件都存在。
// 型別檢查看不出這些，寫錯了要跑到那一行才會壞。規則的理由寫在 docs/architecture.md。
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const rel = (p) => path.relative(SRC, p).replaceAll('\\', '/');
const files = new Map(fs.readdirSync(SRC, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.ts') && !f.name.endsWith('.d.ts'))
  .map((f) => path.join(f.parentPath, f.name)).map((p) => [rel(p), fs.readFileSync(p, 'utf8')]));
const html = fs.readFileSync(path.join(SRC, 'ui', 'index.html'), 'utf8');

/** 註解拿掉（換行留著，行號才對） */
const code = (t) => t.replace(/\/\*[\s\S]*?\*\/|(?<=^|[\s;{}(),])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ''));
/** 每一處 import（含 import type、動態 import、require）：[從哪個檔案, 寫的路徑] */
const imports = [...files].flatMap(([f, t]) => [...code(t).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*'([^']+)'|\brequire\('([^']+)'\)/g)].map((m) => [f, m[1] || m[2]]));
const target = (f, s) => rel(path.resolve(SRC, path.dirname(f), s));

test('資料夾之間只能往下用：core 不靠任何人，畫面不碰主程式', () => {
  const MAY = {
    core: ['core'],
    shared: ['core', 'shared'],
    ai: ['core', 'ai'],
    desktop: ['core', 'shared', 'ai', 'desktop'],
    worker: ['core', 'shared', 'ai', 'worker'],
    ui: ['core', 'shared', 'ui'],
    web: ['core', 'shared', 'ai', 'ui', 'web'],
    extension: ['core', 'shared', 'ai', 'extension'],
  };
  // 手機版的離線快取要知道哪些網址是小幫手的：兩邊用同一份清單
  const EXTRA = ['web/sw.ts → worker/routes.ts'];
  const bad = [];
  for (const [f, s] of imports) {
    const from = f.split('/')[0];
    if (!s.startsWith('.')) {   // 外面的套件：只有主程式能用
      if (from !== 'desktop') bad.push(`${f} → ${s}`);
      continue;
    }
    const to = target(f, s);
    if (!MAY[from]) bad.push(`${f}：沒寫進規則的資料夾`);
    else if (!MAY[from].includes(to.split('/')[0]) && !EXTRA.includes(`${f} → ${to}`)) bad.push(`${f} → ${to}`);
  }
  assert.deepEqual(bad, []);
});

test('檔案之間沒有繞圈的 import', () => {
  const graph = new Map([...files.keys()].map((f) => [f, []]));
  for (const [f, s] of imports) if (s.startsWith('.') && graph.has(target(f, s))) graph.get(f).push(target(f, s));
  const done = new Set(), path_ = [], cycles = [];
  const walk = (f) => {
    if (path_.includes(f)) return cycles.push([...path_.slice(path_.indexOf(f)), f].join(' → '));
    if (done.has(f)) return;
    path_.push(f); graph.get(f).forEach(walk); path_.pop(); done.add(f);
  };
  for (const f of graph.keys()) walk(f);
  assert.ok([...graph.values()].flat().length > 300, '沒讀到 import');
  assert.deepEqual(cycles, []);
});

test('本機程式只從 base/api.ts 問（才會帶 X-App 標頭，不然主程式回 403）', () => {
  const MAY = new Set(['ui/base/api.ts', 'ui/kuromoji-worker.ts', 'shared/dictfile.ts', 'web/sw.ts', 'web/shim.ts']);
  const bad = [...files].filter(([f]) => /^(core|shared|ui|web)\//.test(f) && !MAY.has(f)).filter(([, t]) => /(?<![\w.])fetch\(|new XMLHttpRequest/.test(code(t))).map(([f]) => f);
  assert.deepEqual(bad, ['ui/base/store.ts']);   // 關視窗前的存檔要等它送完，只有同步的 XHR 做得到（也帶 APP_HEADERS）
});

test('畫面的每個 init…() 都有接上', () => {
  const start = ['ui/start.ts', 'ui/main.ts', 'web/main.ts', 'web/mobile.ts'].map((f) => code(files.get(f) || '')).join('\n');
  const inits = [...files].filter(([f]) => f.startsWith('ui/')).flatMap(([, t]) => [...code(t).matchAll(/^export (?:async )?function (init[A-Z]\w*)/gm)].map((m) => m[1]));
  assert.ok(inits.length > 40, '沒找到 init');
  assert.deepEqual(inits.filter((n) => !new RegExp(`\\b${n}\\(`).test(start)), []);
});

test('index.html：id 不重複；程式找的元件、圖示都存在', () => {
  const all = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]), ids = new Set(all);
  assert.deepEqual(all.filter((x, i) => all.indexOf(x) !== i), []);
  const ui = [...files].filter(([f]) => /^(ui|web)\//.test(f)).map(([f, t]) => [f, code(t)]);
  // 程式自己做出來的元件：x.id = '…'、樣板裡的 id="…"、劇院的 kkBtn('…')
  const made = new Set(ui.flatMap(([, t]) => [...t.matchAll(/\.id = '([\w-]+)'|\bid="([\w-]+)"|\bid: '([\w-]+)'|\bkkBtn\('([\w-]+)'/g)].map((m) => m[1] || m[2] || m[3] || m[4])));
  const missing = [];
  for (const [f, t] of ui) {
    for (const m of t.matchAll(/(?<![\w.])\$\('#([\w-]+)(' \+)?|getElementById\('([\w-]+)'\)|panelOpen\('([\w-]+)'\)/g)) {
      const id = m[1] || m[3] || m[4];
      if (m[2] ? !all.some((x) => x.startsWith(id)) : !ids.has(id) && !made.has(id)) missing.push(`${f}：#${id}`);   // '#vI' + g：只看開頭
    }
    for (const m of t.matchAll(/\bsetIcon\([^,()]*(?:\([^()]*\)[^,()]*)*, '([\w-]+)'|icoHtml\('([\w-]+)'/g)) if (!ids.has('i-' + (m[1] || m[2]))) missing.push(`${f}：圖示 ${m[1] || m[2]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
  // 圖示：畫了沒人用的也找出來
  const text = html + ui.map(([, t]) => t).join('\n');
  assert.deepEqual([...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map((m) => m[1]).filter((n) => !text.includes(`#i-${n}"`) && !text.includes(`'${n}'`)), []);
});
