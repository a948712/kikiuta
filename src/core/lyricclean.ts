// 整理日文歌詞：把附在日文後面的其他語言（中文翻譯、羅馬拼音、英文、韓文）拿掉，
// 中文的部分另外存成 { 日文: 中文 } 當中文翻譯用。
import type { Dict, Line } from './types.ts';

interface Tail { head: string; tail: string; kind: string; strong?: boolean }
export interface Cleaned { lines: Line[]; zh: Dict; removed: number }

const KANA = /[ぁ-ゖァ-ヺ]/;
const HAN_G = /[㐀-鿿豈-﫿]/g;
const LATIN_G = /[A-Za-zÀ-ž]/g;
const HANGUL = /[가-힣ᄀ-ᇿ]/;
const cnt = (s: unknown, re: RegExp) => (String(s).match(re) || []).length;

// 一段文字是什麼語言：ja（有假名）、zh（只有漢字沒有假名）、latin（羅馬拼音／英文）、ko、''（看不出來）
function langOf(raw: unknown): 'ja' | 'zh' | 'latin' | 'ko' | '' {
  const s = String(raw || '');
  if (KANA.test(s)) return 'ja';
  if (HANGUL.test(s)) return 'ko';
  const han = cnt(s, HAN_G), lat = cnt(s, LATIN_G);
  if (han && han >= lat) return 'zh';
  if (lat >= 2) return 'latin';
  return '';
}
const isForeign = (s: unknown) => ['zh', 'latin', 'ko'].includes(langOf(s));
// 只有中文會用、日文幾乎不用的字（繁簡都算）。日文歌詞常有「愛してる 永遠」這種空格後面接純漢字詞，
// 不能光看「有漢字沒假名」就當成中文翻譯
// 「誰」日文也很常用（君は誰）、「的」日文會接在詞後面（運命的），都不能單獨當成中文的證據：
// 「的」只有在句子中間（我的心、你的笑容）才算；「誰」不算（中文的「你是誰」本來就會有別的中文字）
const ZH_ONLY_STRICT = /[你妳您們们這这說说沒没會么麼嗎吗吧呢讓让從从還还來裡對个啊哪谁]/;
const core = (s: unknown) => String(s || '').replace(/[\s\p{P}\p{S}]+/gu, '');   // 去掉空白和標點後的字
const zhStrict = (s: unknown) => { const t = core(s); return ZH_ONLY_STRICT.test(t) || /的(?!$)/.test(t); };
// 純漢字的一段像不像中文翻譯：有中文專用字，或夠長（日文歌詞空格後很少接 6 個字以上的純漢字）
const zhLike = (s: unknown) => zhStrict(s) || core(s).length >= 6;

// 這份歌詞的日文程度（0～1）：有假名的行佔多少
function jaRatio(text: unknown) {
  const ls = String(text || '').replace(/\[[^\][]*\]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!ls.length) return 0;
  return ls.filter(l => KANA.test(l)).length / ls.length;
}

const unwrap = (s: unknown) => String(s || '').trim().replace(/^[【\[［（(「『]\s*|\s*[】\]］）)」』]$/g, '').trim();
const wordCount = (s: unknown) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
// 看起來像羅馬拼音（kimi no na wa）而不是英文歌詞（I love you）：七成以上的詞符合日文音節
// （tsu 只能有一種拆法，不然「tsutsutsu…」這種很長的詞，組合數會爆炸）
const ROMAJI_WORD = /^((ky|gy|sh|ch|ny|hy|by|py|my|ry|ts|[kgsztdnhbpmyrwjf])?[aiueoāīūēô]|n(?![aiueoy])|(?!ts[aiueoāīūēô])[kstpgdbcmz](?=[kstpgdbcmz]))+$/i;
function isRomaji(s: unknown) {
  const ws = String(s || '').toLowerCase().replace(/[^a-zāīūēô\s'-]/g, ' ').split(/[\s'-]+/).filter(Boolean);
  if (ws.length < 2) return false;
  return ws.filter(w => ROMAJI_WORD.test(w)).length >= ws.length * 0.7;
}

