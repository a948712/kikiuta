const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { isPrivateIp, resolvePublicUrl } = require('../lib/ssrf');
const { htmlToLines } = require('../lib/web');
const { pickJson, aiParse, createAiService } = require('../lib/ai');

test('SSRF protection blocks private IPv4, IPv6, IPv4-mapped IPv6, and private DNS resolutions', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('172.16.5.1'), true);
  assert.equal(isPrivateIp('192.168.1.1'), true);
  assert.equal(isPrivateIp('100.64.0.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('fe80::1'), true);
  assert.equal(isPrivateIp('fc00::1'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('2606:4700:4700::1111'), false);

  await assert.rejects(() => resolvePublicUrl('http://127.0.0.1/secret'), /blocked/);
  await assert.rejects(() => resolvePublicUrl('http://2130706433/secret'), /blocked/);
  await assert.rejects(() => resolvePublicUrl('http://[::ffff:127.0.0.1]/secret'), /blocked/);
  await assert.rejects(() => resolvePublicUrl('file:///etc/passwd'), /blocked/);
  await assert.rejects(
    () => resolvePublicUrl('https://evil.example/', async () => [{ address: '127.0.0.1', family: 4 }]),
    /blocked/
  );
  const ok = await resolvePublicUrl('https://example.com/', async () => [{ address: '93.184.216.34', family: 4 }]);
  assert.equal(ok.url.hostname, 'example.com');
});

test('htmlToLines handles nested nav/script and truncated trailing scripts safely', () => {
  const html = `
    <title>Test &amp; Page</title>
    <nav><nav>Menu</nav>Links</nav>
    <p>第一行歌詞</p>
    <p>第二行歌詞</p>
    <script>var secret = "should not appear";
  `;
  const res = htmlToLines(html);
  assert.equal(res.title, 'Test & Page');
  assert.deepEqual(res.lines, ['第一行歌詞', '第二行歌詞']);
});

test('pickJson extracts balanced JSON even with surrounding braces in prose', () => {
  const txt = '說明：{這不是JSON}\n```json\n{"meaning":"測試 {括號} 成功","best":"1-1"}\n```\n備註 {end}';
  const parsed = pickJson(txt);
  assert.deepEqual(parsed, { meaning: '測試 {括號} 成功', best: '1-1' });
});

test('aiParse parses numbered lines with optional chunk offset', () => {
  const out = aiParse('201|第一行\n202｜第二行', 2, 200);
  assert.deepEqual(out, ['第一行', '第二行']);
});

test('aiService encrypts keys via safeStorage and still reads legacy plaintext keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-ai-test-'));
  try {
    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from('ENC:' + s, 'utf8'),
      decryptString: (b) => b.toString('utf8').replace(/^ENC:/, ''),
    };
    const svc = createAiService({ getUserDataDir: () => dir, safeStorage: fakeSafeStorage });
    svc.aiSave({ provider: 'gemini', geminiKey: 'AIza-secret-123' });

    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'ai.json'), 'utf8'));
    assert.ok(disk.geminiKey.startsWith('enc:'));
    assert.equal(disk.geminiKey.includes('AIza-secret-123'), false);

    const loaded = svc.aiLoad();
    assert.equal(loaded.geminiKey, 'AIza-secret-123');

    // Legacy plaintext compatibility
    fs.writeFileSync(path.join(dir, 'ai.json'), JSON.stringify({ provider: 'claude', claudeKey: 'sk-ant-legacy' }));
    assert.equal(svc.aiLoad().claudeKey, 'sk-ant-legacy');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI 金鑰暫時解不開時，存檔不會把加密的金鑰清空', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ai-'));
  let ok = true;
  const ss = {
    isEncryptionAvailable: () => ok,
    encryptString: (s) => Buffer.from('X' + s),
    decryptString: (b) => { if (!ok) throw new Error('locked'); return b.toString().slice(1); },
  };
  const svc = createAiService({ getUserDataDir: () => dir, safeStorage: ss });
  svc.aiSave({ geminiKey: 'AIzaSECRET' });
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'ai.json'), 'utf8')).geminiKey;
  ok = false;
  const c = svc.aiLoad();
  assert.equal(c.geminiKey, '');
  c.last = { gemini: { model: 'x' } };
  svc.aiSave(c);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'ai.json'), 'utf8')).geminiKey, before);
  ok = true;
  assert.equal(svc.aiLoad().geminiKey, 'AIzaSECRET');
  // 使用者自己刪除（null）才真的刪
  const c2 = svc.aiLoad(); c2.geminiKey = null; svc.aiSave(c2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'ai.json'), 'utf8')).geminiKey, undefined);
});

test('SSRF：NAT64、6to4、IPv4 相容、測試網段也會擋', () => {
  for (const ip of ['64:ff9b::7f00:1', '2002:7f00:1::', '::127.0.0.1', '198.18.0.1', '192.0.2.5', 'ff02::1', '2001:db8::1'])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['::ffff:8.8.8.8', '2002:808:808::', '64:ff9b::808:808'])
    assert.equal(isPrivateIp(ip), false, ip);
});

