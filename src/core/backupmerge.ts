// 備份檔還原：哪些資料可以還原、檢查格式、和目前資料合併（純函式，方便測試）

/** value＝undefined：整筆不能用；bad：裡面丟掉幾項 */
export interface Checked { value: any; bad: number }
type Obj = Record<string, any>;   // 備份檔的內容不可信：每一欄用之前都要先檢查

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const DAY = 864e5;

// 只還原這個程式自己的資料（其他 key 一律略過，避免備份檔被改過塞進奇怪的東西）
const BK_KEYS = new Set([
  'library', 'vocab', 'stats', 'playlists', 'progress', 'aiSpend', 'aiDict', 'aiGram', 'aiExplain', 'lastAnki', 'lastBackup',
  'speed', 'sing', 'furi', 'look', 'big', 'subPos', 'subXY', 'trans', 'dictZh', 'dictAi', 'jlptOn', 'jlptSub', 'jlpt',
  'studySub', 'plAuto', 'plShuffle', 'theme', 'layout', 'subPosB', 'plMeta', 'titleAi',
  'dLevel', 'dInput', 'dMode', 'dAuto', 'dictBest', 'wordStatus', 'songLevel', 'famOn', 'famSub', 'famAuto', 'romaji', 'roWhere', 'autoPause', 'loopOne', 'progOn',
  'aiAlignAuto', 'goal', 'remindOn', 'remindAt', 'vMode', 'vMax', 'vSpeak', 'recWith',
]);
const BK_PREFIX = ['zh:', 'zhsrc:', 'zhlrc:', 'zhai:', 'furiFix:', 'dict:'];
const bkAllowed = (k: unknown): k is string => typeof k === 'string' && (BK_KEYS.has(k) || BK_PREFIX.some(p => k.startsWith(p) && k.length > p.length && k.length < 80));
// 這些一定是物件（{ key: 值 }）；格式不對的整筆不還原
const OBJ_KEYS = new Set(['library', 'vocab', 'stats', 'playlists', 'progress', 'aiSpend', 'aiDict', 'aiGram', 'aiExplain',
  'dictBest', 'wordStatus', 'songLevel', 'plMeta']);

// 時間戳只收數字，而且不能在未來（被改過的備份塞一個超大的 upd 會讓那筆永遠贏）
const okTime = (v: unknown, now: number) => isNum(v) && v >= 0 && v <= now + DAY;
const CARD_NUM = ['due', 'ivl', 'ease', 'reps', 'lapses'];
function cleanCard(c: unknown, now: number) {
  if (!isObj(c) || typeof c.w !== 'string' || !c.w) return null;
  const out = { ...c };
  for (const f of CARD_NUM) if (f in out && !isNum(out[f])) delete out[f];
  for (const f of ['upd', 'added']) if (f in out && !okTime(out[f], now)) delete out[f];
  if (!isNum(out.due)) out.due = 0;   // 不知道什麼時候該複習：當成現在就該複習
  return out;
}
function cleanSong(s: unknown, now: number) {
  if (!isObj(s) || typeof s.lrc !== 'string') return null;
  const out = { ...s };
  if ('upd' in out && !okTime(out.upd, now)) delete out.upd;
  if ('offset' in out && !isNum(out.offset)) out.offset = 0;
  return out;
}
const numObj = (o: unknown) => { const out: Record<string, number> = {}; if (isObj(o)) for (const [k, v] of Object.entries(o)) if (isNum(v)) out[k] = v; return out; };

// 回傳 { value, bad }：value 為 undefined 代表整筆不能用；bad 是裡面丟掉的項目數
function validate(key: string, v: any, at?: number): Checked {
  const now = at == null ? Date.now() : at;
  let bad = 0;
  if (OBJ_KEYS.has(key) && !isObj(v)) return { value: undefined, bad: 1 };
  if (key === 'vocab' || key === 'library') {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      const c = key === 'vocab' ? cleanCard(x, now) : cleanSong(x, now);
      if (c) out[k] = c; else bad++;
    }
    return { value: out, bad };
  }
  if (key === 'stats') {
    const days: Obj = {}, songs: Obj = {};
    for (const [d, x] of Object.entries(isObj(v.days) ? v.days : {})) { if (isObj(x)) days[d] = numObj(x); else bad++; }
    for (const [id, x] of Object.entries(isObj(v.songs) ? v.songs : {})) { if (isObj(x)) songs[id] = x; else bad++; }
    return { value: { ...v, days, songs }, bad };
  }
  if (key === 'playlists') {
    const lists: Obj = {};
    for (const [n, a] of Object.entries(isObj(v.lists) ? v.lists : {})) {
      if (Array.isArray(a)) lists[n] = a.filter(x => typeof x === 'string'); else bad++;
    }
    return { value: { ...v, lists }, bad };
  }
  if (key.startsWith('dict:')) {
    if (!isObj(v)) return { value: undefined, bad: 1 };
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) { if (typeof x === 'string') out[k] = x; else bad++; }
    return { value: out, bad };
  }
  if (v === undefined) return { value: undefined, bad: 1 };
  return { value: v, bad };
}

