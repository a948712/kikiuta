const test = require('node:test');
const assert = require('node:assert/strict');
const LyricClean = require('../src/core/lyricclean.ts');

test('LyricClean.clean extracts inline bracketed Chinese translations', () => {
  const lines = [
    { time: 1, text: '今日はもう帰ろうかな 【今天就先回去吧】' },
    { time: 2, text: '明日は晴れるかな 【明天會放晴嗎】' },
    { time: 3, text: '星を見上げて 【抬頭仰望星空】' },
  ];
  const res = LyricClean.clean(lines);
  assert.equal(res.removed, 3);
  assert.equal(res.lines[0].text, '今日はもう帰ろうかな');
  assert.equal(res.zh['今日はもう帰ろうかな'], '今天就先回去吧');
  assert.equal(res.zh['明日は晴れるかな'], '明天會放晴嗎');
});

test('LyricClean.clean does not strip English words or backing vocals from J-Pop lines', () => {
  const lines = [
    { time: 1, text: '君の heart が揺れる' },
    { time: 2, text: '夜空を照らす (Yeah)' },
    { time: 3, text: '輝く future へと (Oh)' },
    { time: 4, text: '走り出す my dream' },
    { time: 5, text: '止まらない beat (Forever)' },
  ];
  const res = LyricClean.clean(lines);
  assert.equal(res.removed, 0);
  assert.deepEqual(res.lines, lines);
});

test('LyricClean.clean strips alternating Chinese translation lines and pairs them', () => {
  const lines = [
    { time: 1, text: '夜に駆ける' },
    { time: 1, text: '奔向夜晚' },
    { time: 5, text: '沈むように溶けてゆくように' },
    { time: 5, text: '彷彿沉沒般彷彿融化般' },
  ];
  const res = LyricClean.clean(lines);
  assert.equal(res.removed, 2);
  assert.equal(res.lines.length, 2);
  assert.equal(res.zh['夜に駆ける'], '奔向夜晚');
  assert.equal(res.zh['沈むように溶けてゆくように'], '彷彿沉沒般彷彿融化般');
});

test('LyricClean keeps English chorus lines that follow Japanese lines', () => {
  const lines = [
    { time: 1, text: '夢の中で' },
    { time: 1.5, text: 'We can fly so high' },
    { time: 4, text: '君と歩いて' },
    { time: 4.6, text: 'Never let you go' },
    { time: 8, text: '夢の中 we can fly high' },
  ];
  const res = LyricClean.clean(lines);
  assert.equal(res.removed, 0);
  assert.deepEqual(res.lines, lines);
});

test('LyricClean still removes romaji lines and romaji tails', () => {
  assert.equal(LyricClean.isRomaji('kimi no na wa'), true);
  assert.equal(LyricClean.isRomaji('We can fly so high'), false);
  const lines = [
    { time: 1, text: '夜に駆ける' },
    { time: 1.3, text: 'yoru ni kakeru' },
    { time: 5, text: '君の名前を呼ぶ' },
    { time: 5.3, text: 'kimi no namae wo yobu' },
  ];
  const res = LyricClean.clean(lines);
  assert.equal(res.removed, 2);
  assert.deepEqual(res.lines.map(l => l.text), ['夜に駆ける', '君の名前を呼ぶ']);
});

test('空格後接純漢字詞的日文歌詞不會被當成中文翻譯刪掉', () => {
  const LC = require('../src/core/lyricclean.ts');
  const src = [
    { time: 1, text: '愛してる 永遠' }, { time: 5, text: '君の声 未来' },
    { time: 9, text: '夢を見た' }, { time: 12, text: '走り出す　明日' },
  ];
  const r = LC.clean(src);
  assert.equal(r.removed, 0);
  assert.deepEqual(r.lines.map(l => l.text), src.map(l => l.text));
  // 真的中文翻譯仍然會被拿掉
  const r2 = LC.clean([
    { time: 1, text: '愛してる / 我愛你' }, { time: 5, text: '君の声 / 你的聲音' }, { time: 9, text: '夢を見た / 做了個夢' },
  ]);
  assert.equal(r2.removed, 3);
  assert.equal(r2.zh['愛してる'], '我愛你');
});

test('沒有時間軸的歌詞：「誰」「誰？」「永遠 愛」這種日文短行不會被當成中文翻譯刪掉', () => {
  const lines = ['君は 誰', 'あなたは', '誰', '教えてよ', '誰？', '夢の中で', '永遠 愛'].map(text => ({ time: null, text }));
  const res = LyricClean.clean(lines);
  assert.deepEqual(res.lines.map(l => l.text), ['君は 誰', 'あなたは', '誰', '教えてよ', '誰？', '夢の中で', '永遠 愛']);
  assert.equal(res.removed, 0);
});

