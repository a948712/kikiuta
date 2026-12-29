// 手機網頁版的測試伺服器：out/web-test（先跑 web/build.js --test）＋真的 src/worker，外部網站全部用假資料。
const http = require('http'), fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const PUB = path.join(__dirname, '..', '..', 'out', 'web-test');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const calls = [];   // 小幫手對外送出的請求（測試用來檢查）
const LYRIC = '[00:01.00]沈むように溶けてゆくように\n[00:05.00]二人だけの空が広がる夜に\n[00:09.00]さよならだけだった\n[00:13.00]その一言で全てが分かった\n[00:17.00]日が沈み出した空と君の姿\n[00:21.00]フェンス越しに重なっていた\n[00:25.00]初めて会った日から\n[00:29.00]僕の心の全てを奪った';
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const mock = { alignMs: 300, lrclib: null, gemini: null };
global.fetch = async (input, init = {}) => {
  const u = new URL(String(input.url || input));
  let body = null; try { body = JSON.parse(init.body); } catch {}
  calls.push({ url: u.href, body });
  if (u.hostname === 'lrclib.net') {
    if (mock.lrclib) return J(mock.lrclib(u.searchParams));
    return J([{ id: 1, trackName: 'アイドル', artistName: 'YOASOBI', albumName: 'THE BOOK', duration: 200, syncedLyrics: LYRIC, plainLyrics: LYRIC.replace(/\[.*?\]/g, ''), instrumental: false }]);
  }
  if (u.pathname === '/youtubei/v1/player') return J(mock.player ? { playabilityStatus: { status: 'OK' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=ja', languageCode: 'ja', name: { simpleText: '日本語' } }] } } } : {});
  if (u.pathname === '/api/timedtext') return J({ events: ['広い宇宙の数ある一つ', '青い地球の広い世界で', '小さな恋の思いは届く', '小さな島のあなたのもとへ', 'あなたと出会い時は流れる', '思いを込めた手紙もふえる'].map((t, i) => ({ tStartMs: 7000 + i * 5000, dDurationMs: 4500, segs: [{ utf8: t }] })) });
  if (u.pathname === '/translate_tts') return new Response(require('./beep'), { headers: { 'Content-Type': 'audio/wav' } });
  if (u.hostname === 'jisho.org') return J({ data: [{ slug: '夜', is_common: true, jlpt: ['jlpt-n5'], japanese: [{ word: '夜', reading: 'よる' }], senses: [{ english_definitions: ['evening', 'night'], parts_of_speech: ['Noun'] }] }] });
  if (u.hostname === 'generativelanguage.googleapis.com') {
    if (!body) return J({ models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    if (mock.gemini) return mock.gemini(body, init);
    const parts = body.contents[0].parts, text = parts[parts.length - 1].text;
    if (parts[0].fileData) {
      await new Promise((ok, no) => { const t = setTimeout(ok, mock.alignMs); if (init.signal) init.signal.addEventListener('abort', () => { clearTimeout(t); calls.push({ url: 'aborted' }); no(new Error('aborted')); }); });
      const n = +text.match(/共 (\d+) 行/)[1];
      return J({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lines: Array.from({ length: n }, (_, i) => ({ n: i + 1, start: 2 + i * 4, sure: i === 2 ? 0.3 : 0.9 })) }) }] } }], usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 400 } });
    }
    const rows = [...text.matchAll(/^(\d+)\|(.+)$/gm)];
    const out = rows.length ? rows.map(m => `${m[1]}|中文：${m[2]}`).join('\n') : JSON.stringify({ zh: '中文意思', meaning: '夜晚', word: '夜', base: '夜', reading: 'よる', pos: '名詞', explain: '說明', check: 'ok', track: 'アイドル', artist: 'YOASOBI', parts: [{ jp: '夜', kana: 'よる', role: '名詞' }], points: [{ pattern: '〜に', jlpt: 'N5', explain: '時間', example: '夜に' }], words: [] });
    return J({ candidates: [{ content: { parts: [{ text: out }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 100 } });
  }
  return J({}, 404);
};
async function start(port = 47616) {
  const worker = (await import(pathToFileURL(path.join(__dirname, '..', '..', 'src', 'worker', 'index.ts')).href)).default;
  const env = require('../fixtures/sync-env').fakeEnv(), hdr = {};
  for (const l of fs.readFileSync(path.join(PUB, '_headers'), 'utf8').split('\n')) { const m = l.match(/^\s+([\w-]+): (.+)$/); if (m) hdr[m[1]] = m[2]; }
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${port}`);
    const file = path.join(PUB, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
    if (req.method === 'GET' && file.startsWith(PUB) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { ...hdr, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      return fs.createReadStream(file).pipe(res);
    }
    const parts = []; for await (const d of req) parts.push(d);
    const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const r = await worker.fetch(new Request(u, { method: req.method, headers: req.headers, body: parts.length ? Buffer.concat(parts) : undefined, signal: ac.signal }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    if (r.body) { try { for await (const c of r.body) res.write(c); } catch {} }
    res.end();
  });
  await new Promise(ok => srv.listen(port, '127.0.0.1', ok));
  return { srv, calls, mock, env, url: `http://127.0.0.1:${port}/` };
}
module.exports = { start, LYRIC };
