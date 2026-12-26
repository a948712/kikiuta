// 瀏覽器擴充功能：真的裝進 Chromium，在假的 YouTube 影片頁上走一遍。
// 用法：先 node extension/build.js chrome，再 node test/smoke/extension.js（要有 playwright 和 openssl）
// 背景程式的連線也要攔到，所以不用 Playwright 的 route，而是把所有網址都指到這裡開的 HTTPS 伺服器。
const { chromium } = require('playwright');
const a11y = require('./a11y');
const { execFileSync } = require('child_process');
const fs = require('fs'), https = require('https'), os = require('os'), path = require('path');

const EXT = path.join(__dirname, '..', '..', 'extension', 'dist', 'chrome');
const must = (v, msg) => { if (!v) throw new Error(msg); };
const LRC = '[00:00.00]夜空を見上げた\n[00:03.00]君の声が聞こえる\n[00:06.00]\n[00:08.00]夢を見ていた';
const PAGE = `<!doctype html><title>果てのない旅 - YouTube</title><body style="margin:0;background:#222">
<div id="movie_player" style="position:relative;width:960px;height:540px"><video class="html5-main-video" style="width:100%;height:100%"></video>
<div style="position:absolute;right:0;bottom:0"><div class="ytp-right-controls" style="height:48px;display:flex"><button class="ytp-button ytp-subtitles-button" style="width:48px">CC</button></div></div></div>
<ytd-watch-metadata><h1>果てのない旅</h1><ytd-channel-name><a>テスト歌手</a></ytd-channel-name></ytd-watch-metadata>
<script>fetch('/silence.wav').then(r => r.blob()).then((b) => { document.querySelector('video').src = URL.createObjectURL(b); });</script>`;

