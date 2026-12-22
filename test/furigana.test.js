const test = require('node:test');
const assert = require('node:assert/strict');
const Furigana = require('../src/furigana');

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

test('Furigana.tokenize：連續表情符號後面的字不會不見、位置用 JS 字串算、斷詞出錯也留著原文', async () => {
  // GitHub 上只裝 web/ 的套件，所以也從那裡找
  const path = require('node:path'), root = path.join(__dirname, '..');
  const pkg = require.resolve('kuromoji/package.json', { paths: [root, path.join(root, 'web')] });
  const kuromoji = require(path.dirname(pkg)), dicPath = path.join(path.dirname(pkg), 'dict/');
  const tk = await new Promise((res, rej) => kuromoji.builder({ dicPath }).build((e, t) => (e ? rej(e) : res(t))));
  for (const s of ['夜に駆ける', '🎵🎵夢を見ていた', '夜🎵🎵君と　歩く', '𠮟られて泣いた', 'a\u0000夜', '\ud842']) {
    const toks = Furigana.tokenize(tk, s);
    assert.equal(toks.map(t => t.surface_form).join(''), s);
    for (const t of toks) assert.equal(s.substr(t.word_position - 1, t.surface_form.length), t.surface_form);
  }
  assert.ok(Furigana.tokenize(tk, '🎵🎵夢を見ていた').some(t => t.surface_form === '夢' && t.reading === 'ユメ'));
});
