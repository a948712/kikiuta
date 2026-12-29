// 同步時怎麼合併（純函式）。
// 學習資料先拆成一筆一筆（一首歌、一個單字、一天的紀錄…），每一筆比三份：
//   這台現在的、雲端的、上次同步時的（base）。只有一邊改過就用那邊的，兩邊都改過才照種類合併。
import { bkAllowed, isObj, mergeVal, validate, OBJ_KEYS } from './backupmerge.ts';

type Obj = Record<string, any>;
/** 名字（key＋裡面的哪一筆）→ JSON 文字 */
export type Records = Map<string, string>;
/** 上次同步時的樣子：短的存全文，長的只存雜湊 */
export type Base = Record<string, string>;

const SEP = '\x1f';
/** 每台分開的：外觀、播放和練習的設定、只跟這台有關的紀錄；songLevel 可以重算，AI 問過的和費用各記各的。
 *  其他能備份的（BK_KEYS）都會同步，新增的 key 不用改這裡 */
const LOCAL = new Set(['theme', 'layout', 'look', 'big', 'subPos', 'subPosB', 'subXY', 'speed', 'sing', 'furi', 'romaji', 'roWhere', 'progOn',
  'jlpt', 'jlptOn', 'jlptSub', 'famOn', 'famSub', 'famAuto', 'trans', 'titleAi', 'dictZh', 'dictAi', 'aiAlignAuto', 'studySub', 'plAuto', 'plShuffle', 'loopOne', 'autoPause',
  'dLevel', 'dInput', 'dMode', 'dAuto', 'vMode', 'vMax', 'vSpeak', 'recWith', 'remindOn', 'remindAt', 'lastAnki', 'lastBackup', 'songLevel', 'aiDict', 'aiGram', 'aiExplain', 'aiSpend']);
/** zhlrc 是歌詞附的翻譯，可以再找，手機空間有限所以不帶 */
export const synced = (k: string) => bkAllowed(k) && !LOCAL.has(k) && !k.startsWith('zhlrc:');
/** 裡面再拆幾層 */
const depth = (k: string) => (k === 'stats' || k === 'playlists' ? 2 : OBJ_KEYS.has(k) || k.startsWith('furiFix:') ? 1 : 0);
const bad = (s: string) => s === '__proto__' || s.includes(SEP);

export function split(key: string, raw: string, out: Records) {
  let v: any;
  try { v = JSON.parse(raw); } catch { return; }
  const n = depth(key);
  if (!n) { out.set(key, raw); return; }
  if (!isObj(v)) return;
  for (const [a, x] of Object.entries(v)) {
    if (bad(a)) continue;
    if (n === 1) { out.set(key + SEP + a, JSON.stringify(x)); continue; }
    if (isObj(x)) for (const [b, y] of Object.entries(x)) if (!bad(b)) out.set(key + SEP + a + SEP + b, JSON.stringify(y));   // playlists.cur（現在開著的）不是物件，不帶
  }
}
export const keyOf = (name: string) => name.split(SEP, 1)[0];

/** 把改過的幾筆放回去。raws：key → 現在存的文字；回傳要寫的 key（null＝刪掉） */
export function join(raw: (key: string) => string | null, changes: Map<string, string | null>): Map<string, string | null> {
  const groups = new Map<string, [string[], string | null][]>(), out = new Map<string, string | null>();
  for (const [name, v] of changes) { const p = name.split(SEP); (groups.get(p[0]) || groups.set(p[0], []).get(p[0])!).push([p.slice(1), v]); }
  for (const [key, list] of groups) {
    if (!depth(key)) { out.set(key, list[0][1]); continue; }
    let o: Obj = {};
    try { const v = JSON.parse(raw(key) || '{}'); if (isObj(v)) o = v; } catch { /* 壞掉的當成空的 */ }
    for (const [path, v] of list) {
      const at = path.length === 1 ? o : (isObj(o[path[0]]) ? o[path[0]] : (o[path[0]] = {})), k = path.at(-1)!;
      if (v === null) delete at[k]; else at[k] = JSON.parse(v);
    }
    out.set(key, JSON.stringify(o));
  }
  return out;
}

/** 雲端來的一筆能不能用：是會同步的資料、層數和格式都對 */
export function valid(name: string, value: string | null, now: number): boolean {
  const p = name.split(SEP), key = p[0];
  if (!synced(key) || p.length !== depth(key) + 1 || p.some((x) => x === '__proto__')) return false;
  if (value === null) return true;
  try {
    let v = JSON.parse(value);
    for (const x of p.slice(1).reverse()) v = { [x]: v };
    const r = validate(key, v, now);
    return r.value !== undefined && !r.bad;
  } catch { return false; }
}

