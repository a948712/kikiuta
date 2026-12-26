// 羅馬拼音：假名 → 羅馬字（平文式為主，長音照假名寫：とうきょう → toukyou，方便對照歌詞發音）。
// 整行用 kuromoji 的斷詞結果轉，詞跟詞之間空一格；助詞「は／へ／を」唸 wa／e／o。
import type { Token } from './types.ts';

export type RomajiToken = Pick<Token, 'surface_form' | 'pos'> & Partial<Token>;
interface Group { text?: string; kana?: string; tail?: string }

const BASE: Record<string, string | undefined> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n', ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa', ゕ: 'ka', ゖ: 'ke',
};
// 兩個字一組的拗音、外來語音
const PAIR: Record<string, string | undefined> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho', しぇ: 'she', じゃ: 'ja', じゅ: 'ju', じょ: 'jo', じぇ: 'je',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', ちぇ: 'che', ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo', ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', ふゅ: 'fyu',
  てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du', でゅ: 'dyu', てゅ: 'tyu',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo', ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
  つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso', いぇ: 'ye',
};
const toHira = (s: unknown) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

// 假名字串 → 羅馬字；不是假名的字照原樣留下
function kana(s: string) {
  const h = toHira(s);
  let out = '', sokuon = false, afterN = false;
  for (let i = 0; i < h.length; i++) {
    const c = h[i];
    if (c === 'っ') { sokuon = true; afterN = false; continue; }
    if (c === 'ー') { const m = out.match(/[aeiou]$/); if (m) out += m[0]; afterN = false; continue; }
    let r = PAIR[h.slice(i, i + 2)];
    if (r) i++;
    else r = BASE[c];
    if (r === undefined) { sokuon = false; afterN = false; out += c; continue; }
    // 促音：重複下一個子音（ch 前面寫 t：matcha）；句尾的促音（「あっ」）不唸出來
    if (sokuon) { out += r.startsWith('ch') ? 't' : /^[aeiou]/.test(r) ? '' : r[0]; sokuon = false; }
    // ん 後面接母音或 y：加 ' 分開（きんえん kin'en、こんや kon'ya）
    if (afterN && /^[aeiouy]/.test(r)) out += "'";
    out += r;
    afterN = c === 'ん';
  }
  return out;
}

// 詞裡面的「は／へ」唸 wa／e 的（こんにちは、それでは、または）：字典的發音欄寫 ワ／エ，照發音改；其他字照讀音
const said = (r: string, p: string | undefined) => (p && p.length === r.length
  ? [...r].map((c, i) => ((c === 'ハ' && p[i] === 'ワ') || (c === 'ヘ' && p[i] === 'エ') ? p[i] : c)).join('') : r);
const ATTACH_POS = new Set(['助動詞']);
const PUNCT = /^[\p{P}\p{S}]+$/u;
const punct = (s: string) => s.replace(/[、，]/g, ',').replace(/[。．]/g, '.').replace(/！/g, '!').replace(/？/g, '?')
  .replace(/[「」『』（）()【】〈〉《》・…〜～♪]/g, '');
// kuromoji token 陣列 → 一行羅馬字
// fix(surface, token) 可回傳修正後的讀音（熟字訓、使用者改過的讀音）
function fromTokens(tokens: readonly RomajiToken[], fix?: (surface: string, token: RomajiToken) => string | null | undefined) {
  // 先把要黏在一起的詞合成一組（讀音接起來再轉，促音才不會斷在兩個詞中間：食べたかった → tabetakatta）
  const groups: Group[] = [];   // { kana } 或 { text }（不是日文、標點）
  for (const t of tokens || []) {
    const surf = t.surface_form || '';
    if (!surf.trim()) continue;
    if (PUNCT.test(surf)) {
      const p = punct(surf);
      if (p && groups.length) groups[groups.length - 1].tail = (groups[groups.length - 1].tail || '') + p;
      continue;
    }
    let reading = (fix && fix(surf, t)) || (t.reading && t.reading !== '*' ? said(t.reading, t.pronunciation) : '');
    if (!reading && /^[ぁ-ゖァ-ヺー]+$/.test(surf)) reading = surf;
    if (!reading) { groups.push({ text: surf.normalize('NFKC') }); continue; }
    if (t.pos === '助詞' && (surf === 'は' || surf === 'へ' || surf === 'を')) { groups.push({ text: surf === 'は' ? 'wa' : surf === 'へ' ? 'e' : 'o' }); continue; }
    const last = groups[groups.length - 1];
    // 助動詞、接續助詞「て／で」、補助動詞（非自立）、接尾詞黏在前一個詞後面：aishiteiru、tabetakatta
    const attach = last && last.kana !== undefined && !last.tail && (
      ATTACH_POS.has(t.pos)
      || (t.pos === '助詞' && t.pos_detail_1 === '接続助詞' && (surf === 'て' || surf === 'で'))
      || (t.pos === '助詞' && /[っッ]$/.test(last.kana))   // 行っ|ちゃ、走っ|たり：分開的話促音會不見
      || (t.pos_detail_1 === '非自立' && t.pos === '動詞')
      || t.pos_detail_1 === '接尾');
    if (attach) last.kana! += reading; else groups.push({ kana: reading });
  }
  return groups.map(g => (g.kana !== undefined ? kana(g.kana) : g.text) + (g.tail || ''))
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export { kana, fromTokens };
