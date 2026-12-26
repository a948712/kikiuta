// 振假名：用 kuromoji 斷詞取得讀音，再把讀音對到漢字上（送假名不重複標）。
import type { Dict, Ruby, Token, Tokenizer } from './types.ts';

/** Jisho 回傳的一筆（只寫用得到的欄位） */
export interface JishoEntry { japanese?: ({ word?: string; reading?: string } | null)[]; [extra: string]: unknown }
interface Around { t: Token; prev?: Token; prev2?: Token; next?: Token; next2?: Token }

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヶ\u{20000}-\u{2FA1F}]/u;
const KANJI_RUN = /[㐀-䶿一-鿿豈-﫿々〆ヶ\u{20000}-\u{2FA1F}]+/gu;

const toHira = (s: unknown) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const toKata = (s: unknown) => String(s || '').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 一個詞 → [{ text, ruby? }]，例：駆ける/かける → [{text:'駆',ruby:'か'},{text:'ける'}]
function align(surface: string, reading: string | null | undefined) {
  if (!KANJI.test(surface) || !reading) return [{ text: surface }];
  const parts = [];
  let last = 0, m;
  KANJI_RUN.lastIndex = 0;
  while ((m = KANJI_RUN.exec(surface))) {
    if (m.index > last) parts.push({ text: surface.slice(last, m.index) });
    parts.push({ text: m[0], kanji: true });
    last = m.index + m[0].length;
  }
  if (last < surface.length) parts.push({ text: surface.slice(last) });
  const pattern = '^' + parts.map(p => p.kanji ? '(.+?)' : esc(toHira(p.text))).join('') + '$';
  const hit = toHira(reading).match(new RegExp(pattern));
  if (!hit) return [{ text: surface, ruby: toHira(reading) }];
  let g = 1;
  return parts.map(p => (p.kanji ? { text: p.text, ruby: hit[g++] } : { text: p.text }));
}

// 字典常唸錯的詞（熟字訓、數量詞的音便、歌詞的習慣讀法）：斷詞後整個詞（最多 3 段）完全一樣才改，
// 避免誤切複合詞（例如「大人数」「一人前」）。有「|」的照原本的分段各標各的，沒有的合成一個詞；「:」後面是原形
const FIXED = new Map<string, string>(`
    一人=ひとり 二人=ふたり 大人=おとな 今朝=けさ 昨日=きのう 明後日=あさって 一昨日=おととい 今年=ことし 眼鏡=めがね 景色=けしき
    二日=ふつか 三日=みっか 四日=よっか 五日=いつか 六日=むいか 七日=なのか 八日=ようか 九日=ここのか 十日=とおか 二十日=はつか
    二日間=ふつかかん 三日間=みっかかん 日中=にっ|ちゅう 二十歳=はたち 四人=よ|にん 四年=よ|ねん 四時=よ|じ 七時=しち|じ 九時=く|じ
    一歩=いっ|ぽ 一回=いっ|かい 一本=いっ|ぽん 一匹=いっ|ぴき 一杯=いっ|ぱい 一個=いっ|こ 一曲=いっ|きょく 一通=いっ|つう
    一分=いっ|ぷん 一発=いっ|ぱつ 一週間=いっ|しゅうかん 何百=なん|びゃく 何千=なん|ぜん 三百=さん|びゃく 三千=さん|ぜん
    一晩=ひと|ばん 一晩中=ひと|ばん|じゅう 一日中=いち|にち|じゅう 一粒=ひと|つぶ 一雫=ひと|しずく 一目=ひとめ
    一切れ=ひと|きれ 一握り=ひと|にぎり 一通り=ひと|とおり 一途=いちず 一番星=いちばん|ぼし 四つ葉=よつば
    身体中=からだ|じゅう 体中=からだ|じゅう 部屋中=へや|じゅう 街中=まち|じゅう 国中=くにじゅう 瞬く間=またたく|ま
    貴女=あなた 大勢=おおぜい 台詞=せりふ 正義=せいぎ 所為=せい 其処=そこ 道標=みちしるべ 何時でも=いつでも 何時だって=いつだって
    百合=ゆり 蒲公英=たんぽぽ 十六夜=いざよい 黄昏時=たそがれ|どき 茜空=あかね|ぞら 粉雪=こなゆき 白雪=しらゆき 極夜=きょくや 露=つゆ
    春風=はるかぜ 夏風=なつ|かぜ 冬風=ふゆ|かぜ 夜風=よ|かぜ 西風=にしかぜ 雨音=あま|おと 風音=かざ|おと 大海原=おお|うなばら
    紅色=べにいろ 薄紅=うすべに 薄紅色=うす|べにいろ 夜更かし=よふかし 彷徨い=さまよい:彷徨う 揺蕩=たゆた:揺蕩う
    千切=ちぎ:千切る 千切る=ちぎる:千切る 千切っ=ちぎっ:千切る 千切ら=ちぎら:千切る 千切れ=ちぎれ:千切れる 千切れる=ちぎれる:千切れる
    愛おしい=いとおしい:愛おしい 愛おしく=いとおしく:愛おしい 愛おしき=いとおしき:愛おしい 愛おしかっ=いとおしかっ:愛おしい 愛おしむ=いとおしむ:愛おしむ
  `.trim().split(/\s+/).map(x => x.split('=') as [string, string]));

