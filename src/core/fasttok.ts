// 快速斷詞：用 kuromoji 的字典檔（node_modules/kuromoji/dict），斷出來的結果跟 kuromoji 0.1.2 一字不差，
// 但是載入快（用內建的解壓縮、不用先建 32 萬筆的對照表）、斷詞也快（不產生中間字串和物件）。
// 做法改寫自 kuromoji.js（Apache-2.0，見 THIRD_PARTY_NOTICES.md）。test/fasttok.test.js 會拿兩邊的結果逐一比對。
// 只處理沒有代理字元（表情符號等）的文字：Furigana.tokenize 已經先把那些字切開了。
//
// 電腦版第一次用過之後，主程式會把 11 個字典檔（解開 100 MB）整理成一個 32 MB 的檔案（pack），
// 只留用得到的內容、不用解壓縮，之後每次開程式直接讀它（desktop/dictpack.ts、ui/kuromoji-worker.ts）。
import type { Token, Tokenizer } from './types.ts';

export type GetBuffer = (file: string) => Promise<ArrayBuffer>;
type TypedArray = Int8Array | Uint8Array | Int16Array | Int32Array | Float64Array;
interface ArrayOf<A> { new (length: number): A; new (buffer: ArrayBuffer, byteOffset: number, length: number): A; readonly BYTES_PER_ELEMENT: number }
type RawFiles = Record<string, ArrayBuffer>;
interface Feature { pos: string; d1: string; form: string; basic: string; read: string; pron: string }
interface WordTable { start: Int32Array; left: Int16Array; right: Int16Array; cost: Int16Array; at: Int32Array }
interface Words extends Omit<WordTable, 'at'> { feature: (index: number, surface: string) => Feature }
interface CharClass { always: boolean; group: boolean; name: string }
interface DictData { base: Int32Array; check: Int32Array; cc: Int16Array; known: Words; unk: Words; charClass: Uint8Array; classes: CharClass[] }

const FILES = ['base', 'check', 'tid', 'tid_pos', 'tid_map', 'cc', 'unk', 'unk_pos', 'unk_map', 'unk_char', 'unk_invoke'];
const MAGIC = 0x4b4b4431, FORMAT = 1;   // 格式改了要加 1（舊的檔案就不會再用）

const utf8 = new TextDecoder();
// 從 at 開始到 0 為止的文字
const cstr = (b: Uint8Array, at: number) => { let e = b.indexOf(0, at); if (e < 0) e = b.length; return utf8.decode(b.subarray(at, e)); };
const memo = (max: number, fn: (k: number, x: string) => Feature) => { const m = new Map<number, Feature>(); return (k: number, x: string) => { let v = m.get(k); if (!v) { if (m.size > max) m.clear(); m.set(k, v = fn(k, x)); } return v; }; };

// ---------- 原本的字典檔 ----------
// map：[筆數, 編號, 個數, 值…, 編號, 個數, 值…]，值是 info 裡的位置；info 每筆 10 bytes：左、右、成本（int16）、內容在哪裡（int32）。
// 整理成：編號 k 的詞是第 start[k]～start[k+1]-1 個，順序照原本的
function readWords(map: ArrayBuffer, info: ArrayBuffer) {
  const a = new Int32Array(map, 0, map.byteLength >> 2), v = new DataView(info), n = a[0];
  let max = 0, total = 0;
  for (let i = 0, p = 1; i < n; i++, p += 2 + a[p + 1]) { if (a[p] > max) max = a[p]; total += a[p + 1]; }
  const start = new Int32Array(max + 2);
  for (let i = 0, p = 1; i < n; i++, p += 2 + a[p + 1]) start[a[p] + 1] = a[p + 1];
  for (let i = 0; i <= max; i++) start[i + 1] += start[i];
  const left = new Int16Array(total), right = new Int16Array(total), cost = new Int16Array(total), at = new Int32Array(total);
  for (let i = 0, p = 1; i < n; i++, p += 2 + a[p + 1]) {
    for (let j = 0, t = start[a[p]]; j < a[p + 1]; j++, t++) {
      const id = a[p + 2 + j];
      left[t] = v.getInt16(id, true); right[t] = v.getInt16(id + 2, true); cost[t] = v.getInt16(id + 4, true); at[t] = v.getInt32(id + 6, true);
    }
  }
  return { start, left, right, cost, at };
}
// 詞的內容：表面形, 詞性, 細類1, 細類2, 細類3, 活用型, 活用形, 原形, 讀音, 發音
const FIELDS = (f: string[]) => ({ pos: f[1], d1: f[2], form: f[6], basic: f[7], read: f[8], pron: f[9] });
function rawWords(map: ArrayBuffer, info: ArrayBuffer, text: ArrayBuffer) {
  const w = readWords(map, info), b = new Uint8Array(text);
  return { ...w, feature: memo(20000, (t) => FIELDS(cstr(b, w.at[t]).split(','))) };
}
const rest = (d: RawFiles) => ({ cc: new Int16Array(d.cc), unk: rawWords(d.unk_map, d.unk, d.unk_pos), charClass: new Uint8Array(d.unk_char), classes: readClasses(new Uint8Array(d.unk_invoke)) });
function readClasses(b: Uint8Array) {
  const out = [];
  for (let p = 0; p + 1 < b.length;) {
    const name = cstr(b, p + 6);
    if (!name) break;   // 後面都是補的 0
    out.push({ always: b[p] === 1, group: b[p + 1] === 1, name });
    p = b.indexOf(0, p + 6) + 1;
    if (!p) break;
  }
  return out;
}
// d＝{ 檔名: ArrayBuffer }（解壓縮後的）
const rawDict = (d: RawFiles) => ({ base: new Int32Array(d.base), check: new Int32Array(d.check), known: rawWords(d.tid_map, d.tid, d.tid_pos), ...rest(d) });

