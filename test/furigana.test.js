const test = require('node:test');
const assert = require('node:assert/strict');
const Furigana = require('../src/core/furigana.ts');

test('Furigana.align separates kanji from okurigana', () => {
  assert.deepEqual(Furigana.align('駆ける', 'カケル'), [
    { text: '駆', ruby: 'か' },
    { text: 'ける' },
  ]);
  assert.deepEqual(Furigana.align('夜空', 'ヨゾラ'), [
    { text: '夜空', ruby: 'よぞら' },
  ]);
  assert.deepEqual(Furigana.align('かな', 'カナ'), [
    { text: 'かな' },
  ]);
});

test('Furigana.annotate fixes standalone irregular words without breaking compounds', () => {
  // Mock kuromoji tokenizer to test post-tokenization behavior
  const mockTokens = {
    '大人数': [{ surface_form: '大', reading: 'ダイ' }, { surface_form: '人数', reading: 'ニンズウ' }],
    '大人': [{ surface_form: '大人', reading: 'タイジン' }],
    '一人前': [{ surface_form: '一', reading: 'イチ' }, { surface_form: '人前', reading: 'ニンマエ' }],
    '一人': [{ surface_form: '一人', reading: 'ヒトリ' }],
    '今年度': [{ surface_form: '今', reading: 'コン' }, { surface_form: '年度', reading: 'ネンド' }],
    '今年': [{ surface_form: '今年', reading: 'コンネン' }],
    '老眼鏡': [{ surface_form: '老眼', reading: 'ロウガン' }, { surface_form: '鏡', reading: 'キョウ' }],
    '眼鏡': [{ surface_form: '眼鏡', reading: 'ガンキョウ' }],
  };
  const tk = {
    tokenize: (s) => mockTokens[s] || [{ surface_form: s, reading: '*' }],
  };

  assert.deepEqual(Furigana.annotate(tk, '大人'), [{ text: '大人', ruby: 'おとな' }]);
  assert.deepEqual(Furigana.annotate(tk, '大人数'), [
    { text: '大', ruby: 'だい' },
    { text: '人数', ruby: 'にんずう' },
  ]);
  assert.deepEqual(Furigana.annotate(tk, '一人前'), [
    { text: '一', ruby: 'いち' },
    { text: '人前', ruby: 'にんまえ' },
  ]);
  assert.deepEqual(Furigana.annotate(tk, '今年'), [{ text: '今年', ruby: 'ことし' }]);
  assert.deepEqual(Furigana.annotate(tk, '今年度'), [
    { text: '今', ruby: 'こん' },
    { text: '年度', ruby: 'ねんど' },
  ]);
  assert.deepEqual(Furigana.annotate(tk, '眼鏡'), [{ text: '眼鏡', ruby: 'めがね' }]);
  assert.deepEqual(Furigana.annotate(tk, '老眼鏡'), [
    { text: '老眼', ruby: 'ろうがん' },
    { text: '鏡', ruby: 'きょう' },
  ]);
});

test('Furigana.align handles CJK Extension B kanji (𠮟)', () => {
  assert.deepEqual(Furigana.align('𠮟る', 'シカル'), [
    { text: '𠮟', ruby: 'しか' },
    { text: 'る' },
  ]);
});

test('人數前面有數字時不套用「一人＝ひとり」：二十一人', () => {
  const num = (s, r) => ({ surface_form: s, reading: r, pos_detail_1: '数' });
  const nin = { surface_form: '人', reading: 'ニン', pos_detail_1: '接尾' };
  const ruby = (toks) => Furigana.annotate(toks, toks.map(t => t.surface_form).join('')).map(s => s.ruby).join('|');
  assert.equal(ruby([num('一', 'イチ'), nin]), 'ひとり');
  assert.equal(ruby([num('二', 'ニ'), num('十', 'ジュウ'), num('一', 'イチ'), nin]), 'に|じゅう|いち|にん');
});

// 真的 kuromoji 字典。GitHub 上只裝 web/ 的套件，所以也從那裡找
let kuro = null;
function realTk() {
  const path = require('node:path'), root = path.join(__dirname, '..');
  const pkg = require.resolve('kuromoji/package.json', { paths: [root, path.join(root, 'web')] });
  const kuromoji = require(path.dirname(pkg)), dicPath = path.join(path.dirname(pkg), 'dict/');
  return (kuro = kuro || new Promise((res, rej) => kuromoji.builder({ dicPath }).build((e, t) => (e ? rej(e) : res(t)))));
}

test('Furigana.tokenize：連續表情符號後面的字不會不見、位置用 JS 字串算、斷詞出錯也留著原文', async () => {
  const tk = await realTk();
  for (const s of ['夜に駆ける', '🎵🎵夢を見ていた', '夜🎵🎵君と　歩く', '𠮟られて泣いた', 'a\u0000夜', '\ud842', '一人で千切れた二十日の夜']) {
    const toks = Furigana.tokenize(tk, s);
    assert.equal(toks.map(t => t.surface_form).join(''), s);
    for (const t of toks) assert.equal(s.substr(t.word_position - 1, t.surface_form.length), t.surface_form);
    assert.deepEqual(Furigana.fixTokens(toks), toks);   // 修正過的再修一次要一樣
  }
  assert.ok(Furigana.tokenize(tk, '🎵🎵夢を見ていた').some(t => t.surface_form === '夢' && t.reading === 'ユメ'));
});