// 要看前後文才知道怎麼唸的字。回傳平假名（跟上面一樣可以附「:原形」）；'' ＝ 照字典
const surf = (t: Token | undefined) => (t && t.surface_form) || '';
const base = (t: Token | undefined) => (t && t.basic_form) || '';
const isIn = (...words: string[]) => { const set = new Set(words); return (w: string) => set.has(w); };
const SAY = isIn('言う', '言える', '云う', 'いう', '呼ぶ', '読む', '書く', '申す');
const LOOK = isIn('見る', '観る', 'みる', '見える', '眺める', '聞く', '聞こえる');
const SIDE = isIn(...'右左上下内外表裏東西南北前後逆敵', '反対', '向こう', '左右', '両方', '片方');   // 右の側、反対の側＝がわ
const MONO = isIn('人気', '卑怯', '邪魔', '小心', '半端', '馬鹿', '乱暴', '正直', '調子', '厄介', '不届き');   // ～者＝もの
const OPENS = isIn('ドア', '窓', '戸', '穴', '幕', '店', '口', '目', '鍵', '蓋');   // ～が開く＝あく
const RULES: Record<string, (c: Around) => string> = {
  // なんて、なんでも、なんだろう、なんの、なんなの、なんです、なんと言えば；なにを、なにが、なにも、なにか、なにに、なにと戦う 照字典
  何: ({ t, next, next2 }) => {
    if (toHira(t.reading) !== 'なに' || !next || !/^助(詞|動詞)$/.test(next.pos)) return '';
    const n = toHira(surf(next));
    return (n === 'と' ? SAY(base(next2)) : /^(て|で|だ|の|な|という|といった)/.test(n)) ? 'なん' : '';
  },
  傍: ({ prev, next, next2 }) => (surf(next) === 'から' && surf(prev) !== 'の' && LOOK(base(next2)) ? 'はた' : 'そば'),   // 傍から見れば
  // 側にいて、君の側で、ずっと側に、今側に（そば）；向こう側、見る側、右の側（がわ）
  側: ({ prev, prev2, next }) => {
    if (next && !/^(助詞|助動詞|記号)$/.test(next.pos)) return '';
    if (!prev || /^(副詞|感動詞|接続詞|連体詞|記号|フィラー)$/.test(prev.pos) || prev.pos_detail_1 === '副詞可能') return 'そば';
    return prev.pos === '助詞' && !(surf(prev) === 'の' && SIDE(surf(prev2))) ? 'そば' : '';
  },
  // 二人の間、眠っている間（あいだ）；瞬く間、間に合う（ま）
  間: ({ prev, prev2 }) => ((surf(prev) === 'の' && !/^(つか|束|いつ)$/.test(surf(prev2))) || /^(いる|てる|でる|おる|ある)$/.test(base(prev)) ? 'あいだ' : ''),
  身体: ({ next }) => (next && next.pos === '名詞' ? '' : 'からだ'),   // 身体検査
  他: ({ next }) => (next && next.pos === '名詞' ? '' : 'ほか'),
  罰: ({ next, next2 }) => (next && /^(が|も|は)$/.test(surf(next)) && /^[当あ]た/.test(surf(next2)) ? 'ばち' : 'ばつ'),   // 罰が当たる
  日: ({ t, prev, next }) => (toHira(t.reading) === 'にち' && t.pos_detail_1 !== '接尾' && (!prev || prev.pos !== '名詞') && (!next || next.pos !== '名詞') ? 'ひ' : ''),   // 日の光
  愛: ({ next }) => (/^おし/.test(surf(next)) ? 'いと:愛おしい' : ''),   // 愛おしさ
  彷徨: ({ next }) => (/^[うっいわえお]/.test(surf(next)) ? 'さまよ:彷徨う' : ''),
  碧: ({ next }) => (/^[いくき]/.test(surf(next)) ? 'あお:碧い' : ''),
  朱: ({ next }) => (/^[いくき]/.test(surf(next)) ? 'あか:朱い' : ''),
  // 詞尾：虹色、夢色（いろ）、波音（おと）、嫌われ者、人気者（もの）；三色（さんしょく）照字典
  色: ({ t, prev }) => (t.pos_detail_1 === '接尾' && prev && prev.pos_detail_1 !== '数' ? 'いろ' : ''),
  音: ({ t, prev }) => (t.pos_detail_1 === '接尾' && prev && prev.pos_detail_1 !== '数' ? 'おと' : ''),
  者: ({ t, prev }) => (t.pos_detail_1 === '接尾' && prev && (prev.pos === '動詞' || MONO(surf(prev))) ? 'もの' : ''),
};
function byContext(toks: Token[], i: number) {
  const t = toks[i], s = surf(t);
  const c = { t, prev: toks[i - 1], prev2: toks[i - 2], next: toks[i + 1], next2: toks[i + 2] };
  if (Object.hasOwn(RULES, s)) return RULES[s](c);
  // ドアが開いた（あいた）、お腹が空いた（すいた）
  if (t.pos === '動詞' && surf(c.prev) === 'が') {
    if (base(t) === '開く' && OPENS(surf(c.prev2))) return toHira(t.reading).replace(/^ひら/, 'あ');
    if (base(t) === '空く' && /(腹|おなか)$/.test(surf(c.prev2))) return toHira(t.reading).replace(/^あ/, 'す');
  }
  return '';
}