test('中文翻譯行裡有「的」「你」照樣認得出來；日文的「〜的」不算', () => {
  const lines = ['夜に駆ける', '奔向夜晚', '沈むように', '我的心', '君の声', '你是誰'].map(text => ({ time: null, text }));
  const res = LyricClean.clean(lines);
  assert.deepEqual(res.lines.map(l => l.text), ['夜に駆ける', '沈むように', '君の声']);
  assert.equal(res.zh['沈むように'], '我的心');
  assert.equal(LyricClean.splitTail('想いは 運命的'), null);
});

test('splitTail：很長、很多空白的一行不會卡住', () => {
  const t0 = Date.now();
  assert.equal(LyricClean.splitTail('あ' + ' 1'.repeat(40000)), null);
  assert.equal(LyricClean.splitTail('あ' + ' 1'.repeat(900)) !== undefined, true);
  assert.ok(Date.now() - t0 < 500);
  // 一般情況照舊
  assert.deepEqual(LyricClean.splitTail('君の名前を呼ぶ / 呼喚你的名字').tail, '呼喚你的名字');
});

test('日文、拼音、中文三行一組：拼音和中文都拿掉，中文存成翻譯', () => {
  const lines = [['夜に駆ける', 'yoru ni kakeru', '奔向夜晚'], ['君の名前を呼ぶ', 'kimi no namae wo yobu', '呼喚你的名字']]
    .flatMap((g, i) => g.map(text => ({ time: i * 4, text })));
  const res = LyricClean.clean(lines);
  assert.deepEqual(res.lines.map(l => l.text), ['夜に駆ける', '君の名前を呼ぶ']);
  assert.deepEqual(res.zh, { '夜に駆ける': '奔向夜晚', '君の名前を呼ぶ': '呼喚你的名字' });
});

test('翻譯都標同一個時間：很短的中文、英文行和漢字行下面的中文也是翻譯', () => {
  const lines = [['夜に駆ける', '奔向夜晚'], ['さよなら', '再見'], ['君の声', '你的聲音'], ['I love you', '我愛你'], ['桜吹雪', '櫻花飛舞']]
    .flatMap((g, i) => g.map(text => ({ time: i * 4, text })));
  const res = LyricClean.clean(lines);
  assert.deepEqual(res.lines.map(l => l.text), ['夜に駆ける', 'さよなら', '君の声', 'I love you', '桜吹雪']);
  assert.equal(res.zh['さよなら'], '再見');
  assert.equal(res.zh['桜吹雪'], '櫻花飛舞');
});

test('很長的怪字串不會卡住（括號、tsutsutsu…）', () => {
  const t0 = Date.now();
  LyricClean.splitTail('あ' + '(a'.repeat(100000));
  LyricClean.jaRatio('['.repeat(100000));
  LyricClean.isRomaji('a ' + 'tsu'.repeat(40) + 'q');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(LyricClean.isRomaji('tsuki ga kirei desu ne'), true);
});

test('只有一兩行的【間奏】【合唱】是標記，不是中文翻譯；真的中文句子照樣認得', () => {
  const base = ['君の声が聞こえる', '走り出す明日へ', '夢を見ていた', 'あの日の空は青くて', '涙がこぼれた', '手を伸ばして', 'もう一度だけ', 'さよならは言わない'];
  const run = (add) => LyricClean.clean(base.map((text, i) => ({ time: i * 4, text: text + (add[i] ? ` 【${add[i]}】` : '') })));
  let r = run({ 2: '間奏' });
  assert.deepEqual(r.zh, {});
  assert.equal(r.lines[2].text, '夢を見ていた 【間奏】');
  assert.deepEqual(run({ 1: '合唱', 5: '全員合唱' }).zh, {});
  r = run({ 2: '你說過的夢', 4: '眼淚' });
  assert.deepEqual(r.zh, { '夢を見ていた': '你說過的夢' });
  assert.equal(r.lines[2].text, '夢を見ていた');
  // 大部分的行都有【】：短的也是翻譯
  assert.equal(run({ 0: '你的聲音', 1: '奔向明天', 2: '夢', 3: '藍天', 4: '眼淚' }).zh['涙がこぼれた'], '眼淚');
});

test('附的翻譯要蓋到一半以上的日文行，才能當成整首的翻譯（英文行不算缺）', () => {
  const ja = ['君の声', '夢を見た', '走り出す', '手を伸ばす'];
  assert.equal(LyricClean.enough(ja, { '君の声': '你的聲音' }), false);
  assert.equal(LyricClean.enough(ja, { '君の声': '你的聲音', '夢を見た': '做了夢' }), true);
  assert.equal(LyricClean.enough([...ja, 'I love you', 'Forever', 'Oh yeah', ''], { '君の声': 'a', '夢を見た': 'b', '走り出す': 'c' }), true);
  assert.equal(LyricClean.enough(['', 'La la la'], {}), true);
});