test('歌詞常見的詞唸對：字典常唸錯的、數量詞、看前後文的字', async () => {
  const tk = await realTk();
  const read = (s) => Furigana.annotate(Furigana.tokenize(tk, s), s).map(x => x.ruby || x.text).join('');
  for (const [s, want] of Object.entries({
    貴女に: 'あなたに', 二十歳の夜: 'はたちのよる', 一晩中: 'ひとばんじゅう', 正義: 'せいぎ', 百合の花: 'ゆりのはな', 粉雪: 'こなゆき',
    一歩ずつ: 'いっぽずつ', もう一回: 'もういっかい', 一杯: 'いっぱい', 二十日: 'はつか', 十二日: 'じゅうににち', 二十一人: 'にじゅういちにん', 三日間: 'みっかかん',
    何ていい日: 'なんていいひ', 何でもない: 'なんでもない', 何だろう: 'なんだろう', 何の為に: 'なんのために', 何という: 'なんという', 何と戦う: 'なにとたたかう', 何を: 'なにを', 何も: 'なにも', 何か: 'なにか',
    君の傍に: 'きみのそばに', 傍から見れば: 'はたからみれば', 側にいて: 'そばにいて', ずっと側に: 'ずっとそばに', 向こう側: 'むこうがわ', 右の側: 'みぎのがわ',
    二人の間に: 'ふたりのあいだに', 瞬く間に: 'またたくまに', 日の光: 'ひのひかり', 身体を: 'からだを', 他の誰か: 'ほかのだれか', 罰が当たる: 'ばちがあたる', 罪と罰: 'つみとばつ',
    愛おしい: 'いとおしい', 愛おしくて: 'いとおしくて', 彷徨う: 'さまよう', 彷徨い続ける: 'さまよいつづける', 千切れた: 'ちぎれた', 引き千切る: 'ひきちぎる',
    虹色: 'にじいろ', 波音: 'なみおと', 嫌われ者: 'きらわれもの', 人気者: 'にんきもの', 偽善者: 'ぎぜんしゃ', ドアが開いた: 'ドアがあいた', 心を開いた: 'こころをひらいた', お腹が空いた: 'おなかがすいた',
  })) assert.equal(read(s), want, s);
  // 查字典用的原形也要對
  const base = (s) => Furigana.tokenize(tk, s)[0].basic_form;
  assert.deepEqual(['彷徨って', '千切れた', '愛おしくて', '百合の花', '彷徨い続ける'].map(base), ['彷徨う', '千切れる', '愛おしい', '百合', '彷徨う']);
});

test('withFixes：自己改過的那一段漢字用改過的讀音，沒改過回傳空字串', () => {
  assert.equal(Furigana.withFixes('抱く', 'ダク', { 抱: 'いだ' }), 'いだく');
  assert.equal(Furigana.withFixes('抱く', 'ダク', { 夢: 'ゆめ' }), '');
  assert.equal(Furigana.withFixes('抱く', '*', { 抱: 'いだ' }), '');
  assert.equal(Furigana.withFixes('constructor', 'コンストラクタ', {}), '');
});

test('pickEntry：同一個寫法有好幾種讀音，照歌詞的唸法挑字典的哪一筆', () => {
  const e = (...jp) => ({ japanese: jp.map(([word, reading]) => ({ word, reading })), senses: [] });
  const tsurai = [e(['辛い', 'からい'], ['鹹い', 'からい']), e(['辛い', 'つらい']), e(['辛さ', 'つらさ'])];
  const pick = (data, word, ...cands) => Furigana.pickEntry(data, word, cands.map(([s, r]) => ({ s, r })));
  assert.deepEqual(pick(tsurai, '辛い', ['辛い', 'つらい']), { i: 1, reading: 'つらい' });
  assert.deepEqual(pick(tsurai, '辛い', ['辛かっ', 'ツラカッ']), { i: 1, reading: 'つらい' });   // 活用形比漢字那一段
  assert.deepEqual(pick(tsurai, '辛い', ['辛く', 'カラク']), { i: 0, reading: 'からい' });
  assert.deepEqual(pick(tsurai, '辛い', ['辛い', ''], ['辛い', 'つらい']), { i: 1, reading: 'つらい' });   // 前面的沒有讀音就看下一個
  assert.deepEqual(pick(tsurai, '辛い', ['辛い', 'しんい']), { i: 0, reading: 'からい' });   // 都對不上：第一筆
  const ku = [e(['空', 'そら']), e(['空', 'から']), e(['空', 'くう'])];
  assert.deepEqual(pick(ku, '空', ['空', 'カラ']), { i: 1, reading: 'から' });
  const asu = [e(['明日', 'あした'], ['明日', 'あす'])];
  assert.deepEqual(pick(asu, '明日', ['明日', 'アス']), { i: 0, reading: 'あす' });
  // 沒有漢字、連不到字典
  assert.deepEqual(pick([e(['綺麗', 'きれい'])], 'きれい', ['きれい', 'キレイ']), { i: 0, reading: '' });
  assert.deepEqual(pick({ error: 'x' }, '空', ['空', 'そら']), { i: 0, reading: '' });
  assert.deepEqual(pick(undefined, '空'), { i: 0, reading: '' });
});
