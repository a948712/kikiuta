// 影片字幕 → 歌詞（日文字幕直接用；其他字幕只拿時間）
const test = require('node:test');
const assert = require('node:assert/strict');
const CC = require('../src/core/ccalign.ts');
const YT = require('../src/shared/ytparse.ts');

const LY = ['君の笑顔が好きだった', 'あの日の空を覚えてる', 'さよならなんて言わないで', 'もう一度だけ会いたいよ',
  '夜空に光る星のように', '僕らはずっと輝いてた', '涙の数だけ強くなれる', '明日の風に吹かれて'];
// 每句間隔不一樣（間隔都一樣的話，差一句也對得上，分不出來）
const GAP = [0, 4.2, 9.1, 12.6, 18.4, 22.0, 27.9, 31.3];

test('人工日文字幕直接變成歌詞；兩行的字幕裡中文那行跟著日文的時間', () => {
  const cues = LY.map((t, i) => ({ s: 10 + GAP[i], e: 13 + GAP[i], text: t + (i === 2 ? '\n不要說再見' : '') }));
  cues.unshift({ s: 1, e: 3, text: '♪～' });
  const lines = CC.fromJaCues(cues);
  assert.equal(lines.length, 9);
  assert.equal(lines[0].text, LY[0]); assert.equal(lines[0].time, 10);
  assert.deepEqual(lines[3], { time: 19.1, text: '不要說再見' });
});

test('只有 ♪ 或不是日文的字幕不當歌詞', () => {
  assert.equal(CC.fromJaCues(LY.map((_, i) => ({ s: i, e: i + 1, text: '♪' }))), null);
  assert.equal(CC.fromJaCues(LY.map((_, i) => ({ s: i, e: i + 1, text: 'hello world ' + i }))), null);
});

test('翻譯字幕＋有時間軸的歌詞：找出整體差幾秒，對到每句字幕開頭', () => {
  const base = LY.map((t, i) => ({ time: 5 + GAP[i], text: t }));
  const cues = LY.map((_, i) => ({ s: 12.3 + GAP[i] + (i % 2 ? 0.2 : -0.1), e: 15 + GAP[i], text: 'line ' + i }));
  const r = CC.align(base, [{ lang: 'en', asr: false, cues }]);
  assert.ok(r); assert.equal(r.how, 'snap');
  r.lines.forEach((l, i) => assert.ok(Math.abs(l.time - cues[i].s) < 0.01, `第 ${i} 句 ${l.time}`));
});

test('自動產生的日文字幕：逐字比對（認錯幾個字也對得上）', () => {
  const plain = LY.map(t => ({ time: null, text: t }));
  const cues = []; let t = 20;
  for (const l of LY) {
    const g = l.replace('笑顔', 'えがお').replace('星', 'ほし').replace('涙', 'なみだ');
    const segs = []; for (let k = 0; k < g.length; k += 3) segs.push({ t: t + k * 0.25, text: g.slice(k, k + 3) });
    // 自動字幕常把兩句黏在一起、斷在奇怪的地方：故意把每句最後兩個字放到下一個字幕
    cues.push({ s: t, e: t + 4, text: g, segs }); t += 4.5;
  }
  // 逐字比對本身還在，但 align 不用自動產生的字幕（使用者實測時間不準）
  const r = CC.alignAsr(CC.makeUnits(plain), cues);
  assert.ok(r);
  r.times.forEach((t, i) => assert.ok(Math.abs(t - (20 + i * 4.5)) < 0.3, `第 ${i} 句 ${t}`));
  assert.equal(CC.align(plain, [{ lang: 'ja', asr: true, cues }]), null);
});

test('附中文翻譯的歌詞：翻譯行跟著日文那行的時間', () => {
  const base = [];
  LY.forEach((t, i) => { base.push({ time: 5 + GAP[i], text: t }); base.push({ time: 5 + GAP[i], text: '你的笑容我很喜歡' + i }); });
  const cues = LY.map((_, i) => ({ s: 8 + GAP[i], e: 10 + GAP[i], text: 'line ' + i }));
  const r = CC.align(base, [{ lang: 'en', asr: false, cues }]);
  assert.ok(r);
  assert.equal(r.lines.length, base.length);
  for (let i = 0; i < r.lines.length; i += 2) assert.equal(r.lines[i].time, r.lines[i + 1].time);
  assert.equal(r.lines[0].time, 8);
});

test('對不上（字幕跟歌詞無關）就回 null', () => {
  const base = LY.map((t, i) => ({ time: 5 + GAP[i], text: t }));
  const cues = [1, 50, 51, 90, 140].map(s => ({ s, e: s + 1, text: 'x' }));
  assert.equal(CC.align(base, [{ lang: 'en', asr: false, cues }]), null);
});

test('ytparse：字幕清單只收 youtube.com 的字幕網址，挑要下載的字幕', () => {
  const j = { captions: { playerCaptionsTracklistRenderer: { captionTracks: [
    { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=en', languageCode: 'en', name: { runs: [{ text: 'English' }] } },
    { baseUrl: 'https://evil.example/api/timedtext?v=abc', languageCode: 'ko' },
    { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=ja&exp=xpe', languageCode: 'zh-TW' },
    { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=ja&kind=asr', languageCode: 'ja', kind: 'asr' },
  ] } } };
  const t = YT.captionTracks(j);
  assert.deepEqual(t.map(x => x.lang), ['en', 'ja']);
  assert.match(t[0].url, /fmt=json3/);
  assert.deepEqual(YT.pickTracks(t).map(x => x.lang + (x.asr ? '*' : '')), ['en']);   // 自動產生的不下載
  const withJa = [...t, { lang: 'ja', asr: false, url: 'u' }, { lang: 'zh-CN', asr: false }, { lang: 'zh-TW', asr: false }];
  assert.deepEqual(YT.pickTracks(withJa).map(x => x.lang + (x.asr ? '*' : '')), ['ja', 'zh-TW']);
});

test('ytparse：json3 字幕內容（每個詞有自己的時間）', () => {
  const cues = YT.timedText({ events: [
    { tStartMs: 0, dDurationMs: 200000 },
    { tStartMs: 640, dDurationMs: 8760, segs: [{ utf8: '無敵' }, { utf8: 'の', tOffsetMs: 600 }] },
    { tStartMs: 9000, dDurationMs: 10, aAppend: 1, segs: [{ utf8: '\n' }] },
  ] });
  assert.equal(cues.length, 1);
  assert.deepEqual(cues[0], { s: 0.64, e: 9.4, text: '無敵の', segs: [{ t: 0.64, text: '無敵' }, { t: 1.24, text: 'の' }] });
});

test('人工中文字幕當中文翻譯：照時間對到每行歌詞（含時間微調）', () => {
  const lines = LY.map((t, i) => ({ time: 5 + GAP[i], text: t }));
  const cues = LY.map((_, i) => ({ s: 7 + GAP[i], e: 9.5 + GAP[i], text: '中文' + i }));
  const r = CC.zhFromCues(lines, cues, 2);   // 歌詞延後 2 秒才對得上
  assert.equal(r.hit, LY.length);
  assert.equal(r.map[LY[3]], '中文3');
  // 時間完全不重疊就不用
  assert.equal(CC.zhFromCues(lines, cues.map(c => ({ ...c, s: c.s + 500, e: c.e + 500 })), 0), null);
});
