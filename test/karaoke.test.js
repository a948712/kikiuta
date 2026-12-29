const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/core/karaoke.ts');

test('拍數：長音、ん 一拍，っ 半拍，拗音小字不算，句首句尾空格不算停頓', () => {
  assert.equal(K.readingBeats('きょう'), 2);           // きょ＋う
  assert.equal(K.readingBeats('らーめん'), 4);         // ら・ー・め・ん
  assert.equal(K.readingBeats('きって'), 2.5);         // き・っ（半拍）・て
  assert.equal(K.textBeats(' あい うえ '), 4 + K.PAUSE_BEATS);
  assert.equal(K.textBeats('夢'), K.KANJI_BEATS);
});

test('整首歌的速度：取偏快的那一頭，句尾拉長的行不會把速度拉慢', () => {
  // 10 行，每行 8 拍；一半的行 2 秒唱完就換下一行（0.25 秒／拍），另一半拉長到 4 秒
  const lines = [];
  let t = 0;
  for (let i = 0; i < 10; i++) { lines.push({ time: t, text: 'あいうえおかきく' }); t += i % 2 ? 4 : 2; }
  lines.push({ time: t, text: '' });
  const rates = K.songRates(lines);
  for (const r of rates.slice(0, 10)) assert.ok(r > 0.24 && r < 0.33, String(r));
  // 拉長的那行：唱 8 拍 ≈ 2.2 秒，之後停在最後一個字，不是平均拉滿 4 秒
  const d = K.singDur(4, 8, rates[1]);
  assert.ok(d > 2 && d < 2.9, String(d));
  // 歌詞太少：沒有速度，照舊拉到下一句
  assert.equal(K.songRates(lines.slice(0, 3))[0], null);
  assert.equal(K.singDur(4, 8, null), 4);
});

test('唱的時間不會超過下一句，也不會慢到填滿長間奏', () => {
  assert.ok(K.singDur(2, 20, 0.25) <= 2 * 0.94 + 1e-9);   // 字很多：最多到下一句前
  const long = K.singDur(40, 8, 0.25);                     // 後面接 40 秒間奏
  assert.ok(long > 2 && long < 3.2, String(long));
  assert.ok(K.singDur(null, 8, 0.25) > 2);                 // 最後一行不知道影片多長
});

test('逐字打拍的單位：漢字一組、假名一個、小字和標點跟著前一個，接起來等於原文', () => {
  const cases = ['夢を見ていた', 'きっと忘れないで', 'ラーメン食べたい！', '  Baby, 愛してる', '僕らは、走り続ける', 'ちょっと待って'];
  for (const s of cases) assert.equal(K.tapUnits(s).join(''), s, s);
  assert.deepEqual(K.tapUnits('夢を見ていた'), ['夢', 'を', '見', 'て', 'い', 'た']);
  assert.deepEqual(K.tapUnits('約束を'), ['約束', 'を']);
  assert.deepEqual(K.tapUnits('ちょっと'), ['ちょっ', 'と']);
  assert.deepEqual(K.tapUnits('ラーメン'), ['ラー', 'メ', 'ン']);
  assert.deepEqual(K.tapUnits('  Baby, 愛'), ['  Baby, ', '愛']);
});

test('打拍結果 → 逐字時間：這行從第一個字開始，按太快的排回順序', () => {
  const r = K.wordsFromTaps(['夢', 'を', '見'], [10.004, 10.5, 10.4]);
  assert.equal(r.time, 10);
  assert.deepEqual(r.words.map(w => w.t), [0, 0.5, 0.5]);
  assert.equal(r.words.map(w => w.text).join(''), '夢を見');
  assert.equal(K.wordsFromTaps(['a'], []), null);
});

test('有逐字時間時照時間亮字；文字對不上就不用', () => {
  const words = [{ text: '夢', t: 0, e: null }, { text: 'を', t: 1, e: null }, { text: '見', t: 1.5, e: null }];
  assert.equal(K.wordPos(words, '夢を見', 0.5, 2), 0.5);
  assert.equal(K.wordPos(words, '夢を見', 1.25, 2), 1.5);
  assert.equal(K.wordPos(words, '夢を見', 5, 2), 3);
  assert.equal(K.wordPos(words, '夢を見た', 0.5, 2), null);
});

test('套用逐字打拍：只改打完的行、行的順序不會亂', () => {
  const lines = [{ time: 1, text: '夢を' }, { time: 5, text: '見た' }, { time: 9, text: 'よ' }];
  const done = new Map([[1, { units: ['見', 'た'], taps: [5.3, 5.8] }]]);
  const out = K.applyWordTaps(lines, done);
  assert.equal(lines[1].words, undefined);                 // 原本的不動
  assert.deepEqual(out[1], { time: 5.3, text: '見た', words: [{ text: '見', t: 0, e: null }, { text: 'た', t: 0.5, e: null }] });
  assert.deepEqual(out[0], lines[0]);
  // 按得比下一行還晚：時間擋在下一行前面，逐字時間照實際按的時間
  const late = K.applyWordTaps(lines, new Map([[1, { units: ['見', 'た'], taps: [9.5, 10] }]]));
  assert.ok(late[1].time < 9);
  assert.ok(late[1].words[0].t > 0);
  // 文字對不上（歌詞換過了）：不套用
  assert.deepEqual(K.applyWordTaps(lines, new Map([[1, { units: ['x'], taps: [5] }]]))[1], lines[1]);
});
