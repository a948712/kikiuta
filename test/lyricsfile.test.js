const test = require('node:test');
const assert = require('node:assert');
const LF = require('../src/core/lyricsfile.ts');
const LRC = require('../src/core/lrc.ts');

// LRCGET 2.0（serde_yaml）輸出的樣子：清單和 key 同一層、單引號字串、|- 多行
const SERDE = `version: '1.0'
metadata:
  title: 'Song: A'
  artist: Artist
  duration_ms: 200000
  offset_ms: 500
  instrumental: false
lines:
- text: こんにちは 世界
  start_ms: 1500
  end_ms: 3500
  words:
  - text: 'こんにちは '
    start_ms: 1500
    end_ms: 2500
  - text: 世界
    start_ms: 2500
    end_ms: 3500
- text: second
  start_ms: 3500
plain: |-
  こんにちは 世界
  second
`;

test('Lyricsfile：讀 LRCGET 格式（逐字時間、offset_ms、相對時間）', () => {
  const r = LF.parse(SERDE);
  assert.equal(r.meta.title, 'Song: A');
  assert.equal(r.wordLines, 1);
  assert.deepStrictEqual(r.lines, [
    { time: 1, text: 'こんにちは 世界', words: [{ text: 'こんにちは ', t: 0, e: 1 }, { text: '世界', t: 1, e: 2 }] },
    { time: 3, text: 'second' },
  ]);
});

test('Lyricsfile：其他 YAML 寫法（縮排清單、一行寫完的 {…}、> 折行、雙引號跳脫、JSON）', () => {
  const a = LF.yamlParse('lines:\n  - text: "a\\"b\\u3042"\n    words: [{text: x, start_ms: 1}, {text: "y", start_ms: 2}]\n  - text: >-\n      long\n      line\n    start_ms: 5 # comment\n');
  assert.deepStrictEqual(a, { lines: [{ text: 'a"bあ', words: [{ text: 'x', start_ms: 1 }, { text: 'y', start_ms: 2 }] }, { text: 'long line', start_ms: 5 }] });
  assert.deepStrictEqual(LF.yamlParse('{"version":"1.0","lines":[]}'), { version: '1.0', lines: [] });
});

test('Lyricsfile：只有 plain 的檔案變成沒時間的歌詞；looksLike 不會把 LRC 當成 Lyricsfile', () => {
  const r = LF.parse("version: '1.0'\nmetadata:\n  title: x\n  artist: y\n  instrumental: false\nlines: null\nplain: |\n  一行目\n  二行目\n");
  assert.deepStrictEqual(r.lines, [{ time: null, text: '一行目' }, { time: null, text: '二行目' }]);
  assert.ok(LF.looksLike(SERDE));
  assert.ok(!LF.looksLike('[00:01.00]version: 1\nlines: x'));
  assert.ok(!LF.looksLike('普通の歌詞\nversion: 2'));
});

test('Lyricsfile：匯出再讀回來一樣；歌詞時間微調算進時間；可以被標準 YAML 讀', () => {
  const lines = LF.parse(SERDE).lines;
  const out = LF.stringify(lines, { title: 'T "q"', artist: 'A', durationSec: 10, offsetSec: 0.25, language: 'ja' });
  assert.match(out, /^version: "1.0"\nmetadata:\n  title: "T \\"q\\""/);
  assert.match(out, /start_ms: 1250\n  end_ms: 3250\n  words:\n  - text: "こんにちは "\n    start_ms: 1250\n    end_ms: 2250/);
  assert.match(out, /- text: "second"\n  start_ms: 3250\n  end_ms: 10000/);
  const back = LF.parse(out);
  assert.deepStrictEqual(back.lines.map(l => [l.time, l.text, l.words]), [
    [1.25, 'こんにちは 世界', [{ text: 'こんにちは ', t: 0, e: 1 }, { text: '世界', t: 1, e: 2 }]],
    [3.25, 'second', undefined],
  ]);
});

