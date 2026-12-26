// LRCLIB（https://lrclib.net）歌詞搜尋：標題整理、拆分、多組關鍵字搜尋、排序。
// 實際連線走 main.js 的本機轉送 /lrclib/<search|get>?...，避開跨網域限制。
// 把 YouTube 影片標題拆成 { track, artist }（最可能的一組）
import type { LyricRecord } from './types.ts';

export type Roma = (text: string) => Promise<string> | string;
/** 測試用：換掉連線的方式 */
export type FetchFn = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;
interface NamePair { track: string; artist: string }
/** AI 從標題認出來的 */
export interface AiName { track: string; artist?: string; tie?: string; singer?: string; trackAlt?: string[]; artistAlt?: string[] }
export interface Want {
  track?: string | null; artist?: string | null; title?: string | null; author?: string | null; duration?: number;
  hints?: { track: string; artist?: string; ai?: boolean }[]; people?: string[]; tie?: string; jaName?: boolean;
  /** 歌手可靠（使用者填的）／只是程式猜的 */
  artistKnown?: string; artistGuess?: boolean | string;
  /** 自己填歌名時正在播的影片：用來分同名的歌 */
  video?: { title?: string; author?: string } | null;
  roma?: Roma; ytm?: (track: string, artist: string) => Promise<LyricRecord | null> | LyricRecord | null;
  byAi?: boolean; byArtist?: boolean;
}
/** 找到的歌詞，和最後是用什麼找到的：want＝用的歌名歌手，tried＝問了幾次，names＝拆出幾個歌名，roma＝用的拼音，error＝LRCLIB 連不上的原因 */
export type Found = LyricRecord[] & { want?: Want; tried?: number; names?: number; roma?: string; error?: Error | null };
/** 比分用的一筆：底線開頭的只在這個檔案裡用，回傳前拿掉 */
interface Row extends LyricRecord { _has?: boolean; _same?: boolean; _hit?: boolean; _near?: boolean; _g?: Song; _self?: boolean; _ctx?: boolean; romaArtist?: boolean; diff?: number | null; score?: number }
/** 同一首歌的所有版本 */
interface Song { rows: Row[]; hit?: boolean; ctx?: boolean; same?: boolean; ja?: boolean; ytm?: boolean; near?: boolean; size?: number }
/** 一個可能的歌名，和目前替它找到的 */
interface Name {
  track: string; artists: string[]; rows: Map<LyricRecord['id'], Row>; w: number; ai?: boolean; artist?: string;
  top: number; good: number; all: number; exact?: boolean; synced?: boolean; near?: boolean;
  inside?: Name[]; asked?: boolean; many?: boolean; q?: boolean; byArtist?: boolean; roma?: string; rp?: RomaPlan | null;
}
interface RomaPlan { jp: boolean; key: string; akey: string; forms: string[]; artists: string[]; text: string }
interface Job { p: Record<string, string | undefined>; n: Name; only?: boolean; roma?: boolean; a?: string; rows?: Row[] }
interface Plan extends Job { pri: number }