const DICT_RANK: Record<string, number> = { shown: 1, retry: 2, ok: 3 };
// 同一筆資料兩邊都有時：有更新時間的取比較新的；一樣新（或兩邊都沒有更新時間）保留目前的。
// 沒有 upd（舊版存的）就用 added，再沒有當成 0
const stampOf = (x: any) => (x && (isNum(x.upd) ? x.upd : isNum(x.added) ? x.added : 0)) || 0;
const newer = (cur: any, bak: any) => (stampOf(bak) > stampOf(cur) ? bak : cur);
const union = (a: unknown, b: unknown) => [...new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])])];

function mergeVal(key: string, cur: any, bak: any): any {
  if (!isObj(cur) || !isObj(bak)) return cur == null ? bak : cur;
  if (key === 'stats') {   // 每日紀錄取比較大的數字；每首歌取聽比較久的那份
    const days = { ...(isObj(cur.days) ? cur.days : {}) };
    for (const [d, v] of Object.entries((isObj(bak.days) ? bak.days : {}) as Obj)) {
      if (!isObj(v)) continue;
      const m = { ...(isObj(days[d]) ? days[d] : {}) };
      for (const [f, n] of Object.entries(v)) m[f] = Math.max(m[f] || 0, n || 0);
      days[d] = m;
    }
    const songs = { ...(isObj(cur.songs) ? cur.songs : {}) };
    for (const [id, s] of Object.entries((isObj(bak.songs) ? bak.songs : {}) as Obj)) {
      if (!isObj(s)) continue;
      if (!isObj(songs[id]) || (s.listen || 0) > (songs[id].listen || 0)) songs[id] = { ...s, lines: s.lines || songs[id]?.lines };
    }
    return { ...bak, ...cur, days, songs };
  }
  if (key === 'vocab' || key === 'library') {   // 一個單字／一首歌為單位，比更新時間（SM-2 進度、修好的時間軸）
    const out = { ...cur };
    for (const [k, v] of Object.entries(bak)) out[k] = k in cur ? newer(cur[k], v) : v;
    return out;
  }
  if (key.startsWith('dict:')) {   // 聽寫成績：同一行取比較好的結果
    const out = { ...bak };
    for (const [k, v] of Object.entries(cur as Obj)) if (!out[k] || (DICT_RANK[v] || 0) >= (DICT_RANK[out[k]] || 0)) out[k] = v;
    return out;
  }
  if (key === 'playlists') {   // 同名的歌單：兩邊的歌合在一起（目前的順序在前）
    const cl = isObj(cur.lists) ? cur.lists : {}, bl = isObj(bak.lists) ? bak.lists : {};
    const lists = { ...bl, ...cl };
    for (const n of Object.keys(bl)) if (n in cl) lists[n] = union(cl[n], bl[n]);
    return { ...bak, ...cur, lists };
  }
  return { ...bak, ...cur };   // 其他（含 plMeta）：補上備份裡有、目前沒有的，衝突時保留目前的
}

// 一整筆：檢查格式再合併。回傳 { value, bad }，value 為 undefined 代表不還原
// def：這個設定的預設值。舊版一開程式就把預設值存起來，所以跟預設值一樣的當成沒選過，用備份的
function restoreValue(key: string, cur: any, bak: any, now: number, def?: unknown): Checked {
  const r = validate(key, bak, now);
  if (r.value === undefined) return r;
  if (isObj(def) && isObj(cur)) cur = Object.fromEntries(Object.entries(cur).filter(([k, v]) => v !== def[k]));
  else if (def !== undefined && cur === def) cur = null;
  return { value: cur == null ? r.value : mergeVal(key, cur, r.value), bad: r.bad };
}

export { isObj, bkAllowed, validate, mergeVal, restoreValue, BK_KEYS, BK_PREFIX, OBJ_KEYS };