test('LRC：逐字時間（Enhanced LRC）讀進來、寫回去', () => {
  const p = LRC.parse('[00:12.00]<00:12.00>今日<00:12.50>は<00:13.00>いい<00:14.00>\n[00:15.00]普通の行');
  assert.deepStrictEqual(p[0], { time: 12, text: '今日はいい', words: [{ text: '今日', t: 0, e: null }, { text: 'は', t: 0.5, e: null }, { text: 'いい', t: 1, e: 2 }] });
  assert.deepStrictEqual(p[1], { time: 15, text: '普通の行' });
  assert.equal(LRC.stringify(p), '[00:12.00]<00:12.00>今日<00:12.50>は<00:13.00>いい<00:14.00>\n[00:15.00]普通の行');
  // 文字被改過、拼不回來：不寫逐字時間
  assert.equal(LRC.stringify([{ ...p[0], text: '別の歌詞' }]), '[00:12.00]別の歌詞');
  // 整行移動時字跟著動（存相對時間）
  assert.equal(LRC.stringify([{ ...p[0], time: 20 }]).split('\n')[0], '[00:20.00]<00:20.00>今日<00:20.50>は<00:21.00>いい<00:22.00>');
});

test('格式錯誤或很大的 YAML 不會卡住', { timeout: 5000 }, () => {
  const bad = ['version: 1\nlines: [a: b]', 'version: 1\nlines: {a]', 'version: 1\nlines: [a}', 'version: 1\nmetadata: {title: x]\nlines: []'];
  for (const s of bad) { try { LF.parse(s); } catch { /* 丟錯誤也可以，只要不卡住 */ } }
  const t0 = Date.now();
  try { LF.parse('version: 1\nlines:\n- text: "' + 'x\n'.repeat(100000)); } catch { /* 沒關引號 */ }
  const flow = 'version: 1\nlines: [\n' + Array.from({ length: 5000 }, (_, k) => ` {text: l${k}, start_ms: ${k * 1000}},`).join('\n') + '\n]';
  assert.strictEqual(LF.parse(flow).lines.length, 5000);
  assert.ok(Date.now() - t0 < 3000);
});

test('flow 寫法的引號裡有 #、全形空白開頭、數字歌詞、缺時間的行', () => {
  let r = LF.parse('version: 1\nlines: [{text: "a #1", start_ms: 1000}, {text: b, start_ms: 2000}]');
  assert.deepStrictEqual(r.lines.map(l => l.text), ['a #1', 'b']);
  r = LF.parse('version: 1\nlines:\n- text: 　[x\n  start_ms: 1000');
  assert.strictEqual(r.lines[0].time, 1);
  r = LF.parse('version: 1\nlines:\n- text: 1234\n  start_ms: 1000');
  assert.strictEqual(r.lines[0].text, '1234');
  r = LF.parse('version: 1\nlines:\n- text: b\n  start_ms: 5000\n- text: nul\n- text: a\n  start_ms: 1000');
  assert.deepStrictEqual(r.lines.map(l => l.text), ['a', 'nul', 'b']);
  assert.ok(r.lines.every(l => typeof l.time === 'number'));
});

test('匯出的 Lyricsfile 不含 YAML 不准的字元', () => {
  const out = LF.stringify([{ time: 1, text: 'a\ufeffb\u0080c' }], {});
  assert.ok(!/[\ufeff\u0080]/.test(out));
  assert.strictEqual(LF.parse(out).lines[0].text, 'a\ufeffb\u0080c');
});

test('很長一串空白、換行的 Lyricsfile 不會卡住', () => {
  const n = 200000, t0 = Date.now();
  LF.parse('version: 1\nlines:\n- a' + ' '.repeat(n) + 'b');
  LF.parse('plain: a' + ' '.repeat(n) + 'b');
  LF.looksLike('\n'.repeat(n) + 'x');
  assert.ok(Date.now() - t0 < 2000);
});

test('連續幾行沒時間的平均分開；逐字文字裡的換行不會把一行拆成兩行；結束時間不會早於開始時間', () => {
  const r = LF.parse('version: 1\nlines:\n- {text: a, start_ms: 1000}\n- {text: b}\n- {text: c}\n- {text: d, start_ms: 4000}');
  assert.deepStrictEqual(r.lines.map(l => l.time), [1, 2, 3, 4]);
  const w = LF.parse('version: 1\nlines:\n- text: a b\n  start_ms: 1000\n  words:\n  - {text: "a\\n", start_ms: 1000}\n  - {text: b, start_ms: 2000}');
  assert.strictEqual(w.lines[0].text, 'a b');
  assert.ok(LRC.wordsOk(w.lines[0]));
  const out = LF.stringify([{ time: 9.9, text: 'あ' }], { durationSec: 10, offsetSec: 0.5 });
  assert.ok(!/end_ms/.test(out));
});
