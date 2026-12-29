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

test('AI 逐字對時：只用行內節奏，整行平移到原本的行時間；聽不到的字照拍數補', () => {
  const lines = [{ time: 10, text: '君の声' }, { time: 14, text: 'あいうえ' }, { time: 20, text: '' }];
  // AI 整段晚了 0.6 秒（影片時間＝歌詞時間＋微調 1）：只留下相對的時間
  const { done, bad } = K.aiWordTaps(lines, [
    { i: 0, units: ['君', 'の', '声'], t: [11.6, 12.4, 12.9] },
    { i: 1, units: ['あ', 'い', 'う', 'え'], t: [15.2, null, 16.2, 17.0] },
  ], 1);
  assert.deepEqual(bad, []);
  assert.deepEqual(done.get(0).taps, [10, 10.8, 11.3]);
  assert.deepEqual(done.get(1).taps, [14, 14.5, 15, 15.8]);   // い：あ和う的中間
  const out = K.applyWordTaps(lines, done);
  assert.equal(out[0].time, 10);
  assert.deepEqual(out[0].words.map(w => w.t), [0, 0.8, 1.3]);
});

test('AI 逐字對時：偏太多、順序亂、全擠在一起、太多聽不到、字數不對的行不用；超過下一行一點點就壓回來', () => {
  const lines = [{ time: 10, text: 'あいう' }, { time: 13, text: 'かきく' }, { time: 16, text: 'さしす' }, { time: 19, text: 'たちつ' }, { time: 22, text: 'なにぬ' }, { time: 25, text: 'はひふ' }];
  const u = (s) => [...s];
  const { done, bad } = K.aiWordTaps(lines, [
    { i: 0, units: u('あいう'), t: [14, 14.5, 15] },        // 晚 4 秒：聽錯地方
    { i: 1, units: u('かきく'), t: [13, 14, 13.2] },        // 倒退 0.8 秒：亂了
    { i: 2, units: u('さしす'), t: [16, 16, 16] },          // 全部同一個時間
    { i: 3, units: u('たちつ'), t: [19, null, null] },      // 三個只聽到一個
    { i: 4, units: u('なに'), t: [22, 22.5] },              // 字數不對
    { i: 5, units: u('はひふ'), t: [25, 25.5, 25.4] },      // 倒退 0.1 秒：排回順序
  ]);
  assert.deepEqual(bad.sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.deepEqual(done.get(5).taps, [25, 25.5, 25.5]);
  // 最後一個字唱到下一行開始之後 0.5 秒：整行壓回下一行之前
  const two = [{ time: 10, text: 'あいう' }, { time: 12, text: 'かき' }];
  const r = K.aiWordTaps(two, [{ i: 0, units: u('あいう'), t: [10, 11, 12.5] }]);
  assert.deepEqual(r.done.get(0).taps, [10, 10.78, 11.95]);
  // 超過 1 秒以上就不用
  assert.deepEqual(K.aiWordTaps(two, [{ i: 0, units: u('あいう'), t: [10, 11, 13.5] }]).bad, [0]);
});
