// 畫面冒煙測試：npm run smoke（需要先 npm i -D playwright，並 npx playwright install chromium）
// 用假的 YouTube 播放器和假的網路資料，把主要流程點一遍，抓畫面上的程式錯誤。
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-smoke-'));
process.env.SMOKE_DATA = DATA;
require('./server');
const FAKE_YT = `
window.YT = { loaded: 1, Player: class {
  constructor(id, o) { this.o = o; this.t = 0; this.st = -1; this.vid = null; this.rate = 1;
    const el = document.getElementById(id); const f = document.createElement('iframe'); f.id = id; el.replaceWith(f);
    setTimeout(() => o.events.onReady({ target: this }), 10); }
  _set(s) { this.st = s; this.o.events.onStateChange({ data: s }); }
  cueVideoById(v) { this.vid = v; this.t = 0; setTimeout(() => this._set(5), 10); }
  playVideo() { this._set(1); } pauseVideo() { this._set(2); } stopVideo() { this._set(-1); }
  seekTo(t) { this.t = t; } getCurrentTime() { return this.t; } getPlayerState() { return this.st; }
  getDuration() { return 200; } getVideoData() { return { title: 'YOASOBI「アイドル」 Official Music Video', author: 'Ayase / YOASOBI' }; }
  setPlaybackRate(r) { this.rate = r; } getPlaybackRate() { return this.rate; } destroy() {}
} };
if (window.onYouTubeIframeAPIReady) window.onYouTubeIframeAPIReady();`;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.route(/^https:\/\/(www\.youtube\.com\/iframe_api|i\.ytimg\.com)/, r => r.request().url().includes('iframe_api')
    ? r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }) : r.fulfill({ status: 404, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const step = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { console.log('✗', name, e.message); errs.push(name); } };
  // 1. 舊版資料在 localStorage
  await p.goto('http://127.0.0.1:47615/lrc.js');
  await p.evaluate(() => {
    localStorage.setItem('library', JSON.stringify({ aaaaaaaaaaa: { title: '舊歌', lrc: '[00:01.00]夢を見ていた\n[00:05.00]君の声', offset: 0.5, upd: 1, info: { track: '舊歌', artist: '某人' } } }));
    localStorage.setItem('vocab', JSON.stringify({ 夢: { w: '夢', r: 'ゆめ', m: '夢想', added: 1, due: 0, ivl: 0, ease: 2.5, reps: 0 } }));
    localStorage.setItem('furiFix:*', JSON.stringify({}));
  });
  await p.goto('http://127.0.0.1:47615/');
  await p.waitForTimeout(1500);
  await step('舊資料搬到檔案', async () => {
    const files = fs.readdirSync(path.join(DATA, 'data'));
    if (!files.includes('.migrated') || files.length < 4) throw new Error(files.join(','));
  });
  await step('歌曲清單出現舊歌', async () => { const n = await p.$$eval('#library option', o => o.length); if (n !== 2) throw new Error(n); });
  await step('打開舊歌：歌詞與微調', async () => {
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(300);
    const n = await p.$$eval('#lyrics li', l => l.length); if (n !== 2) throw new Error('lines ' + n);
    const off = await p.textContent('#offsetVal'); if (!off.includes('+0.5')) throw new Error(off);
  });
  await step('切換所有分頁', async () => {
    for (const t of ['study', 'dict', 'vocab', 'stats', 'plist', 'settings', 'find', 'view']) {
      const el = await p.$(`[data-tab="${t}"]`); if (el && await el.isVisible()) { await el.click(); await p.waitForTimeout(150); }
    }
  });
  await step('單字本有舊單字', async () => {
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="vocab"]'); await p.waitForTimeout(200);
    const t = await p.textContent('#vList'); if (!t.includes('夢')) throw new Error(t);
  });
  await step('新影片：自動找歌詞且「空格＋漢字」沒有被刪', async () => {
    await p.click('[data-tab="view"]');
    await p.fill('#url', 'https://www.youtube.com/watch?v=ccccccccccc'); await p.click('#loadBtn');
    await p.waitForTimeout(1500);
    const t = await p.$$eval('#lyrics li .txt', l => l.map(x => x.textContent).join('|'));
    if (!t.includes('永遠') || !t.includes('明日')) throw new Error(t);
  });
  await step('手動調時間後換歌會詢問儲存', async () => {
    await p.click('[data-off="0.5"]').catch(async () => { const b = await p.$('[data-off]'); await b.click(); });
    await p.fill('#url', 'https://www.youtube.com/watch?v=ddddddddddd'); await p.click('#loadBtn');
    await p.waitForSelector('.askBox', { timeout: 2000 });
    await p.click('.askBox button.primary'); await p.waitForTimeout(500);
    const n = await p.$$eval('#library option', o => o.length); if (n !== 3) throw new Error('library ' + n);
  });
  await step('中文翻譯（Google）', async () => {
    await p.click('#transBtn'); await p.waitForTimeout(2500);
    const z = await p.$$eval('#lyrics .zh', l => l.length); if (!z) throw new Error('no zh');
  });
  await step('清掉 localStorage 重開，資料仍在（從檔案讀）', async () => {
    await p.evaluate(() => localStorage.clear());
    await p.waitForTimeout(300);
    await p.reload(); await p.waitForTimeout(1200);
    const n = await p.$$eval('#library option', o => o.length); if (n !== 3) throw new Error('library ' + n);
  });
  await step('斷詞與振假名', async () => {
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(4000);
    const r = await p.$$eval('#lyrics ruby', l => l.length); if (!r) throw new Error('no ruby');
  });
  await step('右鍵查字典', async () => {
    const box = await p.$('#lyrics li .txt ruby');
    const bb = await box.boundingBox();
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 4, { button: 'right' });
    await p.waitForTimeout(800);
    if (await p.$eval('#dictPop', e => e.hidden)) throw new Error('dict not shown');
  });
  await step('? 快捷鍵說明、對話框可用 Esc 關', async () => {
    // 點左邊欄的空白角落（不要點畫面正中間：那裡可能是影片，點了鍵盤焦點會跑進影片框）
    await p.click('#left', { position: { x: 4, y: 4 } }); await p.keyboard.press('Escape');
    await p.keyboard.type('?'); await p.waitForSelector('.askBox', { timeout: 1000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(100);
    if (await p.$('.askBox')) throw new Error('still open');
  });
  await step('聽寫分頁', async () => {
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="dict"]'); await p.waitForTimeout(300);
    const n = await p.$$eval('#dPool button', l => l.length); if (!n) throw new Error('no blocks');
  });
  await step('捲動歌詞出現「回到目前這行」', async () => {
    await p.click('[data-tab="view"]'); await p.hover('#lyrics'); await p.mouse.wheel(0, 200); await p.waitForTimeout(200);
    if (await p.$eval('#backToNow', e => e.hidden)) throw new Error('hidden');
  });
  const dataAll = () => p.evaluate(async () => (await (await fetch('/data/all', { headers: { 'X-App': 'lyrics-player' } })).json()).data);
  await step('單字本筆記：再打開時顯示原本的筆記，沒改就不會被清掉', async () => {
    await p.click('[data-tab="view"]'); await p.waitForTimeout(200);
    const rightClickWord = async () => {
      const box = await p.$('#lyrics li .txt ruby');
      const bb = await box.boundingBox();
      await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 4, { button: 'right' });
      await p.waitForTimeout(800);
    };
    await rightClickWord();
    await p.fill('#dpNote', '我的筆記'); await p.press('#dpNote', 'Enter'); await p.waitForTimeout(200);
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    await rightClickWord();
    const v = await p.inputValue('#dpNote'); if (v !== '我的筆記') throw new Error('note box: ' + v);
    await p.click('#dpAdd'); await p.waitForTimeout(400);
    const voc = JSON.parse((await dataAll()).vocab);
    if (!Object.values(voc).some(c => c.note === '我的筆記')) throw new Error(JSON.stringify(voc));
    await p.keyboard.press('Escape');
  });
  await step('關視窗前：沒存進歌曲清單的修改會先問；存好的資料都寫進檔案', async () => {
    await p.fill('#url', 'https://www.youtube.com/watch?v=eeeeeeeeeee'); await p.click('#loadBtn');
    await p.waitForTimeout(1500);
    await p.click('[data-off="0.5"]').catch(async () => { const b = await p.$('[data-off]'); await b.click(); });
    const a = await p.evaluate(() => window.__kkBeforeClose());
    if (a !== 'ask') throw new Error('first: ' + a);
    const b2 = await p.evaluate(() => window.__kkBeforeClose('save'));
    if (b2 !== 'ok') throw new Error('save: ' + b2);
    const lib = JSON.parse((await dataAll()).library);
    if (!lib.eeeeeeeeeee) throw new Error('not saved: ' + Object.keys(lib));
  });
  await step('刪除歌曲會先確認，按取消不會刪', async () => {
    const before = await p.$$eval('#library option', o => o.length);
    await p.selectOption('#library', 'eeeeeeeeeee'); await p.waitForTimeout(300);
    await p.click('#deleteBtn'); await p.waitForSelector('.askBox', { timeout: 1000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    if (await p.$$eval('#library option', o => o.length) !== before) throw new Error('deleted without confirm');
    await p.click('#deleteBtn'); await p.waitForSelector('.askBox', { timeout: 1000 });
    await p.click('.askBox button >> nth=0'); await p.waitForTimeout(400);
    if (await p.$$eval('#library option', o => o.length) !== before - 1) throw new Error('not deleted');
  });
  await step('從自動備份還原：還沒有備份時會說明', async () => {
    await p.click('[data-tab="settings"]'); await p.waitForTimeout(200);
    await p.click('#bkAuto'); await p.waitForSelector('.askBox', { timeout: 1500 });
    const t = await p.textContent('.askBox'); if (!/自動備份/.test(t)) throw new Error(t);
    await p.keyboard.press('Escape');
  });
  await step('外觀：選深色／淺色馬上換色、重開還記得、跟著系統會跟著變', async () => {
    const bg = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await p.emulateMedia({ colorScheme: 'light' });
    await p.click('[data-tab="settings"]'); await p.waitForTimeout(150);
    const light = await bg();
    await p.selectOption('#theme', 'dark'); await p.waitForTimeout(150);
    const dark = await bg();
    if (dark === light) throw new Error('沒有變深色 ' + dark);
    await p.waitForTimeout(300);
    if (JSON.parse((await dataAll()).theme || 'null') !== 'dark') throw new Error('沒有存檔');
    await p.reload(); await p.waitForTimeout(1200);
    await p.click('[data-tab="settings"]'); await p.waitForTimeout(150);
    if (await bg() !== dark || await p.inputValue('#theme') !== 'dark') throw new Error('重開沒記得');
    await p.emulateMedia({ colorScheme: 'dark' });
    await p.selectOption('#theme', 'light'); await p.waitForTimeout(150);
    if (await bg() !== light) throw new Error('系統是深色時選淺色沒效 ' + await bg());
    await p.selectOption('#theme', 'system'); await p.waitForTimeout(150);
    if (await bg() !== dark) throw new Error('跟著系統（深色）沒效');
    await p.emulateMedia({ colorScheme: 'light' }); await p.waitForTimeout(150);
    if (await bg() !== light) throw new Error('跟著系統（淺色）沒效');
    await p.waitForTimeout(300);
    if (JSON.parse((await dataAll()).theme || 'null') !== 'system') throw new Error('沒有存回跟著系統');
  });
  await step('讀不到學習資料時：顯示警告、不會寫入（不會蓋掉檔案裡的資料）', async () => {
    const p2 = await ctx.newPage();
    let posts = 0;
    await p2.route('**/data/all', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk"}' }));
    await p2.route('**/data/set', r => { posts++; r.continue(); });
    await p2.goto('http://127.0.0.1:47615/'); await p2.waitForTimeout(1200);
    if (!(await p2.$('#dataWarn'))) throw new Error('no warning');
    await p2.click('[data-tab="settings"]'); await p2.waitForTimeout(300);
    await p2.close();
    if (posts) throw new Error('wrote ' + posts + ' times');
    const lib = JSON.parse((await dataAll()).library);
    if (!lib.aaaaaaaaaaa) throw new Error('library lost');
  });
  const real = errs.filter(e => !/Failed to load resource/.test(e));
  console.log(real.length ? 'ERRORS:\n' + real.join('\n') : '✓ 沒有程式錯誤');
  await b.close();
  process.exit(real.length ? 1 : 0);
})();
