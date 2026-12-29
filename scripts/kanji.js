// 重新產生漢字資料 src/core/kanji.ts：node scripts/kanji.js kanji.json
// kanji.json 從 https://github.com/davidluzgouveia/kanji-data 下載（MIT）。漢字的讀音、意思來自 KANJIDIC（見 THIRD_PARTY_NOTICES.md）。
// WaniKani 的欄位（wk_*）不使用。只留 JIS 第一、第二水準的字（約 6,400 個），歌詞用得到的幾乎都在裡面
const fs = require('node:fs'), path = require('node:path');

const jis = new Set(), dec = new TextDecoder('euc-jp');
for (let a = 0xb0; a <= 0xf4; a++) for (let b = 0xa1; b <= 0xfe; b++) jis.add(dec.decode(new Uint8Array([a, b])));
const src = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const pick = (list, n) => [...new Set((list || []).map((x) => x.replace(/-/g, '')))].slice(0, n).join(' ');
const rows = Object.entries(src).filter(([k, v]) => jis.has(k) && (v.meanings.length || v.readings_on.length || v.readings_kun.length))
  .map(([k, v]) => [k, v.jlpt_new || '', pick(v.readings_on, 3), pick(v.readings_kun, 5), v.meanings.slice(0, 3).join(', ').replace(/[|`\\$]/g, '')].join('|'));
fs.writeFileSync(path.join(__dirname, '..', 'src', 'core', 'kanji.ts'), `// 由 scripts/kanji.js 產生，不要直接改。資料來源：KANJIDIC（EDRDG，CC BY-SA 4.0），經 davidluzgouveia/kanji-data 整理
// 一行一個字：漢字|JLPT 等級（5＝N5，參考用，官方沒有公布）|音讀|訓讀（. 後面是送假名）|英文意思
export const KANJI = \`\n${rows.join('\n')}\n\`;\n`);
console.log(rows.length, '個字');
