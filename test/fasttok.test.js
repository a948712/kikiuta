// 快速斷詞（src/core/fasttok.ts）斷出來的結果要跟 kuromoji 一字不差：讀原本的字典檔、讀整理好的一個檔案（pack）都要
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const FastTok = require('../src/core/fasttok.ts');
const { createDictPack } = require('../src/desktop/dictpack.ts');

// GitHub 上只裝 web/ 的套件，所以也從那裡找
const root = path.join(__dirname, '..');
const pkg = path.dirname(require.resolve('kuromoji/package.json', { paths: [root, path.join(root, 'web')] }));
const DICT = path.join(pkg, 'dict/');
const files = new Map();
const raw = async (f) => {
  if (!files.has(f)) { const b = zlib.gunzipSync(fs.readFileSync(`${DICT}${f}`)); files.set(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }
  return files.get(f);
};
const kuro = new Promise((res, rej) => require(pkg).builder({ dicPath: DICT }).build((e, t) => (e ? rej(e) : res(t))));
let packed = null;
const pack = () => (packed = packed || FastTok.pack(raw));
const whole = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

const KEYS = ['surface_form', 'reading', 'pronunciation', 'basic_form', 'pos', 'pos_detail_1', 'conjugated_form', 'word_position'];
const slim = (tk, s) => { try { return tk.tokenize(s).map(t => KEYS.map(k => t[k])); } catch { return 'error'; } };

// 真的句子（這個專案的說明、測試裡的日文，和 200 個影片標題）＋亂排的字
function samples() {
  const out = [];
  for (const f of ['README.md', 'src/core/furigana.ts', 'src/core/romaji.ts', 'test/furigana.test.js', 'test/learn.test.js', 'test/lyricclean.test.js']) out.push(...fs.readFileSync(path.join(root, f), 'utf8').split('\n'));
  const fx = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'corpus', 'fixture.json.gz'))));
  for (const t of fx.titles) out.push(t.title, t.t, t.a);
  for (const r of Object.values(fx.rec)) out.push(r[0], r[1]);
  const pool = 'あいうえおかがきくけこさしすせそたってとなにのはひふへほまみむめもゃやゆよらりるれろわをんーアイウカキクケコサシスタチッテトナニマミムメモラリルレロンABCabc012９０！？、。「」　 …〜♪夢君愛空海人一二三日本語今明日昨時間心花風雨雪月星光声歌恋涙笑手目耳口走歩見聞言思知行来帰生死世界々〆ヶé한글\u0001\u0000Ω→㍿①';
  let s = 7;
  const r = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
  for (let i = 0; i < 6000; i++) out.push(Array.from({ length: 1 + r(14) }, () => pool[r(pool.length)]).join(''));
  // 代理字元（表情符號等）不會送進來：Furigana.tokenize 已經先切開
  return [...new Set(out.flatMap(x => String(x || '').split(/[\ud800-\udfff]+/)))].filter(x => x && x.length < 3000);
}

test('斷詞結果跟 kuromoji 完全一樣（原本的字典檔、整理好的檔案）', async () => {
  const [k, a, b] = [await kuro, await FastTok.load(raw), FastTok.fromPack(whole(await pack()))];
  const list = samples();
  assert.ok(list.length > 8000);
  for (const s of list) {
    const want = slim(k, s);
    assert.deepEqual(slim(a, s), want, '原本的字典檔：' + JSON.stringify(s));
    assert.deepEqual(slim(b, s), want, '整理好的檔案：' + JSON.stringify(s));
  }
});

test('整理好的字典檔：第一次沒有 → 做一個 → 之後讀得到；壞掉、寫到一半、舊版本的不會用，會重做', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-pack-'));
  const make = (version = '0.1.2') => createDictPack({ getUserDataDir: () => dir, kuromojiDir: pkg, version });
  const d = make(), f = () => path.join(dir, 'dict', fs.readdirSync(path.join(dir, 'dict')).find(n => n.endsWith('.bin')));
  assert.equal(await d.read(), null);
  assert.equal(await d.make(), true);
  const good = await d.read();
  assert.ok(Buffer.from(await pack()).equals(good), '內容跟直接整理的一樣');
  assert.equal(await d.make(), false, '已經有了就不用再做');
  assert.ok(FastTok.fromPack(whole(good)).tokenize('夜に駆ける').length >= 3);
  // 寫到一半、開頭壞掉
  fs.truncateSync(f(), good.length - 100);
  assert.equal(await d.read(), null);
  const bad = Buffer.from(good); bad[0] ^= 1; fs.writeFileSync(f(), bad);
  assert.equal(await d.read(), null);
  assert.equal(await d.make(), true);
  assert.ok(await d.read());
  // 中間壞掉（頭尾是好的）：在背景對檢查碼時發現，重做
  const mid = Buffer.from(good); mid[20000000] ^= 1; fs.writeFileSync(f(), mid);
  assert.equal(await d.make(), true);
  assert.ok(good.equals(await d.read()));
  assert.equal(await d.make(), false);
  // kuromoji 換版本：舊的不用，做好新的之後刪掉；上次寫到一半當掉留下的暫存檔也刪掉
  const d2 = make('9.9.9');
  fs.writeFileSync(path.join(dir, 'dict', `kuromoji-9.9.9-${FastTok.FORMAT}.bin.123.tmp`), 'x');
  assert.equal(await d2.read(), null);
  await d2.make();
  assert.equal(fs.readdirSync(path.join(dir, 'dict')).filter(n => n.endsWith('.bin')).length, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'dict')).length, 2, '只剩字典和檢查碼');
  assert.ok(await d2.read());
  fs.rmSync(dir, { recursive: true, force: true });
});
