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
