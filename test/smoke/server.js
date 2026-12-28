// 冒煙測試用的假主程式（不用 Electron）：真的 src/desktop/datastore.ts、ai.ts，其餘網路功能用假資料
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), DATA = process.env.SMOKE_DATA, PORT = Number(process.env.SMOKE_PORT) || 47615;
const { createDataStore } = require(path.join(ROOT, 'src/desktop/datastore.ts'));
const { createAiService } = require(path.join(ROOT, 'src/desktop/ai.ts'));
const { sendJson } = require(path.join(ROOT, 'src/desktop/web.ts'));
const ds = createDataStore({ getUserDataDir: () => DATA });
const ai = createAiService({ getUserDataDir: () => DATA, safeStorage: null });
const SRC = path.join(ROOT, 'out', 'test', 'app');   // node scripts/build.js --test
let KM = path.join(ROOT, 'node_modules', 'kuromoji');
try { KM = path.dirname(require.resolve('kuromoji/package.json')); } catch {}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };
const LRCTXT = '[00:01.00]愛してる 永遠\n[00:05.00]君の声が聞こえる\n[00:09.00]夢を見ていた\n[00:13.00]走り出す 明日へ';
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u.startsWith('/data/')) { if (req.headers['x-app'] !== 'lyrics-player') { res.writeHead(403); return res.end(); } return ds.dataRoute(u, req, res); }
  if (u.startsWith('/ai/')) return ai.aiRoute(u, req, res);
  if (u === '/yt/account' || u === '/yt/logout') return sendJson(res, 200, { loggedIn: false });
  if (u === '/yt/loginmsg') return sendJson(res, 200, { msg: '' });
  if (u === '/yt/search') return sendJson(res, 200, { items: [{ id: 'bbbbbbbbbbb', title: 'Test', channel: 'x', length: '3:00' }] });
  if (u === '/lrclib/search') return sendJson(res, 200, [{ id: 9, trackName: 'アイドル', artistName: 'YOASOBI', duration: 200, syncedLyrics: LRCTXT, plainLyrics: 'x' }]);
  if (u === '/lrclib/get') return sendJson(res, 404, {});
  if (u === '/version') return sendJson(res, 200, { version: require(path.join(ROOT, 'package.json')).version });
  if (u === '/jisho') return sendJson(res, 200, { data: [{ slug: '夢', japanese: [{ word: '夢', reading: 'ゆめ' }], senses: [{ english_definitions: ['dream'], parts_of_speech: ['Noun'] }] }] });
  if (u === '/zh') return sendJson(res, 200, [[['中文翻譯', '']]]);
  if (u === '/tts') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(require('./beep')); }
  if (u.startsWith('/web/')) return sendJson(res, 200, { results: [] });
  const km = u.match(/^\/kuromoji\/(build\/kuromoji\.js|dict\/[a-z_]+\.dat\.gz)$/);
  const file = km ? path.join(KM, km[1]) : path.join(SRC, u === '/' ? 'index.html' : u);
  fs.readFile(file, (err, d) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(d);
  });
}).listen(PORT, '127.0.0.1');
