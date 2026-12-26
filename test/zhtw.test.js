const test = require('node:test');
const assert = require('node:assert');
const ZhTw = require('../src/core/zhtw.ts');

test('ZhTw.text 簡體轉成台灣的繁體', () => {
  for (const [a, b] of [
    ['我们在这个世界里相遇', '我們在這個世界裡相遇'],
    ['头发随风飘散', '頭髮隨風飄散'],
    ['后来发现一只猫睡着了', '後來發現一隻貓睡著了'],
    ['这只是开始，那只猫也只是路过', '這只是開始，那隻貓也只是路過'],
    ['擦干眼泪，为你干杯', '擦乾眼淚，為你乾杯'],
    ['终于飞向天空', '終於飛向天空'],
    ['对于思念的人', '對於思念的人'],
    ['钟声响起，太阳升起', '鐘聲響起，太陽升起'],
    ['站在舞台上，台风来了', '站在舞台上，颱風來了'],
    ['想念的人，观念的落差', '想念的人，觀念的落差'],
    ['复杂的心情反复重复', '複雜的心情反覆重複'],
  ]) assert.equal(ZhTw.text(a), b);
});

test('ZhTw 不動本來就是繁體的字', () => {
  for (const s of ['皇后站在后里的月台', '我只是想和你在一起', '乾淨的樹幹', '公里', '回憶著我們的歌', '心裏着火', '', 'I love you']) assert.equal(ZhTw.text(s), s);
  const m = { '君を見る': '看著你', '空': '天空' };
  assert.equal(ZhTw.map(m), m);          // 沒有要轉的：回原本那個物件
});

test('ZhTw.map 整份是簡體時，沒有簡體專用字的行也要轉；日文（鍵）不動', () => {
  const r = ZhTw.map({ '国へ帰る': '回到祖国', '僕の心': '我的心里', '会いたい': '想见你', '髪': '长发' });
  assert.deepEqual(r, { '国へ帰る': '回到祖國', '僕の心': '我的心裡', '会いたい': '想見你', '髪': '長髮' });
  // 繁體的翻譯裡混了一行簡體：只轉那一行，別行的「后」「里」不動
  const t = ZhTw.map({ a: '皇后的眼淚', b: '這裡離你三公里遠', c: '我们说好了' });
  assert.deepEqual(t, { a: '皇后的眼淚', b: '這裡離你三公里遠', c: '我們說好了' });
});

test('ZhTw 翻譯裡夾的日文不轉', () => {
  assert.equal(ZhTw.text('会いたい'), '会いたい');
  assert.equal(ZhTw.text('国の歌'), '国の歌');
  assert.equal(ZhTw.text('她说「会いたい」然后离开'), '她說「会いたい」然後離開');
  assert.equal(ZhTw.text('这个词是“学ぶ”的意思'), '這個詞是“学ぶ”的意思');
});

test('ZhTw.answer 只轉 AI 的中文說明，日文欄位不動', () => {
  const r = ZhTw.answer({ ai: { word: '会う', base: '会う', reading: 'あう', meaning: '见面', explain: '动词「会う」的意思', best: '1-1' }, model: 'x', usage: { usd: 0.1 } });
  assert.deepEqual(r, { ai: { word: '会う', base: '会う', reading: 'あう', meaning: '見面', explain: '動詞「会う」的意思', best: '1-1' }, model: 'x', usage: { usd: 0.1 } });
  assert.equal(ZhTw.answer(null), null);
  assert.deepEqual(ZhTw.answer({ zh: '在国会见面', points: [{ pattern: '〜会', explain: '学会、国会' }] }).points, [{ pattern: '〜会', explain: '学会、国会' }]);
});

test('ZhTw 很長的內容不會卡住', () => {
  const t0 = Date.now();
  ZhTw.text('我们说'.repeat(20000));
  ZhTw.text('这' + '「あ'.repeat(5000));
  ZhTw.text('这' + '漢'.repeat(20000));
  ZhTw.text('这' + '漢あ'.repeat(8000));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});