test('搜尋結果解析：Bing、DuckDuckGo 的網頁格式', () => {
  const { parseBing, parseDdg } = require('../lib/web');
  const bing = fs.readFileSync(path.join(__dirname, 'fixtures', 'bing.html'), 'utf8');
  const ddg = fs.readFileSync(path.join(__dirname, 'fixtures', 'ddg.html'), 'utf8');
  assert.deepEqual(parseBing(bing).map(x => x[0]), ['https://example.com/a', 'https://example.org/b']);
  assert.deepEqual(parseDdg(ddg).map(x => x[0]), ['https://example.net/c']);
});

test('學習資料存檔：一個 key 一個檔案、大小寫不同的影片 ID 不會撞名、刪除', async () => {
  const { createDataStore } = require('../lib/datastore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-data-'));
  const a = createDataStore({ getUserDataDir: () => dir });
  const r = await a.apply({ set: { 'zh:abcDEF12345': '{"x":1}', 'zh:abcdef12345': '{"x":2}', 'furiFix:*': '{}' }, migrated: true });
  assert.deepEqual(r.failed, []);
  assert.equal(r.n, 3);
  const b = createDataStore({ getUserDataDir: () => dir });
  const m = b.load();
  assert.equal(m.get('zh:abcDEF12345'), '{"x":1}');
  assert.equal(m.get('zh:abcdef12345'), '{"x":2}');
  assert.equal(m.get('furiFix:*'), '{}');
  assert.equal(b.isMigrated(), true);
  await b.apply({ del: ['zh:abcdef12345'] });
  assert.equal(createDataStore({ getUserDataDir: () => dir }).load().has('zh:abcdef12345'), false);
});

test('學習資料存檔：長 key、格式不對的 key、殘留暫存檔、同一個 key 連續寫入的順序', async () => {
  const { createDataStore } = require('../lib/datastore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-data-'));
  const a = createDataStore({ getUserDataDir: () => dir });
  const long = 'zhsrc:' + '長'.repeat(60);
  const r = await a.apply({ set: { [long]: '"L"', ['x'.repeat(300)]: '"too long"', ok: 5 } });
  assert.deepEqual(r.failed, []);
  assert.equal(r.bad.length, 2);
  fs.writeFileSync(path.join(dir, 'data', 'deadbeef.json.123.tmp'), 'half');
  await Promise.all([1, 2, 3, 4, 5].map(i => a.apply({ set: { seq: String(i) } })));
  const b = createDataStore({ getUserDataDir: () => dir });
  const m = b.load();
  assert.equal(m.get(long), '"L"');
  assert.equal(m.get('seq'), '5');
  assert.equal(fs.readdirSync(path.join(dir, 'data')).some(n => n.endsWith('.tmp')), false);
});

test('學習資料存檔：改動會通知主程式（外觀設定要馬上套用），通知出錯不影響存檔', async () => {
  const { createDataStore } = require('../lib/datastore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-data-'));
  const seen = [];
  const a = createDataStore({ getUserDataDir: () => dir, onChange: (k, raw) => { seen.push([k, raw]); if (k === 'boom') throw new Error('x'); } });
  const r = await a.apply({ set: { theme: '"dark"', boom: '1' }, del: ['nothing'] });
  assert.deepEqual(r.failed, []);
  await a.apply({ del: ['theme'] });
  assert.deepEqual(seen, [['theme', '"dark"'], ['boom', '1'], ['theme', null]]);
  assert.equal(createDataStore({ getUserDataDir: () => dir }).load().get('boom'), '1');
});

test('學習資料存檔：檔案被短暫鎖住（EPERM）時會重試', async () => {
  const { withRetry } = require('../lib/datastore');
  let n = 0;
  const v = await withRetry(async () => { if (++n < 3) { const e = new Error('locked'); e.code = 'EPERM'; throw e; } return 'ok'; });
  assert.equal(v, 'ok');
  assert.equal(n, 3);
  await assert.rejects(withRetry(async () => { const e = new Error('no'); e.code = 'ENOSPC'; throw e; }), /no/);
});

test('學習資料：每天自動備份一次、保留 7 天、可以還原（還原前先另存目前的）', async () => {
  const { createDataStore } = require('../lib/datastore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-data-'));
  let day = new Date(2026, 11, 1);
  const a = createDataStore({ getUserDataDir: () => dir, now: () => day });
  assert.equal(a.dailyBackup(), null);   // 還沒有資料
  await a.apply({ set: { vocab: '{"夢":1}' } });
  assert.equal(a.dailyBackup(), '2026-12-01');
  assert.equal(a.dailyBackup(), null);   // 同一天只備份一次
  for (let i = 2; i <= 10; i++) { day = new Date(2026, 11, i); a.dailyBackup(); }
  const names = a.listBackups().map(b => b.name);
  assert.equal(names.length, 7);
  assert.equal(names[0], '2026-12-10');
  await a.apply({ set: { vocab: '{}', extra: '1' } });
  const r = await a.restoreBackup('2026-12-10');
  assert.deepEqual(r.failed, []);
  const m = createDataStore({ getUserDataDir: () => dir }).load();
  assert.equal(m.get('vocab'), '{"夢":1}');
  assert.equal(m.has('extra'), false);
  assert.ok(a.listBackups().some(b => /before-restore/.test(b.name)));
  await assert.rejects(a.restoreBackup('../etc'), /名稱/);
});