// 53 位元的雜湊（cyrb53）：只用來看「跟上次一不一樣」
function hash(s: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** 合併時要看原本內容的（次數相加、歌單）存全文 */
const mark = (name: string, v: string) => (v.length <= 48 || depth(keyOf(name)) === 2 ? v : `#${v.length.toString(36)}.${hash(v)}`);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const NOT_COUNTS = new Set(['last', 'lines']);
/** 次數、秒數：兩台各自多的加在一起。b 是 null（剛配對，可能兩台本來就是同一份）就取大的，不要算兩次 */
function addUp(l: Obj, r: Obj, b: Obj | null): Obj {
  const out: Obj = num(r.last) > num(l.last) ? { ...l, ...r } : { ...r, ...l };
  for (const f of new Set([...Object.keys(l), ...Object.keys(r)])) {
    if (typeof (l[f] ?? r[f]) !== 'number') continue;
    out[f] = b && !NOT_COUNTS.has(f) ? Math.max(0, num(l[f]) + num(r[f]) - num(b[f])) : Math.max(num(l[f]), num(r[f]));
  }
  return out;
}
/** 歌單：兩邊加的都留、兩邊刪的都刪，順序照這台的 */
function mergeList(l: string[], r: string[], b: string[]): string[] {
  const L = new Set(l), R = new Set(r), B = new Set(b);
  return [...l.filter((x) => R.has(x) || !B.has(x)), ...r.filter((x) => !L.has(x) && !B.has(x))];
}
/** 兩邊都改過同一筆。null＝刪掉了：一邊刪、一邊改，留改過的。
 *  first：這台第一次同步。之後才出現的新紀錄（例如今天的），兩台都是從 0 開始記的，要相加 */
export function mergeOne(name: string, l: string | null, r: string | null, base: string | undefined, first: boolean): string | null {
  if (l === r) return l;
  if (l === null || r === null) return l ?? r;
  const p = name.split(SEP), key = p[0], L = JSON.parse(l), R = JSON.parse(r), B = base && base[0] !== '#' ? JSON.parse(base) : null;
  if (key === 'stats' && isObj(L) && isObj(R)) return JSON.stringify(addUp(L, R, isObj(B) ? B : first ? null : {}));
  if (key === 'playlists' && Array.isArray(L) && Array.isArray(R)) return JSON.stringify(mergeList(L, R, Array.isArray(B) ? B : []));
  if (key === 'dictBest') return num(R) > num(L) ? r : l;
  if (key === 'vocab' || key === 'library') return mergeVal(key, { x: L }, { x: R }).x === R ? r : l;
  if (key.startsWith('dict:')) return JSON.stringify(mergeVal(key, L, R));
  return l;
}

export interface Plan {
  /** 要寫進這台的（null＝刪掉） */
  apply: Map<string, string | null>;
  /** 要送上雲端的 */
  push: Map<string, string | null>;
  base: Base;
}
/** remote：這次從雲端拿到的（有變的才有）。沒動到的不會出現在 apply、push 裡 */
export function plan(local: Records, base: Base, remote: Map<string, string | null>, first: boolean): Plan {
  const apply = new Map<string, string | null>(), push = new Map<string, string | null>(), next: Base = { ...base };
  for (const [name, r] of remote) {
    const l = local.get(name) ?? null, b = base[name];
    const lSame = l === null ? b === undefined : mark(name, l) === b, rSame = r === null ? b === undefined : mark(name, r) === b;
    const v = lSame ? r : rSame ? l : mergeOne(name, l, r, b, first);
    if (v !== l) apply.set(name, v);
    if (v !== r) push.set(name, v);
    if (r === null) delete next[name]; else next[name] = mark(name, r);
  }
  for (const [name, l] of local) if (!remote.has(name) && mark(name, l) !== base[name]) push.set(name, l);
  for (const name of Object.keys(base)) if (!remote.has(name) && !local.has(name)) push.set(name, null);
  return { apply, push, base: next };
}
/** 正要送出的幾筆，之後記進 base 的樣子（null＝刪掉） */
export type Marks = Record<string, string | null>;
export const marks = (rows: [string, string | null][]): Marks => Object.fromEntries(rows.map(([n, v]) => [n, v === null ? null : mark(n, v)]));
/** 送出成功：記進 base */
export function settle(base: Base, sent: Marks) {
  for (const [name, m] of Object.entries(sent)) if (m === null) delete base[name]; else base[name] = m;
}
/** 歌和單字突然少了一大半：比較像資料弄丟，不像自己刪的 */
export function looksLost(local: Records, base: Base): boolean {
  const had = Object.keys(base).filter((n) => /^(library|vocab)\x1f/.test(n)), gone = had.filter((n) => !local.has(n)).length;
  return gone >= 20 && gone * 2 > had.length;
}