// 斷詞結果 → 讀音修正過的斷詞結果（tokenize 已經做好；修正過的再修一次結果一樣）
// 前面是數字就不套用修正表：「二十一人」唸「にじゅういちにん」，不是「ひとり」
function fixTokens(toks: Token[]) {
  const out = [];
  const say = (t: Token, r: string | undefined) => {
    if (!r) return t;
    const [reading, basic] = r.split(':');
    const o = { ...t, reading: toKata(reading), pronunciation: undefined };
    return basic ? { ...o, basic_form: basic, pos: basic.endsWith('い') ? '形容詞' : '動詞', pos_detail_1: '自立', conjugated_form: '*' } : o;
  };
  for (let i = 0; i < toks.length; i++) {
    let n = i > 0 && toks[i - 1].pos_detail_1 === '数' ? 0 : Math.min(3, toks.length - i), text = '';
    for (; n > 0; n--) { text = toks.slice(i, i + n).map(surf).join(''); if (FIXED.has(text)) break; }
    if (!n) { out.push(say(toks[i], byContext(toks, i))); continue; }
    const r = FIXED.get(text)!, parts = r.split('|'), t = toks[i];
    if (n > 1 && parts.length === n) parts.forEach((x, k) => out.push(say(toks[i + k], x)));
    else if (n > 1) out.push(say({ ...t, surface_form: text, basic_form: text, pos: '名詞', pos_detail_1: '一般', conjugated_form: '*' }, parts.join('')));
    else out.push(say(t.pos_detail_1 === '固有名詞' ? { ...t, pos_detail_1: '一般' } : t, parts.join('')));   // 正義（人名 まさよし）→ せいぎ
    i += n - 1;
  }
  return out;
}