test('AI：自動模式不先用 Opus；補翻漏行的提示編號照原本行號', () => {
  const { AUTO_ORDER, aiPromptPick, aiParse } = require('../lib/ai');
  assert.notEqual(AUTO_ORDER.claude.full[0], 'claude-opus-5-5');
  assert.equal(AUTO_ORDER.claude.quick[0], 'claude-haiku-5-5');
  const p = aiPromptPick([[4, '夢を見た'], [9, '明日へ']], 'x', 'y');
  assert.match(p, /^5\|夢を見た$/m);
  assert.match(p, /^10\|明日へ$/m);
  const out = aiParse('5|做了夢\n10|往明天', 12, 0);
  assert.equal(out[4], '做了夢');
  assert.equal(out[9], '往明天');
});

test('網頁轉文字：一堆沒關的 <、<script、<rt> 不會讓程式卡住（以前 20 萬個 < 要 14 秒）', () => {
  const t0 = Date.now();
  htmlToLines('<'.repeat(400000));
  htmlToLines('<script '.repeat(50000));
  htmlToLines('<rt>a'.repeat(80000));
  assert.ok(Date.now() - t0 < 2000, `花了 ${Date.now() - t0} 毫秒`);
  const r = htmlToLines('<title>歌詞</title><p><ruby>夢<rt>ゆめ</rt></ruby>を<ruby>見<rp>(</rp><rt><span>み</span></rt><rp>)</rp></ruby>た</p><p>a < b</p>');
  assert.equal(r.title, '歌詞');
  assert.deepEqual(r.lines, ['夢を見た', 'a b']);
});

test('AI 花費：Claude 讀快取用各模型的快取價、Gemini 優惠期結束自動改價、DeepSeek 離峰價', () => {
  const { costOf, priceOf } = require('../lib/ai');
  // Sonnet 5.5：一般輸入 100 × $2 + 讀快取 50 × $0.10 + 輸出 20 × $10
  assert.equal(Math.round(costOf('claude-sonnet-5-5', 150, 20, 50, 0) * 1e9), 405000);
  assert.equal(priceOf('gemini-3.8-flash', new Date('2026-12-31T12:00:00Z')).in, 0.75);
  assert.equal(priceOf('gemini-3.8-flash', new Date('2027-01-02T00:00:00Z')).in, 1.5);
  const sat = new Date('2026-12-19T02:00:00Z');   // 星期六：離峰
  assert.equal(priceOf('deepseek-flash', sat).in, 0.15);
  assert.equal(priceOf('deepseek-flash', sat).cacheRead, 0.003);
  assert.equal(priceOf('deepseek-flash', new Date('2026-12-16T02:00:00Z')).in, 0.30);   // 星期三 UTC 02:00：尖峰
  assert.equal(priceOf('nope'), null);
});

test('AI 講解（/ai/explain）：把答錯的字送給 AI，回傳整理好的講解', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-explain-'));
  const realFetch = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, init) => {
    sent = { url: String(url), body: JSON.parse(init.body) };
    const content = JSON.stringify({
      words: [{ word: 'だけ', kana: 'だけ', meaning: '只有', explain: '副助詞', mistake: '「だげ」不是日文的詞，濁音聽錯了' }],
      zh: '只有說了再見', parts: [{ jp: 'さよなら', kana: '', role: '再見' }], points: [{ pattern: '～だけ', jlpt: 'N5', explain: '只' }], tip: '注意清濁音',
    });
    return new Response(JSON.stringify({ model: 'deepseek-chat', choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const svc = createAiService({ getUserDataDir: () => dir, safeStorage: null });
    svc.aiSave({ provider: 'deepseek', deepseekKey: 'sk-test' });
    const { EventEmitter } = require('events');
    const req = new EventEmitter(); req.method = 'POST';
    const res = new EventEmitter(); let out = '';
    Object.assign(res, { writableEnded: false, destroyed: false, writeHead() {}, end(s) { out = s; this.writableEnded = true; } });
    const p = svc.aiRoute('/ai/explain', req, res);
    req.emit('data', Buffer.from(JSON.stringify({ line: 'さよならだけだった', words: [{ word: 'だけ', wrong: ['だげ'] }] })));
    req.emit('end');
    await p;
    const j = JSON.parse(out);
    assert.equal(j.error, undefined, j.error);
    assert.equal(j.e.words[0].word, 'だけ');
    assert.match(j.e.words[0].mistake, /だげ/);
    assert.equal(j.e.zh, '只有說了再見');
    assert.equal(j.e.points[0].jlpt, 'N5');
    // 送出去的提示有帶學生的錯答案
    assert.match(JSON.stringify(sent.body.messages), /學生答成：だげ/);
  } finally {
    globalThis.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
