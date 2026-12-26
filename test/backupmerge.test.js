const test = require('node:test');
const assert = require('node:assert');
const { mergeVal, bkAllowed, validate, restoreValue } = require('../src/core/backupmerge.ts');

const NOW = 1_800_000_000_000;

test('vocab：比更新時間，備份裡多的補回來', () => {
  const m = mergeVal('vocab', { a: { w: 'a', upd: 2, m: 'new' } }, { a: { w: 'a', upd: 1, m: 'old' }, b: { w: 'b', upd: 1 } });
  assert.strictEqual(m.a.m, 'new');
  assert.ok(m.b);
});

test('vocab：字串或未來的 upd 不算（被改過的備份不能永遠贏）', () => {
  for (const upd of ['9999999999999', 9999999999999]) {
    const r = restoreValue('vocab', { a: { w: 'a', upd: 1, m: 'cur' } }, { a: { w: 'a', upd, m: 'bak' } }, NOW);
    assert.strictEqual(r.value.a.m, 'cur');
  }
});

test('vocab：null、字串、沒有 w 的卡不還原', () => {
  const r = validate('vocab', { x: null, y: 's', z: { m: 1 }, ok: { w: 'ok', due: 'x' } }, NOW);
  assert.deepStrictEqual(Object.keys(r.value), ['ok']);
  assert.strictEqual(r.bad, 3);
  assert.strictEqual(r.value.ok.due, 0);   // 壞掉的 due：當成現在該複習
});

test('vocab：沒有 upd 的舊資料用 added 比', () => {
  const m = mergeVal('vocab', { a: { w: 'a', added: 50, m: 'cur' } }, { a: { w: 'a', upd: 10, m: 'bak' } });
  assert.strictEqual(m.a.m, 'cur');
});

test('library：取比較新的時間軸；沒有 lrc 的歌不還原', () => {
  assert.strictEqual(mergeVal('library', { v: { upd: 5, lrc: 'A' } }, { v: { upd: 9, lrc: 'B' } }).v.lrc, 'B');
  const r = validate('library', { v: { lrc: 'x' }, bad: { title: 't' } }, NOW);
  assert.deepStrictEqual(Object.keys(r.value), ['v']);
});

test('stats：每日取大的數字、補上備份裡的歌', () => {
  const m = mergeVal('stats', { days: { d: { listen: 5 } }, songs: {} }, { days: { d: { listen: 9, tries: 1 } }, songs: { s: { listen: 3 } } });
  assert.deepStrictEqual(m.days.d, { listen: 9, tries: 1 });
  assert.ok(m.songs.s);
});

test('stats：備份裡的歌是 null 不會出錯', () => {
  const r = restoreValue('stats', { days: {}, songs: {} }, { days: {}, songs: { s: null } }, NOW);
  assert.ok(!r.value.songs.s);
  assert.strictEqual(r.bad, 1);
  assert.doesNotThrow(() => mergeVal('stats', { days: {}, songs: {} }, { songs: { s: null } }));
});

test('stats 整筆格式不對：不還原', () => {
  assert.strictEqual(restoreValue('stats', null, 'x', NOW).value, undefined);
  assert.strictEqual(restoreValue('vocab', null, ['a'], NOW).value, undefined);
});

test('聽寫成績：同一行取比較好的', () => {
  assert.strictEqual(mergeVal('dict:x', { k: 'shown' }, { k: 'ok' }).k, 'ok');
  assert.strictEqual(mergeVal('dict:x', { k: 'ok' }, { k: 'shown' }).k, 'ok');
});

test('歌單：同名的歌單兩邊的歌合在一起', () => {
  const m = mergeVal('playlists', { lists: { A: ['x'] } }, { lists: { A: ['x', 'y'], B: ['z'] } });
  assert.deepStrictEqual(m.lists.A, ['x', 'y']);
  assert.deepStrictEqual(m.lists.B, ['z']);
});

test('重複還原同一份備份：結果不變', () => {
  const cases = [
    ['vocab', { a: { w: 'a', upd: 2 } }, { a: { w: 'a', upd: 1 }, b: { w: 'b', upd: 1 } }],
    ['stats', { days: { d: { listen: 5 } }, songs: {} }, { days: { d: { listen: 9 } }, songs: { s: { listen: 3 } } }],
    ['playlists', { lists: { A: ['x'] } }, { lists: { A: ['x', 'y'] } }],
    ['dict:x', { k: 'shown' }, { k: 'ok', j: 'retry' }],
  ];
  for (const [k, cur, bak] of cases) {
    const once = mergeVal(k, cur, bak);
    assert.deepStrictEqual(mergeVal(k, once, bak), once, k);
  }
});

test('bkAllowed：歌單匯入的歌名要能還原；AI 金鑰不行', () => {
  assert.strictEqual(bkAllowed('plMeta'), true);
  assert.strictEqual(bkAllowed('titleAi'), true);
  assert.strictEqual(bkAllowed('aiAlignAuto'), true);
  assert.strictEqual(bkAllowed('dict:'), false);
  assert.strictEqual(bkAllowed('dict:' + 'x'.repeat(80)), false);
  assert.strictEqual(bkAllowed('webAiCfg'), false);
  assert.strictEqual(bkAllowed('dict:abc'), true);
});

test('plMeta：衝突時保留目前的', () => {
  const m = mergeVal('plMeta', { a: { title: 'cur' } }, { a: { title: 'bak' }, b: { title: 'b' } });
  assert.strictEqual(m.a.title, 'cur');
  assert.strictEqual(m.b.title, 'b');
});

test('外觀、字幕位置：目前的跟預設值一樣（舊版一開程式就會存）就用備份的，自己改過的留著', () => {
  const def = { sub: 1, list: 1, color: '#ffffff' }, bak = { sub: 1.4, list: 1.2, color: '#ff0000' };
  assert.deepStrictEqual(restoreValue('look', { ...def }, bak, NOW, def).value, bak);
  assert.deepStrictEqual(restoreValue('look', { ...def, sub: 2 }, bak, NOW, def).value, { sub: 2, list: 1.2, color: '#ff0000' });
  assert.deepStrictEqual(restoreValue('look', null, bak, NOW, def).value, bak);
  assert.strictEqual(restoreValue('subPos', 'below', 'overlay', NOW, 'below').value, 'overlay');
  assert.strictEqual(restoreValue('subPos', 'list', 'overlay', NOW, 'below').value, 'list');
  assert.deepStrictEqual(restoreValue('subXY', null, { x: 30, y: 20 }, NOW).value, { x: 30, y: 20 });
  assert.strictEqual(restoreValue('theme', 'dark', 'light', NOW).value, 'dark');   // 其他設定照舊：目前的優先
});
