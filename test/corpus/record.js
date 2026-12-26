// 錄下「找歌詞」用得到的真實回應（要連網路，在使用者的電腦上跑）。不會改到程式的其他檔案，只寫 test/corpus/ 裡的 .json
//   node test/corpus/record.js meta      videos.txt 每部影片的標題、頻道名、長度（meta.json、titles.json）
//   node test/corpus/record.js lrc       titles.json 每個標題可能會送的 LRCLIB 查詢（cache.json）
//   node test/corpus/record.js ytm       現在的算法會問 YouTube Music 的歌名（cache.json）
//   node test/corpus/record.js algo 路徑 用指定的 lrclib.ts（和現在的）把每個標題的各種找法都跑一次，補錄還沒錄到的
//   node test/corpus/record.js jobs      只補 jobs.json 列出的查詢
// 都可以中斷再繼續。YouTube 一個一個慢慢問；只要被擋（轉址、403、429）就馬上停，不重試
// 不存歌詞本文：只留歌名、歌手、長度、有沒有時間軸、日文比例，和歌詞的「指紋」（用來判斷兩份歌詞是不是同一首）
const fs = require('fs'), path = require('path'), https = require('https');
const DIR = __dirname, ROOT = path.join(DIR, '..', '..');
const YT = require(path.join(ROOT, 'src', 'shared', 'ytparse.ts'));
const LRCLIB = require(path.join(ROOT, 'src', 'core', 'lrclib.ts'));
const H = require('./replay.js'), { judge } = require('./evaluate.js');
const file = (n) => path.join(DIR, n);
const read = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
const write = (n, v) => { fs.writeFileSync(file(n + '.tmp'), JSON.stringify(v)); fs.renameSync(file(n + '.tmp'), file(n)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function http(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, timeout: 20000 }, (res) => {
      const c = []; res.on('data', d => c.push(d));
      res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location || '', body: Buffer.concat(c).toString('utf8') })); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject);
    req.end(body);
  });
}
// 同時最多 n 個，每個之間至少隔 gap 毫秒（LRCLIB 是免費服務，YouTube 太快會被擋）
function limiter(n, gap) {
  let live = 0, last = 0; const q = [];
  const next = async () => {
    if (live >= n || !q.length) return;
    live++; const [fn, ok, no] = q.shift();
    const wait = Math.max(0, last + gap - Date.now()); last = Date.now() + wait;
    await sleep(wait);
    fn().then(ok, no).finally(() => { live--; next(); });
    next();
  };
  return (fn) => new Promise((ok, no) => { q.push([fn, ok, no]); next(); });
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const cache = Object.assign({ rec: {}, q: {}, ytm: {}, info: {} }, read('cache.json', {}));
const limL = limiter(3, 80), limY = limiter(1, 1100);
let nL = 0, nY = 0, badL = 0, badY = 0, blocked = '', no = 0;
// oembed：影片不公開或不能嵌入時，oEmbed 也回 401／403，只跳過那一部；連續兩部都這樣才當成被擋
function youtube(r, oembed) {
  nY++;
  no = oembed && r.status === 403 ? no + 1 : 0;
  if ([301, 302, 303, 307, 429].includes(r.status) || (r.status === 403 && (!oembed || no >= 2))) {
    blocked = `YouTube 回 ${r.status}${r.to ? ' → ' + r.to.split('?')[0] : ''}`;
    console.log('!! ' + blocked + '，停止問 YouTube');
  }
  return r;
}
const inflight = new Map();
function lrc(qs) {
  if (cache.q[qs]) return Promise.resolve(cache.q[qs]);
  if (inflight.has(qs)) return inflight.get(qs);
  const p = limL(async () => {
    for (let i = 0; ; i++) {
      try {
        const r = await http('https://lrclib.net/api/search?' + qs, { headers: { 'User-Agent': 'lyrics-search-test/1.0' } });
        if (r.status !== 200) throw new Error('HTTP ' + r.status);
        nL++;
        return (cache.q[qs] = JSON.parse(r.body).map(x => { cache.rec[x.id] = H.pack(x, LRCLIB.jaRatio(x)); return x.id; }));
      } catch (e) { if (i >= 3) { badL++; throw e; } await sleep(1500 * (i + 1) ** 2); }
    }
  });
  inflight.set(qs, p); p.catch(() => {}).finally(() => inflight.delete(qs));
  return p;
}
const calls = new Map();   // 不同歌名常常問到一樣的東西，同一次執行裡不重複問
const call = (ep, payload) => {
  const body = JSON.stringify(payload), k = ep + body;
  if (!calls.has(k)) calls.set(k, limY(async () => {
    if (blocked) throw new Error(blocked);
    const r = youtube(await http(`https://music.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, { method: 'POST', body, headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/',
      'Accept-Language': 'ja,zh-TW;q=0.9', Cookie: 'SOCS=CAI; CONSENT=YES+1' } }));
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    return JSON.parse(r.body);
  }));
  return calls.get(k);
};
const songOf = (f) => f && f.lyrics ? H.pack({ id: f.id, trackName: f.title, artistName: f.artist, albumName: f.album, duration: f.length,
  syncedLyrics: f.lyrics.synced, plainLyrics: f.lyrics.plain }, LRCLIB.jaRatio({ syncedLyrics: f.lyrics.synced, plainLyrics: f.lyrics.plain })) : 0;
async function ytm(track, artist) {
  const k = track + '|' + (artist || '');
  if (k in cache.ytm) return cache.ytm[k];
  if (inflight.has('y' + k)) return inflight.get('y' + k);
  // 找不到（0）也記下來；中途連線失敗的不記，下次再問
  let failed = false;
  const c = (ep, p) => call(ep, p).catch(e => { failed = true; throw e; });
  const p = YT.musicFind(track, artist, c).then(f => { const v = songOf(f); if (v || !failed) cache.ytm[k] = v; else badY++; return v; }).catch(() => { badY++; return 0; });
  inflight.set('y' + k, p); p.finally(() => inflight.delete('y' + k));
  return p;
}
async function info(id) {
  if (cache.info[id]) return;
  try { const v = await YT.musicInfo(id, call); cache.info[id] = { ok: !!v.ok, title: v.title || '', artist: v.artist || '', length: v.length || 0, type: v.type || '', song: songOf(v) }; } catch { badY++; }
}
function summary() { return `LRCLIB ${nL} 個新查詢（失敗 ${badL}），YouTube Music ${nY} 次（失敗 ${badY}）；共存 ${Object.keys(cache.q).length} 個查詢、${Object.keys(cache.rec).length} 筆歌詞資料、${Object.keys(cache.ytm).length} 個 YT Music 結果${blocked ? '；' + blocked : ''}`; }

// 影片標題、頻道名：YouTube 公開的 oEmbed；長度：YouTube Music（程式載入影片時也會問）
async function meta() {
  const m = read('meta.json', {}), vs = H.videos(); let n = 0;
  for (const v of vs) {
    if (!m[v.id]) {
      const r = await limY(async () => (blocked ? null : youtube(await http('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + v.id), { headers: { 'Accept-Language': 'ja' } }), true))).catch(() => null);
      if (blocked) break;
      if (r && r.status === 200) { const o = JSON.parse(r.body); m[v.id] = { title: o.title, channel: o.author_name }; } else { m[v.id] = { bad: r ? r.status : 0 }; console.log('讀不到', v.id, r && r.status); }
    }
    if (m[v.id].title) await info(v.id);
    if (blocked) break;
    if (++n % 20 === 0) { write('meta.json', m); write('cache.json', cache); console.log(n, '/', vs.length, summary()); }
  }
  write('meta.json', m); write('cache.json', cache);
  const t = H.titles(m, cache.info); write('titles.json', t);
  const c = (s) => t.filter(x => x.set === s).length;
  console.log(`完成：${t.length} 部可用（調整用 ${c('tune')}、封存 ${c('sealed')}、備用 ${c('extra')}）。${summary()}`);
}
const fetchFn = async (u) => { const ids = await lrc(u.split('?')[1]); return { ok: true, status: 200, json: async () => ids.map(i => H.unpack(i, cache.rec[i])) }; };
async function lrcAll() {
  const titles = read('titles.json', []), roma = await H.romaji(); let n = 0;
  const lim = limiter(3, 0);
  await Promise.all(titles.map(t => lim(async () => {
    // 1. 現在的算法實際跑一次（有頻道名、只貼標題兩種） 2. 可能會用到的其他查詢 3. 用正確答案查，看歌詞庫到底有沒有
    for (const w of (await H.wants(t, LRCLIB, roma)).slice(0, 2)) await LRCLIB.find({ ...w, roma }, fetchFn).catch(e => console.log('find 失敗', t.id, e.message));
    await Promise.all([...await H.expand(t, LRCLIB, roma), ...H.truthJobs(t)].map(j => lrc(j).catch(() => {})));
    if (++n % 10 === 0) { write('cache.json', cache); console.log(`${n} / ${titles.length}  ${summary()}`); }
  })));
  write('cache.json', cache); console.log('完成。' + summary());
}
async function ytmAll() {
  const titles = read('titles.json', []).filter(t => t.set !== 'extra'), roma = await H.romaji(); let n = 0;
  for (const t of titles) {
    await ytm(t.t, t.a);
    for (const w of (await H.wants(t, LRCLIB, roma)).slice(0, 2)) await LRCLIB.find({ ...w, roma, ytm: async (a, b) => { const v = await ytm(a, b); return v ? H.ytmEntry(v) : null; } }, fetchFn).catch(e => console.log('find 失敗', t.id, e.message));
    if (blocked) break;
    if (++n % 5 === 0) { write('cache.json', cache); console.log(`${n} / ${titles.length}  ${summary()}`); }
  }
  write('cache.json', cache); console.log((blocked ? '沒做完。' : '完成。') + summary());
}
// 用指定的算法把每個標題的六種找法都實際跑一次，錄下它會問的東西：node record.js algo [lrclib.ts 的路徑]
async function algo() {
  const libs = [...new Set([LRCLIB, ...(process.argv[3] ? [require(path.resolve(process.argv[3]))] : [])])], titles = read('titles.json', []), roma = await H.romaji(); let n = 0;
  const lim = limiter(3, 0), none = async () => null;
  const run = async (L, t, w, y) => L.find({ ...w, roma, ytm: y }, fetchFn).catch(e => console.log('find 失敗', t.id, e.message));
  const cached = async (a, b) => { const v = cache.ytm[a + '|' + (b || '')]; return v ? H.ytmEntry(v) : null; };
  const asked = async (a, b) => { const v = await ytm(a, b); return v ? H.ytmEntry(v) : null; };
  await Promise.all(titles.map(t => lim(async () => {
    for (const L of libs) for (const w of await H.wants(t, L, roma)) for (const y of [none, cached]) await run(L, t, w, y);
    // 壓力測試：把正確的那首從結果裡拿掉，後面會多問的也錄
    const right = judge(t, [...new Set(H.truthJobs(t).flatMap(q => cache.q[q] || []))].map(i => H.unpack(i, cache.rec[i])));
    const without = async (u) => { const r = await fetchFn(u), x = (await r.json()).filter(y => !right(y)); return { ...r, json: async () => x }; };
    for (const L of libs) for (const w of (await H.wants(t, L, roma)).slice(0, 2)) await L.find({ ...w, roma }, without).catch(() => {});
    if (++n % 10 === 0) { write('cache.json', cache); console.log(`LRCLIB ${n} / ${titles.length}  ${summary()}`); }
  })));
  n = 0;
  for (const t of titles) {   // YouTube Music 慢慢問：現在的版本只問沒開 AI 的四種找法
    await ytm(t.t, t.a);
    for (const L of libs) for (const w of (await H.wants(t, L, roma)).slice(0, L === LRCLIB && libs.length > 1 ? 4 : 6)) if (!blocked) await run(L, t, w, asked);
    if (blocked) break;
    if (++n % 5 === 0) { write('cache.json', cache); console.log(`YouTube Music ${n} / ${titles.length}  ${summary()}`); }
  }
  write('cache.json', cache); console.log((blocked ? '沒做完。' : '完成。') + summary());
}
async function jobs() {
  const j = read('jobs.json', { lrc: [], ytm: [] });
  const save = setInterval(() => { write('cache.json', cache); console.log(summary()); }, 20000);
  await Promise.all([...j.lrc.map(q => lrc(q).catch(() => {})), ...j.ytm.map(([t, a]) => ytm(t, a))]);
  clearInterval(save); write('cache.json', cache);
  console.log('完成。' + summary());
}
const mode = { meta, lrc: lrcAll, ytm: ytmAll, algo, jobs }[process.argv[2]];
if (!mode) { console.log('用法：node test/corpus/record.js meta|lrc|ytm|algo|jobs'); process.exit(1); }
mode().catch(e => { console.error(e); process.exit(1); });
