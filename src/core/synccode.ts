// 同步碼：一組隨機的字。雲端房間的名字、進房間的通行碼、加密的鑰匙都從它算出來（HKDF），三樣互相推不出來。
// 雲端只收到房間名字和通行碼，反推不回同步碼，所以打不開內容；只知道房間名字的人進不去，也刪不掉。

// 不用 I L O U：跟 1、0、V 容易看錯
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LEN = 20;
const enc = new TextEncoder(), dec = new TextDecoder();

/** 最後一個字是檢查碼：抄錯一個字、相鄰兩個字對調都看得出來 */
const check = (s: string) => { let n = 0; for (const c of s) n = (n & 16 ? (n << 1) ^ 0x25 : n << 1) ^ ABC.indexOf(c); return ABC[n & 16 ? (n << 1) ^ 0x25 : n << 1]; };
export function newCode(): string {
  const s = [...crypto.getRandomValues(new Uint8Array(LEN - 1))].map((b) => ABC[b & 31]).join('');
  return s + check(s);
}
export const showCode = (code: string) => code.match(/.{1,5}/g)!.join('-');
/** 從貼上的文字找同步碼（整條連結或只有碼）。host 是網頁版的網址；看不懂回傳 null */
export function parseCode(text: string): { host: string; code: string } | null {
  const t = String(text || '').trim(), url = t.match(/https?:\/\/[^\s#]+/i)?.[0];
  let host = '';
  if (url) try { host = new URL(url).origin; } catch { return null; }
  const raw = (url ? t.match(/#sync=([\w-]+)/i)?.[1] : t) || '';
  const code = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (code.length !== LEN || [...code].some((c) => !ABC.includes(c)) || check(code.slice(0, -1)) !== code.at(-1)) return null;
  return { host, code };
}
export const syncLink = (host: string, code: string) => `${host}/#sync=${showCode(code)}`;

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export interface Sealer {
  room: string;
  /** 讀、寫、刪都要帶的通行碼 */
  pass: string;
  /** 這一筆在雲端的名字（看不出原本是什麼） */
  id(name: string): Promise<string>;
  /** value 是 null 表示刪掉了 */
  seal(name: string, value: string | null): Promise<string>;
  open(data: string): Promise<{ name: string; value: string | null }>;
}
export async function sealer(code: string): Promise<Sealer> {
  const master = await crypto.subtle.importKey('raw', enc.encode(code), 'HKDF', false, ['deriveBits']);
  const derive = (info: string) => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('kikiuta-sync-1'), info: enc.encode(info) }, master, 256);
  const key = await crypto.subtle.importKey('raw', await derive('data'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const mac = await crypto.subtle.importKey('raw', await derive('name'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return {
    room: b64(new Uint8Array(await derive('room'))),
    pass: b64(new Uint8Array(await derive('pass'))),
    id: async (name) => b64(new Uint8Array(await crypto.subtle.sign('HMAC', mac, enc.encode(name))).subarray(0, 18)),
    async seal(name, value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify([name, value]))));
      const out = new Uint8Array(12 + body.length);
      out.set(iv); out.set(body, 12);
      return b64(out);
    },
    async open(data) {
      const all = unb64(data);
      const [name, value] = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12))));
      if (typeof name !== 'string' || (value !== null && typeof value !== 'string')) throw new Error('同步的資料格式不對');
      return { name, value };
    },
  };
}
