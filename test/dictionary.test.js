// 查字典的共用流程（src/shared/dictionary.ts）：電腦版、手機版、擴充功能都用這一份
const test = require('node:test');
const assert = require('node:assert/strict');
const { lookupWord, potentialBase, exactFirst, parseGoogleZh, aiDictResult, posZh } = require('../src/shared/dictionary.ts');

const entry = (word, reading, ...en) => ({ slug: word, is_common: true, jlpt: [], japanese: [{ word, reading }], senses: en.map(x => ({ english_definitions: [x], parts_of_speech: ['Noun'] })) });
const source = (dict, zh = async (t) => ({ text: t.split('\n').map(x => '中' + x).join('\n'), dict: [] })) => ({ jisho: async (w) => dict[w] || [], zh });

test('可能形查不到時改查原本的動詞，並說明', async () => {
  assert.equal(potentialBase({ basic: '踊れる', pos: '動詞' }), '踊る'); assert.equal(potentialBase({ basic: '食べる', pos: '動詞' }), '食ぶ'); assert.equal(potentialBase({ basic: '枯れる', pos: '名詞' }), null);
  const r = await lookupWord({ surface: '踊れ', basic: '踊れる', reading: 'おどれ', pos: '動詞' }, source({ 踊れる: [entry('踊らされる', 'おどらされる', 'x')], 踊る: [entry('踊る', 'おどる', 'to dance')] }));
  assert.equal(r.lookWord, '踊る'); assert.match(r.note, /可能形/); assert.deepEqual(r.zhSenses, { '0:0': '中to dance' }); assert.equal(r.pending, false);
});
test('同一個寫法有好幾種讀音：照歌詞唸的那一筆排第一，不用 Google 對寫法的翻譯', async () => {
  const steps = [], dict = { 辛い: [entry('辛い', 'からい', 'spicy'), entry('辛い', 'つらい', 'painful')] };
  const r = await lookupWord({ surface: '辛い', basic: '辛い', reading: 'つらい' }, source(dict), (x) => steps.push([x.moved, x.pending, x.zhSenses]));
  assert.equal(r.jisho[0].japanese[0].reading, 'つらい'); assert.equal(r.zh, null); assert.deepEqual(r.zhSenses, { '0:0': '中painful', '1:0': '中spicy' });
  assert.deepEqual(steps, [[1, true, null]]);   // 先顯示字典，中文等一下再補
});
test('不顯示中文、連不上字典、翻譯行數對不上', async () => {
  const dict = { 夢: [entry('夢', 'ゆめ', 'dream')] };
  const off = await lookupWord({ surface: '夢', basic: '夢' }, { ...source(dict), zh: null }); assert.deepEqual([off.zh, off.zhSenses, off.pending], [null, null, false]);
  const down = await lookupWord({ surface: '夢', basic: '夢' }, { ...source(dict), jisho: async () => ({ error: '連不上' }) }); assert.deepEqual(down.jisho, { error: '連不上' }); assert.equal(down.zh.text, '中夢');
  const odd = await lookupWord({ surface: '夢', basic: '夢' }, source(dict, async () => ({ text: 'a\nb\nc', dict: [] }))); assert.equal(odd.zhSenses, null);
});
test('字典結果的整理：完全相同的排前面、Google 回應、詞性、給 AI 的內容', () => {
  assert.equal(exactFirst([entry('夢中', 'むちゅう', 'a'), entry('夢', 'ゆめ', 'b')], '夢')[0].slug, '夢');
  assert.deepEqual(parseGoogleZh([[['夢', 'x'], null, ['想', 'y']], [['名詞', ['夢', '夢想']], null]]), { text: '夢想', dict: [{ pos: '名詞', terms: ['夢', '夢想'] }] }); assert.deepEqual(parseGoogleZh(null), { text: '', dict: [] });
  assert.equal(posZh('Godan verb with ru ending'), '五段動詞'); assert.equal(posZh('Something'), 'Something');
  assert.deepEqual(aiDictResult({ jisho: [entry('夢', 'ゆめ', 'dream')], zh: { text: '夢', dict: [] }, lookWord: '夢' }), { lookWord: '夢', jisho: [{ word: '夢', reading: 'ゆめ', senses: ['dream'] }], zh: '夢' });
  assert.deepEqual(aiDictResult({ jisho: { error: 'x' }, zh: null }), { lookWord: undefined, jisho: [], zh: '' });
});