function parseTitle(title: string | null | undefined, author: string | null | undefined) {
  const artist = cleanAuthor(author);
  // 先拿掉【】[]() 裡的雜訊（MV、動畫名等）
  const t = String(title || '').replace(BRACKETS, ' ');
  // 某一段剛好是「歌手「歌名」」（「」在那段的最後）：最可靠，直接用。
  // 例：TVアニメ『ヤニねこ』ノンクレジットオープニング映像｜忘れらんねえよ「なんもねえ」
  // （『』常是動畫名，不算；「」後面還有字的，例如 Aimer「鬼滅の刃」遊郭編OP，「」裡多半是作品名，也不算）
  for (const seg of t.split(SEP)) {
    const q = seg.replace(NOISE, ' ').trim().match(/^(.+?)\s*[「“"]([^」”"]+)[」”"]$/);
    if (q && strip(q[1]) && strip(q[2]) && !/[『』]/.test(q[1])) return { track: strip(q[2]), artist: strip(q[1]) };
  }
  // 歌手 - 歌名 | 其他…：有分隔符號時，第一段當歌手、第二段當歌名
  const segs = t.split(SEP).map(strip).filter(Boolean);
  if (segs.length >= 2) {
    // 「歌名 / 歌手」也很常見：第二段跟頻道名對得上、第一段對不上，就反過來
    const na = norm(artist), isAuth = (s: unknown) => { const n = norm(s); return n === na || (n.length >= 2 && na.length >= 2 && (na.includes(n) || n.includes(na))); };
    if (na && isAuth(segs[1]) && !isAuth(segs[0])) return { track: segs[0], artist: segs[1] };
    return { track: segs[1], artist: segs[0] };
  }
  // 歌手「歌名」／歌手『歌名』（日本 MV 最常見）。「」優先（『』常是動畫名）；結尾有「by 歌手」就用它當歌手
  const q = t.match(/^(.*?)[「“"]([^」”"]+)[」”"]/) || t.match(/^(.*?)『([^』]+)』/);
  const by = t.match(/(?:^|[\s」』”"])by\s+([^「」『』]+?)\s*$/i);
  if (q && strip(q[2])) return { track: strip(q[2]), artist: (by && strip(by[1])) || strip(q[1]) || artist };
  return { track: strip(t), artist };
}

const BRACKETS = /[【\[［(（][^】\]］)）]*[】\]］)）]/g;
// 全形「：」前後不一定有空白（Vaundy：踊り子）；半形「:」要有空白才算（避免 Re:ゼロ、12:00）
const SEP = /\s+[-–—~〜×]\s+|\s+x\s+|[／/|｜]|\s+:\s+|\s*：\s*/;

function cleanAuthor(a: string | null | undefined) {
  return String(a || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*(official\s*(youtube\s*)?channel|official|公式チャンネル|公式|オフィシャル|チャンネル|VEVO)\s*$/i, '')
    .trim();
}

// 標題裡常見、跟歌名歌手無關的字
// 英文的雜訊字後面直接接假名／漢字時不算（「Official髭男dism」是團名，不是 Official）
const NOISE = new RegExp([
  'official\\s*(music\\s*)?video', 'music\\s*video', 'music\\s*clip', 'lyrics?\\s*video', 'official\\s*audio', 'official',
  'full\\s*ver(sion)?\\.?', 'short\\s*ver(sion)?\\.?', 'TV\\s*size', 'M\\/V', 'lyrics?', 'audio',
  'covered\\s*by\\s*[^/|｜／\\-]*', 'cover(ed)?', 'remaster(ed)?', 'THE\\s*FIRST\\s*TAKE',
].map(s => `\\b${s}\\b(?![\\u3040-\\u30ff\\u3400-\\u9fff])`).join('|') + '|' + [
  '歌ってみた', '弾いてみた', '踊ってみた', '歌詞付き?', '中日字幕', '中文字幕', '中日歌詞', '動態歌詞', '中字',
  '日文歌詞', '羅馬拼音', '中文翻譯', '翻譯', '翻译', '字幕', '高音質', '高画質', 'ミュージックビデオ',
  'TV\\s*アニメ', 'アニメ', 'オープニング(テーマ)?', 'エンディング(テーマ)?', '主題歌', '挿入歌', 'テーマソング',
].join('|'), 'gi');

// 縮寫只比對全大寫（不分大小寫的話「Ed Sheeran」的 Ed、「Op」也會被刪掉）
const NOISE_UPPER = /\b(OP|ED|MV|PV|HD|HQ|4K)\d*\b/g;

// 拿掉【】［］() 裡的 MV、Official 等雜訊
function strip(s: unknown) {
  return String(s || '').normalize('NFC')   // Mac 上傳的標題，濁音常是「か＋゛」兩個字，不合起來會搜不到
    .replace(BRACKETS, ' ')
    .replace(NOISE, ' ')
    .replace(NOISE_UPPER, ' ')
    .replace(/\s*(feat\.|ft\.|feat\s).*$/i, '')
    .replace(/[\s　]+/g, ' ')
    .replace(/^[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+|[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+$/g, '')
    .trim();
}

const norm = (s: unknown) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s　・\-–—'"’!！?？、。,.()（）「」『』【】\[\]]/g, '');

// 長標題拆成多組 { track, artist } 候選，最可能的排前面
function candidates(title: string | null | undefined, author: string | null | undefined) {
  const out: NamePair[] = [], seen = new Set();
  const auth = cleanAuthor(author);
  const add = (track: string | null | undefined, artist: string | null | undefined) => {
    track = strip(track); artist = strip(artist || '');
    const nt = norm(track);
    if (!nt || (nt.length < 2 && !/[㐀-鿿]/.test(nt))) return;
    if (norm(artist) === nt) artist = '';
    const key = nt + '|' + norm(artist);
    if (seen.has(key)) return;
    seen.add(key); out.push({ track, artist });
  };
  const raw = String(title || '');
  const base = parseTitle(raw, author);
  add(base.track, base.artist);
  if (base.artist && auth && norm(base.artist) !== norm(auth)) add(base.track, auth);

  // 「」『』"" 裡的字（可能是歌名，也可能是動畫名）
  for (const m of raw.replace(BRACKETS, ' ').matchAll(/[「『“"]([^」』”"]+)[」』”"]/g)) add(m[1], base.artist || auth);

  // 去掉括號後依分隔符號切段：歌手 - 歌名 / 歌名 | 動畫名 …
  const segs = raw
    .replace(BRACKETS, ' | ')
    .replace(/[「『“"」』”"]/g, ' | ')
    .split(SEP)
    .map(strip).filter(s => norm(s));
  const uniq = [...new Set(segs)];
  if (uniq.length >= 2) {
    for (let i = 0; i < uniq.length; i++)
      for (let j = i + 1; j < uniq.length; j++) { add(uniq[j], uniq[i]); add(uniq[i], uniq[j]); }
  }
  for (const s of uniq) add(s, auth);
  // 只用空格或 OP／ED 等字隔開的（「動畫名 OP 歌名」「歌手 歌名」）：再照這些地方拆。
  // 英文字之間的空格不拆（Racing into the Night 是一個歌名）；拆出太多塊的比較像一句話，不用
  for (const s of raw.replace(BRACKETS, ' | ').replace(/[「『“"」』”"]/g, ' | ').split(SEP)) {
    const parts = [];
    for (const chunk of s.replace(NOISE, ' | ').replace(NOISE_UPPER, ' | ').split('|')) {
      let en: string[] = [];
      const flush = () => { if (en.length) parts.push(en.join(' ')); en = []; };
      for (const w of chunk.split(/[\s　]+/).filter(Boolean)) { if (JP.test(w)) { flush(); parts.push(w); } else en.push(w); }
      flush();
    }
    const ps = [...new Set(parts.map(strip).filter(x => norm(x)))];
    if (ps.length < 2 || ps.length > 5) continue;
    for (const a of ps) for (const b of ps) if (a !== b) add(a, b);
  }
  return out.slice(0, 16);
}

// ---- 羅馬拼音 ----
// 歌詞庫裡有些日文歌是用羅馬拼音登記的（Yoru ni Kakeru），有些影片標題也只寫拼音。拼法很多種
// （toukyou／tōkyō／tokyo、si／shi、wo／o），先化成同一種再比，空格、大小寫、長音都不管
const romaKey = (s: unknown) => String(s || '').replace(BRACKETS, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .replace(/sy([auo])/g, 'sh$1').replace(/ty([auo])/g, 'ch$1').replace(/[zj]y([auo])/g, 'j$1')
  .replace(/si/g, 'shi').replace(/ti/g, 'chi').replace(/tu/g, 'tsu').replace(/(?<![cs])hu/g, 'fu').replace(/zi|di/g, 'ji').replace(/dzu|du/g, 'zu')
  .replace(/m(?=[bpm])/g, 'n').replace(/tch/g, 'cch').replace(/wo/g, 'o')
  .replace(/ou|oo|oh(?![aiueo])/g, 'o').replace(/uu/g, 'u');
const JP = /[\u3040-\u30ff\u3400-\u9fff々]/;
// 拼音搜尋要送的字。斷詞的空格不一定跟歌詞庫一樣（てねてね 會拆成 te nete ne，歌詞庫寫 tenetene），
// 所以有空格、連在一起的都送；再加上長音縮短（toukyou → tokyo）和訓令式拼法（utsubo → utubo）
const kunrei = (s: string) => s.replace(/sh(?=[auo])/g, 'sy').replace(/tch|cch/g, 'tty').replace(/ch(?=[auo])/g, 'ty').replace(/j(?=[auo])/g, 'zy')
  .replace(/ttyi/g, 'tti').replace(/shi/g, 'si').replace(/chi/g, 'ti').replace(/tsu/g, 'tu').replace(/fu/g, 'hu').replace(/ji/g, 'zi');
const romaForms = (r: string) => {
  const a = r.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim(), j = a.replace(/[ ']/g, '');
  const short = (s: string) => s.replace(/ou|oo/g, 'o').replace(/uu/g, 'u');
  return [...new Set([a, j, short(a), short(j), kunrei(a), kunrei(j)])].filter(Boolean);
};

// 標題拆出來的字是不是 AI 認出的動畫／作品名（寫法可能差一點：標題是全名、AI 只寫簡稱，或反過來）
function isTie(s: unknown, tie: string | null | undefined) {
  const n = norm(s), m = norm(tie);
  if (!n || !m) return false;
  return n === m || (m.length >= 4 && n.includes(m)) || (n.length >= 4 && n.length >= m.length * 0.6 && m.includes(n));
}

// AI 從標題認出的結果 → 搜尋計畫。title、author：影片標題、頻道；roma(text) → Promise<拼音>（可省略）
//   track／artist：優先用的歌名、歌手。AI 給拼音、標題裡有讀音相同的日文歌名時，換成日文
//   hints：AI 的歌名、歌手，跟規則拆的一起比分；people：AI 認出的歌手（find 不拿來當歌名）
//   jaName：確定有日文歌名（find 選歌名時不算非日文歌詞）；tie：動畫名（find 不拿它當歌名、歌手）
async function aiPlan(t: AiName, title: string | null | undefined, author: string | null | undefined, roma?: Roma) {
  const artist = t.artist || '', tie = t.tie || '', trackAlt = t.trackAlt || [], artistAlt = t.artistAlt || [];
  const rule = candidates(title, author);
  let track = t.track;
  const key = JP.test(track) ? '' : romaKey(track);
  if (key.length >= 2 && typeof roma === 'function') {
    for (const name of new Set([...rule.map(c => c.track), ...trackAlt].filter(s => JP.test(s)))) {
      const r = await Promise.resolve(roma(name)).catch(() => '');
      if (r && !JP.test(r) && romaKey(r) === key) { track = name; break; }
    }
  }
  const hints = [{ track, artist, ai: true }];
  const add = (tr: string, ar: string, ai: boolean) => { if (tr && !hints.some(h => norm(h.track) === norm(tr) && norm(h.artist) === norm(ar))) hints.push({ track: tr, artist: ar, ai }); };
  if (artistAlt[0]) add(track, artistAlt[0], true);
  // 其他寫法也比比看；只是同一個歌名的拼音就不用（find 本來就會用拼音再找一輪）
  if (trackAlt[0]) {
    const r = JP.test(track) && !JP.test(trackAlt[0]) && typeof roma === 'function' ? await Promise.resolve().then(() => roma(track)).catch(() => '') : '';
    if (!r || romaKey(r) !== romaKey(trackAlt[0])) add(trackAlt[0], artist, true);
  }
  return { track, artist, tie, hints, people: [artist, ...artistAlt, t.singer].filter(Boolean), jaName: JP.test(track) };
}

async function call(kind: 'search' | 'get', params: Record<string, string | undefined>, fetchFn?: FetchFn) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const fn = fetchFn || ((u) => fetch(u, { headers: { 'X-App': 'lyrics-player' } }));
  const res = await fn(`/lrclib/${kind}?${qs}`);
  if (res.status === 404) return kind === 'get' ? null : [];
  if (!res.ok) throw new Error(`LRCLIB 回應 ${res.status}`);
  return res.json();
}

// 是不是長標題（需要拆分多組去找）
function isLong(raw: unknown) {
  const s = String(raw || '');
  return s.length > 22 || /[【】\[\]［］()（）「」『』／/|｜]|\s[-–—~〜]\s/.test(s);
}

// ---- 從標題找出可能的歌名 ----
// 影片標題才會出現、跟歌名無關的字（使用者自己填的短歌名不用這份，免得真的叫這個名字的歌被清掉）
const NOISE_TITLE = new RegExp([
  'ノン\\s*クレジット', 'ノンテロップ', '(オリジナル|公式|高画質)?\\s*(映像|ムービー)', '第\\s*[\\d０-９一二三四五六七八九十]+\\s*[期季]', '(オープニング|エンディング)', '主題曲|片[頭尾]曲|插曲|劇中歌|イメージソング|テーマ曲?',
  '(フル\\s*)?歌詞\\s*(字幕)?\\s*(付き?|つき|入り|あり|有り)?', '(中|日|英|羅|羅馬|中文|日文|英文|中日|中日羅|繁中|簡中|雙語)+\\s*(歌詞|字幕|翻[譯译]|拼音|羅馬拼音)+(付き?)?', 'フル(コーラス)?(?![ぁ-ゖァ-ヺー])', '原曲キー', '弾き語り', '翻唱', 'カバー', '完整版', '動態', '日本語字幕',
  'CM\\s*ソング', 'アニソン', 'オリジナル曲', 'スペシャル', 'ショート',
].join('|') + '|' + [
  'non-?\\s*credit(ed)?', '(opening|ending)(\\s*(theme|song))?(\\s*\\d+)?', '(OP|ED)\\s*\\d+', 'theme\\s*song', 'romaji|romanji|romanized', 'english|japanese|kanji', '(eng|english|chinese|vietsub)\\s*(subs?|translation|lyrics)?', 'with\\s*translation', 'AMV|3DMV|PV|MV|OST|BGM', 'full(\\s*(ver(sion)?|size)\\.?)?', 'tv\\s*(size|ver(sion)?)\\.?', '(movie|original|acoustic|special|live|youtube\\s*edit)\\s*ver(sion)?\\.?', 'ver(sion)?\\.?\\s*\\d{4}|ver(sion)?\\.', 'season\\s*\\d+', '\\d+(st|nd|rd|th)\\s*(season|single)', 'video|movie|anime|original',
].map(s => `(?<![A-Za-z])(${s})(?![A-Za-z])`).join('|'), 'gi');
// 「Kan/Rom/Eng/Vie」：歌詞有哪些語言。裡面有分隔符號，要在切段之前拿掉
const LANGS = /(?<![A-Za-z])(Kan|Rom|Eng|Vie|Jpn|Chn)([\s_/|・,、+-]+(Kan|Rom|Eng|Vie|Jpn|Chn|漢字))+(?![A-Za-z])/gi;
// 引號前後有這些字：引號裡多半是動畫、電影的名字，不是歌名
const WORK_BEFORE = /(アニメ|映画|ドラマ|ゲーム|劇場版|OVA|電影|動[畫漫画]|anime|movie)\s*$/i;
const WORK_AFTER = /^\s*(第\s*[\d０-９一二三四五六七八九十]+\s*[期季話クシ]|(OP|ED)(?![A-Za-z])|オープニング|エンディング|ノンクレジット|主題[歌曲]|挿入歌|片[頭尾]曲|テーマ|劇中歌|より(?![ぁ-ゖ])|[前後]期|\d+(st|nd|rd|th)\s*season|season)/i;
const QUOTE = /「((?:[^「」『』]|『[^』]*』)*)」|『((?:[^『』「」]|「[^」]*」)*)』|“([^“”]*)”|"([^"]*)"/g;
const INNER = /[【\[［(（《〈]([^【\[［(（《〈】\]］)）》〉]*)[】\]］)）》〉]/g;
// 分隔符號：SEP 之外，只有一邊有空白的連字號、英文和日文之間的連字號也算
const SEP2 = /\s+[-–—―~〜×✕]\s+|\s+x\s+|[／/|｜│‖]|\s+:\s+|\s*：\s*|[-–—－][\s　]+|[\s　]+[-–—－]+(?=\S)|(?<=[A-Za-z0-9])-(?=[\u3040-\u30ff\u3400-\u9fff])|(?<=[\u3040-\u30ff\u3400-\u9fff])-(?=[A-Za-z])|[—―₋]/i;
// 拿掉括號和裡面的字。「(K)NoW_NAME」這種後面直接接英文字母的短括號是名字的一部分，留著
const isWord = (m: string, a: string, next: string | undefined) => /^[A-Za-z]{1,3}$/.test(a) && /[A-Za-z]/.test(next || '');
function dropInner(raw: unknown, to: string) { let p: string, s = String(raw); do { p = s; s = s.replace(INNER, (m: string, a: string, i) => (isWord(m, a, p[i + m.length]) ? m : to)); } while (s !== p); return s; }
const edge = (s: unknown, name?: boolean) => String(s || '').replace(/[\s　]+/g, ' ').replace(name ? /^[^\p{L}\p{N}(（]+/u : /^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}!！?？。.、…☆★♡♥)）」』]+$/u, '').trim();
// 英文字母的歌手名要整個字對上（Ado 不算出現在 shadow 裡）；日文直接看有沒有包含
function shownIn(name: unknown, text: unknown) {
  const a = norm(name), t = String(text || '').normalize('NFKC').toLowerCase();
  if (a.length < 2 || !t) return false;
  if (/[^\x00-\x7f]/.test(a)) return norm(t).includes(a);
  const words = String(name).normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g) || [];
  return !!words.length && new RegExp('(?<![a-z0-9])' + words.join('[^a-z0-9\\u3040-\\u9fff]*') + '(?![a-z0-9])').test(t);
}

// 標題 → [{ track, w（越大越像歌名）, artists: [可能的歌手] }]，像的排前面
function titleNames(title: string | null | undefined, author: string | null | undefined) {
  const auth = cleanAuthor(author), out = new Map(), people = new Map();
  const raw = String(title || '').normalize('NFC').replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(LANGS, ' | ').replace(/[\s　]+/g, ' ').trim();
  const isAuth = (s: unknown) => { const n = norm(s), a = norm(auth); return !!(n && a) && (n === a || (n.length >= 2 && shownIn(s, auth)) || (a.length >= 2 && shownIn(auth, s))); };
  const person = (s: string, w: number) => { s = edge(dropInner(s, ' '), true); const n = norm(s); if (n && n.length < 40 && w > (people.get(n) || { w: 0 }).w) people.set(n, { name: s, w }); };
  const clean = (s: string) => s.replace(NOISE, ' | ').replace(NOISE_UPPER, ' | ').replace(NOISE_TITLE, ' | ');
  const persons = (s: string, w: number) => { const ps = String(s).split(/\s*[＆&、,，×]\s*/); if (ps.length > 1) for (const p of ps) if (norm(clean(p).replace(/\|/g, ''))) person(p, isAuth(p) ? 3 : w); person(s, isAuth(s) ? 3 : ps.length > 1 ? w - 0.1 : w); };
  const add = (s: string, w: number, min = 2) => {
    s = edge(s); const n = norm(s);
    if (!n || (n.length < min && !/[㐀-鿿]/.test(n)) || /^\d{1,2}$/.test(n)) return;
    if (isAuth(s)) { person(s, 3); w = Math.min(w, 1); }
    const x = out.get(n); if (!x || x.w < w) out.set(n, { track: s, w });
  };
  const feat = (s: string) => s.replace(/\s*(?<![A-Za-z])(feat|ft|featuring|with)(\.|\s).*$/i, '');
  // 「by 歌手」「歌：歌手」「covered by 歌手」：後面的是人名
  const byWho = (s: string) => s.replace(/(?:^|[\s」』”"])(?:cover(?:ed)?\s+)?by[\s:：]+([^「」『』|｜／/]+)$/i, (_m: string, a: string) => { person(feat(clean(a).split('|')[0]!), 2); return ' '; })
    .replace(/(?:歌|唄|vocal|vo|singer)\s*[：:]\s*([^「」『』|｜／/]+)/ig, (_m: string, a: string) => { person(feat(clean(a).split('|')[0]!), 2); return ' | '; });
  // 一段沒有引號、括號的字
  const plain = (s: string, w: number) => {
    // 「動畫名 OP 歌名」：OP 前面的是動畫名、後面的才是歌名
    const op = s.search(/(?<![A-Za-z])(OP|ED)\d*(?![A-Za-z])|オープニング|エンディング|主題[歌曲]|挿入歌|(?<![A-Za-z])(opening|ending)(?![A-Za-z])/i);
    let at = 0;
    for (const seg of clean(byWho(s)).split('|')) {
      const t = edge(feat(seg)); if (!t) continue;
      const work = op >= 0 && s.indexOf(t) >= 0 && s.indexOf(t) < op;
      const w1 = work ? 0.8 : w - Math.min(at++, 2) * 0.1;
      const ws = t.split(' ');
      const parts = []; let en: string[] = [];
      const flush = () => { if (en.length) parts.push(en.join(' ')); en = []; };
      for (const x of ws) { if (JP.test(x)) { flush(); parts.push(x); } else en.push(x); }
      flush();
      add(t, parts.length > 2 ? w1 - 1.5 : parts.length > 1 ? w1 - 0.6 : w1);
      if (parts.length > 1 && parts.length <= 6) for (const p of parts) add(p, w1 - (JP.test(p) ? 0.2 : 0.8) - (parts.length - 2) * 0.2);
      // 「Aimer-RE:I AM」：英文字之間只有一個連字號，可能是歌手-歌名
      const hy = !JP.test(t) && t.split('-'); if (hy && hy.length === 2) for (const p of hy) add(p, w1 - 1.5);
      if (!work) persons(t, 1);
    }
  };
  const outer = (s: string, w: number) => { for (const x of s.split(SEP2)) if (x) plain(x, w); };
  // 引號、括號一層一層拆
  const walk = (s: string, w: number, quoted: boolean) => {
    let rest = s;
    for (const m of s.matchAll(QUOTE)) {
      const c = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim(); if (!c) continue;
      const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
      const work = WORK_BEFORE.test(before) || (WORK_AFTER.test(after) && !/(OP|ED|テーマ|主題[歌曲]|挿入歌|オープニング|エンディング|曲)\s*[：:]?\s*$/i.test(before));
      const base = work ? 0.6 : m[2] !== undefined ? w + 1.6 : w + 2;
      if (SEP2.test(c) && !work) { walk(c, base - 0.6, true); add(c, base - 1.2); }
      else { const k = edge(c.replace(INNER, ' ')); add(k, base - (norm(clean(k).replace(/\|/g, '')) ? 0 : 3), 1); if (k !== edge(c)) { add(c, base - 1.5, 1); for (const i of c.matchAll(INNER)) add(i[1], base - 1.5); } }
      // 歌手「歌名」：引號前面那一段是歌手
      const pre = dropInner(before.split(SEP2).pop(), ' ').replace(/^.*[」』”】》]/, '');
      if (!work && pre) for (const x of clean(pre).split('|')) persons(feat(x), 3.5);
    }
    rest = rest.replace(QUOTE, ' | ');
    for (const m of rest.matchAll(INNER)) if (m[1].trim()) { if (isWord(m[0], m[1], rest[m.index + m[0].length])) continue; walk(m[1], quoted ? w - 0.4 : JP.test(m[1]) ? w - 0.9 : w - 1.2, false); }
    const o = dropInner(rest, ' | ');
    if (/[\p{L}\p{N}]/u.test(clean(o).replace(/\|/g, ''))) outer(o, w);
  };
  walk(raw, 3, false);
  if (auth) person(auth, 0.9);   // 標題裡沒寫的頻道名：多半是翻唱的人或轉載的，排最後
  const who = [...people.values()].sort((a, b) => b.w - a.w).map(p => p.name);
  return [...out.values()].sort((a, b) => b.w - a.w).map(x => ({ ...x, artists: who.filter(a => norm(a) !== norm(x.track) && !norm(a).includes(norm(x.track))) }));
}

// ---- 評分：AI 認的、規則從標題拆的歌名都用同一套比 ----
const MAX_REQ = 6;     // 一次搜尋最多幾個 LRCLIB 請求（分兩輪，同一輪同時送）
const FIRST = 4;       // 第一輪最多幾個歌名
const FULL = 20;       // LRCLIB 一次最多回 20 筆：到了就表示還有沒列出來的
// 歌名完全相同 4／部分相同 1、日文 3、有時間軸 2、長度差 4 秒內 3、歌手對得上 4（滿分 16）
// 歌名對不上、沒歌詞是 0；jaName（確定有日文歌名）時，英文翻唱、拼音歌詞也是 0
function nameScore(r: Row, jaName?: boolean) {
  if (!r._has || !r.nameOk || (jaName && !r.ja)) return 0;
  const same = r._same && !(r.roma && r.roma < 8 && !r.romaArtist), hit = !!(r._g && r._g.hit), ctx = !!(r._g && r._g.ctx), self = r._self;
  return (same && !self ? 4 + (hit ? 4 : ctx ? 3 : 0) + (r._near ? 3 : 0) : 1 + (hit ? 1 : 0) + (r._near ? 1 : 0)) + (r.ja ? 3 : 0) + (r.syncedLyrics ? 2 : 0);
}

// 找歌詞。want: { track, artist, duration, title, author, … }
//   hints／tie／people／jaName：aiPlan 的結果；artistKnown：可靠的歌手（使用者填的）；artistGuess：artist 只是程式猜的
//   video：{ title, author } 自己填歌名時正在播的影片，用來分同名的歌
//   roma(text) → Promise<拼音>；ytm(track, artist) → Promise<YouTube Music 的一筆或 null>（都可省略）
// LRCLIB 最多問 6 次、分兩輪：
// 1. 最像的幾個歌名同時搜，先只用歌名（猜的歌手常常是動畫名；可靠的歌手才直接一起搜）
// 2. 看第一輪的結果，把剩下的次數用在最需要的地方：筆數滿了或分不出是哪一首就加歌手，找不到就換拼音，還有沒搜過的歌名就搜；
//    YouTube Music 這時候一起問
// 3. 比整份結果：最好那筆的分數高的 → 日文歌詞多的 → 筆數多的 → 排在前面的
async function find(want: Want, fetchFn?: FetchFn) {
  const { artist, duration } = want, track = want.track || '';
  const long = isLong(track), title = want.title || (long ? track : '');
  const author = want.author !== undefined ? want.author : artist;
  const hints = (Array.isArray(want.hints) ? want.hints : []).filter(h => h && norm(h.track));
  // 歌手可不可靠：使用者填的、YouTube Music 認得的（沒有另外給標題）可以直接搜；規則猜的、AI 判斷的都先不用
  const known = want.artistKnown || (!want.title && !hints.length && !want.artistGuess ? artist : '') || '';
  // 歌名清單：AI 認的、使用者填的在前，再來是標題拆出來的。AI 說是動畫名的不當歌名
  const m = new Map<string, Name>(), people = [known, ...(want.people || [])].map(norm).filter(Boolean);
  const put = (t: string | null | undefined, artists: readonly (string | null | undefined)[], o?: Partial<Name>) => { const k = norm(t); if (!k) return; const n = m.get(k) || { track: String(t), artists: [], rows: new Map(), top: 0, good: 0, all: 0, w: 0, ...o }; m.set(k, n);
    for (const a of artists) if (a && norm(a) && norm(a) !== k && !isTie(a, want.tie) && !n.artists.some(x => norm(x) === norm(a))) n.artists.push(a); };
  for (const h of hints) put(String(h.track), [h.artist, ...(want.people || [])], { ai: true, w: 7 });
  // 自己填的歌名（有填歌手，或有正在播的影片可以對照）本身就有引號、括號時，整個也算一個歌名；整串標題貼進來的不算
  if (!want.title && (!long || ((artist || want.video) && String(track).length <= 40 && !/[【】|｜]/.test(track)))) put(track, [artist], { w: 6 });
  for (const c of titleNames(title || track, author)) {
    if (isTie(c.track, want.tie)) continue;
    const isWho = people.includes(norm(c.track));   // 說是歌手的往後排；AI 也可能把歌名、歌手認反，不能直接丟掉
    put(c.track, [...(hints.length ? [hints[0].artist] : []), ...c.artists, artist], { w: isWho ? c.w - 2.2 : c.w });
  }
  if (!m.size) put(track, [artist], { w: 6 });
  // 自己只填歌名：正在播的影片標題裡可能有歌手，同名的歌太多時拿來分
  if (want.video && !artist) { const n = m.get(norm(track)); if (n) put(track, titleNames(want.video.title, want.video.author).flatMap((x, i) => [...(norm(x.track) === norm(track) ? [] : [x.track]), ...(i ? [] : x.artists)])); }
  const names = [...m.values()].sort((a, b) => b.w - a.w).slice(0, 8);
  if (!names.length) return Object.assign([], { want, tried: 0 });

  let firstErr: unknown = null, ok = 0, tried = 0;
  // 一輪：同時送出去。jobs: [{ p 查詢, n 歌名, roma }]
  const search = async (jobs: Job[]) => {
    tried += jobs.length;
    const got = await Promise.allSettled(jobs.map(j => call('search', j.p, fetchFn)));
    got.forEach((s, i) => { if (s.status === 'fulfilled') { ok++; jobs[i].rows = (s.value || []).filter(Boolean); } else { firstErr = firstErr || s.reason; jobs[i].rows = []; } });
    return jobs;
  };
  const wantOf = (n: Name) => ({ ...want, track: n.track, artist: n.artist || '', title, author: author || '' });
  // 找到的除了給問的那個歌名，也給其他叫這個名字的（問「歌手 歌名」時，兩個都可能是歌名）
  const put1 = (n: Name, rows: Row[]) => { for (const x of names) for (const r of rows) if (!x.rows.has(r.id) && (x === n || sameName(r, wantOf(x)))) x.rows.set(r.id, r); };
  const look = (n: Name) => { const w = wantOf(n), { rows } = judge([...n.rows.values()], w), s = rows.map(r => nameScore(r, want.jaName)); n.top = Math.max(0, ...s); n.good = rows.filter((r, i) => s[i] && r.ja).length; n.all = s.filter(Boolean).length; n.exact = rows.some(r => r._same && r._has); n.synced = rows.some(r => r._same && r.ja && r.syncedLyrics); n.near = rows.some(r => r._same && r.ja && r.syncedLyrics && r._near); };

  // 第一輪。查詢是「每個字都要有」：短的歌名已經包含長的（「千本桜」包含「初音ミク 千本桜」），長的先不搜
  const toks = (s: unknown) => norm2(s).split(' ').filter(Boolean);
  const first = [];
  for (const n of names) {
    if (first.length >= FIRST - (known ? 1 : 0)) break;
    const t = toks(n.track);
    n.inside = names.filter(x => x !== n && toks(x.track).length < t.length && toks(x.track).every(w => t.includes(w)));
    if (first.length && (n.inside.length || n.w < 0.5)) continue;   // 分數太低的（英文名字拆一半）等第二輪有剩再搜
    first.push(n);
  }
  const jobs1 = [];
  if (known) jobs1.push({ p: { track_name: first[0].track, artist_name: known }, n: first[0] });
  for (const n of first) jobs1.push({ p: { track_name: n.track }, n, only: true });
  if (first.length === 1 && !known) { jobs1.push({ p: { q: first[0].track }, n: first[0] }); first[0].q = true; }   // 專輯名、歌手名裡有這個歌名的
  for (const j of await search(jobs1)) { put1(j.n, j.rows!); j.n.asked = true; if (j.only && j.rows!.length >= FULL) j.n.many = true; }
  const online = ok > 0 || !firstErr;
  for (const n of names) { n.artist = known || ''; look(n); }
  // 歌手：標題裡的哪一段真的是這首歌的歌手
  const setArtist = (n: Name) => { n.artist = known || n.artists.find(a => [...n.rows.values()].some(r => nameOk(r, n.track) && artistOk(r, { artist: a, title: '', author: '' }))) || n.artists[0] || ''; };
  const order = () => names.map((n, i) => ({ n, i })).sort((a, b) => b.n.top - a.n.top || b.n.good - a.n.good || b.n.all - a.n.all || a.i - b.i).map(x => x.n);
  names.forEach(setArtist);
  const canPick = (n: Name) => { const w = wantOf(n); return pick(rank([...n.rows.values()], w), w) >= 0; };

  // 第二輪
  let run = order();
  const sure = run[0].top >= 16 || (canPick(run[0]) && run[0].top >= 12);
  const yn = sure ? [run[0]] : run.filter(n => n.asked).slice(0, 2);
  const yts = typeof want.ytm === 'function' ? yn.map(n => Promise.resolve().then(() => want.ytm!(n.track, n.artist || '')).catch(() => null)) : [];
  if (online && !sure) {
    const left = MAX_REQ - tried, plans: Plan[] = [];
    const add = (pri: number, p: Record<string, string | undefined>, n: Name, o?: Partial<Plan>) => plans.push({ pri, p, n, ...o });
    // 先照顧最像歌名的（標題裡的位置），第一輪找到的好壞也算一點
    const focus = names.filter(n => n.asked).sort((a, b) => (b.w + b.top / 8) - (a.w + a.top / 8)).slice(0, 3);
    for (let i = 0; i < focus.length; i++) {
      const n = focus[i], at = i * 1.5;
      // 第一輪找到的那些裡面真的有這位歌手的，排前面（標題裡還有翻唱的人、頻道名）
      const seenIn = (a: string) => [...n.rows.values()].some(r => nameOk(r, n.track) && artistOk(r, { artist: a, title: '', author: '' }));
      const as = known ? [] : [...n.artists.filter(seenIn), ...n.artists.filter(a => !seenIn(a))];
      // 筆數滿了：很常見的歌名，加上標題裡的另一段（多半是歌手）。q 會同時比歌名、歌手、專輯
      if (n.many) {
        as.slice(0, 3).forEach((a, k) => add(at + k * 1.2, { q: `${n.track} ${a}` }, n, { a }));
        if (as[0]) add(at + 1.4, { track_name: n.track, artist_name: as[0] }, n, { a: as[0] });   // 跟 q 給的 20 筆不一樣
      }
      // 歌手是使用者填的，但找到的長度都不一樣：同一首歌的版本太多，換一種問法拿另外 20 筆
      if (known && n.synced && !n.near) { add(at + 0.3, { q: `${n.track} ${known}` }, n); add(at + 1.3, { q: n.track }, n); }
      // 登記成別的名字、專輯名才是這個歌名的
      if (!n.many && !n.synced && !n.q) add(at + (n.exact ? 0.5 : 2.6), { q: n.track }, n);
      // 歌名對、但只有純文字：同一首歌的同步歌詞可能登記成英文名，從同一張專輯（沒有就從這位歌手的歌）裡找歌詞一樣的
      if (n.exact && !n.synced && !i) {
        const mine = [...n.rows.values()].filter(r => !n.many || n.artists.some(a => artistOk(r, { artist: a, title: '', author: '' })));   // 很常見的歌名：別人的專輯不算
        const who = as[0] || n.artists[0] || '', albums = mine.map(r => strip(r.albumName)).filter(a => a && norm(a) !== norm(n.track));
        if (albums[0] || (who && !n.many)) add(at + 0.7, { q: `${who} ${albums[0] || ''}`.trim() }, n);
      }
      if (typeof want.roma === 'function' && !n.near && (!n.synced || !n.many)) {
        const x = await romaPlan(n, want.roma).catch(() => null); n.rp = x;
        if (x) { x.forms.forEach((f, k) => add(at + (n.synced ? 2.6 : n.exact ? 2 : 0.4) + (k > 1 ? 2.2 : 0) + k * 0.6, { track_name: f }, n, { roma: true })); x.artists.forEach((a, k) => add(at + (n.many ? 2 : 1) + k, { q: a }, n, { roma: true })); }
      }
    }
    names.filter(n => !n.asked && (!(n.inside || []).length || n.inside!.every(x => x.many))).forEach((n, k) => add(2.2 + k, { track_name: n.track }, n));
    const seen = new Set(), jobs = [];
    for (const j of plans.sort((a, b) => a.pri - b.pri)) { const k = j.p.q ? toks(j.p.q).sort().join(' ') : JSON.stringify(j.p); if (!seen.has(k) && jobs.length < left) { seen.add(k); jobs.push(j); } }
    await search(jobs);
    for (const j of jobs) {
      const n = j.n; n.asked = true;
      if (j.roma) { put1(n, await romaRows(j.rows!, n.rp!, want.roma!).catch(() => [])); n.roma = n.rp!.text; continue; }
      if (j.a) {
        // 採用條件：歌名、歌手都對上、日文、有時間軸、長度差 4 秒內（還不知道影片長度時不看）；只用歌名什麼都沒對上時，找到的還是列出來讓使用者選
        const hit = j.rows!.find(r => r.syncedLyrics && isJa(r) && nameOk(r, n.track) && artistOk(r, { artist: j.a, title: '', author: '' }) && (!duration || near(r, duration)));
        if (hit && !n.byArtist) { n.artist = j.a; n.byArtist = true; }
        put1(n, j.rows!);
      } else put1(n, j.rows!);
    }
  }
  // YouTube Music 找到的排前面（條件一樣時）
  const yr = await Promise.all(yts);
  yn.forEach((n, i) => { if (yr[i]) n.rows = new Map([[yr[i].id, yr[i]], ...n.rows]); });
  if (!online && !names.some(n => n.rows.size)) throw firstErr;

  names.forEach(look);
  const best = order()[0];
  const chosen = { ...wantOf(best), byAi: !!best.ai, byArtist: !!best.byArtist };
  delete chosen.roma; delete chosen.ytm;
  return Object.assign(rank([...best.rows.values()], chosen), { want: chosen, tried, names: names.length, roma: best.roma || '', error: online ? null : firstErr });
}
const near = (r: LyricRecord, duration?: number) => !!(duration && r.duration && Math.abs(r.duration - duration) <= 4);
const norm2 = (s: unknown) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// 用拼音找。歌名是日文：用拼音搜；歌名本來就是拼音：列出這位歌手的歌，把日文歌名轉成拼音來比
async function romaPlan(n: Name, roma: Roma): Promise<RomaPlan | null> {
  const track = strip(n.track), artist = strip(n.artist || '');
  const jp = JP.test(track), tr = jp ? await roma(track) : track, key = romaKey(tr);
  if (key.length < 2 || JP.test(tr)) return null;   // 有字讀不出來：拼音不完整，不用
  const ar = JP.test(artist) ? await roma(artist) : artist, part = JP.test(ar);
  // 歌手有讀不出來的漢字（悒うつぼ → 悒 utsu bo）：剩下的夠長就用剩下的比
  let akey = romaKey(part ? ar.replace(new RegExp(JP.source, 'g'), ' ') : ar);
  if (part && akey.length < 4) akey = '';
  return { jp, key, akey, forms: jp ? romaForms(tr) : [], artists: artist && !jp ? [artist] : [], text: jp ? (/^[\u3040-\u30ff\s]+$/.test(track) ? tr.replace(/ /g, '') : tr) : '' };
}
// 找到的筆數加上 r.roma（拼音對得上的長度）、r.romaArtist（歌手的拼音對得上），排序和自動套用時當成歌名／歌手對得上
async function romaRows(rows: LyricRecord[], { jp, key, akey }: RomaPlan, roma: Roma) {
  const keyOf = async (raw: unknown) => { const s = strip(raw); return romaKey(JP.test(s) ? (jp ? '' : await roma(s)) : s); };   // 兩邊都是日文的，一般搜尋就比過了
  const out = [];
  for (const r of rows) {
    if (await keyOf(r.trackName) !== key) continue;
    const na = akey && !JP.test(r.artistName || '') ? romaKey(r.artistName) : '';
    out.push({ ...r, roma: key.length, ...(na && (na === akey || (akey.length >= 4 && na.includes(akey))) ? { romaArtist: true } : {}) });
  }
  return out;
}

function artistOk(r: Row, { artist, title, author }: Pick<Want, 'artist' | 'title' | 'author'>) {
  if (r.romaArtist) return true;
  const na = norm(r.artistName); if (!na) return false;
  const wa = norm(artist);
  if (wa && (na === wa || (wa.length >= 2 && na.length >= 2 && (na.includes(wa) || wa.includes(na))))) return true;
  // 歌手名出現在影片標題或頻道名裡
  if (na.length >= 2) for (const s of [title, author]) { const n = norm(s); if (n && n.includes(na)) return true; }
  return false;
}

function score(r: LyricRecord, want: Want) {
  const { track, duration } = want;
  let s = 0;
  if (r.syncedLyrics) s += 100;
  else if (r.plainLyrics) s += 30;
  if (r.instrumental) s -= 200;
  if (r.roma || (track && norm(r.trackName) === norm(track))) s += 40;
  else if (track && (norm(r.trackName).includes(norm(track)) || norm(track).includes(norm(r.trackName)))) s += 15;
  if (artistOk(r, want)) s += 25;
  if (duration && r.duration) s -= Math.min(60, Math.abs(r.duration - duration) * 2);
  return s;
}

function nameOk(r: LyricRecord, track: string | null | undefined) {
  if (r.roma) return true;
  const nt = norm(r.trackName), wt = norm(track);
  return !!(wt && nt && (nt === wt || nt.includes(wt) || wt.includes(nt)));
}
const hasLyrics = (r: LyricRecord) => !r.instrumental && !!(r.syncedLyrics || r.plainLyrics);
// 歌詞的日文程度：有假名的行佔多少（三成以上就當日文歌詞；附中文翻譯的日文歌詞也算）
function jaRatio(r: LyricRecord) {
  const ls = String(r.syncedLyrics || r.plainLyrics || '').replace(/\[[^\][]*\]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return ls.length ? ls.filter(l => /[ぁ-ゖァ-ヺ]/.test(l)).length / ls.length : 0;
}
const isJa = (r: LyricRecord) => jaRatio(r) >= 0.3;

// ---- 是不是同一首歌：比歌詞 ----
// 歌詞指紋：每三個字一組算雜湊，留最小的 12 個。同一首歌（不管誰唱、誰上傳）大半會一樣，不同的歌幾乎都不一樣
function print(text: unknown) {
  const s = String(text || '').replace(/\[[^\][]*\]/g, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (s.length < 20) return s;   // 太短的直接比文字
  const mins = new Array(12).fill(0xffffffff);
  for (let i = 0; i + 3 <= s.length; i++) {
    let h = 2166136261;
    for (let k = 0; k < 3; k++) h = Math.imul(h ^ s.charCodeAt(i + k), 16777619);
    for (let j = 0; j < 12; j++) { let x = Math.imul(h ^ (j * 0x9e3779b1), 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x = (x ^ (x >>> 16)) >>> 0; if (x < mins[j]) mins[j] = x; }
  }
  return mins.map(m => (m & 0xffff).toString(16).padStart(4, '0')).join('');
}
const prints = new WeakMap();   // 同一筆會算好幾次（每個歌名、排序、套用），記起來
const printOf = (r: LyricRecord) => { if (!prints.has(r)) prints.set(r, print(r.plainLyrics || r.syncedLyrics)); return prints.get(r); };
const alike = (a: string | undefined, b: string | undefined) => { if (!a || !b) return 0; if (a === b) return 1; if (a.length !== 48 || b.length !== 48) return 0; let n = 0; for (let i = 0; i < 48; i += 4) if (a.slice(i, i + 4) === b.slice(i, i + 4)) n++; return n / 12; };

// 登記的歌名是不是這個歌名：括號、版本不算；有好幾段的（「夜に駆ける - YOASOBI」），其他段也要在標題或歌手裡看得到，
// 不然「スピッツ / ロビンソン」會被當成叫「スピッツ」的歌
function sameName(r: Row, want: Want, clear?: boolean) {
  if (r.roma) return true;
  const t = new Set([norm(want.track), norm(strip(want.track))]), name = String(r.trackName || '');
  if (t.has(norm(name)) || t.has(norm(strip(name)))) return true;
  const parts = [...name.replace(INNER, ' ').split(SEP), ...[...name.matchAll(INNER)].map(m => m[1])].map(strip).filter(x => norm(x));
  if (!parts.some(p => t.has(norm(p)))) return false;
  const seen = norm(`${want.title || ''} ${want.author || ''} ${want.video ? `${want.video.title} ${want.video.author}` : ''} ${want.artist || ''} ${r.artistName || ''}`);
  // 「鬼ノ宴 - Demons Banquet」：標題只寫英文歌名。標題裡看得出哪個是歌名、歌手也對，才算
  return parts.every(p => t.has(norm(p)) || seen.includes(norm(p))) || (clear && artistHit(r, want));
}
// 登記的歌手（或其中一位）有沒有出現：使用者填的歌手、影片標題、頻道名（want.video：自己填歌名時，正在播的影片的標題和頻道）。跟歌名一樣的字不算
function artistHit(r: Row, want: Want) {
  if (r.romaArtist) return true;
  const track = norm(want.track), a = norm(want.artist), all = norm(r.artistName);
  if (!all) return false;
  return [r.artistName, ...String(r.artistName).split(/\s+-\s+|[、,，;；&＆/／×()（）]|\s+x\s+|\s*(?:feat|ft)\.?\s/i)].some(x => {
    const n = norm(x);
    if (!n || !norm(strip(x)) || (track && n.includes(track))) return false;
    if (a && a !== track && (n === a || (n.length >= 2 && a.length >= 2 && (n.includes(a) || a.includes(n))))) return true;
    return n.length >= 2 && [want.title, want.author, want.video && want.video.title, want.video && want.video.author].some(s => shownIn(x, s));
  });
}

// 每一筆的特徵；_g 是「同一首歌」的編號：歌詞大半一樣、或歌名歌手都一樣的算同一首
function judge(list: readonly LyricRecord[], want: Want) {
  const d = want.duration || 0;
  // 標題裡的其他段（動畫名、專輯名…）：登記的歌名、專輯裡也有寫，就更像是同一首
  const track = norm(want.track), names = want.title ? titleNames(want.title, want.author) : [];
  const segs = names.map(x => norm(x.track)).filter(s => s.length >= 5 && !s.includes(track) && !track.includes(s));
  // 這個字在標題的位置像不像歌名（多半是歌手、動畫名的不算）；AI 認的、使用者自己填的就是歌名
  const own = names.find(x => norm(x.track) === track);
  const isName = !names.length || !own || own.w >= names[0].w - 0.7 || (want.hints || []).some(h => norm(h.track) === track);
  const clear = !names.length || !!own && own === names[0] && (names[1] ? names[1].w : 0) <= own.w - 0.7;
  const rows = list.map((r): Row => {
    const about = norm(`${r.trackName} ${r.albumName}`);
    const diff = d && r.duration ? Math.round(Math.abs(r.duration - d)) : null;
    const has = hasLyrics(r);
    return { ...r, print: r.print !== undefined ? r.print : has ? printOf(r) : '', score: score(r, want), nameOk: nameOk(r, want.track), ja: isJa(r), diff,
      _has: has, _same: sameName(r, want, clear), _self: track.length >= 2 && norm(r.artistName).includes(track), _ctx: segs.some(s => about.includes(s)), _hit: artistHit(r, want), _near: !!(d && r.duration && Math.abs(r.duration - d) <= 4) };
  });
  let songs: Song[] = [];
  for (const r of rows) {
    if (!r._has) { delete r._g; continue; }
    const who = norm(r.artistName);
    const mine = songs.filter(g => g.rows.some(x => alike(x.print, r.print) >= 0.4 || (who && x._same && r._same && norm(x.artistName) === who)));
    const g: Song = mine[0] || { rows: [] };
    if (!mine.length) songs.push(g);
    for (const o of mine.slice(1)) { g.rows.push(...o.rows); songs.splice(songs.indexOf(o), 1); }
    g.rows.push(r);
  }
  // 登記成別的名字（英文歌名、專輯名），但歌詞跟歌名對得上的那筆一樣：是同一首歌
  for (const g of songs) if (g.rows.some(r => r._same)) for (const r of g.rows) { r.nameOk = true; r._same = true; }
  // 同一首歌裡有人把這個名字登記成歌手：這是歌手名，把它寫在歌名欄的是登記反了
  if (track.length >= 2) for (const g of songs) if (g.rows.some(r => norm(r.artistName) === track)) for (const r of g.rows) r._self = true;
  songs = songs.filter(g => g.rows.some(r => r.nameOk));
  for (const g of songs) {
    g.hit = g.rows.some(r => r._hit); g.ctx = g.rows.some(r => r._ctx); g.same = g.rows.some(r => r._same); g.ja = g.rows.some(r => r.ja);
    g.ytm = g.rows.some(r => String(r.id).startsWith('ytm:')); g.near = g.rows.some(r => r._near && r.ja); g.size = new Set(g.rows.map(r => norm(r.artistName) + '|' + Math.round(r.duration / 3))).size;
    for (const r of g.rows) r._g = g;
  }
  return { rows, songs, isName };
}

// 排序：有歌詞的在前 → 歌名對得上的在前 → 日文歌詞在前 → 歌手對得上的那首歌在前 → 歌名完全一樣的在前
// → 有時間軸的在前 → 越多人登記的那首歌越前面（長度接近的加分）→ 時長差 15 秒內的在前 → 時長越接近越前面
function rank(list: readonly LyricRecord[], want: Want) {
  const { rows } = judge(list, want);
  // pin：用影片字幕做出來的那筆（這部影片自己的時間），一定排第一
  const key = (r: Row) => { const g: Partial<Song> = r._g || {}, diff = r.diff ?? null; return [
    r.pin ? 1 : 0, r._has ? 1 : 0, r.nameOk ? 1 : 0, r.ja ? 1 : 0,
    g.hit ? 2 : g.ctx ? 1 : 0, g.same ? 1 : 0, r.syncedLyrics ? 1 : 0,
    (g.size || 0) + (g.near ? 4 : 0),
    diff !== null && diff <= 15 ? 1 : 0, diff === null ? -1e6 : -diff, r.score || 0,
  ]; };
  const keys = new Map(rows.map(r => [r, key(r)]));
  return rows.sort((a, b) => {
    const ka = keys.get(a)!, kb = keys.get(b)!;
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return 0;
  }).map(({ _has, _same, _hit, _near, _g, _self, _ctx, ...r }) => r);
}

// 這筆是不是同一首歌：歌手對上 3 ＞ 只有歌名完全一樣 1 ＞ 歌名只有一部分一樣、歌手也不對（「花」→「花火」）0＝不能用
// 只有拼音一樣的（はな：花／鼻）：歌手對上才算；拼音夠長（8 個字母以上）不容易剛好一樣，才可以不看歌手
const trust = (r: LyricRecord, want: Want) => { const same = r.roma ? r.roma >= 8 || artistOk(r, want) : norm(r.trackName) === norm(want.track); return artistOk(r, want) ? (same ? 3 : 2) : same ? 1 : 0; };

// 要自動套用哪一筆（排序後的索引），沒有把握就回 -1，讓使用者自己選。
// 條件：日文歌詞、有時間軸、歌名對得上、時長差 4 秒內；而且
//   歌手對得上（同一首歌裡有任何一筆對得上就算），或登記的歌名、專輯寫了標題裡的動畫名，
//   或這個歌名只有這一首歌（從標題猜的歌名，還要有好幾個人登記過、YouTube Music 也找到同一首，或歌詞庫裡沒有別人的同名歌）
function pick(list: readonly LyricRecord[], want: Want) {
  const { duration } = want;
  const { rows, songs, isName } = judge(list, want);
  const pinned = rows.findIndex(r => r.pin && r.syncedLyrics); if (pinned >= 0) return pinned;
  const others = songs.filter(g => g.same && g.ja);
  // 叫這個歌名的全部都是這一首（包括沒有歌詞的、外文的）
  const lone = (g: Song) => rows.every(r => !r._same || r._g === g || g.rows.some(x => norm(x.artistName) === norm(r.artistName)));
  let best = -1, bestS = 0;
  rows.forEach((r, i) => {
    if (!r.syncedLyrics || r.instrumental || !r.nameOk || !r.ja || !r._g) return;
    const g = r._g, sure = r.roma && !r.romaArtist && r.roma < 8 ? false : r._same;
    let s = !sure ? 0 : g.hit ? 3 : g.ctx ? 2 : isName && others.length === 1 && (!want.title || g.ytm || g.size! >= 3 || lone(g)) ? 1 : 0;
    if (!(duration && r.duration)) { if (!g.hit || s < 2) return; } else if (!r._near) return;
    if (s && r._hit) s += 0.5;
    if (s > bestS) { bestS = s; best = i; }
  });
  return best;
}


// 拿影片字幕的時間來對的那份歌詞：能自動套用的那筆；沒有的話（例如只有純文字），
// 歌名對上的日文歌詞，而且歌手對上或時長差 20 秒內
function basePick(list: readonly LyricRecord[], want: Want) {
  const i = pick(list, want);
  if (i >= 0) return i;
  const d = want.duration || 0;
  let best = -1, bestS = 0;
  for (let k = 0; k < list.length; k++) {
    const r = list[k];
    if (r.pin || !hasLyrics(r) || !nameOk(r, want.track) || !isJa(r)) continue;
    const s = trust(r, want);
    if (s > bestS && (s >= 2 || (d && r.duration && Math.abs(r.duration - d) <= 20))) { bestS = s; best = k; }
  }
  return best;
}

export { romaKey, norm, titleNames, print, alike, aiPlan, parseTitle, candidates, strip, find, rank, pick, basePick, artistOk, jaRatio, isLong };
