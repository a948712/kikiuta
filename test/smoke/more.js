// 冒煙測試後半：每一步自己開新的視窗，彼此不影響（npm run smoke 會一起跑）。
// 只跑名稱有某個字的：node test/smoke/more.js 單字卡
const FAKE_YT = `
window.YT = { loaded: 1, Player: class {
  constructor(id, o) { window.__yt = this; this.o = o; this.t = 0; this.st = -1; this.vid = null; this.rate = 1; this.log = [];
    const el = document.getElementById(id); const f = document.createElement('iframe'); f.id = id; el.replaceWith(f);
    setTimeout(() => o.events.onReady({ target: this }), 10); }
  _set(s) { this.st = s; this.o.events.onStateChange({ data: s }); }
  cueVideoById(v) { this.vid = v; this.t = 0; setTimeout(() => this._set(5), 10); }
  playVideo() { this._set(1); } pauseVideo() { this._set(2); } stopVideo() { this._set(-1); }
  seekTo(t) { this.t = t; this.log.push(t); } getCurrentTime() { return this.t; } getPlayerState() { return this.st; }
  getDuration() { return 200; } getVideoData() { return window.__meta || { title: '', author: '' }; }
  setPlaybackRate(r) { this.rate = r; } getPlaybackRate() { return this.rate; } destroy() {}
} };
if (window.onYouTubeIframeAPIReady) window.onYouTubeIframeAPIReady();`;

