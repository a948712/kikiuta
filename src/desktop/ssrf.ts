import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

// IPv6 字串 → 16 個位元組（支援 :: 縮寫與結尾內嵌 IPv4），格式不對回 null
function ipv6Bytes(ip) {
  let s = ip;
  let tail4 = null;
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) { tail4 = ipv4ToInt(m[2]); if (tail4 === null) return null; s = m[1] + '0:0'; }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (x) => (x ? x.split(':') : []);
  const head = part(halves[0]), back = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - back.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...back];
  if (groups.length !== 8) return null;
  const bytes = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    const n = parseInt(g, 16); bytes.push(n >> 8, n & 255);
  }
  if (tail4 !== null) { bytes[12] = tail4 >>> 24; bytes[13] = (tail4 >>> 16) & 255; bytes[14] = (tail4 >>> 8) & 255; bytes[15] = tail4 & 255; }
  return bytes;
}
const v4FromBytes = (b, i) => `${b[i]}.${b[i + 1]}.${b[i + 2]}.${b[i + 3]}`;

function isPrivateIp(ip) {
  ip = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ver = net.isIP(ip);
  if (!ver) return true;
  if (ver === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const inRange = (start, mask) => (n & mask) === (start & mask);
    return (
      inRange(0x00000000, 0xff000000) || // 0.0.0.0/8
      inRange(0x0a000000, 0xff000000) || // 10.0.0.0/8
      inRange(0x64400000, 0xffc00000) || // 100.64.0.0/10 (CGNAT)
      inRange(0x7f000000, 0xff000000) || // 127.0.0.0/8 (loopback)
      inRange(0xa9fe0000, 0xffff0000) || // 169.254.0.0/16 (link-local)
      inRange(0xac100000, 0xfff00000) || // 172.16.0.0/12
      inRange(0xc0000000, 0xffffff00) || // 192.0.0.0/24 (IETF)
      inRange(0xc0000200, 0xffffff00) || // 192.0.2.0/24 (文件用)
      inRange(0xc0a80000, 0xffff0000) || // 192.168.0.0/16
      inRange(0xc6120000, 0xfffe0000) || // 198.18.0.0/15 (測試)
      inRange(0xc6336400, 0xffffff00) || // 198.51.100.0/24 (文件用)
      inRange(0xcb007100, 0xffffff00) || // 203.0.113.0/24 (文件用)
      inRange(0xe0000000, 0xe0000000)    // 224.0.0.0/3 (multicast / reserved)
    );
  }
  // IPv6：先還原成位元組，內含 IPv4 的各種寫法（對應、相容、NAT64、6to4）都改用 IPv4 規則檢查
  const b = ipv6Bytes(ip);
  if (!b) return true;
  const zeros = (from, to) => b.slice(from, to).every(x => x === 0);
  if (zeros(0, 16)) return true;                                        // ::
  if (zeros(0, 15) && b[15] === 1) return true;                          // ::1
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return isPrivateIp(v4FromBytes(b, 12));   // ::ffff:0:0/96
  if (zeros(0, 12)) return isPrivateIp(v4FromBytes(b, 12));              // ::/96（IPv4 相容，已廢止）
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    if (zeros(4, 12)) return isPrivateIp(v4FromBytes(b, 12));            // 64:ff9b::/96（NAT64）
    return true;                                                         // 64:ff9b:1::/48（本地 NAT64）
  }
  if (b[0] === 0x20 && b[1] === 0x02) return isPrivateIp(v4FromBytes(b, 2));   // 2002::/16（6to4）
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true;   // 2001::/32（Teredo）
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;   // 2001:db8::/32（文件用）
  if ((b[0] & 0xfe) === 0xfc) return true;                               // fc00::/7（ULA）
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;              // fe80::/10（link-local）
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;              // fec0::/10（site-local，已廢止）
  if (b[0] === 0xff) return true;                                        // ff00::/8（multicast）
  return false;
}