// 一行日文後面有沒有附帶別的語言 → { head, tail, strong }（strong：用【】包起來，幾乎一定是翻譯）
function splitTail(text: unknown): Tail | null {
  const t = String(text || '').trim();
  // 超長的一行不是正常歌詞，不拆（下面的比對都要反覆檢查後半段，太長會讓畫面卡住）
  if (t.length > 2000) return null;
  let m = t.match(/^(.*?\S)\s*[【［\[]([^】］\]]+)[】］\]]\s*$/);
  if (m && KANA.test(m[1]) && isForeign(m[2])) return { head: m[1].trim(), tail: m[2].trim(), strong: true, kind: 'br' };
  m = t.match(/^(.*?\S)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m && KANA.test(m[1]) && isForeign(m[2])) {
    const lang = langOf(m[2]);
    // 括號裡若是短英文和聲（如 (Yeah) / (Oh) / (Forever)），不要當翻譯刪掉
    if (lang !== 'latin' || wordCount(m[2]) >= 2 || m[2].trim().length >= 12) {
      return { head: m[1].trim(), tail: m[2].trim(), kind: 'paren' };
    }
  }
  // 用 /、｜、兩個以上空白、全形空白、一個空白隔開：從左邊找第一個「後面完全沒有假名」的切點
  // 切點後面不能有假名：直接從最後一個假名之後開始找，前面的切點一定不成立
  let lastKana = -1;
  for (let i = t.length - 1; i >= 0; i--) if (KANA.test(t[i])) { lastKana = i; break; }
  if (lastKana < 0) return null;
  const re = /\s*[／/|｜]\s*|\s{2,}|　+|\s/g;
  re.lastIndex = lastKana + 1;
  let mm;
  while ((mm = re.exec(t))) {
    const head = t.slice(0, mm.index), tail = t.slice(mm.index + mm[0].length);
    if (!tail) break;
    if (KANA.test(head) && !KANA.test(tail) && isForeign(tail)) {
      const kind = /[／/|｜]/.test(mm[0]) ? 'slash' : mm[0] === ' ' ? 'space' : 'space2';
      // 單純一個空白後面只接 1~2 個英文詞（例如「君の heart」「my dream」），屬於日英混寫歌詞，不切掉
      // 3 個詞以上也要看起來像羅馬拼音才切（「夢の中 we can fly high」是英文歌詞，不是翻譯）
      if (kind === 'space' && langOf(tail) === 'latin' && (wordCount(tail) < 3 || !isRomaji(tail))) continue;
      // 空白後面接純漢字：要像中文句子才算翻譯（「愛してる 永遠」「走り出す 明日」是日文歌詞本身）
      if (kind !== 'slash' && langOf(tail) === 'zh' && !zhLike(unwrap(tail))) continue;
      return { head: head.trim(), tail: unwrap(tail), kind };
    }
  }
  return null;
}