// 開一個新視窗：data ＝ 資料檔的內容（存的是 JSON 字串），之後的存檔也會寫回這個物件
async function open(b, errs, data, routes = {}, { all = {}, before, ctx } = {}) {
  const c = await b.newContext(ctx), p = await c.newPage();
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await c.route(/^https:/, r => (r.request().url().includes('iframe_api') ? r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }) : r.fulfill({ status: 404, body: '' })));
  await c.route('**/data/all', r => r.fulfill({ json: { migrated: true, data, ...all } }));
  await c.route('**/data/set', r => { const j = r.request().postDataJSON(); Object.assign(data, j.set); for (const k of j.del || []) delete data[k]; return r.fulfill({ json: { ok: true } }); });
  for (const [url, fn] of Object.entries(routes)) await c.route(url, fn);
  if (before) await before(p);
  await p.goto('http://127.0.0.1:47615/'); await p.waitForTimeout(500);
  return { c, p, json: (k) => JSON.parse(data[k] || 'null') };
}
const song = (lrc, more) => ({ title: '測試歌', lrc, offset: 0, upd: 1, info: { track: '測試歌', artist: '某人' }, ...more });
// 影片標題和頻道名（自動找歌詞用）；LRCLIB 的一筆結果；Google 翻譯的假回應（每行前面加「中：」）
const meta = (title, author = '') => ({ before: (p) => p.addInitScript((m) => { window.__meta = m; }, { title, author }) });
const rec = (id, trackName, artistName, ls, duration = 200) => ({ id, trackName, artistName, duration, plainLyrics: ls.join('\n'), syncedLyrics: ls.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n') });
const zhAll = (r) => r.fulfill({ json: [query(r).get('q').split('\n').map((x, i, a) => ['中：' + x + (i < a.length - 1 ? '\n' : ''), x])] });
const LS = ['君の声が聞こえる', '走り出す明日へ', '夢を見ていた', 'あの日の空は青くて', '涙がこぼれた', '手を伸ばして', 'もう一度だけ', 'さよならは言わない'];
const must = (ok, msg) => { if (!ok) throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); };
const query = (r) => new URL(r.request().url()).searchParams;

const steps = {
  async '單字卡：同一個寫法有兩種讀音時存歌詞裡的那個；讀音、意思、筆記可以改'(b, errs) {
    const ent = (word, reading, en) => ({ slug: word + reading, japanese: [{ word, reading }], senses: [{ english_definitions: [en], parts_of_speech: ['I-adjective (keiyoushi)'] }] });
    const { c, p, json } = await open(b, errs, { library: JSON.stringify({ kkkkkkkkkkk: song('[00:01.00]辛い夜でも\n[00:05.00]辛かったね') }) }, {
      '**/jisho?*': r => r.fulfill({ json: { data: query(r).get('keyword') === '辛い' ? [ent('辛い', 'からい', 'spicy'), ent('辛い', 'つらい', 'painful'), ent('辛', 'かのと', 'eighth')] : [] } }),
      '**/zh?*': r => { const q = query(r).get('q'); return r.fulfill({ json: query(r).get('sl') === 'en'
        ? [q.split('\n').map((x, i, a) => [({ spicy: '辛辣', painful: '痛苦' }[x] || x) + (i < a.length - 1 ? '\n' : '')])]
        : [[['辣']], [['形容詞', ['辣', '辛辣']]]] }); },
    });
    await p.selectOption('#library', 'kkkkkkkkkkk'); await p.waitForSelector('#lyrics ruby', { timeout: 15000 });
    const look = async (n) => {
      const bb = await (await p.$(`#lyrics li:nth-child(${n}) .txt ruby`)).boundingBox();
      await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 4, { button: 'right' });
      await p.waitForFunction(() => /痛苦/.test(document.querySelector('#dpBody').textContent), null, { timeout: 3000 });
    };
    for (const n of [1, 2]) {   // 辛い、辛かった（活用形）
      await look(n);
      const first = await p.textContent('#dpBody .dpent');
      must(/つらい/.test(first) && /痛苦/.test(first) && !await p.$('#dpBody .dpzh'), '第一筆不是つらい：' + await p.textContent('#dpBody'));
      if (n === 1) await p.click('#dpAdd'); else must(/已在單字本/.test(await p.textContent('#dpAdd')), '活用形沒有對到同一張卡');
      await p.keyboard.press('Escape');
    }
    await p.waitForTimeout(150);
    let v = json('vocab');
    must(Object.keys(v).join() === '辛い' && v['辛い'].r === 'つらい' && v['辛い'].m === '痛苦', v);

    // 改卡片：Enter 存、Esc 取消；開著表單時不會被重畫清掉
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="vocab"]');
    const pen = (k) => p.click(`#vList li[data-k="${k}"] .vpen`), field = (n) => `#vList .vedit label:nth-of-type(${n}) >> css=input,textarea`;
    await pen('辛い');
    must(await p.$eval('#dictPop', x => x.hidden), '按編輯時打開了字典');
    await p.fill(field(1), 'からい'); await p.fill(field(2), '辣'); await p.fill(field(3), '筆記一');
    await p.evaluate(async () => { const a = await import('/app.js'), s = await import('/study.js'); a.store.set('vocab', { ...a.store.get('vocab'), 月: { w: '月', r: 'つき', m: '月亮', added: 1, due: 0 } }); s.updateDueBadge(); });
    must(await p.inputValue(field(2)) === '辣', '表單被重畫清掉');
    await p.press(field(1), 'Enter'); await p.waitForTimeout(150);
    v = json('vocab');
    must(v['辛い'].r === 'からい' && v['辛い'].m === '辣' && v['辛い'].note === '筆記一' && !v['辛い'].k, v);
    must(await p.evaluate(() => document.activeElement.className) === 'vpen' && !await p.$('.vedit'), '存完焦點沒回到編輯按鈕');
    // 已經有からい那張：つらい另外存一張；改成一樣的讀音會說明、不會蓋掉
    await p.click('[data-tab="view"]'); await look(1); await p.click('#dpAdd'); await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    v = json('vocab'); must(v['辛い【つらい】'] && v['辛い【つらい】'].r === 'つらい', v);
    await p.click('[data-tab="study"]'); await pen('辛い【つらい】'); await p.fill(field(1), 'カライ'); await p.click('.vedit button.primary');
    must(/已經有「辛い（カライ）」/.test(await p.textContent('.verr')), await p.textContent('.verr'));
    await p.press(field(1), 'Escape'); await p.waitForTimeout(150);
    must(!await p.$('.vedit') && json('vocab')['辛い【つらい】'].r === 'つらい', '取消後還是改了');
    await c.close();
  },

  async '複習：同一天到期的卡片，按「記得」後分散到不同天，按鈕上寫的天數就是實際的天數'(b, errs) {
    const voc = {}; for (const w of ['春', '夏', '秋']) voc[w] = { w, r: '', m: w, added: 1, due: 1, ivl: 1, ease: 2.5, reps: 1 };
    const { c, p, json } = await open(b, errs, { vocab: JSON.stringify(voc) });
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="vocab"]'); await p.click('#vReview');
    const said = [];
    for (let i = 0; i < 3; i++) { await p.click('#vShow'); said.push(await p.textContent('#vI3')); await p.click('#vGrade .g3'); }
    await p.waitForTimeout(150);
    const got = Object.values(json('vocab')).map(x => x.ivl + ' 天');
    must(new Set(got).size === 3 && [...got].sort().join() === [...said].sort().join(), [said, got]);
    await c.close();
  },

  async 'YouTube 連不到：歌曲清單、歌詞照樣能用；連上後自己載入播放器'(b, errs) {
    let online = false;
    const { c, p } = await open(b, errs, { library: JSON.stringify({ lllllllllll: song('[00:01.00]夢を見ていた\n[00:05.00]君の声') }) }, {
      'https://www.youtube.com/iframe_api': r => (online ? r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }) : r.abort()),
    }, { before: (p) => p.clock.install() });
    await p.selectOption('#library', 'lllllllllll');
    must(await p.$$eval('#lyrics li', l => l.length) === 2, '歌詞沒有出來');
    await p.clock.runFor(9000);
    must(/連不到 YouTube 播放器/.test(await p.textContent('#playerNotice')), await p.textContent('#playerNotice'));
    online = true;
    await p.clock.runFor(15000); await p.waitForFunction(() => window.__yt); await p.clock.runFor(100);
    must(await p.evaluate(() => window.__yt.vid) === 'lllllllllll' && await p.$eval('#playerNotice', x => x.hidden), '連上後沒有準備好影片');
    await c.close();
  },

  async 'YouTube 很慢：畫面不用等它'(b, errs) {
    const t = Date.now();
    const { c, p } = await open(b, errs, { library: JSON.stringify({ lllllllllll: song('[00:01.00]夢を見ていた') }) }, {
      'https://www.youtube.com/iframe_api': async r => { await new Promise(s => setTimeout(s, 6000)); await r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }).catch(() => {}); },
    }, { before: (p) => { p.goto = ((go) => (u) => go.call(p, u, { waitUntil: 'commit' }))(p.goto); } });
    await p.waitForFunction(() => document.querySelectorAll('#library option').length === 2, null, { timeout: 4000 });
    must(Date.now() - t < 5000, `等了 ${Date.now() - t} ms`);
    await c.close();
  },

  async '只有自己程式的錯誤才顯示在影片下面'(b, errs) {
    const { c, p } = await open(b, errs, {});
    const fire = (o) => p.evaluate((o) => {
      window.dispatchEvent(new ErrorEvent('error', { message: 'x', ...o, filename: (o.filename || '').replace('自己', location.origin) }));
      const n = document.querySelector('#playerNotice'); return n.hidden ? '' : n.textContent;
    }, o);
    must(await fire({ message: 'Script error.' }) === '' && await fire({ filename: 'https://www.youtube.com/a.js', lineno: 3 }) === '', '顯示了外部程式的錯誤');
    must(await fire({ filename: '自己/app.js', lineno: 12 }) === '程式錯誤：x（app.js:12）', '自己的錯誤沒有顯示');
    await c.close();
  },

  async '外觀：開程式不會自己存預設值；還原備份檔時沒改過的外觀、字幕位置換成備份的'(b, errs) {
    const clean = await open(b, errs, {}); await clean.p.waitForTimeout(700);
    must(!['look', 'subPos', 'subXY'].some(k => clean.json(k) !== null), '一開就存了 ' + ['look', 'subPos', 'subXY'].map(clean.json));
    await clean.c.close();
    // 以前的版本已經存過預設值
    const look = { sub: 1, list: 1, rt: 1, color: '#ffffff', bg: 0.6, zh: 1, zhList: 1, zhColor: '#dfe3ea', zhWhere: 'both' };
    const { c, p, json } = await open(b, errs, { look: JSON.stringify(look), subPos: '"below"', subXY: 'null', theme: '"dark"' });
    await p.setInputFiles('#bkFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'jp-lyrics-player', ver: 1, songs: 0, words: 0,
      data: { look: JSON.stringify({ ...look, sub: 1.4, color: '#ffff00' }), subPos: '"overlay"', subXY: '{"x":30,"y":20}', theme: '"light"' } })) });
    await p.click('.askBox button.primary'); await p.waitForFunction(() => /已還原/.test(document.querySelector('.askMsg')?.textContent || ''));
    const msg = await p.textContent('.askMsg');
    must(/已還原 3 項.*其他 1 項沒有比較新的/.test(msg), msg);
    must(json('look').sub === 1.4 && json('look').color === '#ffff00' && json('subPos') === 'overlay' && json('subXY').x === 30 && json('theme') === 'dark', ['look', 'subPos', 'subXY', 'theme'].map(json));
    await Promise.all([p.waitForNavigation(), p.click('.askBox button.primary')]); await p.waitForTimeout(400);
    must(await p.inputValue('#subPos') === 'overlay' && await p.inputValue('#cSub') === '1.4', '重新整理後沒有套用');
    await c.close();
  },

  async '中文翻譯：歌詞裡有一行【間奏】，其他行照樣翻；以前存錯的也會補'(b, errs) {
    const { c, p, json } = await open(b, errs, { trans: 'true' }, {
      '**/lrclib/search*': r => r.fulfill({ json: [rec(9, 'アイドル', 'YOASOBI', LS.map((x, i) => x + (i === 2 ? ' 【間奏】' : '')))] }), '**/zh?*': zhAll,
    }, meta('YOASOBI「アイドル」', 'YOASOBI'));
    const zh = () => p.$$eval('#lyrics li', l => l.map(x => (x.querySelector('.zh:not(.wait)') || {}).textContent || ''));
    const all = (n) => p.waitForFunction((n) => document.querySelectorAll('#lyrics .zh:not(.wait)').length === n, n, { timeout: 8000 });
    await p.fill('#url', 'https://youtu.be/jjjjjjjjjjj'); await p.click('#loadBtn'); await all(8);
    must((await zh()).every(x => x.startsWith('中：')), await zh());
    // 以前的版本：把「間奏」存成這首的翻譯
    const put = (map) => p.evaluate(async (map) => {
      const a = await import('/app.js'), s = await import('/study.js'), id = a.videoId;
      const src = { type: 'lrclib', label: 'LRCLIB 歌詞附的中文翻譯', hit: Object.keys(map).length, total: 8, sig: a.lyricSig() };
      a.store.set('zh:' + id, map); a.store.set('zhsrc:' + id, src); a.store.set('zhlrc:' + id, { map, src });
      s.setTrans(false); s.setTrans(true);
    }, map);
    await put({ [LS[4]]: '間奏' }); await all(8);
    must((await zh()).every(x => x.startsWith('中：')), await zh());
    // 真的只附了兩行中文：那兩行留著，其他用 Google 補；自己按「用歌詞附的」就只用那兩行
    await put({ [LS[0]]: '聽見你的聲音', [LS[1]]: '奔向明天吧我們' }); await all(8);
    must((await zh()).slice(0, 3).join() === '聽見你的聲音,奔向明天吧我們,中：夢を見ていた 【間奏】', await zh());
    await p.click('[data-tab="find"]'); await p.click('#trLrc'); await all(2);
    await p.click('#transBtn'); await p.click('#transBtn'); await p.waitForTimeout(400);
    must((await zh()).filter(Boolean).length === 2 && json('zhsrc:jjjjjjjjjjj').type === 'lrclib', '自己選的來源又被換掉');
    await c.close();
  },

  async '翻唱：歌手對不上照樣套用、不提醒，也不改掉原本的歌手'(b, errs) {
    const go = async (title, author, found, id) => {
      const o = await open(b, errs, {}, { '**/lrclib/search*': r => r.fulfill({ json: found }) }, meta(title, author));
      await o.p.fill('#url', 'https://youtu.be/' + id); await o.p.click('#loadBtn'); await o.p.waitForSelector('#lyrics li', { timeout: 8000 });
      const dl = await o.p.$$eval('#songInfo dt', l => Object.fromEntries(l.map(x => [x.textContent, x.nextSibling.textContent])));
      return { ...o, dl, toast: await o.p.evaluate(() => (document.querySelector('#toast.show') || {}).textContent || '') };
    };
    let x = await go('コブクロ「桜」Music Video', 'コブクロ', [rec(1, '桜', '別の歌手', LS, 203)], 'kkkkkkkkkkk');
    must(x.dl['歌手'] === 'コブクロ' && x.dl['歌名'] === '桜' && !x.dl['請確認'] && !x.toast, [x.dl, x.toast]);
    must(!/請確認|對不上/.test(await x.p.textContent('#fStatus')), await x.p.textContent('#fStatus'));
    await x.p.click('#saveBtn'); await x.p.waitForTimeout(200);
    must(x.json('library').kkkkkkkkkkk.info.artist === 'コブクロ', '存檔後歌手被換掉');
    await x.c.close();
    // 歌手對得上（名字在頻道名裡也算）
    x = await go('桜', '別の歌手 Official', [rec(1, '桜', '別の歌手', LS, 203)], 'kkkkkkkkkkk');
    must(!x.dl['請確認'] && x.dl['歌手'] === '別の歌手' && !x.toast, [x.dl, x.toast]); await x.c.close();
    // 原本的歌手只是拿頻道名猜的：用歌詞庫的歌手
    x = await go('桜', '音楽まとめ', [rec(1, '桜', 'コブクロ', LS, 203)], 'kkkkkkkkkkk');
    must(x.dl['歌手'] === 'コブクロ' && !x.dl['請確認'], x.dl);
    await x.c.close();
  },

  async '影片上的字幕：唱的時候寬度不變，拖過位置也不會提早折行或超出影片'(b, errs) {
    const lrc = '[00:01.00]消えない悲しみも綻びもあなたといれば\n[00:09.00]終わり';
    for (const subXY of [null, '{"x":52,"y":85}', '{"x":80,"y":85}']) {
      const { c, p } = await open(b, errs, { subPos: '"overlay"', progOn: 'true', ...(subXY ? { subXY } : {}), library: JSON.stringify({ ppppppppppp: song(lrc) }) }, {}, { ctx: { viewport: { width: 1913, height: 1000 } } });
      await p.selectOption('#library', 'ppppppppppp'); await p.waitForSelector('#lyrics ruby', { timeout: 20000 });
      await p.evaluate(() => { window.__yt._set(1); window.__yt.t = 1.05; }); await p.waitForSelector('#nowLine ruby'); await p.waitForTimeout(300);
      const r = await p.evaluate(async () => {
        const m = await import('/app.js'), nl = document.querySelector('#nowLine'), out = new Set(), seen = new Set();
        window.__yt._set(2);
        for (let t = 1; t < 9; t += 0.05) { m.paintProgress(0, t); out.add(nl.offsetWidth + 'x' + nl.offsetHeight); const k = nl.querySelector('.k-now'); if (k) seen.add(k.textContent); }
        const a = nl.getBoundingClientRect(), w = document.querySelector('#playerWrap').getBoundingClientRect();
        return { sizes: [...out], seen: seen.size, h: nl.offsetHeight / parseFloat(getComputedStyle(nl).fontSize), inside: a.left >= w.left && a.right <= w.right };
      });
      must(r.sizes.length === 1 && r.seen > 10 && r.h < 3 && r.inside, [subXY, r]);
      await c.close();
    }
  },

  async '歌曲清單照畫面上的歌名排序，跟歌單頁一樣'(b, errs) {
    const lib = {};
    [['紅蓮華', 'LiSA', '【MV】LiSA 紅蓮華'], ['夜に駆ける', 'YOASOBI', 'YOASOBI「夜に駆ける」'], ['Lemon', '米津玄師', '米津玄師 MV「Lemon」'], ['アイドル', 'YOASOBI', 'YOASOBI「アイドル」'], ['', '', 'Bling 影片標題']]
      .forEach(([track, artist, title], i) => { lib['aaaaaaaaaa' + i] = song('[00:01.00]夢', { title, info: { track, artist } }); });
    const { c, p } = await open(b, errs, { library: JSON.stringify(lib) });
    const got = await p.$$eval('#library option', l => l.slice(1).map(x => x.textContent));
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="plist"]');
    const pl = await p.$$eval('#plList .plname', l => l.map(x => x.textContent));
    must(got.length === 5 && got.join() === pl.join() && got[0] === 'Bling 影片標題' && got[1] === 'Lemon / 米津玄師' && got[2] === 'アイドル / YOASOBI', [got, pl]);
    await c.close();
  },

  async '快捷鍵：空白鍵播放／暫停、← → 倒退／快轉 5 秒；打字、聽寫、打拍對時、單字複習的按鍵照舊'(b, errs) {
    const { c, p } = await open(b, errs, {
      library: JSON.stringify({ mmmmmmmmmmm: song('[00:01.00]夢を見ていた\n[00:52.00]君の声が聞こえる\n[00:58.00]走り出す明日へ') }),
      vocab: JSON.stringify({ 夢: { w: '夢', r: 'ゆめ', m: '夢想', added: 1, due: 1, ivl: 1, ease: 2.5, reps: 1 } }), studySub: '"vocab"',
    });
    const yt = () => p.evaluate(() => ({ st: window.__yt.st, t: window.__yt.t })), key = async (...ks) => { for (const k of ks) await p.keyboard.press(k); await p.waitForTimeout(120); return yt(); };
    const put = (t, st) => p.evaluate(([t, st]) => { window.__yt._set(st); window.__yt.t = t; }, [t, st]).then(() => p.waitForTimeout(750));   // 等上一次跳轉的記錄過期
    const is = (r, st, t, msg) => must(r.st === st && (t === undefined || Math.abs(r.t - t) < 0.01), `${msg}：${JSON.stringify(r)}`);
    // 用滑鼠從清單選歌：焦點還在選單上，空白鍵是播放
    await p.focus('#library'); await p.selectOption('#library', 'mmmmmmmmmmm'); await p.waitForTimeout(200);
    is(await key('ArrowRight'), 5, 0, '還沒開始播就快轉');
    is(await key(' '), 1, undefined, '沒有播放'); is(await key(' '), 2, undefined, '沒有暫停');
    // 暫停中快轉：停在新的位置，歌詞跟過去
    await put(50, 2); is(await key('ArrowRight'), 2, 55, '快轉');
    must(await p.$eval('#lyrics li:nth-child(2)', x => x.classList.contains('current')), '歌詞沒有跟過去');
    is(await key('ArrowLeft', 'ArrowLeft'), 2, 45, '倒退');
    await put(197, 1); is(await key('ArrowRight', 'ArrowRight'), 1, 199.5, '結尾'); await put(3, 1); is(await key('ArrowLeft'), 1, 0, '開頭');
    // 播放器晚一點才回報新的時間：連按三下還是 15 秒
    await p.evaluate(() => { window.__yt.seekTo = function (t) { setTimeout(() => { this.t = t; }, 300); }; });
    await put(50, 1); await key('ArrowRight', 'ArrowRight', 'ArrowRight'); await p.waitForTimeout(400); is(await yt(), 1, 65, '連按');
    await p.evaluate(() => { delete window.__yt.seekTo; });
    // 用滑鼠點過的按鈕、勾選框：空白鍵是播放／暫停，不是再按一次；用 Tab 移過去的照原本的用法
    await p.click('[data-tab="settings"]'); await p.focus('[data-tab="settings"]'); is(await key(' '), 2, undefined, '按鈕留著焦點時');
    await p.evaluate(() => document.querySelector('[data-tab="find"]').focus()); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
    is(await key(' '), 2, undefined, 'Tab 移到的按鈕'); must(await p.evaluate(() => window.App.currentTab) === 'find', 'Tab 移到的按鈕沒有按下去');
    // 打字
    await p.click('#fTrack'); await p.fill('#fTrack', ''); is(await key('a', ' ', 'b', 'ArrowLeft'), 2, 65, '打字時'); must(await p.inputValue('#fTrack') === 'a b', await p.inputValue('#fTrack'));
    // 對話框開著
    await p.click('[data-tab="view"]'); await p.keyboard.press('?'); await p.waitForSelector('.askBox');
    must(/空白鍵 播放／暫停、← → 倒退／快轉 5 秒/.test(await p.textContent('.askMsg')), await p.textContent('.askMsg'));
    is(await key('ArrowRight', ' '), 2, 65, '對話框'); must(!await p.$('.askBox'), '空白鍵沒有按「知道了」');
    // 單字複習：看答案
    await p.click('[data-tab="study"]'); await p.click('#vReview'); is(await key('ArrowRight', ' '), 2, 65, '單字複習'); must(await p.isVisible('#vGrade'), '沒有顯示答案');
    // 聽寫：重播這句、換行（剛用滑鼠點過「聽寫」分頁）
    await put(2, 2); await p.click('.subtab[data-tab="dict"]'); await p.waitForTimeout(200);
    is(await key(' '), 1, 0.8, '聽寫重播'); is(await key('ArrowRight'), 1, 51.8, '聽寫下一句');
    // 打拍對時：還沒開始時不動作，開始後是打點、倒退 3 秒
    await p.evaluate(() => import('/app.js').then(m => m.showTab('sync'))); await put(30, 2); is(await key(' ', 'ArrowRight'), 2, 30, '打拍對時還沒開始');
    await p.click('#syncStart'); await put(20, 1); is(await key(' ', 'ArrowRight', 'ArrowLeft'), 1, 17, '打拍對時');
    must(await p.evaluate(() => import('/app.js').then(m => m.syncing.next)) === 1, '沒有打點');
    await c.close();
  },

  async '單首重播：播完從頭再播，也算多聽一次；播歌單時停在同一首，關掉才換下一首'(b, errs) {
    const data = { library: JSON.stringify({ nnnnnnnnnnn: song('[00:01.00]夢を見ていた', { info: { track: 'あ' } }), ooooooooooo: song('[00:01.00]君の声', { info: { track: 'い' } }) }) };
    const { c, p, json } = await open(b, errs, data);
    const yt = () => p.evaluate(() => { const y = window.__yt; return `${y.vid} ${y.st} ${y.t}`; });
    const end = async () => { await p.evaluate(() => { window.__yt.t = 200; window.__yt._set(0); }); await p.waitForTimeout(150); return yt(); };
    const listen = () => p.waitForTimeout(1300), toast = () => p.evaluate(() => (document.querySelector('#toast.show') || {}).textContent || '');
    await p.selectOption('#library', 'nnnnnnnnnnn'); await p.waitForTimeout(150);
    await p.keyboard.press(' '); must(await end() === 'nnnnnnnnnnn 5 0', '關著：' + await yt());
    const on = () => p.$eval('#loopOne', x => x.classList.contains('on') && x.getAttribute('aria-pressed') === 'true');
    await p.click('#loopOne'); must(await on() && /播完會從頭再播同一首/.test(await toast()), '沒有打開');
    await p.keyboard.press(' '); await listen(); must(await end() === 'nnnnnnnnnnn 1 0', '第一次：' + await yt());
    await listen(); must(await end() === 'nnnnnnnnnnn 1 0', '第二次：' + await yt()); await listen();
    must(await p.evaluate(() => import('/study.js').then(m => m.stats.songs.nnnnnnnnnnn.plays)) === 3, '次數 ' + await p.evaluate(() => import('/study.js').then(m => JSON.stringify(m.stats.songs))));
    // 單字卡「聽例句」播到影片結尾：停住就好
    await p.evaluate(() => import('/study.js').then(m => m.playRange(195, 204))); await p.waitForTimeout(100); must(await end() === 'nnnnnnnnnnn 5 0', '聽例句：' + await yt());
    // 重開程式還記得；開著時播歌單會說明
    must(json('loopOne') === true, data.loopOne); await p.reload(); await p.waitForTimeout(500); must(await on(), '沒有記住');
    await p.click('[data-tab="study"]'); await p.click('.subtab[data-tab="plist"]'); await p.click('#plPlay'); must(/單首重播.*開著/.test(await toast()), await toast());
    await p.waitForTimeout(200); await listen(); must(await end() === 'nnnnnnnnnnn 1 0', '歌單：' + await yt());
    // 「取消」先取消段落重複，再按一次才取消整首
    await p.click('#abLine'); await p.click('#abOff'); must(await on() && !await p.textContent('#abState'), '取消段落時連整首也取消了'); await p.click('#abOff'); must(!await on(), '取消沒有用');
    await p.waitForTimeout(3000); await end(); await p.waitForTimeout(300); must(/^ooooooooooo 1/.test(await yt()), '關掉後：' + await yt());
    await c.close();
  },

  async '網頁模式：空白鍵、← →、單首重播也能用；廣告不能快轉；網頁還沒準備好時不會出錯'(b, errs) {
    const { c, p } = await open(b, errs, { loopOne: 'true', library: JSON.stringify({ ppppppppppp: song('[00:01.00]夢を見ていた') }) }, {}, {
      ctx: { userAgent: 'Mozilla/5.0 Chrome/140.0.0.0 Electron/45.7.0 Safari/537.36', bypassCSP: true },
      before: (p) => p.addInitScript(() => {
        const v = window.__v = { currentTime: 0, duration: 200, paused: true, playbackRate: 1, ended: false, play() { this.paused = false; }, pause() { this.paused = true; } };
        const mp = { classList: { contains: (x) => x === 'ad-showing' && !!v.ad }, querySelector: () => v };
        const doc = { querySelector: (q) => (q === '#movie_player' ? mp : q === '#movie_player video' ? v : q === '#movie_player.ad-showing' && v.ad ? mp : null) };
        const mk = document.createElement.bind(document);
        document.createElement = (n, o) => {
          const el = mk(n, o);
          if (n === 'webview') Object.assign(el, { getTitle: () => '', executeJavaScript: (js) => { if (!v.ready) throw new Error('The WebView must be attached to the DOM'); return Promise.resolve(new Function('document', 'window', 'return ' + js)(doc, {})); } });
          return el;
        };
      }),
    });
    const v = (o) => p.evaluate((o) => { Object.assign(window.__v, o); }, o || {}).then(() => p.waitForTimeout(600)).then(() => p.evaluate(() => `${window.__v.paused ? '停' : '播'} ${window.__v.currentTime}`));
    const key = async (k) => { await p.keyboard.press(k); await p.waitForTimeout(50); return p.evaluate(() => `${window.__v.paused ? '停' : '播'} ${window.__v.currentTime}`); };
    await p.selectOption('#library', 'ppppppppppp'); await p.waitForTimeout(100); await p.evaluate(() => window.__yt.o.events.onError({ data: 150 }));
    await key(' '); await key('ArrowRight'); must(await p.$eval('#playerNotice', x => x.hidden), await p.textContent('#playerNotice'));
    await v({ ready: true }); await p.waitForTimeout(700);
    must(await key(' ') === '播 0', '播放 ' + await v()); await v({ currentTime: 40 }); must(await key(' ') === '停 40', '暫停 ' + await v());
    await p.waitForTimeout(800); must(await key('ArrowRight') === '停 45', '快轉 ' + await v()); await p.waitForTimeout(800); must(await key('ArrowLeft') === '停 40', '倒退 ' + await v());
    await v({ ad: true, currentTime: 3 }); must(await key('ArrowRight') === '停 3', '廣告 ' + await v());
    await v({ ad: false, currentTime: 199.8, paused: false }); must(await v() === '播 0', '重播 ' + await v());
    await c.close();
  },

  async '資料檔壞掉、已經用自動備份補回來：開程式時說明'(b, errs) {
    const { c, p } = await open(b, errs, {}, {}, { all: { repaired: [{ name: '歌曲清單', from: '2026-12-22' }, { name: '單字本', from: null }] } });
    await p.waitForSelector('.askBox', { timeout: 3000 });
    const t = await p.textContent('.askMsg');
    must(/「歌曲清單」的資料檔壞了，已經改用 2026-12-22 的自動備份/.test(t) && /「單字本」的資料檔壞了，也沒有可以用的自動備份/.test(t) && !await p.$('#dataWarn'), t);
    await c.close();
  },

  async '版面：1280 寬兩排控制列各一行、唱到下一行時歌詞不會跳動、深色模式的字看得清楚'(b, errs) {
    const lrc = LS.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n');
    const { c, p } = await open(b, errs, { theme: '"dark"', famOn: 'true', progOn: 'true', wordStatus: JSON.stringify({ 声: 'learning', 君: 'unknown' }), library: JSON.stringify({ ppppppppppp: song(lrc) }) }, {}, { ctx: { viewport: { width: 1280, height: 800 } } });
    must(await p.isVisible('#hintSearch') && /歌詞會顯示在這裡/.test(await p.textContent('#emptyMsg')), '沒有開始的說明');
    await p.selectOption('#library', 'ppppppppppp'); await p.waitForSelector('#lyrics .fam-l', { timeout: 15000 });
    const h = await p.$$eval('#controls, #controls2', l => l.map(x => x.offsetHeight)); must(h.every(x => x < 40), '控制列折行 ' + h);
    const at = async (t) => { await p.evaluate((t) => { window.__yt.t = t; window.__yt._set(1); }, t); await p.waitForTimeout(250); return p.$$eval('#lyrics li', l => l.map(x => [x.offsetTop, x.offsetHeight].join())); };
    const [x, y] = [await at(1.5), await at(9.5)]; must(x.join('|') === y.join('|') && await p.$('#lyrics li:nth-child(3).current'), { x, y });
    // 對比：把底色一層層疊起來算（次要文字、變色字都要 4.5 以上）
    const low = await p.evaluate(() => {
      const rgb = (s) => { const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; }, mix = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3]));
      const lum = (c) => c.map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bad = [], test = (what) => document.querySelectorAll('#lyrics .txt, #lyrics .txt *, #lyrics .t').forEach(e => {
        const chain = []; for (let n = e; n; n = n.parentElement) chain.unshift(rgb(getComputedStyle(n).backgroundColor));
        const bg = chain.reduce((a, c) => mix(c, a), [255, 255, 255]), a = lum(mix(rgb(getComputedStyle(e).color), bg)), z = lum(bg), r = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
        if (r < 4.5) bad.push(what + ' ' + e.textContent + ' ' + r.toFixed(2));
      });
      document.querySelectorAll('#lyrics, #lyrics *').forEach(e => { e.style.transition = 'none'; });
      test('平常'); document.querySelectorAll('#lyrics li').forEach(l => l.classList.add('current')); test('目前這行');
      document.querySelectorAll('#lyrics .txt *').forEach(e => e.classList.add('k-done')); test('變色字');
      return bad;
    });
    must(!low.length, low.slice(0, 5)); await c.close();
  },
};

module.exports = steps;
if (require.main === module) {
  const fs = require('fs'), os = require('os'), path = require('path');
  process.env.SMOKE_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-smoke-'));
  require('./server');
  (async () => {
    const b = await require('playwright').chromium.launch(), errs = [];
    for (const [name, fn] of Object.entries(steps)) {
      if (process.argv[2] && !name.includes(process.argv[2])) continue;
      const n = errs.length, t = Date.now();
      try { await fn(b, errs); } catch (e) { errs.push(e.message); }
      console.log(errs.length > n ? '✗' : '✓', name, `${Date.now() - t} ms`, errs.slice(n).join('\n  '));
    }
    await b.close();
    process.exit(errs.length ? 1 : 0);
  })();
}
