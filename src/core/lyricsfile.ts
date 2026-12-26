// Lyricsfile 歌詞格式（LRCGET 2.0 / LRCLIB 用的開放格式，YAML，支援逐字時間）的讀取與輸出。
// 格式（version 1.0，參考 LRCGET 的 lyricsfile.rs / lyricsfile.js）：
//   version: '1.0'
//   metadata: { title, artist, album?, duration_ms?, offset_ms?, language?, instrumental }
//   lines:    - { text, start_ms, end_ms?, words?: [{ text, start_ms, end_ms? }] }
//   plain:    純文字歌詞（可省略）
// 這裡只做 Lyricsfile 會用到的 YAML（區塊式的對照表／清單、各種引號字串、| > 多行字串），不另外裝套件。
// ---------------- YAML（夠讀 Lyricsfile 用的子集） ----------------
import type { Line } from './types.ts';

type Timed = Line & { time: number };
interface Row { raw: string; ind: number; body: string }
type Yaml = any;   // 使用者自己選的檔案，內容不可信：parse() 會一欄一欄檢查
export interface StringifyOptions { title?: string; artist?: string; album?: string; durationSec?: number; offsetSec?: number; language?: string }

function yamlParse(input: unknown): Yaml {
  const src = String(input || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const t = src.trim();
  if (/^[{[]/.test(t)) { try { return JSON.parse(t); } catch { /* 不是 JSON，照 YAML 讀 */ } }
  const L: Row[] = [];
  for (const raw of src.split('\n')) {
    if (/^(---|\.\.\.)\s*$/.test(raw) || /^%/.test(raw)) { if (L.length) break; continue; }
    const ind = raw.match(/^ */)![0].length;
    L.push({ raw, ind, body: raw.slice(ind) });
  }
  let i = 0;
  const blank = (l: Row) => !l.body.trim() || /^#/.test(l.body);
  const skip = () => { while (i < L.length && blank(L[i])) i++; };
  const isSeq = (b: string) => b === '-' || b.startsWith('- ');

  function node(minInd: number): Yaml {
    skip();
    if (i >= L.length) return null;
    const l = L[i];
    if (l.ind < minInd) return null;
    if (isSeq(l.body)) return seq(l.ind);
    if (keyOf(l.body)) return map(l.ind);
    return scalarAt(l.ind, l.body, minInd);
  }
  // 「key: 值」→ [key, 值的文字]；不是的話傳回 null
  function keyOf(b: string): [string, string] | null {
    let m;
    if ((m = b.match(/^"((?:[^"\\]|\\.)*)"\s*:(?:[ \t]+|$)(.*)$/))) return [dq(m[1]), m[2]];
    if ((m = b.match(/^'((?:[^']|'')*)'\s*:(?:[ \t]+|$)(.*)$/))) return [m[1].replace(/''/g, "'"), m[2]];
    // key 後面的空白用 trimEnd 去掉（寫成 [^:#]*?\s*: 的話，很長的一串空白會變成 O(n²)）
    if ((m = b.match(/^([^\s#'"\-?:,[\]{}][^:#]*|-[^\s:][^:#]*):(?:[ \t]+|$)(.*)$/))) return [m[1].trimEnd(), m[2]];
    return null;
  }
  function seq(ind: number): Yaml[] {
    const out: Yaml[] = [];
    for (;;) {
      skip();
      if (i >= L.length || L[i].ind !== ind || !isSeq(L[i].body)) break;
      const l = L[i];
      const rest = l.body === '-' ? '' : l.body.slice(2);
      const restTrim = rest.replace(/^[ \t]+/, '');
      if (!restTrim || /^#/.test(restTrim)) { i++; out.push(node(ind + 1)); continue; }
      const cInd = ind + 2 + (rest.length - restTrim.length);
      // 「- key: 值」或「- - 值」：把這行換成從內容開始的一行，再照一般區塊讀
      if (isSeq(restTrim) || keyOf(restTrim)) { L[i] = { raw: l.raw, ind: cInd, body: restTrim }; out.push(node(cInd)); continue; }
      out.push(scalarAt(cInd, restTrim, ind + 1));
    }
    return out;
  }
  function map(ind: number) {
    const out: Record<string, Yaml> = {};
    for (;;) {
      skip();
      if (i >= L.length || L[i].ind !== ind || isSeq(L[i].body)) break;
      const kv = keyOf(L[i].body);
      if (!kv) break;
      const [k, rest] = kv;
      const r = trimSp(rest);   // YAML 的空白只有半形空白和 Tab（全形空白是內容）
      if (!r || /^#/.test(r)) {
        i++; skip();
        // serde_yaml 會把清單寫在跟 key 同一層：「lines:\n- text: …」
        if (i < L.length && L[i].ind === ind && isSeq(L[i].body)) out[k] = seq(ind);
        else out[k] = node(ind + 1);
      } else out[k] = scalarAt(ind, r, ind + 1);
    }
    return out;
  }
  // 讀一個值（可能是多行）：目前在第 i 行，值的文字從 text 開始；後續行要比 contInd 縮排多才算同一個值
  function scalarAt(ownInd: number, text: string, contInd: number) {
    i++;
    let m;
    if ((m = text.match(/^([|>])([+-]?)(\d?)([+-]?)\s*(#.*)?$/))) return blockScalar(m[1], m[2] || m[4], m[3] ? +m[3] : 0, ownInd);
    if (text.startsWith('"')) return quoted(text, '"', contInd);
    if (text.startsWith("'")) return quoted(text, "'", contInd);
    if (/^[[{]/.test(text)) return flow(text);
    let s = stripComment(text);
    // 普通字串可以接到下一行（YAML 會把長字串折成好幾行）
    while (i < L.length && (blank(L[i]) ? false : L[i].ind >= contInd) && !keyOfAt(L[i], contInd)) {
      s += ' ' + stripComment(L[i].body).trim(); i++;
    }
    return plainValue(trimSp(s));
  }
  const keyOfAt = (l: Row, contInd: number) => l.ind < contInd && !!keyOf(l.body);
  function quoted(text: string, q: string, contInd: number) {
    // 一段一段找結尾引號（只找新接上來的那行），避免很長又沒關引號的檔案變成 O(n²)
    const parts = [];
    let cur = text.slice(1), from = 0;
    for (;;) {
      const end = q === '"' ? findDqEnd(cur, from) : findSqEnd(cur, from);
      if (end >= 0) { parts.push(cur.slice(0, end)); break; }
      parts.push(cur);
      if (i >= L.length) break;
      // 上一段結尾是沒配對的 \ 的話，接下來的換行是被跳脫的字元，從下一個字開始找
      from = q === '"' && tailSlashes(cur) % 2 ? 1 : 0;
      cur = '\n' + L[i].body; i++;
    }
    const buf = parts.join('');
    // 換行折成空白、空行變成換行
    const rows = buf.split('\n').map((x, k, arr) => {
      if (k) x = x.replace(/^\s+/, '');
      if (k < arr.length - 1) x = x.trimEnd();
      return x;
    });
    const out = [rows[0]];
    let nl = false;   // 上一個加進去的是換行（不用 endsWith，免得長字串每次都要攤平）
    for (let k = 1; k < rows.length; k++) {
      if (!rows[k] && k < rows.length - 1) { out.push('\n'); nl = true; }
      else { out.push((nl ? '' : ' ') + rows[k]); nl = false; }
    }
    const folded = out.join('');
    void contInd;
    return q === '"' ? dq(folded) : folded.replace(/''/g, "'");
  }
  function blockScalar(kind: string, chomp: string, explicitInd: number, ownInd: number) {
    const rows: string[] = [];
    let ind = explicitInd ? ownInd + explicitInd : 0;
    while (i < L.length) {
      const l = L[i];
      if (!/[^ \t]/.test(l.raw)) { rows.push(''); i++; continue; }
      if (!ind) { if (l.ind <= ownInd) break; ind = l.ind; }
      if (l.ind < ind) break;
      rows.push(l.raw.slice(ind)); i++;
    }
    let trail = 0;
    while (rows.length && rows[rows.length - 1] === '') { rows.pop(); trail++; }
    let s: string;
    if (kind === '|') s = rows.join('\n');
    else {
      s = '';
      rows.forEach((r, k) => {
        if (!k) { s = r; return; }
        const prev = rows[k - 1];
        if (r === '' || prev === '' || /^\s/.test(r) || /^\s/.test(prev)) s += '\n' + r;
        else s += ' ' + r;
      });
      s = s.replace(/\n\n/g, '\n');
    }
    if (chomp === '-') return s;
    if (chomp === '+') return s + (rows.length ? '\n' : '') + '\n'.repeat(trail);
    return rows.length ? s + '\n' : '';
  }
  function flow(text: string) {
    // 括號還沒關的話，把後面幾行接上來
    // 括號深度和引號狀態跨行保留（不用每接一行就從頭算）；# 註解一行一行拿掉，引號裡的 # 不算
    let d = 0, q = '';
    const scan = (x: string) => {
      let out = '';
      for (let k = 0; k < x.length; k++) {
        const c = x[k];
        if (q) { if (c === '\\' && q === '"') { out += c + (x[k + 1] || ''); k++; continue; } if (c === q) q = ''; }
        else if (c === '#' && (k === 0 || /\s/.test(x[k - 1]))) break;
        else if (c === '"' || c === "'") q = c;
        else if (c === '[' || c === '{') d++;
        else if (c === ']' || c === '}') d--;
        out += c;
      }
      return out;
    };
    let s = scan(text);
    while (d > 0 && i < L.length) { s += ' ' + scan(L[i].body); i++; }
    return flowValue(s);
  }
  const v = node(0);
  return v;
}
function findDqEnd(s: string, from = 0) { for (let k = from; k < s.length; k++) { if (s[k] === '\\') { k++; continue; } if (s[k] === '"') return k; } return -1; }
function findSqEnd(s: string, from = 0) { for (let k = from; k < s.length; k++) { if (s[k] === "'") { if (s[k + 1] === "'") { k++; continue; } return k; } } return -1; }
function stripComment(s: string) { const k = s.search(/\s#/); return (k >= 0 ? s.slice(0, k) : s).trimEnd(); }
// 不用 /[ \t]+$/ 這種正規式：中間有很長一串空白時會變成 O(n²)，畫面會卡住
function trimSp(s: string) {
  let a = 0, b = s.length;
  while (a < b && (s[a] === ' ' || s[a] === '\t')) a++;
  while (b > a && (s[b - 1] === ' ' || s[b - 1] === '\t')) b--;
  return s.slice(a, b);
}
function tailSlashes(s: string) { let k = s.length; while (k > 0 && s[k - 1] === '\\') k--; return s.length - k; }
// [a, "b", {k: v}] 這種一行寫完的清單／對照表
function flowValue(src: string) {
  let k = 0;
  const ws = () => { while (k < src.length && /\s/.test(src[k])) k++; };
  function val(): Yaml {
    ws();
    const c = src[k];
    if (c === '[') {
      k++; const out = [];
      for (;;) {
        ws(); if (src[k] === ']') { k++; break; } if (k >= src.length) break;
        const k0 = k; out.push(val()); ws();
        if (src[k] === ',') k++; else if (k === k0) k++;   // 遇到看不懂的字元（多的 } 或「: 」）也要往前走，免得無限迴圈
      }
      return out;
    }
    if (c === '{') {
      k++; const out: Record<string, Yaml> = {};
      for (;;) {
        ws(); if (src[k] === '}') { k++; break; } if (k >= src.length) break;
        const k0 = k;
        const key = val(); ws();
        let v = null;
        if (src[k] === ':') { k++; v = val(); }
        out[String(key)] = v; ws(); if (src[k] === ',') k++; else if (k === k0) k++;
      }
      return out;
    }
    if (c === '"') { const end = findDqEnd(src.slice(k + 1)); const r = dq(src.slice(k + 1, end < 0 ? src.length : k + 1 + end)); k = end < 0 ? src.length : k + end + 2; return r; }
    if (c === "'") { const end = findSqEnd(src.slice(k + 1)); const r = src.slice(k + 1, end < 0 ? src.length : k + 1 + end).replace(/''/g, "'"); k = end < 0 ? src.length : k + end + 2; return r; }
    const st = k;
    while (k < src.length && !/[,\]}]/.test(src[k]) && !(src[k] === ':' && (/\s/.test(src[k + 1] || ' ')))) k++;
    return plainValue(src.slice(st, k).trim());
  }
  return val();
}
function dq(s: string) {
  const E: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', '0': '\0', b: '\b', f: '\f', e: '\x1b', ' ': ' ', N: '\u0085', _: '\u00a0', L: '\u2028', P: '\u2029', a: '\x07', v: '\v' };
  return s.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|\n\s*|.)/g, (_, c: string) => {
    if (/^[xuU]/.test(c) && c.length > 1) return String.fromCodePoint(parseInt(c.slice(1), 16));
    if (c[0] === '\n') return '';
    return E[c] !== undefined ? E[c] : c;
  });
}
function plainValue(s: string) {
  if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null;
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^[-+]?(\d[\d_]*)(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s.replace(/_/g, ''));
  if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16);
  return s;
}

// 輸出：字串一律用雙引號（JSON 的跳脫寫法在 YAML 也成立），多行的純文字用 |- 比較好讀
function yStr(s: string) {
  s = String(s);
  return JSON.stringify(s).replace(/\u2028/g, '\\L').replace(/\u2029/g, '\\P')
    .replace(NONPRINT, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
// YAML 不准直接出現的字元（JSON.stringify 不會跳脫）：C1 控制字元、BOM、落單的代理字元
const NONPRINT = /[\u007f-\u0084\u0086-\u009f\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
function yBlock(s: string, ind: number) {
  const pad = ' '.repeat(ind);
  if (!s.includes('\n') || /^\s/.test(s) || /\s$/.test(s) || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufeff\u2028\u2029]/.test(s) || /[\ud800-\udfff]/.test(s)) return ' ' + yStr(s);
  return ' |-\n' + s.split('\n').map(x => (x ? pad + x : '')).join('\n');
}
// ---------------- Lyricsfile ⇄ Kikiuta 的歌詞行 ----------------
const VERSION = '1.0';
const looksLike = (text: unknown) => {
  const s = String(text || '').replace(/^\uFEFF/, '');
  if (/^\s*\[\d/.test(s)) return false;   // LRC
  return /^[ \t]*version[ \t]*:/m.test(s) && /^[ \t]*(metadata|lines)[ \t]*:/m.test(s) ||
    /^\s*\{[\s\S]*"lines"\s*:/.test(s);
};
const ms = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

// 文字 → { lines: [{time, text, words?}], meta, plain, instrumental, wordLines }
function parse(text: unknown) {
  let doc;
  try { doc = yamlParse(text); } catch (e) { throw new Error('Lyricsfile 讀不懂（YAML 格式錯誤）：' + (e instanceof Error ? e.message : e)); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('這不是 Lyricsfile（最上層要有 metadata 和 lines）。');
  const meta = doc.metadata && typeof doc.metadata === 'object' ? doc.metadata : {};
  const off = ms(meta.offset_ms) || 0;   // 跟 LRC 的 [offset:] 一樣：正數＝歌詞提早
  const out: Line[] = [];
  let wordLines = 0;
  // 沒加引號的「text: 1234」「text: true」會被讀成數字／布林，當文字用
  const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);
  for (const ln of Array.isArray(doc.lines) ? doc.lines : []) {
    if (!ln || typeof ln !== 'object') continue;
    const ws: { text: string; start_ms?: unknown; end_ms?: unknown }[] = Array.isArray(ln.words) ? ln.words.filter((w: any) => w && typeof w === 'object' && str(w.text)).map((w: any) => ({ ...w, text: str(w.text)!.replace(/[\r\n]+/g, ' ') })) : [];
    const joined = ws.map(w => w.text).join('');
    const lt = str(ln.text);
    let txt = lt && lt.trim() ? lt : joined;
    txt = String(txt || '').split('\n').map(x => x.trim()).filter(Boolean).join(' ');
    const st = ms(ln.start_ms);
    const time = st === null ? null : r3(Math.max(0, (st - off) / 1000));
    const line: Line = { time, text: txt };
    if (time !== null && ws.length && ws.every(w => ms(w.start_ms) !== null)) {
      // 逐字的文字拼起來要等於這行（頭尾空白不算）；不一樣時以逐字為準
      const words = ws.map(w => {
        const s = ms(w.start_ms)!, e = ms(w.end_ms);
        return { text: w.text, t: r3(Math.max(0, (s - off) / 1000 - time)), e: e === null ? null : r3(Math.max(0, (e - off) / 1000 - time)) };
      });
      while (words.length && !words[0].text.trim()) words.shift();   // 頭尾整段空白的字拿掉，這行才不會以空白開頭
      while (words.length && !words[words.length - 1].text.trim()) words.pop();
      if (words.length) {
        words[0].text = words[0].text.trimStart();
        words[words.length - 1].text = words[words.length - 1].text.trimEnd();
      }
      const clean = words.filter(w => w.text).sort((a, b) => a.t - b.t);
      if (clean.length) {
        line.text = clean.map(w => w.text).join('');
        line.words = clean;
        wordLines++;
      }
    }
    out.push(line);
  }
  let lines: Line[] = out;
  const plain: string = typeof doc.plain === 'string' ? doc.plain : '';
  if (!lines.some(l => l.text) && plain.trim()) {
    lines = plain.replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean).map(text => ({ time: null, text }));
  }
  // 沒有時間的行夾在有時間的行之間：照順序排好（時間 null 的放在原位置）
  if (lines.length && lines.every(l => l.time !== null)) lines.sort((a, b) => a.time! - b.time!);
  else if (lines.some(l => l.time !== null)) {
    // 有些行有時間、有些沒有：沒時間的行用前後兩行的時間平均補上，順序不動；有時間的行再排好
    // （跟存檔後用 LRC 讀回來的結果一樣，避免同一首歌存檔前後表現不同；匯出時也不會掉行）
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time !== null) continue;
      let j = i;
      while (j < lines.length && lines[j].time === null) j++;
      const tp = i > 0 ? lines[i - 1].time : null, tn = j < lines.length ? lines[j].time : null, n = j - i;
      // 連續好幾行沒時間：平均分開（都放同一個時間的話，只有最後一行會亮）
      for (let k = 0; k < n; k++) {
        lines[i + k].time = r3(tp === null ? Math.max(0, tn! - 0.01 * (n - k)) : tn === null ? tp + 0.01 * (k + 1) : tp + (tn - tp) * (k + 1) / (n + 1));
      }
      i = j - 1;
    }
    lines.sort((a, b) => a.time! - b.time!);
  }
  return { lines, meta, plain, instrumental: !!meta.instrumental, wordLines, version: doc.version != null ? String(doc.version) : '' };
}

// Kikiuta 的歌詞行 → Lyricsfile 文字
// opts: { title, artist, album, durationSec, offsetSec（正數＝歌詞延後，跟 Kikiuta 的微調一樣，會直接算進時間）, language }
function stringify(lines: readonly Line[] | null | undefined, opts: StringifyOptions = {}) {
  const total = Number(opts.durationSec) || 0;
  const shift = Number(opts.offsetSec) || 0;
  const toMs = (sec: number) => Math.max(0, Math.round((sec + shift) * 1000));
  const timed = (lines || []).filter((l): l is Timed => !!l && l.time !== null && l.time !== undefined);
  const out = [];
  out.push('version: ' + yStr(VERSION));
  out.push('metadata:');
  out.push('  title: ' + yStr(opts.title || ''));
  out.push('  artist: ' + yStr(opts.artist || ''));
  if (opts.album) out.push('  album: ' + yStr(opts.album));
  if (total > 0) out.push('  duration_ms: ' + Math.round(total * 1000));
  if (opts.language) out.push('  language: ' + yStr(opts.language));
  out.push('  instrumental: false');
  if (timed.length) {
    out.push('lines:');
    timed.forEach((l, k) => {
      const start = toMs(l.time);
      let next = null;
      for (let j = k + 1; j < timed.length; j++) if (timed[j].time > l.time) { next = toMs(timed[j].time); break; }
      out.push('- text: ' + yStr(l.text || ''));
      out.push('  start_ms: ' + start);
      if (next !== null) out.push('  end_ms: ' + next);
      else if (total * 1000 > start) out.push('  end_ms: ' + Math.round(total * 1000));
      const words = l.words;
      if (Array.isArray(words) && words.length && words.map(w => w.text).join('') === l.text) {
        out.push('  words:');
        words.forEach((w, i) => {
          const nx = words[i + 1];
          const end = w.e !== null && w.e !== undefined ? toMs(l.time + w.e) : nx ? toMs(l.time + nx.t) : next;
          out.push('  - text: ' + yStr(w.text));
          out.push('    start_ms: ' + toMs(l.time + w.t));
          if (end !== null && end !== undefined) out.push('    end_ms: ' + end);
        });
      }
    });
  } else out.push('lines: []');
  const plain = (lines || []).map(l => l.text || '').join('\n').replace(/\n{3,}/g, '\n\n').trim();
  out.push('plain:' + (plain ? yBlock(plain, 2) : ' null'));
  return out.join('\n') + '\n';
}

export { parse, stringify, looksLike, yamlParse, VERSION };
