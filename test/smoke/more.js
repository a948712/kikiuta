// 冒煙測試後半：每一步自己開新的視窗，彼此不影響（npm run smoke 會一起跑）。
// 只跑名稱有某個字的：node test/smoke/more.js 單字卡
const a11y = require('./a11y');
const HOME = `http://127.0.0.1:${process.env.SMOKE_PORT || 47615}`;
const FAKE_YT = `
window.YT = { loaded: 1, Player: class {
  constructor(id, o) { window.__yt = this; this.o = o; this.t = 0; this.st = -1; this.vid = null; this.rate = 1; this.log = [];
    const el = document.getElementById(id); const f = document.createElement('iframe'); f.id = id; f.title = '影片'; el.replaceWith(f);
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
  await p.goto(HOME + '/'); await p.waitForTimeout(500);
  return { c, p, json: (k) => JSON.parse(data[k] || 'null') };
}
const song = (lrc, more) => ({ title: '測試歌', lrc, offset: 0, upd: 1, info: { track: '測試歌', artist: '某人' }, ...more });
// 影片標題和頻道名（自動找歌詞用）；LRCLIB 的一筆結果；Google 翻譯的假回應（每行前面加「中：」）
const meta = (title, author = '') => ({ before: (p) => p.addInitScript((m) => { window.__meta = m; }, { title, author }) });
const rec = (id, trackName, artistName, ls, duration = 200) => ({ id, trackName, artistName, duration, plainLyrics: ls.join('\n'), syncedLyrics: ls.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n') });
const zhAll = (r) => r.fulfill({ json: [query(r).get('q').split('\n').map((x, i, a) => ['中：' + x + (i < a.length - 1 ? '\n' : ''), x])] });
const LS = ['君の声が聞こえる', '走り出す明日へ', '夢を見ていた', 'あの日の空は青くて', '涙がこぼれた', '手を伸ばして', 'もう一度だけ', 'さよならは言わない'];
const must = (ok, msg) => { if (!ok) throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); };
/** 這個畫面的無障礙檢查，深淺色都看 */
async function looks(p, where) {
  for (const colorScheme of ['light', 'dark']) { await p.emulateMedia({ colorScheme, reducedMotion: 'reduce' }); await p.waitForTimeout(150); const bad = await a11y.scan(p, `${where} ${colorScheme}`); must(!bad.length, bad.join('；')); }
}
const LONG = LS.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n');   // 整首都有時間的歌詞
const AI_CFG = { provider: 'claude', models: { claude: ['m'], gemini: [], deepseek: [] }, prices: {}, auto: { claude: 'm' }, claude: { has: true, model: 'auto' }, gemini: {}, deepseek: {} };
const query = (r) => new URL(r.request().url()).searchParams;

// 假的麥克風：會嗶嗶叫，也不用按「允許」
const MIC = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] };
const word = (w, r, m, more) => ({ w, r, m, pos: '名詞', added: 1, due: 1, ivl: 1, ease: 2.5, reps: 1, ...more });

const steps = {
  async '聽音選意思：先聽再選、選錯算忘記、唸不出來改看字；每天的上限；看答案時唸出單字'(b, errs) {
    const voc = Object.fromEntries([['夢', 'ゆめ', '夢想'], ['声', 'こえ', '聲音'], ['空', 'そら', '天空'], ['手', 'て', '手'], ['涙', 'なみだ', '眼淚']].map(([w, r, m], i) => [w, word(w, r, m, { added: i, due: i + 1, line: LS[2] })]));
    let said = [], broken = false;
    const { c, p, json } = await open(b, errs, { vocab: JSON.stringify(voc), vMode: '"listen"', vMax: '3' }, { '**/tts?*': (r) => { said.push(query(r).get('q')); return broken ? r.fulfill({ status: 502, json: {} }) : r.fallback(); } });
    await p.evaluate(() => __test.app.showTab('vocab')); await p.waitForFunction(() => __test.app.tkReady, null, { timeout: 15000 });
    must(/3 個該複習，另外 2 個明天再說/.test(await p.textContent('#vDue')) && /\(3\)/.test(await p.textContent('#vocabTab')), await p.textContent('#vDue'));
    await p.click('#vReview'); await p.waitForTimeout(300);
    must(!await p.isVisible('#vWord') && !await p.isVisible('#vLine') && !await p.isVisible('#vOpts') && await p.locator('#vPick button').count() === 4, '題目還沒答就看得到字');
    must(said[0] === '夢' || said[0] === 'ゆめ', said);
    const pick = async (ok) => p.keyboard.press(String(1 + await p.$$eval('#vPick button', (l, ok) => l.findIndex((x) => !!x.dataset.ok === ok), ok)));
    await p.keyboard.press('r'); await p.waitForTimeout(200);
    await pick(true); must(await p.isVisible('#vWord') && await p.textContent('#vRead') === 'ゆめ' && await p.locator('#vPick .good').count() === 1, '選對沒有翻開');
    await p.keyboard.press(' '); await p.waitForTimeout(200);
    must(json('vocab')['夢'].rev > 0 && json('vocab')['夢'].reps === 2, json('vocab')['夢']);
    await pick(false); must(await p.locator('#vPick .bad').count() === 1 && await p.locator('#vPick .good').count() === 1, '選錯沒有標出來');
    broken = true; await p.keyboard.press('Enter'); await p.waitForTimeout(500);
    must(json('vocab')['声'].lapses === 1, '選錯按 Enter 不是忘記');
    must(await p.isVisible('#vWord') && !await p.isVisible('#vPick'), '唸不出來沒有改成看字');
    await p.keyboard.press(' '); await p.keyboard.press('3'); await p.waitForTimeout(200);   // 空
    await p.keyboard.press(' '); await p.keyboard.press('3'); await p.waitForTimeout(200);   // 剛剛忘記的「声」再考一次
    must(/複習完了！這次複習 4 張/.test(await p.textContent('#vDue')) && /^再複習 2 個/.test(await p.textContent('#vReview')), await p.textContent('#vDue') + await p.textContent('#vReview'));
    broken = false; said = []; await p.click('#vReview'); must(await p.textContent('#vLeft') === '還有 2 張', '沒有再多給'); await p.click('#vQuit');
    await p.selectOption('#vMode', 'word'); await p.selectOption('#vMax', '0'); must(/2 個該複習$/.test(await p.textContent('#vDue')), await p.textContent('#vDue'));
    said = []; await p.click('#vReview'); must(await p.isVisible('#vWord') && !said.length, '看字的題目先唸出來了');
    await p.click('#vShow'); await p.waitForTimeout(200); must(await p.isVisible('#vSay'), '沒有唸單字的按鈕');
    await p.click('#vQuit'); await p.click('#vList li .say'); await p.waitForTimeout(200); must(!await p.isVisible('#dictPop'), '按小喇叭打開了字典');
    await c.close();
  },

  async '預習生字：常唱的先列、加入單字本、標成已會、單字本有例句'(b, errs) {
    const { c, p, json } = await open(b, errs, { famAuto: '"off"' }, {
      '**/jisho?*': (r) => { const w = query(r).get('keyword'); return r.fulfill({ json: { data: [{ slug: w, japanese: [{ word: w, reading: '' }], senses: [{ english_definitions: ['x'], parts_of_speech: ['Noun'] }] }] } }); },
      '**/zh?*': zhAll,
    });
    await p.evaluate(() => __test.app.showTab('prep')); must(/先選一首有歌詞的歌/.test(await p.textContent('#prepState')), await p.textContent('#prepState'));
    await p.evaluate((lrc) => { const a = __test.app; a.loadVideo('ppppppppppp'); a.setLines(__test.LRC.parse(lrc)); }, LONG + '\n[00:40.00]夢の中で夢を見る');
    await p.waitForSelector('#prepList li', { timeout: 15000 }); await p.waitForFunction(() => !/查詢中/.test(document.querySelector('#prepList').textContent));
    const first = await p.textContent('#prepList li:first-child');
    must(/^夢/.test(first) && /唱 3 次/.test(first) && /中：/.test(first), first);
    const n = await p.locator('#prepList li').count();
    await p.click('#prepList li:nth-child(2) .row button:nth-child(2)'); await p.waitForTimeout(200); must(Object.values(json('wordStatus') || {}).join() === 'known', '沒有標成已會');
    await p.click('#prepAll'); await p.waitForFunction(() => document.querySelector('#prepAll').hidden);
    await p.waitForTimeout(300); const voc = json('vocab');
    must(Object.keys(voc).length === n - 1 && voc['夢'].line === LS[2] && voc['夢'].m.includes('中：') && voc['夢'].vid === 'ppppppppppp', voc);
    must(json('library').ppppppppppp, '沒有自動存歌');
    await p.click('#prepReview'); must(await p.isVisible('#vCard'), '沒有開始複習'); await c.close();
  },

  async '錄音跟唱：錄音、聽自己的、和原唱對照、換行各自保留、換歌就刪掉'(b0, errs) {
    const b = await require('playwright').chromium.launch(MIC);
    const { p, json } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song(LONG), qqqqqqqqqqq: song(LONG) }) });
    // 播放時間會走的假播放器（4 倍速：再快的話，跳轉後 0.7 秒內就超過這一行，會被當成自己跳走）；記下網頁放了哪些聲音
    await p.evaluate(() => { const y = window.__yt; setInterval(() => { if (y.st === 1) y.t += 0.2; }, 50); const s = y.seekTo; y.seekTo = function (t) { s.call(this, t); this._set(1); };
      window.__mine = 0; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__mine++; return play.call(this); }; });
    await p.evaluate(() => { __test.app.openSaved('ppppppppppp'); __test.app.showTab('rec'); }); await p.waitForTimeout(300);
    must(/第 1 \/ 8 行/.test(await p.textContent('#recNo')) && await p.isDisabled('#recMine'), await p.textContent('#recNo'));
    await p.keyboard.press('ArrowRight'); must(/第 2/.test(await p.textContent('#recNo')), '方向鍵沒有換行');
    await p.click('#recBtn'); await p.waitForTimeout(900); must(/錄音中/.test(await p.textContent('#recState')), await p.textContent('#recState'));
    must(parseFloat(await p.evaluate(() => document.querySelector('#recMeter').style.getPropertyValue('--v'))) >= 0, '沒有音量');
    await p.waitForTimeout(700); await p.keyboard.press(' '); await p.waitForFunction(() => /錄好了/.test(document.querySelector('#recState').textContent));
    must(await p.isEnabled('#recMine') && await p.evaluate(() => window.__yt.st) !== 1, '空白鍵讓影片動了');
    await p.click('#recBoth'); await p.waitForTimeout(300); must(await p.evaluate(() => window.__yt.st) === 1 && !await p.evaluate(() => window.__mine), '沒有先放原唱');
    await p.waitForFunction(() => window.__mine === 1, null, { timeout: 5000 }); must(await p.evaluate(() => window.__yt.st) === 2, '原唱沒有停');
    await p.keyboard.press('ArrowRight'); must(await p.isDisabled('#recMine'), '別行的錄音跑過來了'); await p.keyboard.press('ArrowLeft'); must(await p.isEnabled('#recMine'), '換行後錄音不見了');
    await p.check('#recWith'); await p.click('#recBtn'); await p.waitForTimeout(300); must(await p.evaluate(() => window.__yt.st) === 1, '沒有同時放原唱');
    await p.waitForFunction(() => /錄好了/.test(document.querySelector('#recState').textContent), null, { timeout: 9000 });   // 自己停
    await p.evaluate(() => { __test.app.openSaved('qqqqqqqqqqq'); __test.app.showTab('rec'); }); await p.keyboard.press('ArrowRight'); must(await p.isDisabled('#recMine'), '換歌後還留著上一首的錄音');
    await p.evaluate(() => __test.app.flushStats()); await p.waitForTimeout(200); must(Object.values(json('stats').days)[0].sings === 2, json('stats').days);
    await b.close();
  },

  async '唱清楚：第一次先問、標出沒聽到的詞、不打分數；重錄就清掉；沒有金鑰會說'(b0, errs) {
    const b = await require('playwright').chromium.launch(MIC), sent = []; let kana = 'きみのがきこえる';
    const cfg = { ...AI_CFG, provider: 'gemini', models: { ...AI_CFG.models, gemini: ['g'] }, gemini: { has: true, model: 'auto' } }; let now = AI_CFG;
    const { p, json } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song(LONG) }) }, {
      '**/ai/config*': (r) => r.fulfill({ json: now }),
      '**/ai/hear': (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: kana === null ? { error: '用量到上限了' } : { kana, model: 'g', usage: { inTok: 1, outTok: 1, usd: 0, free: true } } }); },
    });
    await p.evaluate(() => { __test.app.openSaved('ppppppppppp'); __test.app.showTab('rec'); }); await p.waitForFunction(() => __test.app.tkReady, null, { timeout: 15000 });
    must(await p.isDisabled('#recCheck'), '還沒錄音就能按');
    const take = async () => { await p.click('#recBtn'); await p.waitForTimeout(900); await p.click('#recBtn'); await p.waitForFunction(() => /錄好了/.test(document.querySelector('#recState').textContent)); };
    await take(); await p.click('#recCheck'); await p.waitForFunction(() => /填 Gemini 金鑰/.test(document.querySelector('#recState').textContent));
    now = cfg; await p.reload(); await p.waitForTimeout(500);
    await p.evaluate(() => { __test.app.openSaved('ppppppppppp'); __test.app.showTab('rec'); }); await p.waitForFunction(() => __test.app.tkReady, null, { timeout: 15000 }); await take();
    await p.click('#recCheck'); await p.waitForSelector('.askBox'); must(/Gemini/.test(await p.textContent('.askMsg')), '沒有先說會傳給誰');
    await p.keyboard.press('Escape'); await p.waitForTimeout(200); must(!sent.length && await p.isEnabled('#recCheck'), '按取消還是傳了');
    await p.click('#recCheck'); await p.click('.askBtns .primary'); await p.waitForSelector('#recHeard mark');
    must(await p.textContent('#recHeard mark') === '声' && /きみのがきこえる/.test(await p.textContent('#recHeard')) && !/分|%/.test(await p.textContent('#recHeard')), await p.textContent('#recHeard'));
    must(Buffer.from(sent[0].audio, 'base64').toString('latin1', 0, 4) === 'RIFF' && sent[0].audio.length > 20000 && Object.keys(sent[0]).join() === 'audio', Object.keys(sent[0]));
    must(json('singSend') === true, '沒有記住同意過'); await looks(p, '唱清楚');
    kana = 'きみのこえがきこえる'; await take(); must(!await p.isVisible('#recHeard'), '重錄後還留著上次的結果');
    await p.click('#recCheck'); await p.waitForSelector('#recHeard b'); must(/每個字都聽得出來/.test(await p.textContent('#recHeard')), await p.textContent('#recHeard'));
    kana = ''; await p.click('#recCheck'); await p.waitForFunction(() => /聽不出是這一句/.test(document.querySelector('#recHeard').textContent));
    kana = null; await p.click('#recCheck'); await p.waitForFunction(() => /用量到上限/.test(document.querySelector('#recState').textContent)); must(await p.isEnabled('#recCheck'), '失敗後不能再試');
    await b.close();
  },

  async '只看這首歌：比例、只複習這首的字、還沒到期的提前複習不改時間'(b, errs) {
    const later = Date.now() + 9 * 864e5, voc = { 夢: word('夢', 'ゆめ', '夢想'), 涙: word('涙', 'なみだ', '眼淚', { due: later, ivl: 30 }), 犬: word('犬', 'いぬ', '狗') };
    const { c, p, json } = await open(b, errs, { vocab: JSON.stringify(voc), library: JSON.stringify({ ppppppppppp: song(LONG) }), famAuto: '"off"' });
    await p.evaluate(() => __test.app.showTab('vocab')); must(!await p.isVisible('#vSongRow'), '沒選歌也出現');
    await p.evaluate(() => { __test.app.openSaved('ppppppppppp'); __test.app.showTab('vocab'); }); await p.waitForFunction(() => /已會 \d+%（1 個）、學習中 1 個/.test(document.querySelector('#vSongText').textContent), null, { timeout: 15000 });
    must(/共 3 個，2 個該複習/.test(await p.textContent('#vDue')), await p.textContent('#vDue'));
    await p.check('#vSong'); must(/這首歌 2 個，1 個該複習/.test(await p.textContent('#vDue')) && !/犬/.test(await p.textContent('#vList')), await p.textContent('#vDue')); await looks(p, '只看這首歌');
    await p.click('#vReview'); must(await p.textContent('#vWord') === '夢' && await p.textContent('#vLeft') === '還有 1 張', await p.textContent('#vWord'));
    await p.keyboard.press(' '); await p.keyboard.press('3'); await p.waitForTimeout(300);
    must(/提前複習 2 個/.test(await p.textContent('#vReview')), await p.textContent('#vReview'));
    await p.click('#vReview'); await p.keyboard.press(' '); must(await p.textContent('#vI3') === '不變', await p.textContent('#vI3'));
    await p.keyboard.press('3'); await p.keyboard.press(' '); await p.keyboard.press('3'); await p.waitForTimeout(300);
    must(json('vocab')['涙'].due === later && json('vocab')['涙'].ivl === 30, json('vocab')['涙']);
    await p.uncheck('#vSong'); must(/共 3 個，1 個該複習/.test(await p.textContent('#vDue')), await p.textContent('#vDue')); await c.close();
  },

  async '漢字拆解：意思、讀音、等級、單字本裡同一個字的詞'(b, errs) {
    const { c, p } = await open(b, errs, { vocab: JSON.stringify({ 新聞: word('新聞', 'しんぶん', '報紙') }), library: JSON.stringify({ ppppppppppp: song(LONG) }) }, { '**/jisho?*': (r) => r.fulfill({ json: { data: [] } }), '**/zh?*': zhAll });
    await p.evaluate(() => { __test.app.openSaved('ppppppppppp'); __test.app.showTab('vocab'); }); await p.click('#vList li .vm'); await p.waitForSelector('#dpKanji:not([hidden])');
    await p.waitForFunction(() => /中：/.test(document.querySelector('#dpKanji').textContent)); const t = await p.textContent('#dpKanji');
    must(/新/.test(t) && /聞/.test(t) && /ブン/.test(t) && /N5/.test(t), t); await looks(p, '漢字拆解'); await c.close();
  },

  async '推薦給你：照會的單字挑、存過的不推薦、歌單也有；第一次用的人不顯示'(b, errs) {
    const n = await open(b, errs, {}); await n.p.waitForTimeout(500); must(!await n.p.isVisible('#homeRec'), '什麼都還沒有就推薦'); await n.c.close();
    const { c, p } = await open(b, errs, { vocab: JSON.stringify({ 夢: word('夢', 'ゆめ', '夢想') }) });
    await p.waitForSelector('#homeRec:not([hidden])', { timeout: 15000 }); must(await p.locator('#homeRecSongs li').count() === 5 && /生字 \d+ 個/.test(await p.textContent('#homeRecSongs')), await p.textContent('#homeRec')); await looks(p, '推薦給你');
    await p.evaluate(() => __test.app.showTab('plist')); await p.selectOption('#plSel', '****'); must(await p.locator('#plList li').count() === 20 && /已懂 \d+%/.test(await p.textContent('#plList')) && await p.isDisabled('#plDel'), await p.textContent('#plList')); await looks(p, '推薦歌單');
    await p.evaluate(() => __test.app.showTab('view')); await p.click('#homeRecSongs button'); await p.waitForTimeout(300); must(/^[\w-]{11}$/.test(await p.evaluate(() => __test.app.videoId)), '點推薦的歌沒有播放'); await c.close();
  },

  async '每日目標：進度、達成一次只說一次；時間到了提醒；還沒選歌時的範例歌和該複習的字'(b, errs) {
    const day = await (async () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; })();
    const { c, p, json } = await open(b, errs, { vocab: JSON.stringify({ 夢: word('夢', 'ゆめ', '夢想') }), stats: JSON.stringify({ days: { [day]: { listen: 400, dictLines: 3 } }, songs: {} }), remindOn: 'true', remindAt: '"00:00"' });
    const home = await p.textContent('#home'); must(/今天的目標/.test(home) && /0／1 個/.test(home) && /有 1 個單字該複習了/.test(home), home);
    must(!await p.isVisible('#emptyMsg') && await p.locator('#homeSongs li').count() > 0, '沒有範例歌');
    await p.click('#homeLevels button:nth-child(3)'); must(await p.getAttribute('#homeLevels button:nth-child(3)', 'aria-pressed') === 'true', '換等級沒反應');
    await p.evaluate(() => { __test.app.showTab('stats'); }); await p.waitForTimeout(200); must(/單字該複習了/.test(await p.textContent('#toast')), '沒有提醒');
    await p.evaluate(() => __test.app.showTab('view')); await p.click('#homeReview'); must(await p.isVisible('#vCard'), '沒有開始複習');
    await p.keyboard.press(' '); await p.keyboard.press('3'); await p.waitForTimeout(300); must(/今天的目標達成了/.test(await p.textContent('#toast')), await p.textContent('#toast'));
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; __test.app.showTab('stats'); }); await p.waitForTimeout(200);
    must(/今天的目標達成了/.test(await p.textContent('#sGoal')) && !await p.textContent('#toast') && json('stats').days[day].goal === 1, json('stats'));
    await p.evaluate(() => { __test.app.showTab('view'); document.querySelector('#homeLevels button').click(); }); const id = await p.evaluate(() => { document.querySelector('.homesong').click(); return new Promise((s) => setTimeout(() => s(__test.app.videoId), 200)); });
    must(/^[\w-]{11}$/.test(id) && !await p.isVisible('#home'), '點範例歌沒有播放'); await c.close();
    // 什麼都還沒有的人：歌單先打開範例歌
    const n = await open(b, errs, {}); await n.p.evaluate(() => __test.app.showTab('plist')); await n.p.waitForTimeout(200);
    must(await n.p.inputValue('#plSel') === '***' && /適合 N5/.test(await n.p.textContent('#plList')) && await n.p.isDisabled('#plDel'), await n.p.textContent('#plList')); await n.c.close();
  },

  async '點漢字查字典、從字典改讀音；加單字自動存歌、刪掉後不會又存回來；最近聽過'(b, errs) {
    const { c, p, json } = await open(b, errs, { stats: JSON.stringify({ days: {}, songs: { rrrrrrrrrrr: { title: '聽過沒存的歌', listen: 60, plays: 1, last: 5 }, sssssssssss: { title: '只點開的歌', listen: 2, plays: 1, last: 9 } } }) }, {
      '**/lrclib/search*': r => r.fulfill({ json: [rec(1, '夢の歌', '某人', LS)] }),
    }, meta('夢の歌', '某人'));
    must(await p.isVisible('#hintRecent'), '沒有「最近聽過的歌」'); await p.click('#hintRecent'); await p.waitForTimeout(200);
    const recent = await p.textContent('#plList'); must(/聽過沒存的歌/.test(recent) && !/只點開的歌/.test(recent), recent);
    await p.fill('#url', 'https://youtu.be/ppppppppppp'); await p.click('#loadBtn'); await p.click('[data-tab="view"]'); await p.waitForSelector('#lyrics li:nth-child(3) ruby', { timeout: 15000 });
    must(!json('library'), '還沒練習就存了');
    const r = await (await p.$('#lyrics li:nth-child(3) .txt ruby')).boundingBox(), t = await p.evaluate(() => window.__yt.t);
    await p.mouse.click(r.x + r.width / 2, r.y + r.height - 4); await p.waitForSelector('#dictPop:not([hidden])');
    must(await p.textContent('#dpWord') === '夢' && !await p.isVisible('#furiEdit') && await p.evaluate(() => window.__yt.t) === t, '點漢字沒有查字典');
    await p.click('#dpFix button'); await p.fill('#feInput', 'ユメ'); await p.click('#feSave'); await p.waitForTimeout(300);
    must(await p.isVisible('#dictPop'), '改讀音後字典關掉了');
    await p.click('#dpAdd'); await p.waitForTimeout(300);
    must(json('library').ppppppppppp.lrc.includes(LS[2]) && json('vocab')['夢'].vid === 'ppppppppppp', '加單字沒有自動存歌');
    await p.keyboard.press('Escape'); await p.click('#deleteBtn'); await p.click('.askBtns button'); await p.waitForTimeout(300);
    must(!json('library').ppppppppppp, '沒有刪掉');
    const r2 = await (await p.$('#lyrics li:nth-child(3) .txt ruby')).boundingBox();
    must(await p.isVisible('#songLevel') && r2.y === r.y, `難度算好之後歌詞往下移了：${r.y} → ${r2.y}`);
    await p.mouse.click(r.x + r.width / 2, r.y + r.height - 4); await p.click('#dpAdd'); await p.waitForTimeout(300);
    must(!json('library').ppppppppppp, '自己刪掉的又存回來');
    await c.close();
  },

  async '預設值：新使用者中文翻譯開、聽寫 25%；以前用過的人不變'(b, errs) {
    const look = async (data) => {
      const { c, p } = await open(b, errs, data);
      const now = () => p.evaluate(() => [document.querySelector('#setTrans').checked, document.querySelector('#dLevel').value].join());
      const first = await now(); await p.reload(); await p.waitForTimeout(500); const again = await now(); await c.close(); return `${first} ${again}`;
    };
    const got = [await look({}), await look({ library: '{}' }), await look({ trans: 'false', dLevel: '"0.5"', newUser: 'true' })];
    must(got.join(' / ') === 'true,0.25 true,0.25 / false,1 false,1 / false,0.5 false,0.5', got);
  },

  async '編輯歌詞：改一個錯字，歌詞附的中文、AI 翻的中文都還在，不會重翻'(b, errs) {
    const zh = Object.fromEntries(LS.map((x, i) => [x, '中文' + i])), sig = (ls) => ls.length + ':' + ls.join('|');
    const src = { type: 'lrclib', label: '附的中文', hit: 8, total: 8, sig: sig(LS) }; let asked = 0;
    for (const [name, saved] of [['歌詞附的', { 'zh:ppppppppppp': zh, 'zhsrc:ppppppppppp': src, 'zhlrc:ppppppppppp': { map: zh, src } }], ['AI 翻的', { 'zh:ppppppppppp': zh, 'zhsrc:ppppppppppp': { type: 'ai', label: 'AI' } }]]) {
      const { c, p, json } = await open(b, errs, { trans: 'true', library: JSON.stringify({ ppppppppppp: song(LONG) }), ...Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)])) }, {
        '**/ai/config': r => r.fulfill({ json: AI_CFG }), '**/ai/translate': r => { asked++; return r.fulfill({ json: { error: '不該問' } }); }, '**/zh?*': r => { asked++; return zhAll(r); },
      });
      const shown = () => p.$$eval('#lyrics .zh', z => z.map(x => x.textContent).join());
      await p.selectOption('#library', 'ppppppppppp'); await p.waitForFunction(() => document.querySelectorAll('#lyrics .zh').length === 8, null, { timeout: 8000 });
      await p.evaluate(() => { __test.app.showTab('edit'); const t = document.querySelector('#lrcText'); t.value = t.value.replace('手を伸ばして', '手をのばして'); document.querySelector('#applyBtn').click(); });
      await p.waitForTimeout(600);
      must(await shown() === LS.map((_, i) => '中文' + i).join(), `${name}：${await shown()}`); must(!asked, `${name}：又翻了一次`);
      await p.waitForTimeout(400); must(json('zh:ppppppppppp')['手をのばして'] === '中文5' && json('zhsrc:ppppppppppp').type === JSON.parse(JSON.stringify(saved['zhsrc:ppppppppppp'])).type, `${name}：沒有存`);
      // 換成完全不同的歌詞：原本附的翻譯不能留著
      if (name === '歌詞附的') {
        await p.evaluate(() => { __test.app.showTab('edit'); document.querySelector('#lrcText').value = '[00:01.00]別の歌\n[00:05.00]別の二行目'; document.querySelector('#applyBtn').click(); });
        await p.waitForTimeout(600); must(!/中文\d/.test(await shown()), '換了歌詞還是舊的翻譯：' + await shown()); asked = 0;
      }
      await c.close();
    }
  },

  async '單字卡「聽例句」：例句在別首歌，影片載好就自動播那一句，不用再按一次'(b, errs) {
    const card = { w: '夢', r: 'ゆめ', m: '夢', line: '夢を見ていた', vid: 'qqqqqqqqqqq', t: 9, end: 13, title: '別首歌', added: 1, due: 1, ivl: 0, ease: 2.5, reps: 0 };
    const { c, p } = await open(b, errs, { vocab: JSON.stringify({ 夢: card }), library: JSON.stringify({ ppppppppppp: song(LONG), qqqqqqqqqqq: song(LONG) }) });
    await p.selectOption('#library', 'ppppppppppp'); await p.waitForTimeout(300);
    await p.evaluate(() => { __test.app.showTab('vocab'); document.querySelector('#vReview').click(); document.querySelector('#vPlay').click(); });
    await p.waitForFunction(() => window.__yt.vid === 'qqqqqqqqqqq' && window.__yt.getPlayerState() === 1, null, { timeout: 4000 }).catch(() => { throw new Error('沒有自動播'); });
    const t = await p.evaluate(() => window.__yt.getCurrentTime()); must(t >= 8.5 && t < 11, '播的地方不對：' + t);
    must(await p.textContent('#vPlay') === '聽例句', await p.textContent('#vPlay'));
    await c.close();
  },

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
    await p.evaluate(async () => { const a = __test.app, s = __test.study; a.store.set('vocab', { ...a.store.get('vocab'), 月: { w: '月', r: 'つき', m: '月亮', added: 1, due: 0 } }); s.updateDueBadge(); });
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
      const a = __test.app, s = __test.study, id = a.videoId;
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
        const m = __test.app, nl = document.querySelector('#nowLine'), out = new Set(), seen = new Set();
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
    await p.evaluate(() => Promise.resolve(__test.app).then(m => m.showTab('sync'))); await put(30, 2); is(await key(' ', 'ArrowRight'), 2, 30, '打拍對時還沒開始');
    await p.click('#syncStart'); await put(20, 1); is(await key(' ', 'ArrowRight', 'ArrowLeft'), 1, 17, '打拍對時');
    must(await p.evaluate(() => Promise.resolve(__test.app).then(m => m.syncing.next)) === 1, '沒有打點');
    await c.close();
  },

  async '單首重播：播完從頭再播，也算多聽一次；播歌單時停在同一首，關掉才換下一首'(b, errs) {
    const data = { library: JSON.stringify({ nnnnnnnnnnn: song('[00:01.00]夢を見ていた', { info: { track: 'あ' } }), ooooooooooo: song('[00:01.00]君の声', { info: { track: 'い' } }) }) };
    const { c, p, json } = await open(b, errs, data);
    const yt = () => p.evaluate(() => { const y = window.__yt; return `${y.vid} ${y.st} ${y.t}`; });
    const end = async () => { await p.evaluate(() => { window.__yt.t = 200; window.__yt._set(0); }); await p.waitForTimeout(150); return yt(); };
    // 聽的時間每秒記一次：要等超過兩次，不然剛好錯開就少算
    const listen = () => p.waitForTimeout(2200), toast = () => p.evaluate(() => (document.querySelector('#toast.show') || {}).textContent || '');
    await p.selectOption('#library', 'nnnnnnnnnnn'); await p.waitForTimeout(150);
    await p.keyboard.press(' '); must(await end() === 'nnnnnnnnnnn 5 0', '關著：' + await yt());
    const on = () => p.$eval('#loopOne', x => x.classList.contains('on') && x.getAttribute('aria-pressed') === 'true');
    await p.click('#loopOne'); must(await on() && /播完會從頭再播同一首/.test(await toast()), '沒有打開');
    await p.keyboard.press(' '); await listen(); must(await end() === 'nnnnnnnnnnn 1 0', '第一次：' + await yt());
    await listen(); must(await end() === 'nnnnnnnnnnn 1 0', '第二次：' + await yt()); await listen();
    must(await p.evaluate(() => Promise.resolve(__test.study).then(m => m.stats.songs.nnnnnnnnnnn.plays)) === 3, '次數 ' + await p.evaluate(() => Promise.resolve(__test.study).then(m => JSON.stringify(m.stats.songs))));
    // 單字卡「聽例句」播到影片結尾：停住就好
    await p.evaluate(() => Promise.resolve(__test.study).then(m => m.playRange(195, 204))); await p.waitForTimeout(100); must(await end() === 'nnnnnnnnnnn 5 0', '聽例句：' + await yt());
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
    await p.waitForSelector('#songLevel', { state: 'visible' });   // 難度那一行晚一點才出來，會把歌詞往下推：等它出來再量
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
  async '簡體的中文翻譯一律轉成繁體：影片字幕、歌詞附的、貼上的、以前存的；日文歌詞不動'(b, errs) {
    const JA = ['会いたいよ', '国へ帰る', '長い髪が揺れて', '僕の心', '学校の鐘'], CN = ['我想见你', '回到祖国', '长发随风飘动', '我的心里', '学校的钟声'], TW = '我想見你|回到祖國|長髮隨風飄動|我的心裡|學校的鐘聲';
    const lrc = (f) => JA.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${f(x, i)}`).join('\n');
    const data = { trans: 'true', library: JSON.stringify({ ccccccccccc: song(lrc(x => x)), ooooooooooo: song(lrc(x => x)) }),
      'zh:ooooooooooo': JSON.stringify(Object.fromEntries(JA.map((x, i) => [x, CN[i]]))), 'zhsrc:ooooooooooo': JSON.stringify({ type: 'paste', label: '自己貼上的翻譯', hit: 5, total: 5 }) };
    let google = 0;
    const { c, p, json } = await open(b, errs, data, {
      '**/yt/captions?*': r => { const tracks = query(r).get('id') === 'ccccccccccc' ? [{ lang: 'zh-Hans', name: '中文（简体）', asr: false, cues: CN.map((text, i) => ({ s: i * 4 + 1, e: i * 4 + 4, text, segs: [] })) }] : []; return r.fulfill({ json: { ok: true, all: tracks, tracks } }); },
      '**/zh?*': r => { google++; return zhAll(r); },
    });
    const shown = () => p.$$eval('#lyrics .zh', l => l.map(x => x.textContent).join('|'));
    const wait = async (what) => { await p.waitForFunction((t) => [...document.querySelectorAll('#lyrics .zh')].map(x => x.textContent).join('|') === t, TW, { timeout: 5000 }).catch(async () => must(false, `${what}：${await shown()}`)); };
    // 存檔會晚一點才寫：最多等 3 秒
    const saved = async (k, f = (x) => x) => { for (let i = 0; i < 30; i++) { if (Object.values(f(json(k)) || {}).join('|') === TW) return; await p.waitForTimeout(100); } must(false, [k, json(k)]); };
    await p.selectOption('#library', 'ccccccccccc'); await wait('影片的簡體字幕'); await saved('zh:ccccccccccc');
    must(/「中文（簡體）」.*簡體已轉成繁體/.test(json('zhsrc:ccccccccccc').label), json('zhsrc:ccccccccccc'));
    must((await p.evaluate(() => Promise.resolve(__test.app).then(m => m.lines.map(l => l.text).join('|')))) === JA.join('|'), '日文歌詞被改了');
    await p.selectOption('#library', 'ooooooooooo'); await wait('以前存的簡體翻譯');
    // 貼上的翻譯（一行日文一行中文）
    await p.evaluate(([j, z]) => { document.querySelector('#trPaste').value = j.map((x, i) => x + '\n' + z[i]).join('\n'); document.querySelector('#trPasteApply').click(); }, [JA, CN]); await wait('貼上的簡體翻譯');
    await saved('zh:ooooooooooo');
    // 歌詞後面附的
    await p.evaluate((t) => Promise.resolve(__test.app).then(m => { m.cleanLyrics(__test.LRC.parse(t), '歌詞'); }), lrc((x, i) => `${x} 【${CN[i]}】`)); await saved('zhlrc:ooooooooooo', (x) => x && x.map);
    must(!google, '不應該用到 Google 翻譯');
    await c.close();
  },
  async '字幕樣式：選了之後三種版面、影片下方、疊在影片上、全螢幕都一樣；跟著版面時全螢幕也跟影片下方一樣；重開會記得、可以恢復預設'(b, errs) {
    const lrc = LS.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n');
    for (const colorScheme of ['light', 'dark']) {
      const { c, p, json } = await open(b, errs, { progOn: 'true', trans: 'true', library: JSON.stringify({ ppppppppppp: song(lrc) }) }, {}, { ctx: { colorScheme, viewport: { width: 1366, height: 768 } } });
      const set = (id, v) => p.evaluate(([id, v]) => { const s = document.querySelector(id); s.value = v; s.dispatchEvent(new Event(s.type === 'color' ? 'input' : 'change', { bubbles: true })); }, [id, v]);
      // 10.4 秒：第三行「夢を見ていた」（9 秒）唱了 1.4 秒，照這首歌的速度「夢を」唱完、正在唱「見」（唱過和正在唱的都有振假名）
      const play = async () => {
        await p.evaluate(() => { const s = document.querySelector('#library'); s.value = 'ppppppppppp'; s.dispatchEvent(new Event('change')); }); await p.waitForSelector('#lyrics ruby', { timeout: 15000, state: 'attached' });
        await p.evaluate(() => { window.__yt.t = 10.4; window.__yt._set(1); }); await p.waitForSelector('#nowLine ruby.k-now', { timeout: 5000, state: 'attached' }); await p.waitForSelector('#nowLine .zhline', { timeout: 5000, state: 'attached' });
      };
      await play();
      // 字幕長什麼樣子：文字、振假名、中文、唱過的字、正在唱的字
      const style = () => p.evaluate(async () => {
        document.querySelectorAll('#nowLine *').forEach(e => { e.style.transition = 'none'; });
        const q = (s) => document.querySelector('#nowLine ' + s), css = (e) => getComputedStyle(e), nl = css(document.querySelector('#nowLine'));
        const bar = (e) => (css(e).backgroundImage.match(/rgba?\([^)]*\)/) || ['沒有'])[0] + ' ' + css(e).backgroundSize.split(' ').pop().replace(/[\d.]+px/, (v) => (parseFloat(v) > 4 ? '粗' : '細'));
        const done = q('ruby.k-done'), now = q('ruby.k-now');
        return { font: nl.fontFamily.slice(0, 20) + nl.fontWeight, text: nl.color, zh: css(q('.zhline')).color, rt: css(done.querySelector('rt')).color, done: css(done).color, doneBar: bar(done.querySelector('.kb')), now: css(now).color, nowBar: bar(now.querySelector('.kb')) };
      });
      const everywhere = async () => {
        const out = {};
        for (const v of ['classic', 'b', 'k']) {
          await set('#layout', v);
          for (const pos of ['below', 'overlay', 'full']) {
            if (pos === 'full') await p.evaluate(() => document.querySelector('#playerWrap').requestFullscreen()); else await set('#subPos', pos);
            await p.waitForTimeout(120); must(await p.evaluate((x) => document.body.classList.contains(x), pos === 'below' ? 'sub-below' : 'sub-overlay'), pos);
            out[v + ' ' + pos] = await style();
            if (pos === 'full') await p.evaluate(() => document.exitFullscreen()); await p.waitForTimeout(80);
          }
          await set('#subPos', 'below');
        }
        return out;
      };
      const same = (all, keys, what) => { const x = JSON.stringify(all[keys[0]]); for (const k of keys) must(JSON.stringify(all[k]) === x, { what: `${colorScheme} ${what} ${k}`, 這裡: all[k], 應該: all[keys[0]] }); };
      const auto = await everywhere(), at = Object.keys(auto), lightBelow = colorScheme === 'light' ? ['b below'] : [];   // 淺色的劇院：影片下方是淺色底，用同一種樣式的深色字
      const near = (o) => { const r = { ...o }; delete r.text; delete r.now; delete r.rt; delete r.zh; return r; };   // 文字變色：劇院的字是米白，跟原版的白差一點點
      must(auto['b full'].doneBar.endsWith('粗') && auto['b below'].doneBar.endsWith('粗') && auto['classic full'].done === 'rgb(184, 173, 255)' && auto['k full'].done === 'rgb(184, 173, 255)', auto);
      if (!lightBelow.length) same(auto, ['b below', 'b overlay', 'b full'], '跟著版面');
      await set('#subFx', 'mark'); const mark = await everywhere(); same(mark, at.filter(k => !lightBelow.includes(k)), '螢光筆');
      must(mark['classic full'].doneBar.endsWith('粗') && mark['classic full'].done === mark['classic full'].text && mark['b below'].doneBar.endsWith('粗') && mark['b below'].font === mark['k full'].font, mark);
      await set('#subFx', 'color'); const color = await everywhere(); same(Object.fromEntries(at.map(k => [k, near(color[k])])), at.filter(k => !lightBelow.includes(k)), '文字變色');
      must(at.every(k => color[k].doneBar.startsWith('沒有') && color[k].nowBar.endsWith('細') && color[k].done !== color[k].text), color);
      // 自己選的字幕顏色：每個深色底的位置都要用
      await set('#cColor', '#ffee00'); const yellow = await everywhere(); must(at.every(k => (yellow[k].text === 'rgb(255, 238, 0)') === !lightBelow.includes(k)), yellow);
      // 重開會記得；恢復預設
      await p.waitForTimeout(500); must(json('look').fx === 'color', json('look')); await p.reload(); await p.waitForFunction(() => document.body.dataset.subfx === 'color', null, { timeout: 10000 }); must(await p.inputValue('#subFx') === 'color', '重開沒記得');
      await p.evaluate(() => document.querySelector('#resetLook').click()); must(await p.inputValue('#subFx') === 'auto' && !await p.evaluate(() => document.body.style.getPropertyValue('--subColor')), '沒有恢復預設');
      await c.close();
    }
  },
  async '字幕在影片下方：長短不一的歌詞、間奏，影片大小和按鈕的位置都不會跳；字級調小會跟著縮；疊在影片上時不留空白'(_, errs) {
    const L = ['行きたいよ今すぐ', '消えない悲しみも綻びもあなたといればそれでよかったねと笑えるのがどんなに嬉しいか', '', '夢', '君の声が聞こえる夜空の下で僕らはずっと手を繋いで歩いていた', '走り出す明日へ'];
    // 測試用的瀏覽器平常不畫捲軸：這裡要有捲軸，跟真的程式一樣
    const b = await require('playwright').chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      await Promise.all([['classic', 1366, 768], ['classic', 1540, 860], ['k', 1366, 768], ['b', 1366, 768]].map(async ([v, width, height]) => {
        const { c, p } = await open(b, errs, { layout: JSON.stringify(v), trans: 'true', romaji: 'true', progOn: 'true', library: JSON.stringify({ ppppppppppp: song(L.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n')) }) }, {}, { ctx: { viewport: { width, height } } });
        await p.evaluate(() => { const s = document.querySelector('#library'); s.value = 'ppppppppppp'; s.dispatchEvent(new Event('change')); });
        await p.waitForSelector('#lyrics ruby', { timeout: 15000, state: 'attached' }); await p.waitForSelector('#lyrics .zh', { timeout: 5000, state: 'attached' });
        const at = async (i) => {
          await p.evaluate((i) => { window.__yt.t = i * 4 + 2; window.__yt._set(1); }, i);
          await p.waitForFunction((t) => { const n = document.querySelector('#nowLine'); return t ? n.querySelector('.zhline') && [...n.childNodes].filter(x => !/zhline|roline/.test(x.className)).map(x => { const r = x.cloneNode(true); if (r.querySelectorAll) r.querySelectorAll('rt').forEach(y => y.remove()); return r.textContent; }).join('') === t : !n.textContent; }, L[i], { timeout: 5000 });
          await p.waitForTimeout(100);
          return p.evaluate(() => { const y = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return [q, r.x, r.y, r.width, r.height].map(x => (x.toFixed ? Math.round(x) : x)).join(' '); }; return [y('#playerWrap'), y('#nowLine'), document.querySelector('#kkBar') && document.querySelector('#kkBar').offsetHeight ? y('#kkBar') : y('#controls2')].join('｜'); });
        };
        const seen = {}; for (let i = 0; i < L.length; i++) (seen[await at(i)] ||= []).push(i);
        must(Object.keys(seen).length === 1, { 版面: v, width, 位置: seen });
        if (v !== 'b') {
          const high = () => p.evaluate(() => document.querySelector('#nowLine').offsetHeight), h = await high();
          await p.evaluate(() => { const s = document.querySelector('#cSub'); s.value = 0.6; s.dispatchEvent(new Event('input', { bubbles: true })); }); must(await high() < h - 10, [v, h, await high()]);
        }
        await p.evaluate(() => { const s = document.querySelector('#subPos'); s.value = 'overlay'; s.dispatchEvent(new Event('change')); }); must(!await p.evaluate(() => document.querySelector('#nowLine').style.minHeight), v + '：疊在影片上還留著高度');
        await c.close();
      }));
    } finally { await b.close(); }
  },
  async '翻譯來源的模型寫名稱，不寫代號（以前存的也一樣）'(b, errs) {
    const { c, p } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song('[00:01.00]' + LS[0]) }), 'zh:ppppppppppp': JSON.stringify({ [LS[0]]: '聽見你的聲音' }),
      'zhsrc:ppppppppppp': JSON.stringify({ type: 'ai', label: 'AI 翻譯（Claude claude-opus-5-5，僅供參考）', hit: 1, total: 1 }) });
    await p.selectOption('#library', 'ppppppppppp'); await p.waitForTimeout(400);
    const t = await p.textContent('#trSrc'); must(t.includes('AI 翻譯（Claude Opus 5.5，僅供參考）（對到 1/1 行）'), t);
    const names = await p.evaluate(async () => { const { modelText } = __test.study; return ['claude-haiku-5-5', 'gemini-3.5-flash-lite', 'deepseek-v4-pro', '', undefined].map(modelText); });
    must(names.join('|') === 'Claude Haiku 5.5|Gemini 3.5 Flash Lite|DeepSeek V4 Pro||', names);
    await c.close();
  },

  async '版面：劇院篩選過歌單，換成別的版面後歌都還在；劇院一打開就在歌單頁，難度會自己算好（等級資料、字典還沒載好也一樣）'(b, errs) {
    const { c, p, json } = await open(b, errs, { layout: '"b"', library: JSON.stringify({ ppppppppppp: song(LONG), qqqqqqqqqqq: song(LONG) }) });
    await p.waitForFunction(() => /難度 N\d/.test(document.querySelector('#plList').textContent), null, { timeout: 15000 }).catch(async () => { throw new Error('難度沒有算：' + await p.textContent('#plList')); });
    const saved = () => Object.values(json('songLevel') || {}).filter(x => x.lv).length === 2;   // 畫面先出來，檔案晚一點才寫好
    for (let i = 0; i < 50 && !saved(); i++) await p.waitForTimeout(100);
    must(saved(), '難度沒有存：' + JSON.stringify(json('songLevel')));
    const seen = () => p.$$eval('#plList li', ls => ls.filter(x => getComputedStyle(x).display !== 'none').length);
    await p.click('#kkFilter button:has-text("學過")'); must(await seen() === 0, '劇院的篩選沒有作用');
    for (const v of ['classic', 'k']) {
      await p.evaluate((v) => { const s = document.querySelector('#layout'); s.value = v; s.dispatchEvent(new Event('change')); }, v);
      await p.evaluate(async () => (__test.app).showTab('plist')); must(await seen() === 2, `換到 ${v}：歌單只看得到 ${await seen()} 首`);
    }
    await c.close();
  },

  async '斷詞 Worker 開不起來、改用主執行緒時，等字典的功能一樣會開始'(b, errs) {
    const { c, p } = await open(b, errs, { layout: '"b"', library: JSON.stringify({ ppppppppppp: song(LONG) }) }, { '**/kuromoji-worker.js': r => r.fulfill({ status: 404, body: '' }) });
    await p.waitForFunction(() => /難度 N\d/.test(document.querySelector('#plList').textContent), null, { timeout: 20000 });
    await c.close();
  },

  async '查字典、文法解說等到一半換了歌：不會出錯，送給 AI 的前後句是原本那首的（沒有就空白）；錯誤訊息寫模型名稱'(b, errs) {
    const lrc = (ls) => ls.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n'), sent = [];
    const { c, p } = await open(b, errs, { dictZh: 'false', library: JSON.stringify({ ppppppppppp: song(lrc(LS)), qqqqqqqqqqq: song(lrc(['別の歌', '別の二行目', '別の三行目'])), rrrrrrrrrrr: song(lrc(['短い歌'])) }) }, {
      '**/ai/config': r => r.fulfill({ json: AI_CFG }),
      '**/jisho?*': async r => { await new Promise(s => setTimeout(s, 700)); await r.fulfill({ json: { data: [{ slug: 'x', japanese: [{ word: 'x', reading: 'x' }], senses: [{ english_definitions: ['x'], parts_of_speech: ['Noun'] }] }] } }); },
      '**/ai/dict': r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { error: '忙碌中（用的模型：claude-sonnet-5-5、gemini-3.5-flash-lite）' } }); },
      '**/ai/grammar': r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { error: '忙碌中' } }); },
    });
    const load = (id) => p.evaluate(async (id) => (__test.app).openSaved(id), id);
    const look = async () => {
      await p.evaluate(async () => (__test.study).jishoCache.clear());
      await load('ppppppppppp'); await p.waitForSelector('#lyrics li:nth-child(3) ruby', { timeout: 15000 });
      const bb = await (await p.$('#lyrics li:nth-child(3) .txt ruby')).boundingBox();
      await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 4, { button: 'right' }); await p.waitForSelector('#dictPop:not([hidden])');
    };
    await look(); await p.waitForFunction(() => /沒有成功/.test(document.querySelector('#dpAi').textContent), null, { timeout: 4000 });
    must(sent[0].prev === LS[1] && sent[0].next === LS[3], sent[0]);
    must(/用的模型：Claude Sonnet 5\.5、Gemini 3\.5 Flash Lite）/.test(await p.textContent('#dpAi')), await p.textContent('#dpAi'));
    await p.keyboard.press('Escape');   // 字典沒關會蓋住下一次要點的字
    for (const id of ['rrrrrrrrrrr', 'qqqqqqqqqqq']) {
      sent.length = 0; await look(); await load(id); await p.waitForTimeout(1200);
      must(sent.length === 1 && sent[0].line === LS[2] && sent[0].prev === '' && sent[0].next === '', { 換到: id, 送出: sent, 提示: await p.textContent('#playerNotice') });
      sent.length = 0; await p.click('#dpGram'); await p.waitForTimeout(300);
      must(sent.length === 1 && sent[0].line === LS[2] && sent[0].prev === '' && sent[0].next === '', { 文法: id, 送出: sent });
      await p.keyboard.press('Escape');
    }
    await c.close();
  },

  async '文法解說：沒有 AI 金鑰看得到基本說明；AI 沒成功也看得到，說明原因、可以重試'(b, errs) {
    const line = '君を待っているのに、もう会えないかもしれない', saved = { ppppppppppp: song(`[00:01.00]${line}\n[00:09.00]次の行`) };
    const zh = { 'zh:ppppppppppp': JSON.stringify({ [line]: '明明在等你' }) };
    const show = async (p) => {
      await p.evaluate(() => (__test.app).openSaved('ppppppppppp')); await p.waitForSelector('#lyrics li ruby', { timeout: 15000 });
      const bb = await (await p.$('#lyrics li ruby')).boundingBox();
      await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 4, { button: 'right' }); await p.click('#dpGram');
      await p.waitForSelector('#gpBody .gppts', { timeout: 6000 });
      return { text: await p.textContent('#gpBody'), retry: await p.isVisible('#gpRetry'), box: await (await p.$('#gramPop')).boundingBox() };
    };
    const { c, p } = await open(b, errs, { library: JSON.stringify(saved), ...zh });
    const r = await show(p);
    for (const x of ['拆解', '〜ている', '〜のに', '〜かもしれない', '明明在等你', '会え', 'AI 金鑰']) must(r.text.includes(x), { 少了: x, 內容: r.text });
    must(!r.retry && r.box.y >= 0, r);
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/grammar.png` });
    const bad = await a11y.scan(p, '文法'); must(!bad.length, bad);
    await c.close();
    const w = await open(b, errs, { library: JSON.stringify(saved) }, { '**/ai/config': x => x.fulfill({ json: AI_CFG }), '**/ai/grammar': x => x.fulfill({ json: { error: '額度用完了' } }) });
    const q = await show(w.p);
    must(q.text.includes('額度用完了') && q.text.includes('〜のに') && q.retry, q);
    await w.c.close();
  },

  async '右鍵、點漢字查字典：等斷詞的時候歌詞重畫了，例句和視窗位置還是點的那一行'(b, errs) {
    const { c, p } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song(LS.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n')) }) });
    for (const how of ['right', 'ruby']) {
      await p.evaluate(async () => (__test.app).openSaved('ppppppppppp')); await p.waitForSelector('#lyrics li:nth-child(3) ruby', { timeout: 15000 });
      const r = await p.evaluate(async (how) => {
        const a = __test.app, s = __test.study;
        const ruby = document.querySelector('#lyrics li:nth-child(3) .txt ruby'), bb = ruby.getBoundingClientRect(), x = bb.x + bb.width / 2, y = bb.bottom - 4;
        a.tokenCache.clear();   // 還沒斷過詞：要等
        if (how === 'ruby') ruby.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y })); else ruby.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        a.setLines(a.lines.map(l => ({ ...l })));
        for (let i = 0; i < 100 && document.querySelector('#dictPop').hidden; i++) await new Promise(q => setTimeout(q, 20));
        const q = document.querySelector('#dictPop').getBoundingClientRect();
        return { line: s.popCtx && s.popCtx.line, near: Math.abs(q.x + q.width / 2 - x) < q.width, at: [q.x, q.y, x, y] };
      }, how);
      must(r.line === LS[2] && r.near, { how, ...r }); await p.keyboard.press('Escape');
    }
    await c.close();
  },

  async '改完字幕外觀馬上關程式：最後一次的修改也會存；沒改過就不存'(b, errs) {
    const { c, p, json } = await open(b, errs, {});
    await p.evaluate(() => window.__kkBeforeClose()); must(json('look') === null, '沒改過也存了');
    await p.evaluate(() => { const s = document.querySelector('#cSub'); s.value = 1.3; s.dispatchEvent(new Event('input', { bubbles: true })); return window.__kkBeforeClose(); });
    must((json('look') || {}).sub === 1.3, json('look'));
    await c.close();
  },

  async '換成別的歌詞版本（行數、第一行一樣，只有原本那份附中文）：新的也會翻譯，而且只翻一次'(b, errs) {
    let n = 0;
    const lrc = (ls) => ls.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n');
    const { c, p } = await open(b, errs, { trans: 'true', library: JSON.stringify({ ppppppppppp: song(lrc(LS)) }) }, { '**/zh?*': r => { n++; return zhAll(r); } });
    await p.evaluate(async ({ LS, B }) => {
      const a = __test.app; a.openSaved('ppppppppppp');
      const src = { type: 'lrclib', label: '附的中文', hit: 8, total: 8, sig: a.lyricSig() }, map = Object.fromEntries(LS.map(x => [x, '附：' + x]));
      a.store.set('zhlrc:ppppppppppp', { map, src }); a.store.set('zh:ppppppppppp', map); a.store.set('zhsrc:ppppppppppp', src); App.emit('transRecheck');
      await new Promise(q => setTimeout(q, 300)); a.setLines(a.lines.map((l, i) => ({ ...l, text: B[i] })));
    }, { LS, B: LS.map((x, i) => (i ? x + 'よ' : x)) });
    const zh = () => p.$$eval('#lyrics .zh', z => z.map(x => x.textContent));
    await p.waitForFunction(() => { const z = [...document.querySelectorAll('#lyrics .zh')]; return z.length === 8 && z.every(x => x.textContent.startsWith('中：')); }, null, { timeout: 4000 }).catch(async () => { throw new Error('沒有翻譯：' + await zh()); });
    const was = n; await p.evaluate(async () => { const a = __test.app; for (let i = 0; i < 3; i++) { a.App.emit('textStyle'); a.setLines(a.lines.map(l => ({ ...l }))); await new Promise(q => setTimeout(q, 100)); } });
    must(n === was, `重複翻了 ${n - was} 次`);
    await c.close();
  },

  async 'AI 對時跑到一半換歌：新的歌不會寫「已取消」；歌詞沒時間、等設定讀好時換了歌，不會對錯首'(b, errs) {
    let hold = null, n = 0;
    const { c, p } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song('[00:01.00]' + LS[0]), qqqqqqqqqqq: song('[00:01.00]' + LS[1]) }) }, {
      '**/ai/config': async r => { if (hold) await hold; await r.fulfill({ json: { ...AI_CFG, provider: 'gemini', gemini: { has: true, model: 'auto' } } }).catch(() => {}); },
      '**/ai/align': async r => { n++; await new Promise(s => setTimeout(s, 3000)); await r.fulfill({ json: { error: 'x' } }).catch(() => {}); },
    });
    const load = (id) => p.evaluate(async (id) => (__test.app).openSaved(id), id);
    await load('ppppppppppp'); await p.click('#aiAlignBtn'); await p.waitForFunction(() => /正在聽/.test(document.querySelector('#aaStatus').textContent), null, { timeout: 4000 });
    await load('qqqqqqqqqqq'); await p.waitForTimeout(400); must(await p.textContent('#aaStatus') === '', await p.textContent('#aaStatus'));
    // 沒有時間軸的歌詞 → 還在讀 AI 設定時就換了歌
    let go; hold = new Promise(s => { go = s; }); n = 0;
    await p.reload(); await p.waitForTimeout(500); await load('ppppppppppp');
    await p.evaluate(async (t) => { const a = __test.app; a.setLines([{ time: null, text: t }]); a.App.emit('needTiming'); }, LS[0]);
    await load('qqqqqqqqqqq'); go(); await p.waitForTimeout(600);
    must(n === 0 && !await p.isVisible('#aialign'), `換歌後還是開始對時（${n}）`);
    await c.close();
  },

  async '歌單：換下一首時，上一首留下的 30 秒計時不會影響新的（按停止還是停得掉）'(b, errs) {
    const { c, p } = await open(b, errs, { library: JSON.stringify({ ppppppppppp: song('[00:01.00]' + LS[0]), qqqqqqqqqqq: song('[00:01.00]' + LS[1]) }) }, {}, { before: (p) => p.clock.install() });
    await p.clock.runFor(1000); await p.evaluate(async () => (__test.app).showTab('plist'));
    // 影片一直載不好：播放器不回報狀態
    await p.evaluate(() => { window.__yt.cueVideoById = function (v) { this.vid = v; this.st = -1; }; window.__plays = 0; window.__yt.playVideo = () => { window.__plays++; }; });
    await p.click('#plPlay'); await p.clock.runFor(1000);
    await p.evaluate(async () => { const a = __test.app; a.openSaved(a.videoId === 'ppppppppppp' ? 'qqqqqqqqqqq' : 'ppppppppppp'); a.showTab('plist'); }); await p.clock.runFor(1000);
    await p.evaluate(() => document.querySelector('#plPlay').click()); await p.clock.runFor(28700);   // 第一次的計時到了
    await p.evaluate(() => { document.querySelector('#plStop').click(); window.__yt._set(5); }); await p.clock.runFor(1000);
    must(await p.evaluate(() => window.__plays) === 0, '按了停止還是自己開始播');
    await c.close();
  },

  async '版面：劇院、深夜卡拉 OK 切換時影片不重新載入、每一頁影片都沒被蓋住、字看得清楚、重開會記得、可以換回原版'(b, errs) {
    const lrc = LS.map((x, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00]${x}`).join('\n'), day = 864e5;
    const data = () => ({
      progOn: 'true', library: JSON.stringify({ ppppppppppp: song(lrc), qqqqqqqqqqq: song(lrc, { title: '第二首', info: { track: '第二首' } }) }),
      vocab: JSON.stringify({ 夢: { w: '夢', r: 'ゆめ', m: '夢想', added: 1, due: 0, line: LS[2], title: '測試歌' }, 声: { w: '声', r: 'こえ', m: '聲音', added: 2, due: Date.now() + 9 * day, line: LS[0], title: '測試歌' } }),
    });
    const where = (p) => p.evaluate(() => ['#playerWrap', '#nowLine', '#controls', '#controls2', '#tabs', '#view', '#url', '#speed', '#fsBtn'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [q, r.x, r.y, r.width, r.height].map(v => (v.toFixed ? Math.round(v) : v)).join(' '); }).join('|'));
    const pick = (p, v) => p.evaluate((v) => { const s = document.querySelector('#layout'); s.value = v; s.dispatchEvent(new Event('change')); }, v);
    for (const [v, colorScheme] of [['b', 'light'], ['b', 'dark'], ['k', 'light'], ['k', 'dark']]) {
      const at = (x) => `${v}/${colorScheme} ${x}`;
      const { c, p, json } = await open(b, errs, data(), { '**/yt/search?*': r => r.fulfill({ json: { items: [...Array(12)].map((_, i) => ({ id: 'sssssssss' + String(i).padStart(2, '0'), title: '搜尋到的歌 ' + i, channel: '頻道', length: '4:00' })) } }) },
        { ctx: { colorScheme, viewport: { width: 1366, height: 768 } } });
      await p.selectOption('#library', 'ppppppppppp'); await p.waitForSelector('#lyrics ruby', { timeout: 15000 });
      await p.evaluate(() => { window.__yt.t = 9.5; window.__yt._set(1); window.__loads = 0; const f = window.__f = document.querySelector('#playerWrap iframe'); f.addEventListener('load', () => window.__loads++); });
      await p.waitForSelector('#lyrics li:nth-child(3).current');
      const old = await where(p);
      await pick(p, v); must(json('layout') === null || json('layout') === v, json('layout'));
      const look = () => p.evaluate((v) => {
        const out = [], r = document.querySelector('#playerWrap').getBoundingClientRect(), root = document.documentElement;
        if (r.width < 200 || r.height < (v === 'b' ? 200 : 150)) out.push('影片太小');
        for (const [x, y] of [[0.5, 0.5], [0.05, 0.05], [0.95, 0.95]]) { const e = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y); if (!e || !e.closest('#playerWrap')) out.push('影片被蓋住：' + (e && (e.id || e.className))); }
        if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) out.push('整頁會捲動');
        // 對比：把底色一層層疊起來算
        const rgb = (s) => { const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; }, mix = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3]));
        const lum = (k) => k.map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        for (const e of document.querySelectorAll('body *')) {
          if (e.closest('#playerWrap, svg, option, :disabled, .used, #toast') || ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          const g = e.closest('button, .v2-brand'); if (g && getComputedStyle(g).backgroundImage.includes('gradient')) continue;   // 漸層底的按鈕：底色算不出來
          const q = e.getBoundingClientRect(); if (q.width < 3 || q.height < 3) continue;
          const chain = []; for (let n = e; n; n = n.parentElement) chain.unshift(rgb(getComputedStyle(n).backgroundColor));
          const bg = chain.reduce((a, k) => mix(k, a), [255, 255, 255]), a = lum(mix(rgb(getComputedStyle(e).color), bg)), z = lum(bg), k = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
          if (k < 4.5) out.push(`看不清楚 ${k.toFixed(2)} ${e.id || e.className || e.tagName}「${e.textContent.trim().slice(0, 12)}」`);
        }
        return out;
      }, v);
      for (const t of ['plist', 'dict', 'vocab', 'stats', 'settings', 'view']) {
        if (v === 'b' && t === 'stats') { await p.click('#kkNav [data-nav="settings"]'); await p.click('#kkCats button:has-text("紀錄")'); must(await p.isVisible('#stats #kkCats'), at('設定裡沒有紀錄')); }
        else await p.click(v === 'b' ? `#kkNav [data-nav="${t}"]` : `#v2Rail [data-v2-go="${t}"]`);
        await p.waitForTimeout(350);
        let bad = await look(); must(!bad.length, at(t + '：' + bad.slice(0, 6).join('、')));
        if (v !== 'b') continue;
        // 搜尋框每一頁都在選單上（設定和歌名中間）；結果不能蓋住影片
        await p.fill('#kkNav #url', '測試'); await p.click('#kkNav #loadBtn'); await p.waitForSelector('#sList li', { timeout: 3000 }); await p.waitForTimeout(150);
        bad = await look(); must(!bad.length, at(t + ' 搜尋：' + bad.slice(0, 6).join('、')));
        await p.keyboard.press('Escape'); must(!await p.isVisible('#searchPop'), at(t + '：Esc 沒關掉搜尋結果'));
      }
      if (v === 'b') {
        must(await p.evaluate(() => { const x = (q) => document.querySelector(q).getBoundingClientRect(); return x('[data-nav="settings"]').right <= x('#url').left && x('#url').right <= x('#loadBtn').left && x('#loadBtn').right <= x('#kkTitle').left; }), at('搜尋框不在設定和歌名中間'));
        must(!/聴き歌|生字|紀錄/.test(await p.textContent('#kkNav') + await p.textContent('#kkSide #kkHint')), at('選單上還有不要的東西'));
        // 滑鼠移到歌名：完整標題（影片標題很長也一樣）可以選取、複製，不能蓋到影片；移開就收起來
        const long = '【MV】' + '測試歌のとても長いタイトル'.repeat(7);
        await p.evaluate(async (t) => { (__test.app).setInfo({ title: t }); navigator.clipboard.writeText = async (x) => { window.__copied = x; }; }, long);
        await p.hover('#kkTitle h1'); await p.waitForSelector('#kkFull:not([hidden])', { timeout: 2000 });
        const bad = await look(); must(!bad.length, at('完整標題：' + bad.slice(0, 6).join('、')));
        must(await p.evaluate(() => { const f = document.querySelector('#kkFull').getBoundingClientRect(), v = document.querySelector('#playerWrap').getBoundingClientRect(); return f.bottom <= v.top + 0.5 && f.left >= 0 && [...document.querySelectorAll('#kkFull span')].every(e => e.scrollWidth <= e.clientWidth); }), at('完整標題蓋到影片或被截斷'));
        for (const [n, want] of [['複製歌名', '測試歌 某人'], ['複製影片標題', long]]) { await p.click(`#kkFull [title="${n}"]`); must(await p.evaluate(() => window.__copied) === want, at(n)); }
        await p.click('#kkFull > div:last-child span', { clickCount: 3 }); await p.mouse.move(300, 400); await p.waitForTimeout(500);
        must(await p.isVisible('#kkFull') && (await p.evaluate(() => getSelection().toString().trim())) === long, at('選了標題的字，移開就不見了'));
        await p.keyboard.press('Escape'); must(!await p.isVisible('#kkFull'), at('Esc 沒關掉完整標題'));
        await p.hover('#kkTitle h1'); await p.waitForSelector('#kkFull:not([hidden])'); await p.mouse.move(300, 400); await p.waitForTimeout(500);
        must(!await p.isVisible('#kkFull'), at('移開後完整標題還在'));
        await p.click('#kkAll');
        await p.waitForTimeout(300);
        const r = await (await p.$('#lyrics li.current ruby')).boundingBox();
        await p.mouse.click(r.x + r.width / 2, r.y + r.height * 0.7);
        await p.waitForFunction(() => document.querySelector('#kkSide #dictPop:not([hidden]) b')?.textContent, null, { timeout: 3000 });
        must(await p.isVisible('#dpFix button'), at('字典裡沒有改讀音'));
        await p.click('#lyrics li:nth-child(5) .t'); must(await p.evaluate(() => window.__yt.t) === 17, at('點時間沒有跳'));
        await p.click('#kkTool'); must(await p.isVisible('#tapSync .lb'), at('調整歌詞沒打開')); await p.keyboard.press('Escape'); must(!await p.isVisible('#tapSync'), at('Esc 沒關掉'));
        await p.click('#kkNav [data-nav="plist"]'); await p.click('#plList li:has-text("第二首") .plcover'); await p.waitForTimeout(300);
        must(await p.evaluate(() => document.documentElement.dataset.page) === 'play' && /第二首/.test(await p.textContent('#kkTitle')), at('點封面沒有播'));
        await p.click('#kkNav [data-nav="vocab"]'); await p.fill('#url', '測試'); await p.keyboard.press('Enter'); await p.click('#sList li:nth-child(2)'); await p.waitForTimeout(300);
        must(await p.evaluate(() => document.documentElement.dataset.page === 'play' && window.__yt.vid.startsWith('sssssssss')), at('選搜尋結果沒有換到播放頁'));
      } else {
        must(!await p.isVisible('#controls'), at('對時工具應該先收著')); await p.click('#v2SyncBtn'); must(await p.isVisible('#tapSync'), at('對時沒打開')); await p.click('#v2SyncBtn');
        // 跟劇院換來換去，元件要回到原位
        await pick(p, 'b'); await p.click('#kkNav [data-nav="view"]'); must(!await p.isVisible('#v2Rail') && await p.isVisible('#kkBar'), at('換到劇院'));
        await pick(p, 'k'); must(await p.isVisible('#v2Rail') && !await p.isVisible('#kkNav') && await p.isVisible('#controls2 #speed'), at('從劇院換回來'));
      }
      must(await p.evaluate(() => window.__loads === 0 && window.__f === document.querySelector('#playerWrap iframe')), at('影片重新載入了'));
      await pick(p, 'classic'); await p.selectOption('#library', 'ppppppppppp'); await p.waitForTimeout(400);
      await p.evaluate(() => { window.__yt.t = 9.5; window.__yt._set(1); }); await p.waitForTimeout(400);
      const now = await where(p); must(now === old, at('換回原版不一樣：' + JSON.stringify([old, now])));
      await c.close();
    }
    // 存過的版面重開還在；已經刪掉的版面（a）回到原版
    for (const [v, layout, ui] of [['b', 'b', ''], ['k', '', 'v2'], ['a', '', '']]) {
      const { c, p } = await open(b, errs, { layout: JSON.stringify(v) });
      const d = await p.evaluate(() => { const r = document.documentElement.dataset; return [r.layout || '', r.ui || '', document.querySelector('#layout').value, [...document.querySelectorAll('#layout option')].map(o => o.textContent).join('、')]; });
      must(d[0] === layout && d[1] === ui && d[2] === (v === 'a' ? 'classic' : v) && d[3] === '原版、劇院、深夜卡拉 OK', `重開 ${v}：${d}`);
      must(await p.isVisible('#v2Rail') === (v === 'k') && await p.isVisible('#kkNav') === (v === 'b'), `重開 ${v}：選單`);
      await c.close();
    }
  },
};