// 整行 → 片段陣列；tokenizer 可以是 kuromoji tokenizer 或已分好詞的 token 陣列
function annotate(tokenizer: Tokenizer | Token[], text: string) {
  text = text || '';
  if (!text) return [];
  const out: Ruby[] = [];
  const push = (seg: Ruby) => {
    const prev = out[out.length - 1];
    if (!seg.ruby && prev && !prev.ruby) prev.text += seg.text; else out.push(seg);
  };
  for (const t of fixTokens(Array.isArray(tokenizer) ? tokenizer : tokenizer.tokenize(text))) {
    for (const seg of align(t.surface_form, t.reading && t.reading !== '*' ? t.reading : null)) push(seg);
  }
  return out;
}

// 一個詞裡有使用者改過讀音的段（抱く 改的是「抱」）：用改過的讀音接起來；沒改過回傳 ''
function withFixes(surface: string, reading: string | null | undefined, fixes: Dict) {
  if (!reading || reading === '*') return '';
  const segs = align(surface, reading), hit = (s: Ruby) => s.ruby && Object.hasOwn(fixes, s.text) && fixes[s.text];
  return segs.some(hit) ? segs.map(s => hit(s) || s.ruby || s.text).join('') : '';
}

// 兩個寫法的讀音是不是同一個詞的：辛い／つらい 和 辛かっ／つらかっ 比漢字那一段（つら）
function sameWord(a: string, ra: string, b: string, rb: string) {
  if (a === b) return toHira(ra) === toHira(rb);
  const x = align(a, ra).filter(s => s.ruby), y = align(b, rb).filter(s => s.ruby), n = Math.min(x.length, y.length);
  return n > 0 && x.slice(0, n).every((s, k) => s.text === y[k].text && s.ruby === y[k].ruby);
}
// 同一個寫法有好幾種讀音（辛い＝つらい／からい，空＝そら／から）：照歌詞裡的讀音挑字典的哪一筆。
// data＝Jisho 的結果，word＝查的原形，cands＝[{ s: 寫法, r: 讀音 }]（前面的優先）。都對不上就是第一筆。
// 回傳 { i: 第幾筆, reading: 那一筆的讀音（字典沒有這個寫法就是 ''） }
function pickEntry(data: JishoEntry[] | null | undefined, word: string, cands: ({ s?: string; r?: string } | null | undefined)[] | null | undefined) {
  const pairs: { i: number; reading: string }[] = [];
  (Array.isArray(data) ? data : []).forEach((e, i) => ((e && e.japanese) || []).forEach((j: { word?: string; reading?: string } | null) => {
    if (j && j.word === word && j.reading) pairs.push({ i, reading: j.reading });
  }));
  for (const c of cands || []) {
    const hit = c && c.s && c.r && pairs.find(p => sameWord(word, p.reading, c.s!, c.r!));
    if (hit) return hit;
  }
  return pairs.find(p => p.i === 0) || { i: 0, reading: '' };
}

// kuromoji 遇到連續的表情符號（🎵🎵夢を…）會吃掉後面的字，位置也少算一格（它把一個表情符號當 1 個字，
// JS 字串算 2 個）：先把這些字切出來自己當一個詞，其他部分再交給它斷，最後重算位置。
// 斷詞出錯（例如奇怪的控制字元）時那一段原樣當一個詞，歌詞才不會整行變空白。
// 讀音在這裡就修正好：振假名、查字典、羅馬拼音、熟悉度用的都是同一份。
function tokenize(tk: Tokenizer, text: string) {
  const out: Token[] = [];
  let at = 1;
  const add = (t: Token) => { out.push({ ...t, word_position: at }); at += t.surface_form.length; };
  const plain = (s: string, pos: string) => add({ surface_form: s, basic_form: '*', pos, pos_detail_1: '一般', conjugated_form: '*' });
  for (const part of String(text || '').split(/([\ud800-\udfff]+)/)) {
    if (!part) continue;
    if (/^[\ud800-\udfff]/.test(part)) { plain(part, KANJI.test(part) ? '名詞' : '記号'); continue; }
    let toks = null;
    try { toks = tk.tokenize(part); } catch { /* 下面原樣當一個詞 */ }
    if (toks && toks.length) toks.forEach(add); else plain(part, '記号');
  }
  return fixTokens(out);
}

export { align, annotate, tokenize, fixTokens, withFixes, pickEntry, toHira, toKata };
