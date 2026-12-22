// 畫面冒煙測試：npm run smoke（需要先 npm i -D playwright，並 npx playwright install chromium）
// 用假的 YouTube 播放器和假的網路資料，把主要流程點一遍，抓畫面上的程式錯誤。
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-smoke-'));
process.env.SMOKE_DATA = DATA;
require('./server');
const FAKE_YT = `
window.YT = { loaded: 1, Player: class {
  constructor(id, o) { window.__yt = this; this.o = o; this.t = 0; this.st = -1; this.vid = null; this.rate = 1;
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
  await step('演唱進度效果：唱到哪個字就亮哪個字', async () => {
    // 舊歌：1 秒、5 秒兩行，微調 +0.5 秒 → 播到 3 秒時第一行唱了 (3-0.5-1)/4 = 37.5%
    await p.evaluate(() => { window.__yt.t = 3; window.__yt.playVideo(); });
    await p.waitForTimeout(300);
    const get = () => p.evaluate(() => ({
      on: document.body.classList.contains('prog-on'),
      subDone: document.querySelectorAll('#nowLine .k-done').length, subNow: document.querySelectorAll('#nowLine .k-now').length,
      liDone: document.querySelectorAll('#lyrics li.current .k-done').length, liNow: document.querySelectorAll('#lyrics li.current .k-now').length,
      text: document.querySelector('#nowLine').textContent,
    }));
    const r = await get();
    if (!r.on || !r.subDone || r.subNow !== 1 || !r.liDone || r.liNow !== 1 || !r.text.includes('夢')) throw new Error(JSON.stringify(r));
    if (process.env.SMOKE_SHOT) await p.screenshot({ path: process.env.SMOKE_SHOT });
    // 正在唱的字是有振假名的漢字時，字不能變寬（以前在 ruby 上畫 ::after，Chrome 會重排振假名、後面的字跳動）
    const wide = await p.evaluate(() => {
      const r = document.querySelector('#nowLine ruby'); const m = () => r.getBoundingClientRect().width;
      const on = r.classList.contains('k-now'); r.classList.remove('k-now'); const w0 = m();
      r.classList.add('k-now'); r.style.setProperty('--kp', '.5'); const w1 = m();
      const bar = getComputedStyle(r.querySelector('.kb'), '::after').width;
      r.classList.toggle('k-now', on); return { w0, w1, bar };
    });
    if (Math.abs(wide.w1 - wide.w0) > 0.5 || wide.bar === 'auto') throw new Error('振假名的字變寬或沒有小線 ' + JSON.stringify(wide));
    // 這行畫好之後字幕又多了一行（真的程式裡是中文翻譯 .zhline 下一格才加上）：重新整理後，已經包過的字還是要跟著亮
    await p.evaluate(() => { const z = document.createElement('div'); z.className = 'roline'; z.textContent = 'yume wo'; document.querySelector('#nowLine').appendChild(z); });
    await p.evaluate(() => { window.__yt.t = 4.4; });
    await p.waitForTimeout(200);
    const r2 = await get();
    if (r2.subDone <= r.subDone || r2.subDone !== r2.liDone) throw new Error('時間往後，亮的字沒有變多 ' + JSON.stringify([r, r2]));
    await p.evaluate(() => { document.querySelector('#progOn').click(); });
    await p.waitForTimeout(200);
    const off = await get();
    if (off.on || off.subDone || off.subNow || off.liDone) throw new Error('關掉後還在 ' + JSON.stringify(off));
    await p.evaluate(() => { document.querySelector('#progOn').click(); window.__yt.pauseVideo(); window.__yt.t = 0; });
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
  await step('小視窗：多行字幕不會被壓扁、字典的按鈕不會超出畫面', async () => {
    const vp = p.viewportSize(); await p.setViewportSize({ width: 900, height: 600 }); await p.waitForTimeout(200);
    const r = await p.evaluate(async () => {
      const n = document.querySelector('#nowLine'), old = n.innerHTML; n.innerHTML = '君の声が聞こえる<br>'.repeat(4);
      const clip = n.scrollHeight - n.clientHeight; n.innerHTML = old;
      const pop = document.querySelector('#dictPop'), hid = pop.hidden, top = pop.style.top;
      pop.hidden = false; pop.style.top = '500px'; await new Promise(f => setTimeout(f, 100));
      window.dispatchEvent(new Event('resize'));
      const over = pop.getBoundingClientRect().bottom - innerHeight; pop.hidden = hid; pop.style.top = top;
      return { clip, over };
    });
    await p.setViewportSize(vp); await p.waitForTimeout(200);
    if (r.clip > 1 || r.over > 0) throw new Error(JSON.stringify(r));
  });
  await step('? 快捷鍵說明、對話框可用 Esc 關', async () => {
    // 點左邊欄的空白角落（不要點畫面正中間：那裡可能是影片，點了鍵盤焦點會跑進影片框）
    await p.click('#left', { position: { x: 4, y: 4 } }); await p.keyboard.press('Escape');
    await p.keyboard.type('?'); await p.waitForSelector('.askBox', { timeout: 1000 });
    // Tab 不能把焦點帶到對話框後面的畫面
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
    if (!await p.evaluate(() => !!document.activeElement.closest('.askBox'))) throw new Error('焦點跑到對話框外面');
    await p.keyboard.press('Escape'); await p.waitForTimeout(100);
    if (await p.$('.askBox')) throw new Error('still open');
  });
  // 另開一個假裝是 Electron 的畫面（才有網頁模式），<webview> 用假的：剛放進畫面時呼叫會丟錯、載入中 executeJavaScript 不會回來
  const ctxE = await b.newContext({ userAgent: 'Mozilla/5.0 Chrome/140.0 Electron/45.0.0 Safari/537.36' });
  await ctxE.route(/^https:\/\/(www\.youtube\.com\/iframe_api|i\.ytimg\.com)/, r => r.request().url().includes('iframe_api')
    ? r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }) : r.fulfill({ status: 404, body: '' }));
  await ctxE.addInitScript(() => {
    const mk = document.createElement.bind(document);
    document.createElement = (n, o) => {
      const el = mk(n, o);
      if (n !== 'webview') return el;
      window.__wv = el; el.st = 'new'; el.title2 = '';
      const need = () => { if (el.st === 'new') throw new Error('The WebView must be attached to the DOM'); };
      el.executeJavaScript = (c) => { need(); return el.st === 'loading' ? new Promise(() => {}) : Promise.resolve(c.includes('ad-showing') ? { t: 42, paused: true, rate: 1, d: 180, ad: false } : undefined); };
      el.getTitle = () => { need(); return el.title2; };
      return el;
    };
  });
  const pe = await ctxE.newPage();
  pe.on('pageerror', e => errs.push('pageerror(網頁模式): ' + e.message));
  await pe.goto('http://127.0.0.1:47615/'); await pe.waitForTimeout(1000);
  const loadE = async (id) => { await pe.evaluate(async (v) => { (await import('/app.js')).loadVideo(v); }, id); await pe.waitForTimeout(100); };
  await step('網頁模式：上一部還沒載入完就換歌，新的一部仍然讀得到時間；webview 還沒接好時可以切分頁', async () => {
    await loadE('eeeeeeeeeee');
    await pe.evaluate(() => { window.__yt.o.events.onError({ data: 150 }); });
    const tab = await pe.evaluate(() => { document.querySelector('[data-tab="settings"]').click(); return window.App.currentTab; });
    if (tab !== 'settings') throw new Error('tab ' + tab);
    await pe.evaluate(() => { window.__wv.st = 'loading'; }); await pe.waitForTimeout(700);
    await loadE('fffffffffff');
    await pe.evaluate(() => { window.__yt.o.events.onError({ data: 150 }); window.__wv.st = 'ready'; }); await pe.waitForTimeout(2000);
    const t = await pe.evaluate(() => import('/app.js').then(m => m.now()));
    if (t !== 42) throw new Error('t ' + t);
  });
  await step('剛換歌、播放器還回報上一部的資料：不拿上一首的標題去找歌詞', async () => {
    await pe.evaluate(() => { window.__yt.getVideoData = () => ({ video_id: window.__vd, title: window.__vd === 'ggggggggggg' ? '新的歌' : '上一首歌', author: 'x' }); window.__vd = 'fffffffffff'; });
    await loadE('ggggggggggg'); await pe.waitForTimeout(200);
    const get = () => pe.evaluate(() => import('/app.js').then(m => m.info.title || ''));
    if (await get()) throw new Error('用了上一首的標題 ' + await get());
    await pe.evaluate(() => { window.__vd = 'ggggggggggg'; }); await pe.waitForTimeout(800);
    if (await get() !== '新的歌') throw new Error('沒有再試 ' + await get());
  });
  await step('播放清單：連續點兩首之後，點搜尋框仍然叫得出清單', async () => {
    await pe.route('**/yt/playlist*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ title: 'L', more: true, items: ['hhhhhhhhhhh', 'iiiiiiiiiii'].map(id => ({ id, title: id })) }) }));
    await pe.fill('#url', 'https://music.youtube.com/playlist?list=PLabcdef'); await pe.click('#loadBtn'); await pe.waitForTimeout(300);
    if (!/只讀到前 2 首/.test(await pe.textContent('#sStatus'))) throw new Error(await pe.textContent('#sStatus'));
    for (const k of [0, 1]) {
      await pe.click(`#sList li >> nth=${k}`); await pe.waitForTimeout(400);
      await pe.click('#url');
      if (!(await pe.isVisible('#searchPop'))) throw new Error('第 ' + (k + 1) + ' 首之後叫不出清單');
    }
  });
  await ctxE.close();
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
  // ===== 2026-12-17 新功能 =====
  const appMod = () => p.evaluate(() => import('/app.js').then(m => ({ ok: true })));
  await step('羅馬拼音：設定打開後歌詞下面有羅馬字，關掉就沒有', async () => {
    await appMod();
    await p.click('[data-tab="view"]');
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(1500);
    await p.click('[data-tab="settings"]'); await p.check('#roOn'); await p.waitForTimeout(300);
    await p.click('[data-tab="view"]'); await p.waitForTimeout(200);
    const t = await p.$$eval('#lyrics .roline', l => l.map(x => x.textContent).join('|'));
    if (!t.includes('yume o miteita') || !t.includes('kimi no koe')) throw new Error(t);
    // 查字典取字時不能把羅馬字算進去
    const plain = await p.evaluate(() => import('/study.js').then(m => m.walkLine(document.querySelector('#lyrics li .txt')).text));
    if (plain !== '夢を見ていた') throw new Error('walkLine ' + plain);
    await p.click('[data-tab="settings"]'); await p.uncheck('#roOn'); await p.waitForTimeout(200);
    if (await p.$$eval('#lyrics .roline', l => l.length)) throw new Error('still shown');
  });
  await step('單字熟悉度：不會／學習中上色、字典視窗可標已會、歌曲難度', async () => {
    await p.click('[data-tab="settings"]');
    await p.selectOption('#famAuto', 'off'); await p.check('#famOn'); await p.waitForTimeout(400);
    await p.click('[data-tab="view"]'); await p.waitForTimeout(600);
    const l = await p.$$eval('#lyrics .fam-l', x => x.map(e => e.textContent).join('|'));
    if (!l.includes('夢')) throw new Error('learning: ' + l);
    const u = await p.$$eval('#lyrics .fam-u', x => x.map(e => e.textContent).join('|'));
    if (!u.includes('声')) throw new Error('unknown: ' + u);
    const lvText = await p.textContent('#songLevel');
    if (!/生字 \d+ 個/.test(lvText)) throw new Error('level: ' + lvText);
    // 右鍵「声」→ 標成已會
    const el = await p.$('#lyrics li:nth-child(2) .txt .fam-u');
    const bb = await el.boundingBox();
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2, { button: 'right' });
    await p.waitForTimeout(600);
    if (await p.$eval('#dpFam', e => e.hidden)) throw new Error('no fam buttons');
    await p.click('#dpFam button[data-fam="known"]'); await p.waitForTimeout(400);
    await p.keyboard.press('Escape');
    const u2 = await p.$$eval('#lyrics .fam-u', x => x.map(e => e.textContent).join('|'));
    if (u2.includes('声')) throw new Error('still unknown: ' + u2);
    const ws = JSON.parse((await dataAll()).wordStatus || '{}');
    if (ws['声'] !== 'known') throw new Error(JSON.stringify(ws));
    await p.waitForTimeout(500);
    const lvText2 = await p.textContent('#songLevel');
    if (lvText2 === lvText) throw new Error('level not updated: ' + lvText2);
    await p.click('[data-tab="settings"]'); await p.uncheck('#famOn'); await p.waitForTimeout(200);
    await p.click('[data-tab="view"]');
    if (await p.$$eval('#lyrics .fam-u', x => x.filter(e => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)').length)) throw new Error('still colored');
  });
  await step('歌單顯示每首歌的難度', async () => {
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="plist"]'); await p.waitForTimeout(1500);
    const t = await p.textContent('#plList'); if (!/生字/.test(t)) throw new Error(t);
  });
  await step('聽寫：自己打字（打讀音也算對）、分數', async () => {
    await p.click('.subtab[data-tab="dict"]'); await p.waitForTimeout(300);
    await p.selectOption('#dLevel', '1'); await p.selectOption('#dInput', 'type'); await p.waitForTimeout(300);
    if (await p.isVisible('#dPool')) throw new Error('pool shown');
    const answers = await p.evaluate(() => import('/app.js').then(m => m.dict.blocks.filter(b => !b.fixed).map(b => b.reading || b.text)));
    const inputs = await p.$$('#dAnswer input.slot');
    if (inputs.length !== answers.length) throw new Error(`inputs ${inputs.length} vs ${answers.length}`);
    // 第一次故意打錯一格
    for (let i = 0; i < inputs.length; i++) await inputs[i].fill(i === 0 ? 'ぬ' : answers[i]);
    await inputs[0].press('Enter'); await p.waitForTimeout(200);
    if (!/不對/.test(await p.textContent('#dResult'))) throw new Error(await p.textContent('#dResult'));
    const bad = await p.$('#dAnswer input.slot.bad'); await bad.fill(answers[0]); await bad.press('Enter'); await p.waitForTimeout(200);
    const r = await p.textContent('#dResult'); if (!/答對/.test(r) || !/分/.test(r)) throw new Error(r);
    if (!/分數 [1-9]/.test(await p.textContent('#dPoints'))) throw new Error(await p.textContent('#dPoints'));
  });
  await step('聽寫：挖空 10% 只要填一格，其他直接顯示', async () => {
    await p.selectOption('#dInput', 'blocks'); await p.selectOption('#dLevel', '0.1'); await p.waitForTimeout(300);
    const n = await p.$$eval('#dAnswer .slot', l => l.length);
    const given = await p.$$eval('#dAnswer .given', l => l.length);
    if (n !== 1 || !given) throw new Error(`slots ${n} given ${given}`);
    await p.selectOption('#dLevel', '1');
  });
  await step('聽寫：四選一（選錯會變紅）、AI 講解答錯的字和整句', async () => {
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="dict"]'); await p.waitForTimeout(200);
    await p.selectOption('#dLevel', '1'); await p.selectOption('#dInput', 'choice'); await p.waitForTimeout(300);
    if (await p.isVisible('#dPool')) throw new Error('pool shown');
    const st = () => p.evaluate(() => import('/app.js').then(m => ({ opts: m.dict.opts, ans: m.dict.blocks.filter(b => !b.fixed).map(b => b.text), locked: m.dict.locked })));
    let d = await st();
    if (!d.opts.every(o => o.length === 4)) throw new Error('not 4 options ' + JSON.stringify(d.opts));
    // 第一格先選錯一次
    const wrongK = d.opts[0].findIndex(t => t !== d.ans[0]);
    await p.click(`#dChoices button >> nth=${wrongK}`); await p.waitForTimeout(100);
    if (!(await p.$('#dChoices button.bad'))) throw new Error('wrong not marked');
    if (await p.$eval('#dExplain', b => b.disabled)) throw new Error('explain should be enabled after a miss');
    for (let s2 = 0; s2 < d.ans.length; s2++) {
      d = await st();
      const k = d.opts[s2].indexOf(d.ans[s2]);
      await p.keyboard.press(String(k + 1)); await p.waitForTimeout(80);
    }
    if (!/選對/.test(await p.textContent('#dResult'))) throw new Error(await p.textContent('#dResult'));
    // AI 講解（用假的 AI 回應）
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ provider: 'deepseek', deepseekKey: 'sk-smoke-test' })));
    let asked = null;
    await p.route('**/ai/explain', async (r) => {
      asked = JSON.parse(r.request().postData());
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ e: { words: [{ word: asked.words[0].word, kana: 'x', meaning: '意思', explain: '說明', mistake: '錯在這裡' }], zh: '整句翻譯', parts: [], points: [{ pattern: '～て', jlpt: 'N5', explain: '連接' }], tip: '多聽幾次' }, model: 'fake', usage: {} }) });
    });
    await p.click('#dAuto'); // 不要自動跳下一行（講解框會被清掉）
    await p.click('#dExplain'); await p.waitForTimeout(600);
    const t = await p.textContent('#dExplainBox');
    if (!/錯在這裡/.test(t) || !/整句翻譯/.test(t)) throw new Error(t);
    if (!asked || !asked.words.length || !asked.words[0].wrong.length) throw new Error('沒有送錯的答案 ' + JSON.stringify(asked));
    await p.click('#dExplain'); await p.waitForTimeout(200);    // 第二次用存好的，不再問 AI
    if (!/之前問過/.test(await p.textContent('#dExplainBox'))) throw new Error('cache');
    await p.click('#dNext'); await p.waitForTimeout(200);
    if (await p.isVisible('#dExplainBox')) throw new Error('explain box not cleared on next line');
    await p.click('#dAuto'); await p.selectOption('#dInput', 'blocks');
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ deepseekKey: '' })));
  });
  await step('每行暫停：唱到下一行前自動暫停，空白鍵繼續', async () => {
    await p.click('[data-tab="view"]'); await p.waitForTimeout(200);
    await p.click('#autoPause');
    await p.click('#left', { position: { x: 4, y: 4 } });
    const st = () => p.evaluate(() => import('/app.js').then(m => m.player.getPlayerState()));
    await p.evaluate(() => import('/app.js').then(m => { m.player.t = 1.2 + m.offset; m.player._set(1); }));
    await p.waitForTimeout(200);
    await p.evaluate(() => import('/app.js').then(m => { m.player.t = 4.95 + m.offset; }));
    await p.waitForTimeout(300);
    if (await st() !== 2) throw new Error('not paused, state ' + await st());
    if (!/已暫停/.test(await p.textContent('#apState'))) throw new Error('no hint');
    await p.keyboard.press(' '); await p.waitForTimeout(200);
    if (await st() !== 1) throw new Error('not resumed');
    await p.evaluate(() => import('/app.js').then(m => { m.player.t = 5.6 + m.offset; }));
    await p.waitForTimeout(200);
    if (await st() !== 1) throw new Error('paused again at the same line');
    // 停下來後點回同一行重聽：唱完要再停；按 R 重聽：不要在這行開始前就停
    const at = async (t) => { await p.evaluate((t) => import('/app.js').then(m => { m.player.t = t + m.offset; }), t); await p.waitForTimeout(200); };
    await p.evaluate(() => import('/app.js').then(m => m.seek(1.2 + m.offset))); await p.waitForTimeout(200);
    await at(4.95); if (await st() !== 2) throw new Error('not paused, first replay');
    await p.click('#lyrics li:nth-child(1) .t'); await p.waitForTimeout(200); await at(3); await at(4.95);
    if (await st() !== 2) throw new Error('not paused after clicking the line again');
    await p.click('#left', { position: { x: 4, y: 4 } });
    await p.keyboard.press('r'); await p.waitForTimeout(200);
    if (await st() !== 1) throw new Error('R did not replay');
    await p.evaluate(() => import('/app.js').then(m => m.player._set(2)));
    await p.click('#autoPause');
  });
  await step('AB 重複很多次後，畫面更新次數不會越來越多', async () => {
    const r = await p.evaluate(async () => {
      const m = await import('/app.js'), st = await import('/study.js');
      const w = (ms) => new Promise(res => setTimeout(res, ms));
      let n = 0; const count = () => n++;
      m.App.on('tick', count); m.play(); await w(200);
      n = 0; await w(500); const before = n;
      for (let i = 0; i < 4; i++) { st.abStart(1, 2); await w(650); m.player.t = 2.1; await w(60); }
      n = 0; await w(500); const after = n;
      document.querySelector('#abOff').click(); m.pause(); m.App.off('tick', count);
      return { before, after };
    });
    if (r.after > r.before * 1.6) throw new Error(JSON.stringify(r));
  });
  await step('每行暫停：用滑鼠點過歌詞後，空白鍵是繼續播、不是跳回那一行', async () => {
    await p.click('#autoPause'); await p.click('#lyrics li:nth-child(1) .t'); await p.waitForTimeout(150);
    await p.evaluate(() => { window.__yt.t = 4.95 + (parseFloat(document.querySelector('#offsetVal').textContent) || 0); });
    await p.waitForTimeout(200);
    await p.keyboard.press(' '); await p.waitForTimeout(100);
    const r = await p.evaluate(() => ({ t: window.__yt.t, st: window.__yt.st }));
    await p.evaluate(() => window.__yt.pauseVideo()); await p.click('#autoPause');
    if (r.t < 4.9 || r.st !== 1) throw new Error(JSON.stringify(r));
  });
  await step('打拍對時：按住空白鍵只算一次，一行都沒打就完成會保留歌詞', async () => {
    const id = (t) => p.evaluate((x) => document.querySelector(x).click(), t);
    const next = () => p.evaluate(() => import('/app.js').then(m => (m.syncing ? m.syncing.next : null)));
    const n0 = await p.$$eval('#lyrics li', l => l.length);
    await p.evaluate(() => import('/app.js').then(m => m.showTab('sync'))); await id('#syncStart');
    await p.keyboard.down(' '); await p.keyboard.down(' '); await p.keyboard.up(' ');
    if (await next() !== 1) throw new Error('next ' + await next());
    await p.keyboard.press('Backspace'); await id('#syncDone'); await p.waitForTimeout(100);
    if (await next() !== null || await p.$$eval('#lyrics li', l => l.length) !== n0) throw new Error('歌詞不見了');
  });
  await step('聽寫成績搬到新時間：重複的歌詞整段移動時不會互相蓋掉', async () => {
    const r = await p.evaluate(() => import('/app.js').then((m) => {
      const k = 'dict:' + m.videoId, old = m.store.get(k, null);
      m.store.set(k, { '10.00|ラ': 'ok', '14.00|ラ': 'shown' });
      m.remapDictKeys([{ time: 10, text: 'ラ' }, { time: 14, text: 'ラ' }], [{ time: 14, text: 'ラ' }, { time: 18, text: 'ラ' }]);
      const out = m.store.get(k, {});
      if (old) m.store.set(k, old); else m.store.remove(k);
      return out;
    }));
    if (Object.keys(r).length !== 2 || r['14.00|ラ'] !== 'ok' || r['18.00|ラ'] !== 'shown') throw new Error(JSON.stringify(r));
  });
  await step('Lyricsfile：貼上套用、逐字時間接上演唱進度、匯出', async () => {
    const lf = [
      "version: '1.0'", 'metadata:', '  title: テスト', '  artist: 某人', '  instrumental: false', 'lines:',
      '- text: 夢を見ていた', '  start_ms: 1000', '  words:',
      '  - text: 夢', '    start_ms: 1000', '    end_ms: 1200',
      "  - text: を", '    start_ms: 1200', '    end_ms: 1300',
      '  - text: 見て', '    start_ms: 1300', '    end_ms: 3000',
      '  - text: いた', '    start_ms: 3000', '    end_ms: 3500',
      '- text: 君の声', '  start_ms: 6000', 'plain: |-', '  夢を見ていた', '  君の声', '',
    ].join('\n');
    await p.evaluate((t) => { const ta = document.querySelector('#lrcText'); ta.value = t; document.querySelector('#applyBtn').click(); }, lf);
    await p.waitForTimeout(300);
    const msg = await p.evaluate(() => { const m = document.querySelector('.askWrap .askMsg'); const t = m && m.textContent; const b = document.querySelector('.askWrap button'); if (b) b.click(); return t; });
    if (!msg || !msg.includes('逐字時間')) throw new Error('沒有套用訊息 ' + msg);
    const st = await p.evaluate(() => ({ n: document.querySelectorAll('#lyrics li').length, lrc: document.querySelector('#lrcText').value, off: document.querySelector('#offsetVal').textContent }));
    if (st.n !== 2 || !st.lrc.includes('<00:01.20>を')) throw new Error(JSON.stringify(st));
    const off = parseFloat(st.off) || 0;
    // 第一行唱了 0.25 秒：照逐字時間「夢」已唱完、正在唱「を」（用估計的話這時候還在「夢」）
    await p.evaluate((t) => { document.querySelector('[data-tab="view"]').click(); window.__yt.t = t; window.__yt.playVideo(); }, 1.25 + off);
    await p.waitForTimeout(300);
    const r = await p.evaluate(() => {
      const nl = document.querySelector('#nowLine');
      return { text: nl.textContent, done: [...nl.querySelectorAll('.k-done')].map(x => (x.querySelector('.kb') || x).textContent).join(''), now: [...nl.querySelectorAll('.k-now')].map(x => (x.querySelector('.kb') || x).textContent).join('') };
    });
    if (r.done !== '夢' || r.now !== 'を') throw new Error(JSON.stringify(r));
    await p.evaluate((t) => { window.__yt.t = t; }, 3.2 + off);
    await p.waitForTimeout(200);
    const r2 = await p.evaluate(() => [...document.querySelectorAll('#nowLine .k-done')].map(x => (x.querySelector('.kb') || x).textContent).join(''));
    if (r2 !== '夢を見て') throw new Error('3.2 秒 ' + r2);
    await p.evaluate(() => window.__yt.pauseVideo());
    // 匯出：抓下載的檔案內容
    const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('#saveLfBtn').click())]);
    const out = fs.readFileSync(await dl.path(), 'utf8');
    if (!/\.lyricsfile\.yaml$/.test(dl.suggestedFilename()) || !out.includes('words:') || !out.includes('text: "見て"') || !out.includes('title: "テスト"')) throw new Error(dl.suggestedFilename() + '\n' + out);
  });
  await step('找歌詞結果很多時整頁能捲動、清單不會被壓扁', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, trackName: 'アイドル ' + i, artistName: 'YOASOBI', duration: 200, syncedLyrics: '[00:01.00]夢を見ていた\n[00:05.00]君の声', plainLyrics: '夢を見ていた' }));
    await p.route('**/lrclib/search*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(many) }));
    await p.click('[data-tab="find"]'); await p.waitForTimeout(200);
    await p.fill('#fTrack', 'アイドル'); await p.fill('#fArtist', '');
    await p.click('#fSearch'); await p.waitForTimeout(1200);
    await p.unroute('**/lrclib/search*');
    const r = await p.evaluate(() => {
      const f = document.querySelector('#fResults'), pn = document.querySelector('#find');
      return { n: f.children.length, h: f.clientHeight, sh: f.scrollHeight, pScroll: pn.scrollHeight > pn.clientHeight };
    });
    if (r.n < 20 || r.sh - r.h > 2 || !r.pScroll) throw new Error(JSON.stringify(r));
    // 每個分頁：直向 flex 裡有 overflow 的子元素，內容不能被切掉（被壓扁）
    const squashed = [];
    for (const t of ['view', 'find', 'study', 'settings']) {
      await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(150);
      const subs = t === 'study' ? await p.$$eval('.subtab', s => s.map(x => x.dataset.tab)) : [null];
      for (const st of subs) {
        if (st) { await p.click(`.subtab[data-tab="${st}"]`); await p.waitForTimeout(150); }
        squashed.push(...await p.evaluate((name) => [...document.querySelectorAll('.panel.active *, .subpanel.active *')].filter(el => {
          const par = el.parentElement, cs = getComputedStyle(el), ps = getComputedStyle(par);
          return ps.display === 'flex' && ps.flexDirection === 'column' && cs.overflowY !== 'visible' && cs.flexShrink !== '0' &&
            el.tagName !== 'TEXTAREA' && !el.classList.contains('panel') && !el.classList.contains('subpanel') && el.scrollHeight - el.clientHeight > 2 && cs.overflowY === 'hidden';
        }).map(el => name + ' #' + (el.id || el.className)), st || t));
      }
    }
    if (squashed.length) throw new Error('被壓扁：' + squashed.join(', '));
  });
  await step('找歌詞：長標題先請 AI 認歌名歌手（假的 AI 回應），同一標題第二次用存好的', async () => {
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ provider: 'deepseek', deepseekKey: 'sk-smoke-test' })));
    let n = 0, body = null;
    await p.route('**/ai/title', async (r) => {
      n++; body = JSON.parse(r.request().postData());
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ t: { track: 'アイドル', artist: 'YOASOBI', trackAlt: ['Idol'], artistAlt: [], cover: false, singer: '', tie: '推しの子', sure: 0.9 }, model: 'fake', usage: {} }) });
    });
    await p.click('[data-tab="find"]'); await p.waitForTimeout(200);
    const long = 'TVアニメ「【推しの子】」OP｜YOASOBI「アイドル」 Official Music Video【中日字幕】';
    await p.fill('#fTrack', long); await p.fill('#fArtist', '');
    await p.click('#fSearch'); await p.waitForTimeout(800);
    const st = await p.textContent('#fStatus');
    if (!/AI 從影片標題認出「アイドル \/ YOASOBI」/.test(st)) throw new Error(st);
    if (await p.inputValue('#fTrack') !== 'アイドル') throw new Error('fTrack ' + await p.inputValue('#fTrack'));
    if (!body || body.title !== long) throw new Error('body ' + JSON.stringify(body));
    await p.fill('#fTrack', long); await p.fill('#fArtist', ''); await p.click('#fSearch'); await p.waitForTimeout(500);
    if (n !== 1) throw new Error('asked AI ' + n + ' times');
    await p.fill('#fTrack', 'アイドル'); await p.click('#fSearch'); await p.waitForTimeout(400);   // 短歌名不問 AI
    if (n !== 1) throw new Error('short title asked AI');
    await p.unroute('**/ai/title');
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ deepseekKey: '' })));
  });
  await step('YouTube Music：影片自己的時間軸歌詞排第一、自動套用（假的 YouTube Music 回應）', async () => {
    const YTM = '[00:02.00]ねえ 聞こえる\n[00:06.00]遠い空の向こう\n[00:10.00]光る星を探して';
    await p.route('**/yt/music/info?*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(
      { ok: true, id: 'ddddddddddd', title: '星の歌', artist: 'テスト歌手', album: 'アルバム', length: 200, type: 'ATV',
        lyrics: { synced: YTM, plain: YTM.replace(/\[[^\]]+\]/g, ''), source: '提供元: Musixmatch' } }) }));
    await p.click('[data-tab="view"]');
    await p.fill('#url', 'https://music.youtube.com/watch?v=ddddddddddd&si=abc'); await p.click('#loadBtn');
    await p.waitForTimeout(1800);
    const t = await p.$$eval('#lyrics li .txt', l => l.map(x => x.textContent).join('|'));
    if (!t.includes('探') || !t.includes('ねえ')) throw new Error(t);
    const fs2 = await p.textContent('#fStatus');
    if (!/YouTube Music/.test(fs2)) throw new Error(fs2);
    if (await p.inputValue('#fTrack') !== '星の歌') throw new Error('fTrack ' + await p.inputValue('#fTrack'));
    if (!(await p.$('#fResults .tag.ytm'))) throw new Error('no ytm tag');
    await p.unroute('**/yt/music/info?*');
  });
  await step('影片字幕：人工日文字幕直接當歌詞；其他字幕只拿時間對 LRCLIB 的歌詞（假的字幕回應）', async () => {
    const JA = ['ねえ 聞こえる', '遠い空の向こう', '光る星を探して', '明日へ走り出す', '君の名前を呼ぶ'];
    await p.route('**/yt/captions?*', r => {
      const id = new URL(r.request().url()).searchParams.get('id');
      const tracks = id === 'ggggggggggg'
        ? [{ lang: 'ja', name: '日本語', asr: false, cues: JA.map((t, i) => ({ s: 3 + i * 4.5, e: 7 + i * 4.5, text: '♪' + t + '♪', segs: [] })) },
          { lang: 'zh-TW', name: '中文（台灣）', asr: false, cues: JA.map((t, i) => ({ s: 3 + i * 4.5, e: 7 + i * 4.5, text: '中文字幕' + i, segs: [] })) }]
        // LRCLIB 假歌詞是 1、5、9、13 秒；這部影片前奏多 3 秒（人工的英文字幕）。自動產生的字幕時間錯很多，不能被用到
        : [{ lang: 'en', name: 'English', asr: false, cues: ['I love you', 'I hear your voice', 'I was dreaming', 'Run to tomorrow'].map((t, i) => ({ s: 4 + i * 4, e: 7.5 + i * 4, text: t, segs: [] })) },
          { lang: 'ja', name: '日本語 (自動生成)', asr: true, cues: ['愛してる 永遠', '君の声が聞こえる', '夢を見ていた', '走り出す 明日へ'].map((t, i) => ({ s: 30 + i * 7, e: 35 + i * 7, text: t, segs: [{ t: 30 + i * 7, text: t }] })) }];
      r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, id, all: tracks.map(t => ({ lang: t.lang, name: t.name, asr: t.asr })), tracks }) });
    });
    await p.click('[data-tab="view"]');
    await p.fill('#url', 'https://www.youtube.com/watch?v=ggggggggggg'); await p.click('#loadBtn');
    await p.waitForTimeout(1500);
    let L = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => [l.time, l.text])));
    if (L.length !== 5 || L[0][1] !== 'ねえ 聞こえる' || L[0][0] !== 3 || L[4][0] !== 21) throw new Error(JSON.stringify(L));
    let st = await p.textContent('#fStatus');
    if (!/YouTube 日文字幕/.test(st)) throw new Error(st);
    // 人工上傳的中文字幕直接當中文翻譯（不會叫 Google／AI）
    await p.evaluate(() => import('/study.js').then(m => m.setTrans(true)));
    await p.waitForTimeout(800);
    const zh = await p.$$eval('#lyrics .zh', l => l.map(x => x.textContent).join('|'));
    if (!zh.includes('中文字幕0') || !zh.includes('中文字幕4')) throw new Error('zh ' + zh);
    const src = await p.evaluate(() => import('/study.js').then(m => m.transSrc()));
    if (!src || src.type !== 'ytcc') throw new Error(JSON.stringify(src));
    await p.evaluate(() => import('/study.js').then(m => m.setTrans(false)));
    await p.fill('#url', 'https://www.youtube.com/watch?v=hhhhhhhhhhh'); await p.click('#loadBtn');
    await p.waitForTimeout(1500);
    L = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => [l.time, l.text])));
    if (L.length !== 4 || L[0][1] !== '愛してる 永遠' || L.map(x => x[0]).join() !== '4,8,12,16') throw new Error(JSON.stringify(L));
    st = await p.textContent('#fStatus');
    if (!/影片字幕時間/.test(st) || !/English/.test(st) || /自動/.test(st.split('時間來自')[1] || '')) throw new Error(st);
    if (!(await p.$('#fResults .tag.ytm'))) throw new Error('no cc tag');
    await p.unroute('**/yt/captions?*');
  });
  await step('YouTube Music 播放清單：列出歌曲、全部加入歌單、還沒存歌詞的歌也能播', async () => {
    await p.route('**/yt/playlist?*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(
      { title: 'テスト清單', items: [{ id: 'eeeeeeeeeee', title: '一曲目', artist: 'A', channel: 'A', album: '', length: '3:00' },
        { id: 'fffffffffff', title: '二曲目', artist: 'B', channel: 'B', album: '', length: '4:00' }], why: '' }) }));
    await p.fill('#url', 'https://music.youtube.com/playlist?list=PLsmoketest123'); await p.click('#loadBtn');
    await p.waitForTimeout(600);
    const st = await p.textContent('#sStatus');
    if (!/共 2 首/.test(st)) throw new Error(st);
    if (await p.$$eval('#sList li', l => l.length) !== 2) throw new Error('list');
    await p.click('#sStatus .sImport'); await p.waitForTimeout(500);
    const pl = await p.textContent('#plList');
    if (!pl.includes('一曲目') || !pl.includes('還沒存歌詞')) throw new Error(pl);
    await p.unroute('**/yt/playlist?*');
  });
  await step('歌單遇到不能播的影片（已刪除、不能嵌入）自動跳下一首；最後一首不能播就結束', async () => {
    const err = (d) => p.evaluate((x) => { window.__yt.stopVideo(); window.__yt.o.events.onError({ data: x }); }, d);
    const cur = () => p.evaluate(() => import('/app.js').then(m => m.videoId));
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="plist"]');
    const shuf = await p.isChecked('#plShuffle'); if (shuf) await p.uncheck('#plShuffle');
    await p.click('#plPlay'); await p.waitForTimeout(600);
    const ab = await p.$('.askBtns button'); if (ab) { await ab.click(); await p.waitForTimeout(300); }
    const first = await cur();
    await err(100); await p.waitForTimeout(500);
    if (await cur() !== first) throw new Error('太快跳走');
    await p.waitForTimeout(1500);
    const second = await cur();
    if (second === first) throw new Error('沒有跳下一首');
    if (!/不能播放.*自動跳到下一首/.test(await p.textContent('#toast'))) throw new Error(await p.textContent('#toast'));
    // 播得出來的不跳
    await err(100); await p.evaluate(() => window.__yt.playVideo()); await p.waitForTimeout(1900);
    if (await cur() !== second) throw new Error('播得出來卻跳走');
    for (let i = 0; i < 12 && !/歌單播完/.test(await p.textContent('#toast')); i++) { await err(100); await p.waitForTimeout(1900); }
    if (!/歌單播完/.test(await p.textContent('#toast'))) throw new Error('最後沒有結束');
    const last = await cur(); await err(100); await p.waitForTimeout(1800);
    if (await cur() !== last) throw new Error('不在歌單裡也跳了');
  });
  await step('AI 對時：先預覽新舊時間、套用、復原；貼上沒時間軸的歌詞會自動開始（假的 Gemini 回應）', async () => {
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ provider: 'gemini', geminiKey: 'AIza-smoke-test' })));
    let body = null, n = 0;
    await p.route('**/ai/align', async (r) => {
      n++; body = JSON.parse(r.request().postData());
      const times = body.lines.map((_, i) => (i === 1 ? null : 3 + i * 5));
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ times, sure: times.map(t => (t === null ? null : 0.9)), hit: 1, total: body.lines.length, provider: 'gemini', model: 'gemini-3.8-flash', usage: { inTok: 11000, outTok: 2300, usd: 0.0165, free: true } }) });
    });
    await p.click('[data-tab="view"]');
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(400);
    const askBtn = await p.$('.askBtns button'); if (askBtn) { await askBtn.click(); await p.waitForTimeout(300); }
    const st0 = await p.evaluate(() => import('/app.js').then(m => ({ t: m.lines.map(l => l.time), off: m.offset })));
    const r2 = (x) => Math.round(x * 100) / 100;
    const fmtT = (t) => { const cs = Math.round(t * 100); return String(Math.floor(cs / 6000)).padStart(2, '0') + ':' + ((cs % 6000) / 100).toFixed(2).padStart(5, '0'); };
    const oldT = r2(st0.t[1] + st0.off);
    await p.click('#aiAlignBtn'); await p.waitForTimeout(600);
    if (!(await p.isVisible('#aialign'))) throw new Error('panel not shown');
    if (!body || body.videoId !== 'aaaaaaaaaaa' || body.lines.join('|') !== '夢を見ていた|君の声') throw new Error('body ' + JSON.stringify(body));
    if (!(await p.isVisible('#aaResult'))) throw new Error('no result: ' + await p.textContent('#aaStatus'));
    const done = await p.textContent('#aaStatus');
    if (!/13,300 tokens/.test(done) || !/大約花了 約 NT\$0\.53（US\$0\.0165）/.test(done)) throw new Error('spent: ' + done);
    const est = await p.textContent('#aaCost');
    if (!/預估消耗：這部影片（3:20）約 [\d,]+ tokens/.test(est) || !/已依上次實際用量校正/.test(est)) throw new Error('estimate: ' + est);
    const rows = await p.$$eval('#aaList li', ls => ls.map(l => l.className + ':' + l.querySelector('.t').textContent));
    if (rows.join(',') !== 'ai:00:03.00,old:' + fmtT(oldT)) throw new Error(rows.join(','));
    // 預覽時還沒改到歌詞
    const mid = await p.evaluate(() => import('/app.js').then(m => ({ t: m.lines.map(l => l.time), off: m.offset })));
    if (JSON.stringify(mid) !== JSON.stringify(st0)) throw new Error('changed before apply');
    await p.click('[data-aash="0.5"]');
    if ((await p.$eval('#aaList li .t', e => e.textContent)) !== '00:03.50') throw new Error('shift');
    await p.click('#aaApply'); await p.waitForTimeout(300);
    const after = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => l.time)));
    if (after.join(',') !== '3.5,' + oldT) throw new Error('after ' + after);
    if (!(await p.textContent('#offsetVal')).includes('0.0')) throw new Error('offset not reset');
    await p.click('[data-tab="settings"]'); await p.click('#settings [data-goto="aialign"]'); await p.waitForTimeout(200);
    await p.click('#aaUndo'); await p.waitForTimeout(300);
    const undone = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => l.time)));
    const back = await p.evaluate(() => import('/app.js').then(m => ({ t: m.lines.map(l => l.time), off: m.offset })));
    if (JSON.stringify(back) !== JSON.stringify(st0)) throw new Error('undo ' + JSON.stringify(back));
    // 貼上沒時間軸的歌詞 → 自動開始 AI 對時（還要按「套用」才會改）
    await p.click('[data-tab="settings"]'); await p.click('[data-goto="edit"]');
    await p.fill('#lrcText', '一行目\n二行目\n三行目');
    await p.click('#applyBtn'); await p.waitForTimeout(800);
    for (const b of await p.$$('.askBtns button')) { await b.click(); await p.waitForTimeout(200); }
    if (n !== 2) throw new Error('auto start: asked ' + n + ' times');
    if (!(await p.isVisible('#aaResult'))) throw new Error('no auto result: ' + await p.textContent('#aaStatus'));
    const still = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => l.time)));
    if (still.some(t => t !== null)) throw new Error('applied without asking ' + still);
    const rs = await p.$$eval('#aaList li', ls => ls.map(l => l.className));
    if (rs.join(',') !== 'ai,guess,ai') throw new Error(rs.join(','));
    await p.click('#aaDiscard');
    // 關掉 Gemini 金鑰：按 AI 對時只會說明要 Gemini，不會送出請求
    await p.evaluate(() => import('/study.js').then(m => m.aiConfig({ geminiKey: '' })));
    await p.click('#aaStart'); await p.waitForTimeout(300);
    const msg = await p.textContent('.askMsg').catch(() => '');
    if (!/Gemini/.test(msg)) throw new Error('no-key msg ' + msg);
    await p.keyboard.press('Escape');
    if (!/要先到「設定 → AI 翻譯服務」選 Gemini/.test(await p.textContent('#aaCost'))) throw new Error('no-key cost text');
    // Gemini 的黃色警告都拿掉了
    if (await p.evaluate(() => /失敗率/.test(document.body.innerHTML))) throw new Error('Gemini 警告還在');
    if (n !== 2) throw new Error('sent without key');
    await p.unroute('**/ai/align');
  });
  await step('AI 翻譯途中只改了歌詞時間：翻好的結果照用，不丟掉重翻；歌詞整份換掉時花費還是要記', async () => {
    await p.click('[data-tab="view"]');
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(400);
    const askBtn = await p.$('.askBtns button'); if (askBtn) { await askBtn.click(); await p.waitForTimeout(300); }
    let n = 0;
    await p.route('**/ai/translate', async (r) => {
      n++; const b = JSON.parse(r.request().postData());
      await new Promise(ok => setTimeout(ok, 400));
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ lines: b.lines.map(l => '譯' + l), hit: b.lines.length, total: b.lines.length, provider: 'gemini', model: 'gemini-3.8-flash', usage: { inTok: 10, outTok: 10, usd: 0.001, free: true } }) });
    });
    const r = await p.evaluate(async () => {
      const app = await import('/app.js'), st = await import('/study.js');
      await st.aiConfig({ provider: 'gemini', geminiKey: 'AIza-smoke-test' });
      const id = app.videoId, keys = ['zh:', 'zhsrc:', 'zhai:'].map(k => k + id), old = keys.map(k => app.store.get(k, null));
      const before = app.lines, spend0 = app.store.get('aiSpend', null);
      const songs = () => ((st.spend().by.gemini || {}).songs || 0);
      const wait = (ms) => new Promise(ok => setTimeout(ok, ms));
      const s0 = songs();
      const p1 = st.translateAI(true); await wait(150);
      app.setLines(before.map(l => ({ ...l, time: l.time + 1 })));
      const r1 = await p1;
      const out = { got: !!r1, map: app.store.get('zh:' + id, {}), s1: songs() - s0 };
      const p2 = st.translateAI(true); await wait(150);
      app.setLines([{ time: 1, text: '別の歌' }]);
      out.r2 = await p2; out.s2 = songs() - s0; out.map2 = app.store.get('zh:' + id, {});
      app.setLines(before); await wait(100);
      keys.forEach((k, i) => app.store.set(k, old[i])); app.store.set('aiSpend', spend0 || { by: {} });
      await st.aiConfig({ geminiKey: '' });
      return out;
    });
    await p.unroute('**/ai/translate');
    if (!r.got || r.map['夢を見ていた'] !== '譯夢を見ていた' || r.s1 !== 1) throw new Error('retime ' + JSON.stringify(r));
    if (r.r2 !== null || r.s2 !== 2 || r.map2['別の歌']) throw new Error('replaced ' + JSON.stringify(r));
    if (n !== 2) throw new Error('asked ' + n + ' times');
  });
  await step('本機對時（lyric-align）：從頭播放並錄音、播完自動交給 lyric-align、結果換回影片時間再預覽（假的錄音來源和假的 lyric-align）', async () => {
    await p.click('[data-tab="view"]');
    await p.selectOption('#library', 'aaaaaaaaaaa'); await p.waitForTimeout(400);
    const askBtn = await p.$('.askBtns button'); if (askBtn) { await askBtn.click(); await p.waitForTimeout(300); }
    const st0 = await p.evaluate(() => import('/app.js').then(m => ({ t: m.lines.map(l => l.time), off: m.offset })));
    // 假的錄音來源：440 Hz 的聲音＋一個畫面；假播放器的時間跟著真的時間走（播放中才走）
    await p.evaluate(() => {
      const y = window.__yt; let base = 50, at = 0;
      y.seekTo = (t) => { base = t; at = performance.now(); };
      y.getCurrentTime = () => (y.st === 1 ? base + (performance.now() - at) / 1000 : base);
      const play0 = y.playVideo.bind(y), pause0 = y.pauseVideo.bind(y);
      y.playVideo = () => { if (y.st !== 1) at = performance.now(); play0(); };
      y.pauseVideo = () => { base = y.getCurrentTime(); pause0(); };
      window.__armed = 0;
      navigator.mediaDevices.getDisplayMedia = async (c) => {
        window.__gdm = c;
        const ac = new AudioContext(); const o = ac.createOscillator(); const d = ac.createMediaStreamDestination(); o.connect(d); o.start();
        const cv = document.createElement('canvas'); cv.getContext('2d').fillRect(0, 0, 1, 1);
        return new MediaStream([...d.stream.getAudioTracks(), ...cv.captureStream(1).getVideoTracks()]);
      };
    });
    let armBody = null, startBody = null;
    await p.route('**/la/arm', async (r) => { armBody = JSON.parse(r.request().postData()); await r.continue(); });
    await p.route('**/la/start', async (r) => { startBody = JSON.parse(r.request().postData()); await r.continue(); });
    await p.click('[data-tab="settings"]'); await p.click('#settings [data-goto="aialign"]'); await p.waitForTimeout(600);
    if (!/找到 lyric-align 0\.4\.2/.test(await p.textContent('#laVer'))) throw new Error('check: ' + await p.textContent('#laVer'));
    if (await p.isVisible('#laInstall')) throw new Error('install steps shown');
    await p.selectOption('#laModel', 'small');
    await p.click('#laStart'); await p.waitForTimeout(1500);
    if (!armBody || armBody.target !== 'embed' || armBody.source !== 'app') throw new Error('arm ' + JSON.stringify(armBody));
    const rec = await p.evaluate(() => ({ r: window.App.recording, st: window.__yt.st, t: window.__yt.getCurrentTime(), s: document.querySelector('#laStatus').textContent, stop: !document.querySelector('#laStop').hidden }));
    if (!rec.r || rec.st !== 1 || rec.t > 3 || !rec.stop || !/錄音中 0:0\d \/ 3:20/.test(rec.s)) throw new Error('recording ' + JSON.stringify(rec));
    await p.waitForTimeout(5000);
    await p.evaluate(() => window.__yt._set(0));   // 播完
    for (let i = 0; i < 40 && !(await p.isVisible('#aaResult')); i++) await p.waitForTimeout(250);
    if (!(await p.isVisible('#aaResult'))) throw new Error('no result: ' + await p.textContent('#laStatus'));
    if (await p.evaluate(() => window.App.recording)) throw new Error('still recording');
    if (!startBody || startBody.model !== 'small' || startBody.mime !== 'audio/webm' || startBody.vad !== true || startBody.separate !== false || startBody.lines.join('|') !== '夢を見ていた|君の声' || startBody.audio.length < 2000)
      throw new Error('start ' + JSON.stringify({ ...startBody, audio: startBody && startBody.audio.length }));
    // 假 lyric-align：第 1 行在錄音的第 2 秒、第 2 行沒對到 → 影片時間大約也是 2 秒（誤差在 0.3 秒內）
    const t0 = await p.evaluate(() => import('/app.js').then(m => m.lines[0].time));
    const rows = await p.$$eval('#aaList li', ls => ls.map(l => [l.className, l.querySelector('.t').textContent, (l.querySelector('.tag') || {}).textContent || '']));
    const sec = (x) => { const [m, s2] = x.split(':'); return +m * 60 + +s2; };
    if (rows.length !== 2 || rows[0][0] !== 'ai' || Math.abs(sec(rows[0][1]) - 2) > 0.3 || rows[1][0] !== 'old') throw new Error('rows ' + JSON.stringify(rows) + ' off ' + st0.off);
    if (!/相似度 80%/.test(rows[0][2])) throw new Error('tag ' + rows[0][2]);
    if (!/lyric-align 對到 1／2 行/.test(await p.textContent('#aaResult'))) throw new Error('summary ' + await p.textContent('#aaResult'));
    if (!/lyric-align 對時完成（模型 small/.test(await p.textContent('#aaStatus'))) throw new Error('status ' + await p.textContent('#aaStatus'));
    if (t0 !== st0.t[0]) throw new Error('changed before apply');
    await p.click('#aaApply'); await p.waitForTimeout(300);
    const after = await p.evaluate(() => import('/app.js').then(m => m.lines.map(l => l.time)));
    if (Math.abs(after[0] - 2) > 0.3) throw new Error('after ' + after);
    await p.click('[data-tab="settings"]'); await p.click('#settings [data-goto="aialign"]'); await p.waitForTimeout(200);
    await p.click('#aaUndo'); await p.waitForTimeout(300);
    const back = await p.evaluate(() => import('/app.js').then(m => ({ t: m.lines.map(l => l.time), off: m.offset })));
    if (JSON.stringify(back) !== JSON.stringify(st0)) throw new Error('undo ' + JSON.stringify(back));
    // 錄音中按取消：不會送出，播放速度恢復
    startBody = null;
    await p.click('#laStart'); await p.waitForTimeout(800);
    if (!(await p.evaluate(() => window.App.recording))) throw new Error('second rec not started');
    await p.click('#laCancel'); await p.waitForTimeout(500);
    if (await p.evaluate(() => window.App.recording) || startBody) throw new Error('cancel');
    if (!/已取消錄音/.test(await p.textContent('#laStatus'))) throw new Error('cancel msg ' + await p.textContent('#laStatus'));
    // 勾「先分離人聲」：錄音先轉成 WAV 再送（Demucs 讀 webm 要 ffmpeg）
    await p.check('#laSep');
    await p.click('#laStart'); await p.waitForTimeout(5800);
    await p.evaluate(() => window.__yt._set(0));
    for (let i = 0; i < 40 && !startBody; i++) await p.waitForTimeout(250);
    if (!startBody || startBody.mime !== 'audio/wav' || startBody.separate !== true || !startBody.audio.startsWith('UklGR')) throw new Error('wav ' + JSON.stringify({ ...startBody, audio: startBody && startBody.audio.slice(0, 8) }));
    const wav = Buffer.from(startBody.audio, 'base64');
    if (wav.readUInt32LE(24) !== 44100 || wav.readUInt16LE(34) !== 16 || wav.length < 44100 * 2 * 5) throw new Error('wav header ' + wav.readUInt32LE(24) + ' ' + wav.length);
    for (let i = 0; i < 40 && !(await p.isVisible('#aaResult')); i++) await p.waitForTimeout(250);
    await p.click('#aaDiscard');
    await p.uncheck('#laSep');
    await p.unroute('**/la/arm'); await p.unroute('**/la/start');
  });
  await step('存檔：2 萬多個日文字（UTF-8 超過 64 KiB）也寫得進檔案', async () => {
    const ok = await p.evaluate(async () => { const m = await import('/app.js'); m.store.set('zh:big', { a: '夢'.repeat(25000) }); return m.store.flush(); });
    if (!ok || !(await dataAll())['zh:big']) throw new Error('not saved');
    await p.evaluate(async () => { const m = await import('/app.js'); m.store.remove('zh:big'); await m.store.flush(); });
  });
  await step('同一首再點一次：改過的時間不會不見；剛換歌就存檔不會存到上一首的標題', async () => {
    const r = await p.evaluate(async () => {
      const m = await import('/app.js'), wait = (ms) => new Promise(r => setTimeout(r, ms));
      const lib = m.store.get('library', {}), id = 'ddddddddddd';
      lib[id] = { title: '第四首', lrc: '[00:01.00]夢', offset: 0, upd: 1, info: {} };
      m.store.set('library', lib); m.openSaved(id); await wait(100);
      const old = window.__yt.getVideoData;
      window.__yt.getVideoData = () => ({ title: '上一首', video_id: 'aaaaaaaaaaa' });
      m.setOffset(0.5); m.markDirty();
      await m.pickVideo(id);
      window.__yt.getVideoData = old;
      const s = m.store.get('library', {})[id], off = m.offset;
      const l2 = m.store.get('library', {}); delete l2[id]; m.store.set('library', l2); m.refreshLibrary();
      return { title: s.title, saved: s.offset, off };
    });
    if (r.title !== '第四首' || r.saved !== 0.5 || r.off !== 0.5) throw new Error(JSON.stringify(r));
  });
  await step('AI 翻譯不重複付費：換歌再換回來、只改時間都只送一次；途中改選 Google 不會被蓋掉', async () => {
    const c3 = await b.newContext(), p3 = await c3.newPage();
    let n = 0;
    await c3.route(/^https:/, r => r.fulfill({ status: 404, body: '' }));
    const lib = { eeeeeeeeeee: { title: 'E', lrc: '[00:01.00]夢を見ていた\n[00:05.00]君の声', info: {} }, fffffffffff: { title: 'F', lrc: '[00:01.00]空の色', info: {} }, ggggggggggg: { title: 'G', lrc: '[00:01.00]走り出す', info: {} } };
    await c3.route('**/data/all', r => r.fulfill({ json: { migrated: true, data: { trans: 'true', library: JSON.stringify(lib) } } }));
    await c3.route('**/data/set', r => r.fulfill({ json: { ok: true } }));
    await c3.route('**/ai/config', r => r.fulfill({ json: { provider: 'claude', models: { claude: ['m'], gemini: [], deepseek: [] }, prices: {}, auto: { claude: 'm' }, claude: { has: true, model: 'auto' }, gemini: {}, deepseek: {} } }));
    await c3.route('**/ai/translate', async r => {
      n++; const l = r.request().postDataJSON().lines;
      await new Promise(f => setTimeout(f, 1500));
      await r.fulfill({ json: { lines: l.map(x => 'AI' + x), provider: 'claude', model: 'm', usage: { inTok: 1, outTok: 1, usd: 0.01 } } }).catch(() => {});
    });
    await p3.goto('http://127.0.0.1:47615/'); await p3.waitForTimeout(700);
    const open = (id) => p3.evaluate(v => import('/app.js').then(m => m.openSaved(v)), id);
    const zh = () => p3.$$eval('#lyrics .zh', l => l.map(x => x.textContent).join('|'));
    await open('eeeeeeeeeee'); await p3.waitForTimeout(400);
    await open('fffffffffff'); await p3.waitForTimeout(300);
    await open('eeeeeeeeeee'); await p3.waitForTimeout(300);
    await p3.evaluate(() => import('/app.js').then(m => m.setLines(m.lines.map(l => ({ ...l, time: l.time + 0.1 })))));
    await p3.waitForTimeout(3500);
    if (n !== 2 || await zh() !== 'AI夢を見ていた|AI君の声') throw new Error(n + ' ' + await zh());
    await open('ggggggggggg'); await p3.waitForTimeout(500);
    await p3.evaluate(() => document.querySelector('#trGoogle').click());
    await p3.waitForTimeout(2500);
    if (n !== 3 || await zh() !== '中文翻譯') throw new Error('google ' + n + ' ' + await zh());
    await c3.close();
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