// 每種版面、深淺色：每一頁，加上字典、文法、改讀音、對話框、單字卡、搜尋結果
for (const [v, name] of [['classic', '原版'], ['b', '劇院'], ['k', '深夜卡拉 OK']]) steps[`無障礙：${name}每一頁的按鈕都有名字、字看得清楚（深淺色）`] = async (b, errs) => {
  const bad = [];
  await Promise.all(['light', 'dark'].map(async (colorScheme) => {
    const at = (x) => `${colorScheme} ${x}`;
    const { c, p } = await open(b, errs, {
      layout: JSON.stringify(v), trans: 'true', jlpt: 'true', library: JSON.stringify({ ppppppppppp: song(LONG), qqqqqqqqqqq: { ...song(LONG), title: '另一首' } }),
      vocab: JSON.stringify({ 夢: { w: '夢', r: 'ゆめ', m: '夢想', added: 1, due: 1, line: LS[2], title: '測試歌' }, 声: { w: '声', r: 'こえ', m: '聲音', added: 2, due: 1, line: LS[0], title: '測試歌' } }),
    }, {}, { ctx: { colorScheme, reducedMotion: 'reduce' } });
    await p.waitForTimeout(500); bad.push(...await a11y.scan(p, at('剛打開')));
    await p.evaluate(() => __test.app.openSaved('ppppppppppp')); await p.waitForFunction(() => document.querySelector('#lyrics ruby'), null, { timeout: 15000 });
    bad.push(...await a11y.scanTabs(p, colorScheme));
    await p.evaluate(() => { __test.app.showTab('vocab'); document.querySelector('#vReview').click(); }); await p.waitForTimeout(200); bad.push(...await a11y.scan(p, at('單字卡')));
    const open1 = async (what, fn, sel) => { await p.evaluate(fn); await p.waitForTimeout(500); must(await p.isVisible(sel), at(what + '沒有打開')); bad.push(...await a11y.scan(p, at(what))); await p.keyboard.press('Escape'); };
    await open1('字典', () => { __test.app.showTab('view'); __test.app.openDict({ surface: '夢', basic: '夢', reading: 'ゆめ' }, {}, 300, 300); }, '#dictPop');
    await open1('改讀音', () => __test.app.openFuriEdit(document.querySelector('#lyrics ruby')), '#furiEdit');
    await open1('對話框', () => { __test.app.confirmAsk('確定嗎？'); }, '.askBox');
    await c.close();
  }));
  must(!bad.length, bad.join('\n  '));
};

