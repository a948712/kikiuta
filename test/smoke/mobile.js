// 手機網頁版（web/）：模擬 iPhone 與 Android，走一遍主要功能，外部網站全部用假資料。
// 用法：先 node web/build.js --test，再 node test/smoke/mobile.js ["iPhone 13"｜"Pixel 7"]（沒寫就兩種都跑；要有 playwright）
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./web-server'), a11y = require('./a11y');
const FAKE_YT = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8').match(/const FAKE_YT = `([\s\S]*?)`;/)[1];
const must = (v, msg) => { if (!v) throw new Error(msg); };
(async () => {
  const s = await start(Number(process.env.SMOKE_PORT) || undefined), b = await chromium.launch();
  let bad = 0;
  for (const dev of process.argv[2] ? [process.argv[2]] : ['iPhone 13', 'Pixel 7']) {
    const c = await b.newContext({ ...devices[dev] });
    await c.route(/^https:/, r => (r.request().url().includes('iframe_api') ? r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }) : r.fulfill({ status: 404, body: '' })));
    const p = await c.newPage();
    p.on('pageerror', e => { bad++; console.log('✗', dev, '頁面錯誤', e.message); });
    const step = async (name, fn) => { try { await fn(); console.log('✓', dev, name); } catch (e) { bad++; console.log('✗', dev, name, e.message.split('\n')[0]); } };
    const wait = (ms) => p.waitForTimeout(ms);
    const app = (fn, a) => p.evaluate(`(async()=>{const m=__test.app;return (${fn})(m,${JSON.stringify(a)})})()`);
    // 用手指點：被別的東西蓋住、點不到就會失敗
    const tap = (sel) => p.tap(sel, { timeout: 4000 });
    const times = () => app('m=>m.lines.map(l=>l.time)');
    await p.goto(s.url); await wait(1500);
    await step('載入影片、自動套用歌詞、振假名', async () => {
      await p.fill('#url', 'https://youtu.be/aaaaaaaaaaa'); await tap('#loadBtn');
      await p.waitForSelector('#lyrics li ruby', { timeout: 15000 });
    });
    await step('iPhone 狀態列（瀏海）高度下，搜尋列不會蓋到影片', async () => {
      await p.evaluate(() => { document.querySelector('header').style.paddingTop = '53px'; });
      const r = await p.evaluate(() => { const b = (q) => document.querySelector(q).getBoundingClientRect(); return { url: b('#url').bottom, head: b('header').bottom, video: b('#playerWrap').top, tabs: b('#tabs').bottom, h: innerHeight }; });
      must(r.url <= r.head && r.head <= r.video + 1 && Math.abs(r.tabs - r.h) <= 1, JSON.stringify(r));
      if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/${dev.replace(/ /g, '')}.png` });
      await p.evaluate(() => { document.querySelector('header').style.paddingTop = ''; });
    });
    await step('播放、上一行、下一行、重複、翻譯', async () => {
      if (!await p.evaluate(() => window.__yt.getPlayerState() === 1)) await tap('#mPlay');
      await wait(300); must(await p.evaluate(() => window.__yt.getPlayerState() === 1), '沒有播放');
      const t0 = await app('m=>m.now()'); await tap('#mNext'); must(await app('m=>m.now()') > t0, '下一行沒動');
      await tap('#mPrev'); await tap('#mRep'); await wait(400); must(await p.isVisible('#mRep.on'), '重複沒亮'); await tap('#mRep');
      await tap('#mPlay'); await wait(200); must(await p.evaluate(() => window.__yt.getPlayerState() === 2), '沒有暫停');
    });
    await step('每個分頁都打得開、沒有超出畫面', async () => {
      const over = (n) => p.evaluate((x) => { const w = document.documentElement.scrollWidth, r = document.querySelector('#right .panel.active'); if (w > innerWidth + 1) return x + ' 整頁 ' + w; if (r && r.scrollWidth > r.clientWidth + 1) return x + ' 分頁 ' + r.scrollWidth + '>' + r.clientWidth; return ''; }, n);
      for (const t of ['view', 'find', 'study', 'settings']) { await tap(`.tab[data-tab=${t}]`); await wait(150); must(!await over(t), await over(t)); }
      await tap('.tab[data-tab=study]');
      for (const t of ['vocab', 'stats', 'plist', 'dict']) { await tap(`.subtab[data-tab=${t}]`); await wait(150); must(!await over(t), await over(t)); }
      for (const t of ['edit', 'sync', 'aialign']) { await app('(m,t)=>m.showTab(t)', t); await wait(150); must(!await over(t), await over(t)); }
    });
    await step('聽寫方塊點得到', async () => {
      await tap('.tab[data-tab=study]'); await tap('.subtab[data-tab=dict]'); await wait(400);
      const n = await p.$$eval('#dPool button:not([disabled])', l => l.length); must(n, '沒有方塊');
      await tap('#dPool button'); 
    });
    await step('點影片上字幕的漢字查字典', async () => {
      await tap('.tab[data-tab=view]'); await p.evaluate(() => { window.__yt.t = 6; window.__yt.playVideo(); }); await p.waitForSelector('#nowLine ruby', { timeout: 4000 }); await p.evaluate(() => window.__yt.pauseVideo());
      await p.locator('#nowLine ruby').first().tap({ timeout: 4000 }); await wait(700); must(await p.isVisible('#dictPop'), '字典沒開');
      await tap('#dpFix button'); await tap('#feCancel'); await tap('#dpClose');
    });
    await step('長按歌詞查字典', async () => {
      await tap('.tab[data-tab=view]'); await wait(200);
      await p.evaluate(async () => {
        const el = document.querySelector('#lyrics li:nth-child(2) ruby'), r = el.getBoundingClientRect();
        const T = (n) => { const t = new Touch({ identifier: 1, target: el, clientX: r.x + 4, clientY: r.y + r.height - 6 }); el.dispatchEvent(new TouchEvent(n, { bubbles: true, cancelable: true, touches: n === 'touchend' ? [] : [t], changedTouches: [t] })); };
        // 按住的時候清單往下移（像上面多了一行翻譯狀態）：還是要查一開始按的那個字
        T('touchstart'); await new Promise(x => setTimeout(x, 200)); const li = document.querySelector('#lyrics li'); li.style.marginTop = '90px';
        await new Promise(x => setTimeout(x, 600)); T('touchend'); li.style.marginTop = '';
      });
      await wait(700); must(await p.isVisible('#dictPop'), '字典沒開'); must(/夜|night/.test(await p.textContent('#dictPop')), '字典沒內容');
      await p.keyboard.press('Escape'); await wait(150); if (await p.isVisible('#dictPop')) await tap('#dictPop .close, #dictPop button[title*="關"]');
    });
    await step('AI 對時：沒有金鑰會說明', async () => {
      await tap('#mMore'); await tap('#aiAlignBtn'); await wait(500);
      must(/Gemini/.test((await p.textContent('#aaCost')) + (await p.textContent('#aaStatus'))), '沒有說明');
      const a = await p.$('.askBtns button'); if (a) { await a.tap(); await wait(200); }
    });
    await step('AI 對時：開始、取消（對 Gemini 的請求也停掉）', async () => {
      await p.evaluate(() => Promise.resolve(__test.study).then(m => m.aiConfig({ provider: 'gemini', geminiKey: 'AIza-test' })));
      s.mock.alignMs = 20000; const k = s.calls.length;
      await app("m=>m.showTab('aialign')"); await tap('#aaStart');
      for (let i = 0; i < 50 && !s.calls.slice(k).some(x => x.body && x.body.contents); i++) await wait(100);
      must(await p.isVisible('#aaCancel'), '沒有取消鈕'); must(/畫面開著/.test(await p.textContent('#aaStatus')), await p.textContent('#aaStatus'));
      await tap('#aaCancel'); await wait(600);
      must(s.calls.slice(k).some(x => x.url === 'aborted'), 'Gemini 的請求沒停'); must(await p.isVisible('#aaStart'), '沒回到可以開始');
      s.mock.alignMs = 300;
    });
    await step('AI 對時：預覽、套用、復原', async () => {
      const t0 = await times();
      await tap('#aaStart'); await p.waitForSelector('#aaApply', { state: 'visible', timeout: 8000 });
      must(String(await times()) === String(t0), '還沒套用就改了');
      await tap('#aaApply'); await wait(500); must(String(await times()) !== String(t0), '套用沒生效');
      await app("m=>m.showTab('aialign')"); await tap('#aaUndo'); await wait(400); must(String(await times()) === String(t0), '復原沒生效');
    });
    await step('貼上沒有時間的歌詞：自動開始 AI 對時', async () => {
      const k = s.calls.length;
      await app("m=>m.showTab('edit')"); await p.fill('#edit textarea', '夢を見ていた\n君の声'); await tap('#edit button.primary'); await wait(300);
      const a = await p.$('.askBtns button'); if (a) await a.tap();
      await p.waitForSelector('#aaApply', { state: 'visible', timeout: 8000 });
      must(s.calls.slice(k).some(x => x.body && x.body.contents && x.body.contents[0].parts[0].fileData), '沒有送出');
      await tap('#aaApply'); await wait(400); must((await times())[1] === 6, String(await times()));
    });
    await step('影片有人工日文字幕：直接當歌詞', async () => {
      s.mock.player = true;
      await p.evaluate(() => { window.__yt.getVideoData = () => ({ title: '小さな恋のうた', author: '天月' }); });
      await p.fill('#url', 'https://youtu.be/ccccccccccc'); await tap('#loadBtn'); await wait(500);
      const a = await p.$('.askBtns button'); if (a) await a.tap();
      await p.waitForFunction(() => /広/.test(document.querySelector('#lyrics').textContent), null, { timeout: 15000 });
      must((await times())[0] === 7, String(await times())); s.mock.player = false;
      await p.evaluate(() => { window.__yt.t = 13; window.__yt.playVideo(); }); await wait(500);
      // 字幕排在影片下面時，振假名上緣不能被影片蓋住
      const gap = await p.evaluate(async () => { const b = document.body.className; document.body.classList.remove('sub-overlay'); document.body.classList.add('sub-below'); document.querySelector('#mBar').before(document.querySelector('#nowLine')); const g = document.querySelector('#nowLine').getBoundingClientRect().top - document.querySelector('#playerWrap').getBoundingClientRect().bottom; document.querySelector('#playerWrap').append(document.querySelector('#nowLine')); document.body.className = b; return g; });
      must(gap >= 0, '字幕框被影片蓋住 ' + gap);
    });
    await step('中文翻譯（新使用者預設開）', async () => { await wait(1200); must(await p.isVisible('#mZh.on') && /中文：/.test(await p.textContent('#lyrics')), '沒有中文'); });
    await step('全螢幕：進入、控制列、離開；橫拿也可以', async () => {
      await tap('#mFsBtn'); await wait(300); must(await p.isVisible('#mfsPlay'), '沒有控制列'); await tap('#mfsNext'); await tap('#mfsExit'); await wait(200);
      const v = p.viewportSize(); await p.setViewportSize({ width: v.height, height: v.width }); await wait(300);
      await tap('#mFsBtn'); await wait(200); await tap('#mfsExit'); await wait(200); await tap('.tab[data-tab=find]'); await p.setViewportSize(v); await wait(200);
    });
    await step('儲存、從歌曲清單打開；加入歌單、不能播自動跳下一首', async () => {
      await tap('#mLibBtn'); await tap('#saveBtn'); await wait(900); const a = await p.$('.askBtns button'); if (a) { await a.tap(); await wait(300); }
      const lib = await app("m=>m.store.get('library',{})"); must(lib.aaaaaaaaaaa, '沒有存到');
      await app("m=>{const l=m.store.get('library',{});l.bbbbbbbbbbb={...l.aaaaaaaaaaa,title:'第二首'};m.store.set('library',l)}");
      await tap('.tab[data-tab=study]'); await tap('.subtab[data-tab=plist]'); await tap('#plPlay'); await wait(900);
      const first = await app('m=>m.videoId'); await p.evaluate(() => { window.__yt.stopVideo(); window.__yt.o.events.onError({ data: 150 }); }); await wait(2000);
      must(await app('m=>m.videoId') !== first, '沒有跳下一首');
    });
    await step('有 AI 金鑰：長標題先請 AI 認歌名，再跟規則拆的一起比', async () => {
      const k = s.calls.length;
      await p.evaluate(() => { window.__yt.getVideoData = () => ({ title: 'TVアニメ『推しの子』ノンクレジットOP映像 YOASOBI「アイドル」', author: 'アニメ公式' }); });
      await p.fill('#url', 'https://youtu.be/ddddddddddd'); await tap('#loadBtn'); await wait(300);
      const a = await p.$('.askBtns button'); if (a) await a.tap();
      await p.waitForFunction(() => /已自動套用「アイドル/.test(document.querySelector('#fStatus').textContent), null, { timeout: 20000 });
      must(s.calls.slice(k).some(x => x.body && /歌詞搜尋程式/.test(JSON.stringify(x.body))), '沒有用桌面版的指示');
    });
    await step('設定頁有版本號；從備份檔還原', async () => {
      await tap('.tab[data-tab=settings]'); must(/版本 [\d.]+（網頁版 \d{14}）/.test(await p.textContent('#appVer')), await p.textContent('#appVer'));
      const bk = { app: 'jp-lyrics-player', ver: 1, at: new Date().toISOString(), songs: 1, words: 0,
        data: { library: JSON.stringify({ kkkkkkkkkkk: { title: '還原的歌', lrc: '[00:01.00]夢', upd: Date.now(), info: {} } }) } };
      await p.setInputFiles('#bkFile', { name: 'bk.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bk)) });
      await p.waitForSelector('.askBtns button', { timeout: 5000 }); must(/要從這個備份還原嗎/.test(await p.textContent('.askMsg')), await p.textContent('.askMsg'));
      await tap('.askBtns button'); await p.waitForFunction(() => /已還原 1 項/.test((document.querySelector('.askMsg') || {}).textContent), null, { timeout: 5000 });
      await Promise.all([p.waitForNavigation(), tap('.askBtns button')]); await wait(1200);
      const lib = await app("m=>m.store.get('library',{})"); must(lib.kkkkkkkkkkk && lib.aaaaaaaaaaa, '沒有還原 ' + Object.keys(lib));
    });
    await step('太久沒備份會提醒：過幾天再說、立即備份', async () => {
      const old = () => app("m=>{const l=m.store.get('library',{});for(const x of Object.values(l))x.upd=Date.now()-9*864e5;m.store.set('library',l);m.store.remove('lastBackup')}");
      await wait(2500); must(!await p.$('#bkRemind'), '今天才存的就提醒了');
      await old(); await p.reload(); await p.waitForSelector('#bkRemind', { timeout: 8000 });
      must(/還沒備份過。\d 首歌/.test(await p.textContent('#bkRemind p')), await p.textContent('#bkRemind p'));
      const box = await p.evaluate(() => { const b = (q) => document.querySelector(q).getBoundingClientRect(); return { bar: b('#bkRemind').bottom, video: b('#playerWrap').top, tabs: b('#tabs').bottom, h: innerHeight, w: document.documentElement.scrollWidth - innerWidth }; });
      must(box.bar <= box.video + 1 && Math.abs(box.tabs - box.h) <= 1 && box.w <= 0, JSON.stringify(box));
      if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/remind-${dev.replace(/ /g, '')}.png` });
      await app("m=>m.openSaved('aaaaaaaaaaa')"); await wait(500);
      const bad = await a11y.scan(p, '提醒'); must(!bad.length, bad.join('；'));
      await tap('#bkRemind button:last-child'); must(!await p.$('#bkRemind'), '沒有關掉');
      await p.reload(); await wait(4500); must(!await p.$('#bkRemind'), '說過幾天還是提醒');
      await app("m=>m.store.remove('bkLater')"); await p.reload(); await p.waitForSelector('#bkRemind', { timeout: 8000 });
      // iPhone 開分享選單：取消不算備份
      const ios = /iPhone/.test(dev);
      await p.evaluate(() => { window.shared = []; navigator.canShare = () => true; navigator.share = async (x) => { window.shared.push(x.files[0].name); if (window.shared.length === 1) throw new DOMException('no', 'AbortError'); }; });
      if (ios) { await tap('#bkRemind .primary'); await wait(200); must(await p.$('#bkRemind') && !await app("m=>m.store.get('lastBackup',0)"), '取消了還算備份過'); }
      const dl = ios ? null : p.waitForEvent('download', { timeout: 5000 });
      await tap('#bkRemind .primary'); if (dl) must(/^jp-lyrics-backup-/.test((await dl).suggestedFilename()), '檔名'); await wait(200);
      must(!await p.$('#bkRemind') && await app("m=>m.store.get('lastBackup',0)"), '備份後還在');
      must(await p.evaluate(() => window.shared.length) === (ios ? 2 : 0), '分享選單');
    });
    await step('無障礙：每一頁的按鈕都有名字、字看得清楚（深淺色）', async () => {
      const bad = [];
      for (const colorScheme of ['light', 'dark']) { await p.emulateMedia({ colorScheme, reducedMotion: 'reduce' }); await app("m=>m.openSaved('aaaaaaaaaaa')"); await wait(500); bad.push(...await a11y.scanTabs(p, colorScheme)); }
      must(!bad.length, bad.join('；'));
    });
    await c.close();
    // 第一次打開（只開過這一次）之後沒網路也打得開。程式只在 https 才裝 service worker，測試是 http，所以自己裝
    const c2 = await b.newContext({ ...devices[dev] }), q = await c2.newPage();
    try {
      await c2.route(/^https:/, r => r.fulfill({ status: 404, body: '' }));
      await q.goto(s.url); await q.evaluate(async () => {
        localStorage.setItem('library', JSON.stringify({ sssssssssss: { title: '存好的歌', lrc: '[00:01.00]夢を見ていた', offset: 0, upd: 1, info: {} } }));
        await navigator.serviceWorker.register('/sw.js'); await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('service worker 沒有裝好')), 15000))]); }); await q.waitForTimeout(500);
      await c2.setOffline(true); await q.reload();
      must(await q.isVisible('#mBar') && await q.evaluate(() => !!window.__test), '畫面沒有出來');
      const saved = await q.evaluate(() => { __test.app.openSaved('sssssssssss'); return document.querySelector('#lyrics').textContent + (document.querySelector('#toast')?.textContent || ''); });
      must(/夢を見ていた|見ていた/.test(saved) && !/唯讀|讀不到/.test(saved), '存好的歌打不開：' + saved);
      const lost = await q.evaluate(async () => { const out = []; for (const u of performance.getEntriesByType('resource').map(x => x.name).concat('/redesign.css', '/kuromoji-worker.js')) if (u.startsWith(location.origin) || u[0] === '/') if (!/\/(ai|kuromoji)\//.test(u) && !(await fetch(u).catch(() => ({}))).ok) out.push(u); return out; });
      must(!lost.length, '離線時少了 ' + lost); console.log('✓', dev, '開過一次之後，離線也打得開');
    } catch (e) { bad++; console.log('✗', dev, '離線', e.message.split('\n')[0]); }
    await c2.close();
  }
  await b.close();
  console.log(bad ? `${bad} 個問題` : 'mobile ok');
  process.exit(bad ? 1 : 0);
})();
