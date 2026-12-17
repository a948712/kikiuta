// 2026-12-17：羅馬拼音、聽寫難度／打字比對／分數
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Romaji = require('../src/romaji.js');
const D = require('../src/dictation.js');
const Furigana = require('../src/furigana.js');

test('假名轉羅馬字：拗音、促音、長音、ん', () => {
  assert.strictEqual(Romaji.kana('とうきょう'), 'toukyou');
  assert.strictEqual(Romaji.kana('がっこう'), 'gakkou');
  assert.strictEqual(Romaji.kana('まっちゃ'), 'matcha');
  assert.strictEqual(Romaji.kana('きんえん'), "kin'en");
  assert.strictEqual(Romaji.kana('コーヒー'), 'koohii');
  assert.strictEqual(Romaji.kana('ファイト'), 'faito');
  assert.strictEqual(Romaji.kana('しんぶん'), 'shinbun');
});

let tk = null;
const kuro = () => new Promise((res, rej) => {
  if (tk) return res(tk);
  require('kuromoji').builder({ dicPath: path.join(__dirname, '..', 'node_modules', 'kuromoji', 'dict') })
    .build((err, t) => (err ? rej(err) : res(tk = t)));
});

test('整行羅馬拼音：助詞 wa/e/o、動詞活用黏在一起、標點', async () => {
  const t = await kuro();
  assert.strictEqual(Romaji.fromTokens(t.tokenize('君の名前を呼んでいた')), 'kimi no namae o yondeita');
  assert.strictEqual(Romaji.fromTokens(t.tokenize('僕は愛している、ずっと')), 'boku wa aishiteiru, zutto');
  assert.strictEqual(Romaji.fromTokens(t.tokenize('食べたかった')), 'tabetakatta');
  assert.strictEqual(Romaji.fromTokens(t.tokenize('東京へ行きます')), 'toukyou e ikimasu');
  // 改過的讀音
  assert.strictEqual(Romaji.fromTokens(t.tokenize('明日'), (s) => (s === '明日' ? 'あす' : '')), 'asu');
});

test('聽寫難度：只挖掉一部分，至少一格，優先挖實詞', () => {
  const blocks = D.split('君の名前を呼んでいた夜に');
  const n = blocks.filter(b => !b.fixed).length;
  let seq = 0; const rnd = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
  const half = D.pickBlanks(blocks, 0.5, rnd);
  assert.strictEqual(half.length, blocks.length);
  assert.strictEqual(half.filter(b => !b.fixed).length, Math.round(n * 0.5));
  assert.ok(half.filter(b => b.given).every(b => b.fixed));
  const one = D.pickBlanks(blocks, 0.1, rnd).filter(b => !b.fixed);
  assert.strictEqual(one.length, 1);
  assert.ok(!['の', 'を', 'に'].includes(one[0].text), '挖空不該只挖到助詞');
  assert.strictEqual(D.pickBlanks(blocks, 1).filter(b => !b.fixed).length, n);
});

test('手打比對：平片假名、全半形、讀音都算對', async () => {
  const t = await kuro();
  const text = '夜に駆ける';
  const blocks = D.attachReadings(D.split(text), text, Furigana.annotate(t.tokenize(text), text));
  const yoru = blocks.find(b => b.text === '夜');
  assert.strictEqual(yoru.reading, 'よる');
  assert.ok(D.typedOk('よる', yoru));
  assert.ok(D.typedOk('ヨル', yoru));
  assert.ok(D.typedOk('夜', yoru));
  assert.ok(!D.typedOk('よ', yoru));
  assert.ok(!D.typedOk('', yoru));
  assert.ok(D.typedOk('ｈｅｌｌｏ', { text: 'Hello' }));
});

test('分數：一次對、重試減半、看答案 0、搶答加分', () => {
  assert.strictEqual(D.linePoints(3, 'ok', false, false), 30);
  assert.strictEqual(D.linePoints(3, 'ok', true, false), 60);
  assert.strictEqual(D.linePoints(3, 'retry', false, true), 15);
  assert.strictEqual(D.linePoints(3, 'ok', false, true), 45);
  assert.strictEqual(D.linePoints(3, 'shown', true, true), 0);
});