// lines: [{time, text}] → { lines, zh: {日文: 中文}, removed: 拿掉幾行／幾段 }
function clean(lines: Line[]): Cleaned {
  const out: Cleaned = { lines, zh: {}, removed: 0 };
  if (!lines || !lines.length) return out;
  const jaIdx = lines.map((l, i) => (KANA.test(l.text || '') ? i : -1)).filter(i => i >= 0);
  if (jaIdx.length < 2 || jaIdx.length < lines.filter(l => (l.text || '').trim()).length * 0.3) return out;   // 不是日文歌詞

  // ① 同一行後面附帶的翻譯
  // 只採用這首歌裡最常見的那種寫法（例如都是「日文 / 拼音」），避免把正常的「君と 永遠」也切掉
  const tails = lines.map(l => splitTail(l.text));
  const kinds: Record<string, number> = {};
  tails.forEach(t => { if (t) kinds[t.kind] = (kinds[t.kind] || 0) + 1; });
  const [mainKind, nTail] = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0] || ['', 0];
  const useTail = nTail >= Math.max(2, jaIdx.length * 0.3);

  // ② 日文的下一行是翻譯（時間相同或差不到 1 秒；沒時間軸的就看順序）
  const pairOf = lines.map(() => -1);
  const sameT = (a: Line, b: Line) => a.time !== null && b.time !== null && Math.abs(b.time - a.time) < 0.05;
  for (let i = 1; i < lines.length; i++) {
    const b = lines[i];
    // 日文、拼音、中文三行一組：上一行是另一種語言的翻譯時，跟它同一句日文
    const p = pairOf[i - 1] >= 0 && langOf(lines[i - 1].text) !== langOf(b.text) ? pairOf[i - 1] : i - 1;
    const a = lines[p];
    if (!KANA.test(a.text || '') || !isForeign(b.text)) continue;
    if (a.time !== null && b.time !== null && Math.abs(b.time - a.time) > 1) continue;
    // 下一行是很短的純漢字（「永遠」「桜吹雪」）：多半是日文歌詞本身，不是翻譯（標同一個時間的還是翻譯）
    if (langOf(b.text) === 'zh' && core(b.text).length <= 3 && !zhStrict(b.text) && !sameT(a, b)) continue;
    // 英文行：只有同一個時間點（翻譯標同一時間）或明顯是羅馬拼音才當成翻譯，避免刪掉正常的英文副歌
    if (langOf(b.text) === 'latin' && !isRomaji(b.text) && !sameT(a, b)) continue;
    pairOf[i] = p;
  }
  const nPair = new Set(pairOf.filter(x => x >= 0)).size;   // 幾句日文有翻譯（三行一組的只算一次）
  const usePair = nPair >= Math.max(2, jaIdx.length * 0.3);
  // 確定是「日文一行、翻譯一行」而且翻譯都標同一個時間：整行英文、整行漢字的歌詞（I love you、桜吹雪）下面的中文也是翻譯
  if (usePair && new Set(pairOf.filter((x, i) => x >= 0 && sameT(lines[x], lines[i]))).size >= nPair * 0.8) {
    for (let i = 1; i < lines.length; i++) {
      if (pairOf[i] < 0 && pairOf[i - 1] < 0 && langOf(lines[i].text) === 'zh' && isForeign(lines[i - 1].text) && sameT(lines[i - 1], lines[i])) pairOf[i] = i - 1;
    }
  }
  // 只有少數幾行用【】包起來的：中文要像句子才算翻譯，「夢を見ていた 【間奏】」「【合唱】」這種標記照原樣留著
  const strong = (t: Tail | null) => !!t && t.strong && (langOf(t.tail) !== 'zh' || zhLike(t.tail));
  if (!useTail && !usePair && !tails.some(strong)) return out;

  const zh: Dict = {};
  const addZh = (ja: string, z: string) => {
    ja = ja.trim(); z = unwrap(z);
    if (!ja || !z || langOf(z) !== 'zh') return;
    if (!zh[ja]) zh[ja] = z;
  };
  const res: Line[] = [];
  lines.forEach((l, i) => {
    if (usePair && pairOf[i] >= 0) {
      const prev = res.length && res[res.length - 1];
      if (prev) addZh(prev.text, l.text);
      out.removed++;
      return;
    }
    const t = tails[i];
    if (t && ((useTail && t.kind === mainKind) || strong(t))) {
      res.push({ time: l.time, text: t.head });
      addZh(t.head, t.tail);
      out.removed++;
      return;
    }
    res.push(l);
  });
  out.lines = res;
  out.zh = zh;
  return out;
}

// 附的翻譯有沒有蓋到一半以上的日文行（整行英文沒有翻譯不算缺）。不到一半就不能當成整首的翻譯
function enough(texts: readonly (string | null | undefined)[], zh: Dict) {
  const ja = [...new Set(texts.map(t => String(t || '').trim()))].filter(t => KANA.test(t));
  return ja.filter(t => zh[t]).length * 2 >= ja.length;
}

export { langOf, jaRatio, splitTail, clean, isRomaji, zhLike, enough };