// 200 秒的無聲音檔：擴充功能的程式跟網頁互相看不到對方改過的 video 物件，所以要真的能播、能跳的檔案
const WAV = (() => { const n = 200 * 8000, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; })();
const asked = [];
function answer(host, url, body) {
  asked.push(host + url.pathname);
  if (url.pathname === '/silence.wav') return ['audio/wav', WAV];
  if (host === 'www.youtube.com') return ['text/html', PAGE];
  if (host === 'lrclib.net') return [{ id: 1, trackName: '果てのない旅', artistName: 'テスト歌手', albumName: 'A', duration: 200, syncedLyrics: LRC, plainLyrics: LRC.replace(/\[.*?\]/g, '') }];
  if (host === 'jisho.org') return { data: [{ slug: '空', is_common: true, jlpt: ['jlpt-n4'], japanese: [{ word: url.searchParams.get('keyword'), reading: 'よぞら' }], senses: [{ english_definitions: ['night sky'], parts_of_speech: ['Noun'] }] }] };
  if (host === 'translate.googleapis.com') return [url.searchParams.get('q').split('\n').map((x, i, a) => ['譯' + x + (i < a.length - 1 ? '\n' : '')])];
  if (host === 'api.deepseek.com') {
    const sys = body.messages[0].content;
    const text = /文法/.test(sys) ? { zh: '抬頭看夜空', parts: [{ jp: '夜空', kana: 'よぞら', role: '名詞' }], points: [] } : { word: '夜空', base: '夜空', reading: 'よぞら', meaning: '夜晚的天空', check: 'ok' };
    return { choices: [{ message: { content: JSON.stringify(text) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
  }
  return null;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ext-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=kikiuta-test', '-keyout', path.join(tmp, 'k.pem'), '-out', path.join(tmp, 'c.pem')], { stdio: 'ignore' });
  const srv = https.createServer({ key: fs.readFileSync(path.join(tmp, 'k.pem')), cert: fs.readFileSync(path.join(tmp, 'c.pem')) }, async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const host = req.headers.host.split(':')[0];
    let out = null;
    try { out = answer(host, new URL(req.url, 'https://' + host), chunks.length ? JSON.parse(Buffer.concat(chunks)) : null); } catch { /* 瀏覽器自己的連線（登入、更新檢查）：回 404 */ }
    const [type, body] = Array.isArray(out) && typeof out[0] === 'string' ? out : ['application/json', JSON.stringify(out || {})];
    res.writeHead(out ? 200 : 404, { 'Content-Type': type.startsWith('audio') ? type : type + '; charset=utf-8', 'Access-Control-Allow-Origin': '*' }).end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const c = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    channel: 'chromium', viewport: { width: 1280, height: 760 }, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${srv.address().port}`],
  });
  let bad = 0;
  const step = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { bad++; console.log('✗', name, e.message.split('\n')[0]); } };
  try {
    const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(sw.url()).host, db = (k) => sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key], k);
    const p = await c.newPage();
    p.on('pageerror', e => { bad++; console.log('✗ 影片頁錯誤', e.message); });
    await p.goto('https://www.youtube.com/watch?v=aaaaaaaaaaa');
    const jp = p.locator('#kikiuta-overlay .jp'), at = (t) => p.evaluate((x) => { document.querySelector('video').currentTime = x; }, t);
    await step('自動找歌詞，影片上出現有振假名的字幕', async () => {
      await jp.locator('ruby').first().waitFor({ timeout: 20000 });
      must(/夜空/.test(await jp.textContent()), await jp.textContent());
      must((await jp.locator('rt').allTextContents()).join().includes('よぞら'), '沒有振假名');
    });
    await step('跟著播放時間換行，間奏時字幕消失', async () => {
      await at(3.5); await p.waitForTimeout(300); must(/君/.test(await jp.textContent()), '沒有換到第二行');
      await at(6.5); await p.waitForTimeout(300); must(!await p.locator('#kikiuta-overlay .box').isVisible(), '間奏還有字幕');
      await at(0.5); await p.waitForTimeout(300);
    });
    await step('點字幕查字典、加入單字本', async () => {
      await jp.locator('.w').first().click();
      const pop = p.locator('#kikiuta-overlay .pop'); await pop.getByText('night sky').first().waitFor({ timeout: 8000 });
      must(/譯/.test(await pop.textContent()), '沒有中文意思');
      await pop.locator('.add').click(); await p.waitForTimeout(200);
      const v = Object.values(await db('vocab')); must(v.length === 1 && v[0].line === '夜空を見上げた', JSON.stringify(v));
      await pop.locator('.ibtn').click();
    });
    await step('「聴」按鈕的選單：中文翻譯、時間微調', async () => {
      await p.locator('.kikiuta-btn').click();
      const menu = p.locator('#kikiuta-overlay .menu'); must(/有歌詞/.test(await menu.textContent()), await menu.textContent());
      await menu.getByText('中文翻譯').click();
      await p.locator('#kikiuta-overlay .zh').filter({ hasText: '譯' }).waitFor({ timeout: 8000 });
      await menu.getByLabel('歌詞延後 0.1 秒').click(); await p.waitForTimeout(500);
      must((await db('song:aaaaaaaaaaa')).offset === 0.1, '沒有存時間微調');
      await p.locator('.kikiuta-btn').click();
    });
    const tab = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.youtube.com/*' }))[0].id);
    const q = await c.newPage(); q.on('pageerror', e => { bad++; console.log('✗ 面板錯誤', e.message); });
    await q.goto(`chrome-extension://${id}/panel.html?tab=${tab}`);
    await step('完整面板：歌詞串有振假名和中文、跟著播放亮起來', async () => {
      await q.locator('#list li ruby').first().waitFor({ timeout: 15000 });
      must(await q.locator('#list li').count() === 4, '行數不對'); await q.locator('#list li.now').waitFor({ timeout: 4000 });
      await q.click('#zhBtn'); await q.locator('#list .zh').first().waitFor({ timeout: 4000 });
    });
    await step('設定 AI 金鑰後可以用文法解說；金鑰不放在影片頁讀得到的地方', async () => {
      await q.click('nav [data-tab=settings]'); await q.selectOption('#aiProv', 'deepseek'); await q.waitForTimeout(300);
      await q.fill('#aiKey', 'sk-extension-test'); await q.click('#aiSave'); await q.locator('#aiState.ok').waitFor({ timeout: 5000 });
      must(!JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null))).includes('sk-extension-test'), '金鑰放在 storage.local');
      await q.click('nav [data-tab=lyrics]'); await q.locator('#list .gbtn').first().click();
      await q.locator('#dBody').getByText('抬頭看夜空').waitFor({ timeout: 8000 });
    });
    await step('單字本、找歌詞的分頁', async () => {
      await q.click('nav [data-tab=vocab]'); must(await q.locator('#vList li').count() === 1, '單字本沒有字');
      await q.click('nav [data-tab=find]'); must(await q.locator('#fList li').count() === 1, '沒有搜尋結果');
    });
    await step('無障礙：面板每一頁的按鈕都有名字、字看得清楚（深淺色）', async () => {
      const bad = [];
      for (const colorScheme of ['light', 'dark']) {
        await q.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        for (const t of ['lyrics', 'find', 'vocab', 'settings']) { await q.click(`nav [data-tab=${t}]`); await q.waitForTimeout(300); bad.push(...await a11y.scan(q, `${colorScheme} ${t}`)); }
      }
      must(!bad.length, bad.join('；'));
    });
    await step('重新整理影片頁：用存好的歌詞，不重新搜尋', async () => {
      const n = asked.filter(x => x.startsWith('lrclib')).length;
      await p.reload(); await p.waitForFunction(() => document.querySelector('video').readyState > 0); await at(0.5); await jp.locator('ruby').first().waitFor({ timeout: 10000 });
      must(asked.filter(x => x.startsWith('lrclib')).length === n, '又搜尋了一次');
    });
    if (process.env.SHOT) { await p.bringToFront(); await p.screenshot({ path: path.join(process.env.SHOT, 'ext-video.png') }); await q.bringToFront(); await q.click('nav [data-tab=lyrics]'); await q.setViewportSize({ width: 420, height: 760 }); await q.screenshot({ path: path.join(process.env.SHOT, 'ext-panel.png') }); }
  } catch (e) { bad++; console.log('✗', e.message); } finally {
    await c.close(); srv.closeAllConnections(); srv.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(bad ? `extension：${bad} 個問題` : 'extension ok'); process.exit(bad ? 1 : 0);
})();
