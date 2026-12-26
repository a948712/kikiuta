const test = require('node:test');
const assert = require('node:assert/strict');
const LRC = require('../src/core/lrc.ts');

test('LRC.parse parses standard timestamps, multiple timestamps, and offset', () => {
  const input = [
    '[ti:Test Song]',
    '[offset:500]',
    '[00:10.00][00:20.50]Line A',
    '  [00:30.25]Line B',
  ].join('\n');
  const res = LRC.parse(input);
  assert.equal(res.length, 3);
  assert.deepEqual(res[0], { time: 9.5, text: 'Line A' });
  assert.deepEqual(res[1], { time: 20, text: 'Line A' });
  assert.deepEqual(res[2], { time: 29.75, text: 'Line B' });
});

test('LRC.parse strips enhanced inline timestamps and supports plain text', () => {
  const enhanced = '[00:05.00]君<00:05.40>の<00:05.80>名前';
  const res = LRC.parse(enhanced);
  assert.equal(res.length, 1);
  assert.equal(res[0].time, 5);
  assert.equal(res[0].text, '君の名前');

  const plain = 'Line 1\nLine 2\n';
  assert.deepEqual(LRC.parse(plain), [
    { time: null, text: 'Line 1' },
    { time: null, text: 'Line 2' },
  ]);
});

test('LRC.fmt handles rounding near 60 seconds without producing 60.00', () => {
  assert.equal(LRC.fmt(0), '[00:00.00]');
  assert.equal(LRC.fmt(59.996), '[01:00.00]');
  assert.equal(LRC.fmt(119.999), '[02:00.00]');
  assert.equal(LRC.fmt(65.5), '[01:05.50]');
});

test('LRC.indexAt finds active line and handles unsorted/null defensively', () => {
  const lines = [
    { time: 10, text: 'a' },
    { time: 20, text: 'b' },
    { time: 30, text: 'c' },
  ];
  assert.equal(LRC.indexAt(lines, 5), -1);
  assert.equal(LRC.indexAt(lines, 10), 0);
  assert.equal(LRC.indexAt(lines, 25), 1);
  assert.equal(LRC.indexAt(lines, 35), 2);
});

test('LRC.videoId extracts YouTube IDs from various URLs', () => {
  assert.equal(LRC.videoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('https://www.youtube.com/live/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('https://www.youtube.com/v/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(LRC.videoId('not a url'), null);
});

test('LRC.parse keeps untimed lines mixed into timed lyrics (and leading spaces before tags)', () => {
  const res = LRC.parse('  [00:01.00]一行目\n合いの手\n[00:03.00]二行目\n最後の行');
  assert.deepEqual(res.map(l => l.text), ['一行目', '合いの手', '二行目', '最後の行']);
  assert.equal(res[0].time, 1);
  assert.equal(res[1].time, 2);          // 前後兩行中間
  assert.equal(res[2].time, 3);
  assert.ok(res[3].time > 3);            // 最後一行接在後面
  assert.ok(res.every((l, i) => i === 0 || l.time >= res[i - 1].time));
});

test('LRC.fmt never prints 60 seconds', () => {
  assert.equal(LRC.fmt(59.996), '[01:00.00]');
  assert.equal(LRC.fmt(119.999), '[02:00.00]');
});

test('LRC 的 [id:]、[tool:]、[au:]、[#:] 資訊行不會變成歌詞', () => {
  const LRC = require('../src/core/lrc.ts');
  const out = LRC.parse('[id: abc]\n[au: someone]\n[#: note]\n[00:01.00]hello\n[tool: x]\n[00:03.00]world');
  assert.deepEqual(out.map(l => l.text), ['hello', 'world']);
});

test('LRC.parse allows whitespace between stacked timestamps', () => {
  const res = LRC.parse('[00:12.00] [00:30.00]Chorus\n[00:20.00]Verse');
  assert.deepEqual(res, [
    { time: 12, text: 'Chorus' },
    { time: 20, text: 'Verse' },
    { time: 30, text: 'Chorus' },
  ]);
});

test('LRC.parse fills untimed line after a multi-timestamp line from its earliest timestamp', () => {
  const res = LRC.parse('[00:10.00][00:50.00]A\nB\n[00:20.00]C');
  const b = res.find(l => l.text === 'B');
  assert.equal(b.time, 15);
});

test('一行有非常多時間標籤也不會丟出 RangeError', () => {
  const out = LRC.parse('[00:01.00]'.repeat(200000) + 'あ');
  assert.equal(out.length, 200000);
  assert.equal(out[0].text, 'あ');
});

test('逐字時間用方括號寫的 LRC：標籤不會留在歌詞文字裡；只有 CR 換行也讀得懂', () => {
  const r = LRC.parse('[00:12:00]君[00:12:50]の[00:13:00]名前[00:14:00]\r[00:15.00]次');
  assert.deepEqual(r.map(l => [l.time, l.text]), [[12, '君の名前'], [15, '次']]);
  assert.deepEqual(r[0].words, [{ text: '君', t: 0, e: null }, { text: 'の', t: 0.5, e: null }, { text: '名前', t: 1, e: 2 }]);
});

test('歌詞檔的文字編碼：UTF-8、Shift_JIS、UTF-16 都讀得出來', () => {
  const want = '[00:01.00]夢を';
  const ascii = [...Buffer.from('[00:01.00]')];
  assert.strictEqual(LRC.decode(Buffer.from(want)), want);
  assert.strictEqual(LRC.decode(Buffer.from('\ufeff' + want)), want);
  assert.strictEqual(LRC.decode(Buffer.from([...ascii, 0x96, 0xb2, 0x82, 0xf0])), want);
  assert.strictEqual(LRC.decode(Buffer.from('\ufeff' + want, 'utf16le')), want);
});
