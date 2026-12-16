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

test('學習資料存檔：一個 key 一個檔案、大小寫不同的影片 ID 不會撞名、刪除', () => {
  const { createDataStore } = require('../lib/datastore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-data-'));
  const a = createDataStore({ getUserDataDir: () => dir });
  a.apply({ set: { 'zh:abcDEF12345': '{"x":1}', 'zh:abcdef12345': '{"x":2}', 'furiFix:*': '{}' }, migrated: true });
  const b = createDataStore({ getUserDataDir: () => dir });
  const m = b.load();
  assert.equal(m.get('zh:abcDEF12345'), '{"x":1}');
  assert.equal(m.get('zh:abcdef12345'), '{"x":2}');
  assert.equal(m.get('furiFix:*'), '{}');
  assert.equal(b.isMigrated(), true);
  b.apply({ del: ['zh:abcdef12345'] });
  assert.equal(createDataStore({ getUserDataDir: () => dir }).load().has('zh:abcdef12345'), false);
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
