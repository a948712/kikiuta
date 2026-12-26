// 聽寫：把一行歌詞切成方塊、打亂、對答案（純函式，方便測試）
import type { Ruby } from './types.ts';

/** 一個方塊：fixed＝不用填（標點、難度調低時直接給的） */
export interface Block { text: string; fixed: boolean; given?: boolean; reading?: string }

const PARTICLES = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'か', 'ね', 'よ', 'な', 'さ', 'わ', 'から', 'まで', 'より', 'けど', 'だけ', 'ほど', 'など', 'でも', 'には', 'では', 'とは', 'へと', 'のに', 'ので']);
const HIRA = /^[ぁ-ゟー]+$/;
const KANJI_END = /[一-鿿々]$/;
const PUNCT = /^(?:\ufe0f|[\s\p{P}\p{S}\p{Cf}])+$/u;   // \p{Cf}、\ufe0f：❤️ 後面看不見的字、零寬空白，不能變成一格
const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

// 回傳 [{text, fixed}]；fixed = 標點符號，直接顯示、不用填
// mode: 'word'（詞，預設）或 'char'（一個字一塊）
function split(text: unknown, mode?: string) {
  const out: Block[] = [];
  const parts = String(text || '').split(/\s+/).filter(Boolean);
  for (const part of parts) {
    let toks;
    if (mode === 'char') toks = [...part];
    else if (seg) toks = [...seg.segment(part)].map(s => s.segment);
    else toks = [...part];
    if (mode !== 'char') toks = mergeOkurigana(toks);
    for (const t of toks) {
      if (PUNCT.test(t)) out.push({ text: t, fixed: true });
      else out.push({ text: t, fixed: false });
    }
  }
  return out;
}

// 「取|って」→「取って」、「探|し|てる」→「探してる」、「飛|ん|で|る」→「飛んでる」
function mergeOkurigana(toks: string[]) {
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const next = toks[i + 1] || '';
    const prev: string = out[out.length - 1];
    const isDeVerb = t === 'で' && prev && /[んいっ]$/.test(prev) && /^[るたいてみお]/.test(next);
    const isNaNeg = t === 'な' && prev && /[一-鿿ぁ-ゖ]$/.test(prev) && /^い/.test(next);
    const canJoin = prev && !PUNCT.test(prev) && HIRA.test(t) && (!PARTICLES.has(t) || isDeVerb || isNaNeg)
      && (KANJI_END.test(prev) || (HIRA.test(prev.slice(-1)) && /[一-鿿]/.test(prev)))
      && (prev + t).length <= 7;
    if (canJoin) out[out.length - 1] = prev + t; else out.push(t);
  }
  return out;
}

function shuffle<T>(arr: readonly T[], rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  // 避免打亂後剛好跟原本一樣
  if (a.length > 1 && a.every((x, i) => x === arr[i])) a.push(a.shift()!);
  return a;
}

// blocks: split() 的結果；answer: 每個空格填的文字（null = 空）
// 回傳每格對錯陣列，比文字而不是比方塊編號（重複的字放哪個都算對）
function check(blocks: Block[], answer: (string | null)[]) {
  const slots = blocks.filter(b => !b.fixed);
  return slots.map((b, i) => answer[i] === b.text);
}

// 難度：只挖掉一部分的方塊（ratio 0～1，1＝整行都要填）。挖空優先選實詞（不是單獨的助詞、一個假名），
// 其他方塊直接顯示（given: true）。至少挖一格。
function pickBlanks(blocks: Block[], ratio: number, rnd = Math.random) {
  const idx = blocks.map((b, i) => (b.fixed ? -1 : i)).filter(i => i >= 0);
  if (!(ratio < 1) || idx.length <= 1) return blocks.map(b => ({ ...b }));
  const n = Math.max(1, Math.min(idx.length, Math.round(idx.length * ratio)));
  const weak = (t: string) => PARTICLES.has(t) || /^[ぁ-ゖァ-ヺー]$/u.test(t);
  const strong = shuffle(idx.filter(i => !weak(blocks[i].text)), rnd);
  const rest = shuffle(idx.filter(i => weak(blocks[i].text)), rnd);
  const chosen = new Set([...strong, ...rest].slice(0, n));
  return blocks.map((b, i) => (b.fixed || chosen.has(i) ? { ...b } : { ...b, fixed: true, given: true }));
}

// 手打模式：比對時不分平假名／片假名、全形／半形、大小寫，忽略空白和標點
const toHira = (s: unknown) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
function norm(s: unknown) {
  return toHira(String(s || '').normalize('NFKC').toLowerCase()).replace(/\ufe0f|[\s\p{P}\p{S}\p{Cf}]/gu, '');
}
// 打的字對不對：寫法一樣，或打的是讀音（漢字可以只打假名）
function typedOk(typed: unknown, block: Block) {
  const t = norm(typed);
  if (!t) return false;
  return t === norm(block.text) || (!!block.reading && t === norm(block.reading));
}
// 幫每個方塊找讀音。segs 是 Furigana.annotate 的結果（[{text, ruby?}]，接起來就是整行）。
// 方塊的邊界剛好切在一個有振假名的詞中間時，那個方塊就沒有讀音（只能打原本的寫法）。
function attachReadings(blocks: Block[], text: unknown, segs: Ruby[] | null | undefined) {
  const src = String(text || '');
  // 每個字對應的讀音片段：有振假名的整段算在第一個字上，其他字標成 null（不能從中間切）
  const per: (string | null)[] = [];
  let ok = true;
  for (const sg of segs || []) {
    if (sg.ruby) { per.push(toHira(sg.ruby)); for (let k = 1; k < sg.text.length; k++) per.push(null); }
    else {
      // 以 UTF-16 單位對齊 src.length：𠮟、emoji 這類兩個單位的字，第二個單位標成 null（不能從中間切）
      for (const ch of sg.text) { per.push(toHira(ch)); for (let k = 1; k < ch.length; k++) per.push(null); }
    }
  }
  if (per.length !== src.length) ok = false;
  let at = 0;
  return blocks.map((b) => {
    const pos = src.indexOf(b.text, at);
    if (pos < 0) return { ...b };
    at = pos + b.text.length;
    if (!ok) return { ...b };
    const piece = per.slice(pos, pos + b.text.length);
    if (piece[0] === null || per[pos + b.text.length] === null) return { ...b };   // 切在詞中間
    const reading = piece.filter(x => x !== null).join('');
    return reading && reading !== toHira(b.text) ? { ...b, reading } : { ...b };
  });
}

