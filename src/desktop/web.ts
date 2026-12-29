import https from 'node:https';
import { fetchBuf } from './ssrf.ts';
import { googleTtsUrl, googleZhUrl } from '../shared/dictionary.ts';
import { readWebPage, searchWeb, type GetPage } from '../shared/webpage.ts';

function sendJson(res, code, obj) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// cache（netcache.ts）：有存過就直接回，不用連網路；keep(j)＝這個回應值不值得存
async function proxyCached(cache, keep, url, headers, fallbackBody, res) {
  const hit = cache && await cache.get(url);
  if (res.destroyed || res.writableEnded) return;
  if (hit) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(hit); return; }
  proxyGet(url, headers, fallbackBody, res, cache ? (body) => cache.put(url, body, keep) : null);
}

function proxyGet(url, headers, fallbackBody, res, onBody = null) {
  const req = https.get(url, { headers, timeout: 15000 }, (up) => {
    if (res.destroyed || res.writableEnded) { up.resume(); return; }
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json; charset=utf-8' });
    up.on('error', () => { if (!res.destroyed) res.destroy(); });
    if (onBody && up.statusCode === 200) {
      const parts = [];
      up.on('data', (d) => parts.push(d));
      up.on('end', () => { if (up.complete) onBody(Buffer.concat(parts)); });
    }
    up.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  // timeout 只管「多久沒資料」；再加一個整體期限，對方慢慢吐資料也不會一直拖著
  const total = setTimeout(() => req.destroy(new Error('timeout')), 30000);
  req.on('close', () => clearTimeout(total));
  // 前端已經不要了（換歌、取消）：外面的請求也停掉
  res.on('close', () => { if (!res.writableEnded) req.destroy(); });
  req.on('error', () => {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(fallbackBody);
  });
}

function proxyLrclib(kind, query, res) {
  proxyGet(
    `https://lrclib.net/api/${kind}?${query}`,
    { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    '{"message":"network error"}',
    res
  );
}

function proxyJisho(query, res, cache = null) {
  return proxyCached(
    cache, (j) => !!j && Array.isArray(j.data) && j.data.length > 0,
    `https://jisho.org/api/v1/search/words?${query}`,
    { 'User-Agent': 'kikiuta/1.0 (personal desktop app)' },
    '{"message":"network error"}',
    res
  );
}

function proxyZh(query, res, cache = null) {
  const q = new URLSearchParams(query);
  return proxyCached(
    cache, (j) => Array.isArray(j) && Array.isArray(j[0]) && j[0].length > 0,
    googleZhUrl(q.get('q'), q.get('sl')),
    { 'User-Agent': 'Mozilla/5.0' },
    'null',
    res
  );
}

// 唸單字的聲音（MP3，幾 KB）；不是聲音（被限流時會回網頁）就當成失敗
async function proxyTts(query, res) {
  try {
    const r = await fetchBuf(googleTtsUrl(new URLSearchParams(query).get('q')), { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (r.status !== 200 || !/^audio\//.test(String(r.headers['content-type']))) return sendJson(res, 502, { error: 'HTTP ' + r.status });
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(r.body);
  } catch (err) { sendJson(res, 502, { error: err.message }); }
}

const getPage: GetPage = async (url, headers) => {
  const r = await fetchBuf(url, headers ? { headers } : {});
  return { status: r.status, url: r.url, type: String(r.headers['content-type'] || ''), body: r.body };
};
const webSearch = async (q, res) => sendJson(res, 200, await searchWeb(q.get('q') || '', getPage));
const webPage = async (q, res) => sendJson(res, 200, await readWebPage(q.get('url') || '', getPage));

export { sendJson, proxyLrclib, proxyJisho, proxyZh, proxyTts, webSearch, webPage };