// ---------- 整理好的一個檔案 ----------
// [MAGIC, FORMAT, 總長度, 段數, 每段的位置和長度…, 各段…, MAGIC]
const PARTS = ['base', 'check', 'cc', 'start', 'side', 'cost', 'kind', 'text', 'pool', 'kinds', 'unk', 'unk_pos', 'unk_map', 'unk_char', 'unk_invoke'];
const SAME = '\x01';   // 原形跟歌詞裡寫的一樣、發音跟讀音一樣（大部分都是）
// 字典檔後面補了很多 0（10 MB 裡只有幾百 bytes 有內容）：多留幾個就好
const trim = (buf: ArrayBuffer) => { const b = new Uint8Array(buf); let e = b.length; while (e && !b[e - 1]) e--; return b.subarray(0, Math.min(b.length, (e + 19) & ~3)); };
// breathe：每做一段叫一次（主程式用來讓出時間）
async function pack(d: RawFiles, breathe = () => {}) {
  const w = readWords(d.tid_map, d.tid), b = new Uint8Array(d.tid_pos), n = w.cost.length, enc = new TextEncoder();
  const kinds = new Map(), texts = new Map(), kind = new Uint8Array(n), text = new Int32Array(n);
  let pool = new Uint8Array(1 << 20), used = 0;
  for (let t = 0; t < n; t++) {
    if (t % 5000 === 0) await breathe();
    if (w.left[t] !== w.right[t]) throw new Error('字典格式跟預期的不一樣');
    const raw = cstr(b, w.at[t]).split(','), f = FIELDS(raw), k = [f.pos, f.d1, f.form].join();
    if (!kinds.has(k)) kinds.set(k, kinds.size);
    kind[t] = kinds.get(k);
    const s = `${f.basic === raw[0] ? SAME : f.basic}\0${f.read}\0${f.pron === f.read ? SAME : f.pron}\0`;
    let at = texts.get(s);
    if (at === undefined) {
      const x = enc.encode(s);
      if (used + x.length > pool.length) { const big = new Uint8Array(pool.length * 2); big.set(pool); pool = big; }
      pool.set(x, used); texts.set(s, at = used); used += x.length;
    }
    text[t] = at;
  }
  if (kinds.size > 256) throw new Error('字典格式跟預期的不一樣');
  const parts = [d.base, d.check, d.cc, w.start, w.left, w.cost, kind, text, pool.subarray(0, used), enc.encode([...kinds.keys()].join('\n')), trim(d.unk), trim(d.unk_pos), trim(d.unk_map), d.unk_char, trim(d.unk_invoke)]
    .map(x => (ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x)));
  const head = [MAGIC, FORMAT, 0, parts.length];
  let size = (head.length + parts.length * 2) * 4;
  for (const x of parts) { head.push(size, x.length); size += (x.length + 3) & ~3; }
  head[2] = size + 4;
  const out = new Uint8Array(size + 4);
  new Int32Array(out.buffer, 0, head.length).set(head);
  for (let i = 0; i < parts.length; i++) { await breathe(); out.set(parts[i], head[4 + i * 2]); }
  new Int32Array(out.buffer, size, 1)[0] = MAGIC;
  return out;
}
// 是不是完整的（寫到一半斷電、舊格式的都不算）。b：ArrayBuffer，內容從第 at 個 byte 開始、長 len
function isPack(b: ArrayBuffer, at = 0, len = b.byteLength) {
  if (len < 64 || len % 4 || at % 4) return false;
  const h = new Int32Array(b, at, 4);
  return h[0] === MAGIC && h[1] === FORMAT && h[2] === len && h[3] === PARTS.length && new Int32Array(b, at + len - 4, 1)[0] === MAGIC;
}
function packDict(b: ArrayBuffer) {
  if (!isPack(b)) throw new Error('字典檔不完整');
  const h = new Int32Array(b, 4 * 4, PARTS.length * 2), d: RawFiles = {};
  const part = <A extends TypedArray>(T: ArrayOf<A>, name: string) => { const i = PARTS.indexOf(name); return new T(b, h[i * 2], h[i * 2 + 1] / T.BYTES_PER_ELEMENT); };
  for (const n of ['unk', 'unk_pos', 'unk_map', 'unk_char', 'unk_invoke', 'cc']) { const i = PARTS.indexOf(n); d[n] = b.slice(h[i * 2], h[i * 2] + h[i * 2 + 1]); }
  const side = part(Int16Array, 'side'), kind = part(Uint8Array, 'kind'), text = part(Int32Array, 'text'), pool = part(Uint8Array, 'pool');
  const kinds = utf8.decode(part(Uint8Array, 'kinds')).split('\n').map(x => x.split(','));
  const known = { start: part(Int32Array, 'start'), left: side, right: side, cost: part(Int16Array, 'cost'),
    feature: memo(20000, (t, surface) => {
      const [pos, d1, form] = kinds[kind[t]], basic = cstr(pool, text[t]);
      const at = pool.indexOf(0, text[t]) + 1, read = cstr(pool, at), pron = cstr(pool, pool.indexOf(0, at) + 1);
      return { pos, d1, form, basic: basic === SAME ? surface : basic, read, pron: pron === SAME ? read : pron };
    }) };
  return { base: part(Int32Array, 'base'), check: part(Int32Array, 'check'), known, ...rest(d) };
}