// 一行的分數：每格 10 分（手打 20 分、四選一 5 分），重試後答對減半，看答案 0 分；在這段還在播的時候答對（搶答）每格再加 5 分
// typed：true／'type'＝手打，'choice'＝四選一，其他＝點方塊
function linePoints(n: number, how: string, typed: boolean | string, early?: boolean) {
  if (how === 'shown' || !n) return 0;
  const per = typed === 'choice' ? 5 : typed === true || typed === 'type' ? 20 : 10;
  return (how === 'ok' ? n * per : Math.round(n * per / 2)) + (how === 'ok' && early ? n * 5 : 0);
}

// ---- 四選一 ----
// 聽起來很像的假名（清濁音、半濁音、長短音、促音、拗音大小）：拿來做「聽力陷阱」選項
const SWAP = [
  'かが', 'きぎ', 'くぐ', 'けげ', 'こご', 'さざ', 'しじ', 'すず', 'せぜ', 'そぞ', 'ただ', 'てで', 'とど', 'ちじ', 'つず',
  'はばぱ', 'ひびぴ', 'ふぶぷ', 'へべぺ', 'ほぼぽ', 'やゃ', 'ゆゅ', 'よょ', 'つっ', 'おう', 'えい', 'カガ', 'キギ', 'クグ', 'ケゲ', 'コゴ',
  'サザ', 'シジ', 'スズ', 'タダ', 'テデ', 'トド', 'ハバパ', 'ヒビピ', 'フブプ', 'ヘベペ', 'ホボポ', 'ツッ', 'ヤャ', 'ユュ', 'ヨョ',
];
const SWAP_OF = new Map<string, string>();
for (const g of SWAP) for (const c of g) SWAP_OF.set(c, (SWAP_OF.get(c) || '') + g.replace(c, ''));
// 改一個字、拿掉／加上長音或促音，產生發音很接近但不一樣的寫法
function soundAlikes(text: unknown) {
  const s = String(text || ''), out = new Set<string>();
  const ch = [...s];
  ch.forEach((c, i) => {
    for (const d of SWAP_OF.get(c) || '') out.add(ch.slice(0, i).join('') + d + ch.slice(i + 1).join(''));
    if ((c === 'っ' || c === 'ッ' || c === 'ー' || c === 'う') && ch.length > 2) out.add(ch.slice(0, i).join('') + ch.slice(i + 1).join(''));
  });
  if (/^[ぁ-ゖ]+$/.test(s) && ch.length >= 2 && !/[っー]/.test(s)) out.add(ch.slice(0, -1).join('') + 'っ' + ch[ch.length - 1]);
  out.delete(s);
  return [...out].filter(x => /^[\s\S]+$/.test(x) && !/^[ぁぃぅぇぉゃゅょっァィゥェォャュョッー]/.test(x));
}
const hasKanji = (s: string) => /[一-鿿々]/.test(s);
const kind = (s: string) => (hasKanji(s) ? 'k' : /^[ァ-ヺー]+$/.test(s) ? 'K' : /^[ぁ-ゖー]+$/.test(s) ? 'h' : 'x');
// 正確答案＋3 個錯的選項（打亂順序）。others：這首歌其他方塊的文字（優先挑字數和寫法接近的）
function choicesFor(answer: string, others: readonly string[] | null | undefined, rnd = Math.random) {
  const ok = norm(answer);
  const seen = new Set([ok]);
  const take = (arr: readonly string[], n: number) => {
    const got: string[] = [];
    for (const x of arr) {
      if (got.length >= n) break;
      const k = norm(x);
      if (!k || seen.has(k)) continue;
      seen.add(k); got.push(x);
    }
    return got;
  };
  // 1～2 個聽起來很像的（只有假名的詞，或漢字後面有送假名的詞才做得出來）
  const alike = take(shuffle(soundAlikes(answer), rnd), hasKanji(answer) ? 1 : 2);
  const len = [...answer].length, kd = kind(answer);
  const pool = shuffle([...new Set(others || [])], rnd)
    .map(x => ({ x, d: Math.abs([...x].length - len) + (kind(x) === kd ? 0 : 2) }))
    .sort((a, b) => a.d - b.d).map(o => o.x);
  let wrong = [...alike, ...take(pool, 3 - alike.length)];
  if (wrong.length < 3) wrong = wrong.concat(take(shuffle(soundAlikes(answer), rnd), 3 - wrong.length));
  // 還是不夠（整首歌只有很少的字）：用常見的助詞、短詞補
  if (wrong.length < 3) wrong = wrong.concat(take(shuffle(['の', 'に', 'を', 'が', 'で', 'と', 'も', 'から', 'まで', 'だけ', 'より', 'こそ'], rnd), 3 - wrong.length));
  return shuffle([answer, ...wrong.slice(0, 3)], rnd);
}

export { split, shuffle, check, mergeOkurigana, pickBlanks, norm, typedOk, attachReadings, linePoints, soundAlikes, choicesFor };
