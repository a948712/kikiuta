// 漢字拆解、錄音跟唱的回饋、推薦下一首歌
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../src/core/singcheck.ts');
const { recommend, GOOD_NEW } = require('../src/core/recommend.ts');
const { POOL } = require('../src/core/songpool.ts');
const { SAMPLES } = require('../src/core/samples.ts');
const { KANJI } = require('../src/core/kanji.ts');
const { findKanji, kanjiOf } = require('../src/core/kanjiinfo.ts');

test('漢字拆解：不重複、跳過假名，查得到意思、讀音、等級', () => {
  assert.deepEqual(kanjiOf('思い出の思い'), ['思', '出']);
  assert.deepEqual(kanjiOf('ありがとう'), []);
  const k = findKanji(KANJI, '聞');
  assert.equal(k.jl, 5); assert.ok(k.on.includes('ブン')); assert.ok(k.kun.some((x) => x === 'き（く）')); assert.match(k.en, /hear/i);
  assert.ok(!findKanji(KANJI, 'あ'));
});

const LINE = [['君', 'きみ'], ['の', 'の'], ['声', 'こえ'], ['が', 'が'], ['聞こえる', 'きこえる'], ['oh', 'oh']].map(([text, kana]) => ({ text, kana }));
const miss = (heard, line = LINE) => { const r = S.checkSung(line, heard); return r.marks && r.marks.filter((m) => m.state === 'miss').map((m) => m.text).join(); };
test('唱完的回饋：漏掉的詞標出來，拉長音不算錯，外文不檢查', () => {
  assert.equal(miss('きみのこえがきこえる'), '');
  assert.equal(miss('きみのー こーえーが、キコエルー'), '');
  assert.equal(miss('きみのがきこえる'), '声');
  assert.equal(miss('きみのこえきこえる'), '', '只少一個音的助詞多半是聽漏');
  assert.equal(miss('きみのこえが'), '聞こえる');
  assert.equal(S.checkSung(LINE, 'きみのこえがきこえる').marks[5].state, 'skip');
});
test('唱完的回饋：幾乎都對不上就不標', () => {
  for (const x of ['', 'あしたはれるかな', 'ん']) assert.equal(miss(x), null, x);
  assert.equal(miss('あ', [{ text: 'Hello', kana: 'Hello' }]), null);
});
test('唱起來一樣的寫法算一樣', () => {
  assert.equal(S.soundOf('とうきょう'), S.soundOf('トーキョー')); assert.equal(S.soundOf('せんせい'), S.soundOf('せんせー'));
  assert.equal(S.soundOf('つづくを'), S.soundOf('つずくお'));
  assert.equal(miss('わたしわうみえ', [['私', 'わたし'], ['は', 'は'], ['海', 'うみ'], ['へ', 'へ']].map(([text, kana]) => ({ text, kana }))), '');
});
test('WAV：檔頭和長度正確，太大聲不會爆掉', () => {
  const w = S.wavOf(new Float32Array([0, 1, -2]), 16000), v = new DataView(w.buffer);
  assert.equal(w.length, 50); assert.equal(Buffer.from(w.slice(0, 4)).toString(), 'RIFF'); assert.equal(Buffer.from(w.slice(8, 16)).toString(), 'WAVEfmt ');
  assert.equal(v.getUint32(24, true), 16000); assert.equal(v.getUint32(40, true), 6);
  assert.deepEqual([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)], [0, 32767, -32767]);
});

test('推薦：生字接近剛好的先列，跳過聽過的和全都會的', () => {
  const words = (n, p) => Array.from({ length: n }, (_, i) => p + i);
  const s = (id, unk, known) => ({ id, title: id, artist: '', words: [...words(unk, 'u'), ...words(known, 'k')] });
  const pool = [s('hard', 60, 10), s('good', GOOD_NEW, 60), s('easy', 4, 60), s('all', 0, 50), s('heard', GOOD_NEW, 60), s('none', 0, 0)];
  const got = recommend(pool, (w) => (w[0] === 'k' ? 'known' : 'unknown'), (id) => id === 'heard');
  assert.deepEqual(got.map((x) => x.id), ['good', 'easy', 'hard']);
  assert.deepEqual([got[0].unk, got[0].known, got[0].total], [12, 60, 72]);
  assert.equal(recommend(pool, () => 'unknown', () => false, 2).length, 2);
});
test('歌單池：影片編號不重複、範例歌都在裡面、只有單字沒有歌詞', () => {
  assert.ok(POOL.length > 150); assert.equal(new Set(POOL.map((x) => x[0])).size, POOL.length);
  for (const x of SAMPLES) assert.ok(POOL.some((y) => y[0] === x.id), x.title);
  for (const [id, title, artist, words] of POOL) {
    const w = words.split(' ');
    assert.match(id, /^[\w-]{11}$/); assert.ok(title && artist, id); assert.ok(w.length >= 20, `${title} ${w.length}`);
    assert.deepEqual(w, [...new Set(w)].sort(), title);
  }
});

// ---- /ai/hear ----
function harness(cfg) {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { createAiService } = require('../src/desktop/ai.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ai-')), svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
  svc.aiSave(cfg);
  const call = (body) => new Promise((resolve) => {
    const req = require('stream').Readable.from([Buffer.from(JSON.stringify(body))]); req.method = 'POST';
    svc.aiRoute('/ai/hear', req, { writeHead() {}, setHeader() {}, on() {}, writableEnded: false, end(d) { this.writableEnded = true; resolve(JSON.parse(d)); } });
  });
  return { call, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
test('聽錄音：把聲音傳給 Gemini，不告訴它歌詞；沒有金鑰就說要填', async () => {
  const none = harness({ provider: 'gemini' });
  try { assert.match((await none.call({ audio: 'UklGRg==' })).error, /填 Gemini 金鑰/); } finally { none.done(); }
  const h = harness({ provider: 'gemini', geminiKey: 'k', geminiModel: 'gemini-3.8-flash' }), sent = [], real = global.fetch;
  global.fetch = async (url, opt) => {
    sent.push(JSON.parse(opt.body));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"kana":"きみのこえ"}' }] } }], usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 20 } }));
  };
  try {
    const audio = 'A'.repeat(1700 * 1024);   // 40 秒的錄音
    const r = await h.call({ audio, text: '君の声' });
    assert.equal(r.error, undefined, r.error); assert.equal(r.kana, 'きみのこえ'); assert.equal(r.usage.inTok, 200);
    assert.deepEqual(sent[0].contents[0].parts, [{ inlineData: { mimeType: 'audio/wav', data: audio } }]);
    assert.ok(!JSON.stringify(sent[0].systemInstruction).includes('君の声'));
    assert.ok((await h.call({ audio: '<x>' })).error); assert.equal(sent.length, 1);
  } finally { global.fetch = real; h.done(); }
});
test('只有錄音可以送比較大的內容', () => {
  const { bodyLimit } = require('../src/ai/service.ts');
  assert.ok(bodyLimit('/ai/hear') > 1.8e6); assert.equal(bodyLimit('/ai/translate'), 512 * 1024);
});
