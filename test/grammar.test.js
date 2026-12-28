// 沒有 AI 時的基本文法說明（src/core/grammar.ts）：用真的斷詞結果測
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const Furigana = require('../src/core/furigana.ts');
const { explainLine } = require('../src/core/grammar.ts');
const root = path.join(__dirname, '..');
const pkg = path.dirname(require.resolve('kuromoji/package.json', { paths: [root, path.join(root, 'web')] }));
const kuro = new Promise((res, rej) => require(pkg).builder({ dicPath: path.join(pkg, 'dict/') }).build((e, t) => (e ? rej(e) : res(t))));
const explain = async (s) => explainLine(Furigana.tokenize(await kuro, s));

test('認得歌詞常見的句型，括號裡是這句用到的字', async () => {
  const WANT = {
    沈むように溶けてゆくように: ['〜ように=沈むように', '〜ていく／〜てゆく=溶けてゆく'],
    忘れられない: ['〜（ら）れる=忘れられ', '〜ない=忘れられない'],
    行かなくちゃいけない: ['〜なければならない／〜なくちゃ=行かなくちゃいけない'],
    言わなきゃ: ['〜なければならない／〜なくちゃ=言わなきゃ'],
    触れてはいけない: ['〜てはいけない／〜ちゃだめ=触れてはいけない'],
    会いたくて: ['〜たい=会いたく'],
    食べさせられた: ['〜（さ）せられる=食べさせられ', '〜た=食べさせられた'],
    泣かないで: ['〜ないで／〜ずに=泣かないで'],
    知らずに: ['〜ないで／〜ずに=知らずに'],
    消えてしまいそうだ: ['〜てしまう／〜ちゃう=消えてしまい', '〜そう（樣子）=消えてしまいそう'],
    行っちゃった: ['〜てしまう／〜ちゃう=行っちゃっ', '〜た=行っちゃった'],
    夢を見ようとして: ['〜（よ）うとする=見ようとして'],
    君しかいない: ['〜しか〜ない=君しか', '〜ない=いない'],
    諦めるな: ['〜な（禁止）=諦めるな'],
    走れ: ['命令形=走れ'],
    会ったことがない: ['〜たことがある=会ったことがない'],
    ありがとうございます: [],
  };
  for (const [s, want] of Object.entries(WANT)) assert.deepEqual((await explain(s)).points.map((p) => `${p.pattern}=${p.here}`), want, s);
});

test('拆解：動詞連同後面的活用是一段，助詞自己一段；讀音是修正過的', async () => {
  const show = async (s) => (await explain(s)).parts.map((p) => `${p.jp}|${p.kana}|${p.role}`);
  assert.deepEqual(await show('二人だけの空が広がる'), ['二人|ふたり|名詞', 'だけ|だけ|助詞（只有）', 'の|の|助詞（的）', '空|そら|名詞', 'が|が|助詞（主詞，或「喜歡、想要」的對象）', '広がる|ひろがる|動詞']);
  assert.deepEqual(await show('忘れられない人になっていた、ねえ'), ['忘れられない|わすれられない|動詞（原形 忘れる）', '人|ひと|名詞', 'に|に|助詞（時間、地點、對象或目的）', 'なっていた|なっていた|動詞（原形 なる）', 'ねえ|ねえ|感嘆詞']);
  assert.deepEqual((await explainLine([])), { parts: [], points: [] });
});

test('奇怪的內容（符號、英文、角括號、表情）不會出錯，也不會丟字', async () => {
  for (const s of ['<b>/夢/</b>', '🎵🎵夢を見た', 'Hello, world!', '…', 'ッッッ', 'ああああああああああ'.repeat(30)]) {
    const g = await explain(s);
    for (const p of [...g.parts, ...g.points]) assert.ok(Object.values(p).every((v) => v !== undefined), s);
  }
  assert.ok((await explain('🎵🎵夢を見た')).parts.some((p) => p.jp === '見た'));
});