// ---------- 斷詞 ----------
function create({ base, check, cc, known, unk, charClass, classes }: DictData): Tokenizer {
  const ccBack = cc[1], maxNode = base.length;
  const classAt = (code: number) => { const c = classes[charClass[code]]; if (!c) throw new Error('字典沒有這個字的分類'); return c; };

  // 詞格（lattice）：每個節點放在這些陣列的同一格；同一個結束位置的節點用 next 串起來（照加入的順序）
  let cap = 0, nWord: Int32Array, nStart: Int32Array, nLen: Int32Array, nRight: Int32Array, nCost: Float64Array, nPrev: Int32Array, nNext: Int32Array;   // nWord：字典裡第幾個詞；字典沒有的詞是 ~第幾個
  const grow = (n: number) => {
    const re = <A extends TypedArray>(T: ArrayOf<A>, old?: A) => { const a = new T(n); if (old) a.set(old); return a; };
    nWord = re(Int32Array, nWord); nStart = re(Int32Array, nStart); nLen = re(Int32Array, nLen); nRight = re(Int32Array, nRight);
    nCost = re(Float64Array, nCost); nPrev = re(Int32Array, nPrev); nNext = re(Int32Array, nNext);
    cap = n;
  };
  grow(4096);
  let bytes = new Uint8Array(1024), head = new Int32Array(256), tail = new Int32Array(256), n = 0;

  // 字典裡編號 key 的每個詞都放進詞格：從第 pos 個字開始、長 l 個字。前面的節點都已經算好，直接找最省的前一個
  function put(dic: Words, isKnown: boolean, key: number, pos: number, l: number) {
    for (let t = dic.start[key], end = dic.start[key + 1]; t < end; t++) {
      if (n >= cap) grow(cap * 2);
      const left = dic.left[t], cost = dic.cost[t];
      let best = Infinity, prev = -1;
      if (pos === 0) best = cc[left + 2] + cost;   // 前面是句首（編號 0）
      else {
        for (let k = head[pos]; k >= 0; k = nNext[k]) {
          const c = nCost[k] + cc[nRight[k] * ccBack + left + 2] + cost;
          if (c < best) { best = c; prev = k; }
        }
      }
      nWord[n] = isKnown ? t : ~t; nStart[n] = pos; nLen[n] = l; nRight[n] = dic.right[t]; nCost[n] = best; nPrev[n] = prev; nNext[n] = -1;
      const e = pos + l;
      if (head[e] < 0) head[e] = n; else nNext[tail[e]] = n;
      tail[e] = n++;
    }
  }

  // 一句（中間沒有「、。」的一段）
  function sentence(s: string, out: Token[], lastPos: number) {
    const len = s.length;
    if (bytes.length < len * 3) bytes = new Uint8Array(len * 6);
    if (head.length < len + 2) { head = new Int32Array(len * 2 + 2); tail = new Int32Array(len * 2 + 2); }
    head.fill(-1, 0, len + 2);
    n = 0;
    let nb = 0;
    for (let i = 0; i < len; i++) {
      const c = s.charCodeAt(i);
      if (c === 0) throw new Error('有空字元');   // kuromoji 也不處理
      if (c < 0x80) bytes[nb++] = c;
      else if (c < 0x800) { bytes[nb++] = (c >>> 6) | 0xC0; bytes[nb++] = (c & 0x3F) | 0x80; }
      else {
        if (c >= 0xD800 && c <= 0xDFFF) throw new Error('不處理代理字元');
        bytes[nb++] = (c >>> 12) | 0xE0; bytes[nb++] = ((c >> 6) & 0x3F) | 0x80; bytes[nb++] = (c & 0x3F) | 0x80;
      }
    }
    for (let pos = 0, from = 0; pos < len; pos++) {
      // 字典裡從這個字開始的所有詞（double array：base／check）
      let any = false;
      for (let i = from, node = 0, chars = 0; i < nb; i++) {
        const x = bytes[i], child = base[node] + x;
        if (child < 0 || child >= maxNode || check[child] !== node) break;
        node = child;
        if ((x & 0xC0) !== 0x80) chars++;   // 新的一個字
        const leaf = base[node];            // 有沒有剛好到這裡的詞（結尾代碼是 0）
        if (leaf >= 0 && leaf < maxNode && check[leaf] === node && base[leaf] <= 0) { any = true; put(known, true, -base[leaf] - 1, pos, chars); }
      }
      const code = s.charCodeAt(pos), cls = classAt(code);
      if (!any || cls.always) {
        let l = 1;
        if (cls.group) while (pos + l < len && classAt(s.charCodeAt(pos + l)).name === cls.name) l++;
        put(unk, false, charClass[code], pos, l);
      }
      from += bytes[from] < 0x80 ? 1 : bytes[from] < 0xE0 ? 2 : 3;
    }
    // 句尾（編號 0）
    let best = Infinity, at = -1;
    for (let k = head[len]; k >= 0; k = nNext[k]) {
      const c = nCost[k] + cc[nRight[k] * ccBack + 2];
      if (c < best) { best = c; at = k; }
    }
    const path = [];
    for (; at >= 0; at = nPrev[at]) path.push(at);
    while (path.length) {
      const k = path.pop()!, t = nWord[k], word = s.substr(nStart[k], nLen[k]), f = t >= 0 ? known.feature(t, word) : unk.feature(~t, word);
      out.push({
        surface_form: word,
        reading: t >= 0 ? f.read : undefined, pronunciation: t >= 0 ? f.pron : undefined,
        basic_form: f.basic, pos: f.pos, pos_detail_1: f.d1, conjugated_form: f.form, word_position: lastPos + nStart[k] + 1,
      });
    }
  }

  return {
    tokenize(text: string) {
      const out: Token[] = [];
      for (let from = 0, to; from < text.length; from = to) {
        to = from;
        while (to < text.length && text[to] !== '、' && text[to] !== '。') to++;
        to = Math.min(text.length, to + 1);
        sentence(text.slice(from, to), out, out.length ? out[out.length - 1].word_position! : 0);
      }
      return out;
    },
  };
}

// getBuffer(檔名) → Promise<ArrayBuffer>（解壓縮後的內容）
async function readFiles(getBuffer: GetBuffer) {
  const got = await Promise.all(FILES.map(f => getBuffer(f + '.dat.gz')));
  return Object.fromEntries(FILES.map((f, i) => [f, got[i]]));
}
const load = async (getBuffer: GetBuffer) => create(rawDict(await readFiles(getBuffer)));
const fromPack = (b: ArrayBuffer) => create(packDict(b));

const packFiles = async (getBuffer: GetBuffer, breathe?: () => unknown) => pack(await readFiles(getBuffer), breathe);
export { load, fromPack, isPack, packFiles as pack, FILES, FORMAT };