module.exports = steps;
if (require.main === module) {
  const fs = require('fs'), os = require('os'), path = require('path');
  process.env.SMOKE_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kikiuta-smoke-'));
  require('./server');
  (async () => {
    const b = await require('playwright').chromium.launch(), errs = [];
    // 好幾份同時跑時（all.js）：做完一項就去拿下一項，先建好資料夾的那份做，才不會有一份特別久
    const QUEUE = process.env.SMOKE_QUEUE, mine = (i) => { if (!QUEUE) return true; try { fs.mkdirSync(path.join(QUEUE, String(i))); return true; } catch { return false; } };
    const long = ([name]) => /^(版面：|字幕樣式：|單首重播：)/.test(name);   // 要十幾秒以上的先做，最後才不會只剩一份在跑
    const list = Object.entries(steps).sort((x, y) => long(y) - long(x));
    for (const [i, [name, fn]] of list.entries()) {
      if ((process.argv[2] && !name.includes(process.argv[2])) || !mine(i)) continue;
      const n = errs.length, t = Date.now();
      try { await fn(b, errs); } catch (e) { errs.push(e.message); }
      console.log(errs.length > n ? '✗' : '✓', name, `${Date.now() - t} ms`, errs.slice(n).join('\n  '));
    }
    await b.close();
    process.exit(errs.length ? 1 : 0);
  })();
}
