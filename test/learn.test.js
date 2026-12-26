// 2026-12-17：羅馬拼音、聽寫難度／打字比對／分數
const test = require('node:test');
const assert = require('node:assert');
const Romaji = require('../src/core/romaji.ts');
const D = require('../src/core/dictation.ts');
const Furigana = require('../src/core/furigana.ts');

test('假名轉羅馬字：拗音、促音、長音、ん', () => {
  assert.strictEqual(Romaji.kana('とうきょう'), 'toukyou');
  assert.strictEqual(Romaji.kana('がっこう'), 'gakkou');
  assert.strictEqual(Romaji.kana('まっちゃ'), 'matcha');
  assert.strictEqual(Romaji.kana('きんえん'), "kin'en");
  assert.strictEqual(Romaji.kana('コーヒー'), 'koohii');
  assert.strictEqual(Romaji.kana('ファイト'), 'faito');
  assert.strictEqual(Romaji.kana('しんぶん'), 'shinbun');
});

// kuromoji 的斷詞結果先存成 fixture（CI 沒有裝套件，也不用載 17MB 的字典）
const TOKENS = require('./fixtures/tokens.json');
const tk = { tokenize: (s) => { if (!TOKENS[s]) throw new Error('fixture 沒有：' + s); return TOKENS[s]; } };
const kuro = async () => tk;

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

test('四選一：正確答案＋3 個不重複的錯誤選項，含發音很像的陷阱', () => {
  let seq = 7; const rnd = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
  const others = ['空', '広がる', '夜', '二人', '溶けて', '沈む', 'さよなら'];
  for (const ans of ['だけ', '駆ける', '夢', 'がっこう']) {
    const c = D.choicesFor(ans, others, rnd);
    assert.strictEqual(c.length, 4, ans);
    assert.ok(c.includes(ans), ans);
    assert.strictEqual(new Set(c.map(D.norm)).size, 4, ans + ' ' + c.join(','));
  }
  assert.ok(D.soundAlikes('だけ').includes('だげ'));
  assert.ok(D.soundAlikes('がっこう').includes('がこう'));
  // 整首歌只有一兩個字也湊得滿四個
  assert.strictEqual(D.choicesFor('夢', [], rnd).length, 4);
  assert.strictEqual(D.linePoints(2, 'ok', 'choice', false), 10);
});

test('attachReadings：𠮟、emoji 這類 UTF-16 兩個單位的字不會讓讀音對不上', () => {
  const text = '😀夜を𠮟る';
  const segs = [{ text: '😀' }, { text: '夜', ruby: 'よる' }, { text: 'を' }, { text: '𠮟', ruby: 'しか' }, { text: 'る' }];
  const blocks = D.attachReadings([{ text: '😀' }, { text: '夜' }, { text: 'を' }, { text: '𠮟る' }], text, segs);
  assert.strictEqual(blocks[1].reading, 'よる');
  assert.strictEqual(blocks[3].reading, 'しかる');
});

// 2026-12-22：下面的 token 照 kuromoji 的實際輸出（只留用得到的欄位）
const tok = (surface_form, pos, pos_detail_1, reading, pronunciation) => ({ surface_form, pos, pos_detail_1, reading, pronunciation });
test('羅馬拼音：詞裡面唸 wa 的「は」照發音寫（こんにちは、または），一般的 は 不變', () => {
  assert.strictEqual(Romaji.fromTokens([tok('こんにちは', '感動詞', '*', 'コンニチハ', 'コンニチワ')]), 'konnichiwa');
  assert.strictEqual(Romaji.fromTokens([tok('または', '接続詞', '*', 'マタハ', 'マタワ')]), 'matawa');
  assert.strictEqual(Romaji.fromTokens([tok('母', '名詞', '一般', 'ハハ', 'ハハ'), tok('は', '助詞', '係助詞', 'ハ', 'ワ')]), 'haha wa');
  assert.strictEqual(Romaji.fromTokens([tok('東京', '名詞', '固有名詞', 'トウキョウ', 'トーキョー')]), 'toukyou');   // 長音照假名寫
});

test('羅馬拼音：促音後面接助詞（ちゃ、たって、たり）要連起來，促音不會不見', () => {
  assert.strictEqual(Romaji.fromTokens([tok('行っ', '動詞', '自立', 'イッ', 'イッ'), tok('ちゃ', '助詞', '接続助詞', 'チャ', 'チャ'), tok('いけ', '動詞', '非自立', 'イケ', 'イケ'), tok('ない', '助動詞', '*', 'ナイ', 'ナイ')]), 'itchaikenai');
  assert.strictEqual(Romaji.fromTokens([tok('帰っ', '動詞', '自立', 'カエッ', 'カエッ'), tok('たって', '助詞', '接続助詞', 'タッテ', 'タッテ')]), 'kaettatte');
  assert.strictEqual(Romaji.fromTokens([tok('走っ', '動詞', '自立', 'ハシッ', 'ハシッ'), tok('たり', '助詞', '並立助詞', 'タリ', 'タリ')]), 'hashittari');
});

test('四選一的陷阱：だ 的清濁音是 た（不是 ど）', () => {
  assert.ok(D.soundAlikes('だれ').includes('たれ'));
  assert.ok(D.soundAlikes('ただ').includes('だだ'));
  assert.ok(!D.soundAlikes('たれ').includes('どれ'));
});

test('看不見的字（❤️ 的變體選擇符、零寬空白）不會變成要填的一格', () => {
  for (const mode of ['char', 'word']) {
    const bs = D.split('夜❤\ufe0f\u200b', mode);
    assert.deepStrictEqual(bs.filter(b => !b.fixed).map(b => D.norm(b.text)), ['夜'], mode);
  }
});