type LookupFn = (host: string, options: { all: true }) => Promise<dns.LookupAddress[]>;
async function resolvePublicUrl(rawUrl: string | URL, lookupFn: LookupFn = (h, opts) => dns.promises.lookup(h, opts), deadline = 0): Promise<{ url: URL; lookup?: net.LookupFunction; address?: string; family?: number }> {
  let u;
  try { u = new URL(rawUrl); } catch { throw new Error('bad url'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('blocked');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || /^localhost$/i.test(host)) throw new Error('blocked');

  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('blocked');
    return { url: u, address: host, family: net.isIP(host) };
  }

  // DNS 查詢本身沒有逾時：網路不穩或連上需要登入的 Wi-Fi 時可能一直等，用整體期限包起來
  let timer;
  const left = deadline ? deadline - Date.now() : 0;
  if (deadline && left <= 0) throw new Error('timeout');
  const addrs = await (deadline
    ? Promise.race([lookupFn(host, { all: true }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), left); })])
      .finally(() => clearTimeout(timer))
    : lookupFn(host, { all: true }));
  if (!Array.isArray(addrs) || !addrs.length) throw new Error('dns failed');
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new Error('blocked');
  }
  const chosen = addrs[0];
  const pinnedLookup = (_hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    if (options && options.all) return cb(null, addrs);
    return cb(null, chosen.address, chosen.family);
  };
  return { url: u, lookup: pinnedLookup };
}

// 轉到別的網站時不能把原本網站的 cookie、授權標頭一起帶過去（跟瀏覽器、curl 一樣）
const PRIVATE_HEADERS = new Set(['cookie', 'authorization', 'proxy-authorization']);
function redirectHeaders(headers, from, to) {
  if (new URL(from).origin === new URL(to).origin) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([k]) => !PRIVATE_HEADERS.has(k.toLowerCase())));
}

interface FetchOptions {
  headers?: Record<string, string>;
  /** 最多跟著轉址幾次 */
  redirects?: number;
  /** 最多讀幾個位元組，超過就只留前面的 */
  max?: number;
  /** 什麼時候以前一定要好（毫秒時間戳） */
  deadline?: number;
  /** 測試用：換掉 DNS 查詢 */
  lookupFn?: LookupFn;
}
interface Fetched { status: number; headers: http.IncomingHttpHeaders; body: Buffer; url: string }
async function fetchBuf(url: string, { headers = {}, redirects = 4, max = 4 * 1024 * 1024, lookupFn, deadline = Date.now() + 20000 }: FetchOptions = {}): Promise<Fetched> {
  const { url: u, lookup } = await resolvePublicUrl(url, lookupFn, deadline);
  return new Promise<Fetched>((resolve, reject) => {
    // timeout 只管「多久沒資料」；另外加整體期限，避免對方慢慢吐資料一直拖著（轉址也算在同一個期限內）
    const left = deadline - Date.now();
    if (left <= 0) return reject(new Error('timeout'));
    let total;
    const done2 = (fn) => (v) => { clearTimeout(total); fn(v); };
    resolve = done2(resolve); reject = done2(reject);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, {
      lookup,
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.5',
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        ...headers,
      },
      timeout: 15000,
    }, (up) => {
      if (up.statusCode >= 300 && up.statusCode < 400 && up.headers.location && redirects > 0) {
        up.resume();
        let nextUrl;
        try { nextUrl = new URL(up.headers.location, u).toString(); } catch { return reject(new Error('bad redirect')); }
        return resolve(fetchBuf(nextUrl, { headers: redirectHeaders(headers, u, nextUrl), redirects: redirects - 1, max, lookupFn, deadline }));
      }
      const chunks = []; let size = 0, done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve({ status: up.statusCode, headers: up.headers, body: Buffer.concat(chunks), url: u.toString() });
        }
      };
      up.on('data', (c) => {
        if (done) return;
        size += c.length;
        chunks.push(c);
        if (size > max) { finish(); req.destroy(); }
      });
      up.on('end', finish);
      up.on('error', (e) => { if (!done) { done = true; reject(e); } });
    });
    // 計時器要在 req 建好之後才開：網址不合法（例如 http://%ff@host/）時 lib.get 會直接丟例外，
    // 先開的話時間到才去用還不存在的 req，變成主程式沒接住的例外
    total = setTimeout(() => req.destroy(new Error('timeout')), left);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

export { isPrivateIp, resolvePublicUrl, redirectHeaders, fetchBuf, BROWSER_UA };
