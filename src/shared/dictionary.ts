// 查字典：Jisho（連不上時改用 Jotoba）＋ Google 翻譯。電腦版、手機版、擴充功能共用，差別只在怎麼連線
import { pickEntry, toHira } from '../core/furigana.ts';

export interface JishoEntry {
  slug: string; is_common: boolean; jlpt: string[];
  japanese: { word?: string; reading?: string }[];
  senses: { english_definitions: string[]; parts_of_speech: string[] }[];
}

/** 翻成繁體中文；sl 只有日文（預設）和英文 */
export const googleZhUrl = (text: string | null, sl: string | null, max = 2000) => 'https://translate.googleapis.com/translate_a/single?'
  + new URLSearchParams({ client: 'gtx', sl: sl === 'en' ? 'en' : 'ja', tl: 'zh-TW', hl: 'zh-TW', q: String(text || '').slice(0, max) }) + '&dt=t&dt=bd';
/** 唸出一個日文單字（MP3）。電腦或手機自己沒有日文語音時才用 */
export const googleTtsUrl = (text: string | null) => 'https://translate.googleapis.com/translate_tts?'
  + new URLSearchParams({ ie: 'UTF-8', client: 'gtx', tl: 'ja', q: String(text || '').slice(0, 60) });

// Jotoba 的詞性寫法換成 Jisho 的英文詞性（畫面再翻成中文）
const POS_STR: Record<string, string> = { Adverb: 'Adverb', AdverbTo: 'Adverb', Particle: 'Particle', Expr: 'Expressions', Pronoun: 'Pronoun',
  Conjungation: 'Conjunction', Conjunction: 'Conjunction', Interjection: 'Interjection', Suffix: 'Suffix', Prefix: 'Prefix',
  Counter: 'Counter', Numeric: 'Numeric', Auxilary: 'Auxiliary', Auxiliary: 'Auxiliary', AuxilaryVerb: 'Auxiliary verb',
  AuxiliaryVerb: 'Auxiliary verb', AuxilaryAdj: 'Auxiliary adjective', AuxiliaryAdj: 'Auxiliary adjective', Copula: 'Auxiliary verb' };
function jpos(p: any): string {
  if (typeof p === 'string') return POS_STR[p] || p;
  const [k, v] = (Object.entries(p || {})[0] || ['', '']) as [string, any];
  const s = typeof v === 'string' ? v : (v && Object.keys(v)[0]) || '';
  if (k === 'Noun') return 'Noun';
  if (k === 'Verb') {
    if (s.startsWith('Godan')) return 'Godan verb';
    return ({ Ichidan: 'Ichidan verb', IchidanKureru: 'Ichidan verb', Intransitive: 'Intransitive verb', Transitive: 'Transitive verb',
      Kuru: 'Kuru verb', Irregular: 'Suru verb', Suru: 'Suru verb' } as Record<string, string>)[s] || 'Verb';
  }
  if (k === 'Adjective') return ({ Keiyoushi: 'I-adjective', Ii: 'I-adjective', Na: 'Na-adjective', No: 'No-adjective',
    PreNoun: 'Pre-noun adjectival', PrenounAdjectival: 'Pre-noun adjectival' } as Record<string, string>)[s] || 'Adjective';
  return POS_STR[k] || k;
}
/** 查 Jotoba（跟 Jisho 一樣是 JMdict，瀏覽器可以直接連），換成 Jisho 的格式 */
export async function jotoba(word: string, fetchFn: typeof fetch = fetch): Promise<{ data: JishoEntry[] }> {
  const r = await fetchFn('https://jotoba.de/api/search/words', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: word, language: 'English', no_english: false }),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return {
    data: (j.words || []).slice(0, 8).map((w: any) => {
      const rd = w.reading || {};
      return {
        slug: rd.kanji || rd.kana || '',
        is_common: !!w.common,
        jlpt: [],
        japanese: [rd.kanji ? { word: rd.kanji, reading: rd.kana } : { reading: rd.kana }],
        senses: (w.senses || []).filter((s: any) => !s.language || s.language === 'English')
          .map((s: any) => ({ english_definitions: s.glosses || [], parts_of_speech: (s.pos || []).map(jpos) })),
      };
    }),
  };
}

// ---- Google 翻譯的回應 ----
export interface ZhResult { text: string; dict: { pos: string; terms: string[] }[] }
export const parseGoogleZh = (d: any): ZhResult => ({
  text: Array.isArray(d?.[0]) ? d[0].map((x: any) => x?.[0] || '').join('') : '',
  dict: Array.isArray(d?.[1]) ? d[1].filter((e: any) => Array.isArray(e?.[1])).map((e: any) => ({ pos: String(e[0] || ''), terms: e[1].slice(0, 6) })) : [],
});

// ---- 詞性 ----
const POS_ZH: [string, string][] = [
  ['Noun', '名詞'], ['Godan verb', '五段動詞'], ['Ichidan verb', '一段動詞'], ['Suru verb', 'する動詞'],
  ['Kuru verb', 'くる動詞'], ['Transitive verb', '他動詞'], ['Intransitive verb', '自動詞'],
  ['I-adjective', 'い形容詞'], ['Na-adjective', 'な形容詞'], ['No-adjective', '可接「の」'],
  ['Pre-noun adjectival', '連體詞'], ['Adverb', '副詞'], ['Particle', '助詞'], ['Auxiliary verb', '助動詞'],
  ['Auxiliary adjective', '補助形容詞'], ['Expressions', '慣用語'], ['Pronoun', '代名詞'], ['Conjunction', '連接詞'],
  ['Interjection', '感嘆詞'], ['Suffix', '接尾詞'], ['Prefix', '接頭詞'], ['Counter', '量詞'], ['Numeric', '數詞'],
  ['Place', '地名'], ['Wikipedia definition', '維基百科'], ['Auxiliary', '補助'],
];
export const posZh = (p: string) => POS_ZH.find(([en]) => p.startsWith(en))?.[1] ?? p;

// ---- 查一個詞 ----
/** 歌詞裡的一個詞。own：讀音是使用者自己改的 */
export interface DictWord { surface: string; basic: string; reading?: string; pos?: string; own?: boolean }
export type JishoResult = JishoEntry[] | { error: string };
export interface Lookup {
  jisho: JishoResult; zh: ZhResult | null;
  /** 英文解釋的中文：'第幾筆:第幾個意思' */
  zhSenses: Record<string, string> | null;
  /** 真正拿去查的詞（可能形會換成原本的動詞） */
  lookWord: string; note: string;
  /** 照歌詞的讀音，把原本第幾筆移到最前面 */
  moved: number;
  /** 英文解釋的中文還在翻 */
  pending: boolean;
}
export interface DictSource {
  jisho(word: string): Promise<JishoResult>;
  /** null：設定不顯示中文 */
  zh: ((text: string, sl?: 'ja' | 'en') => Promise<ZhResult | null>) | null;
}

const hasKanji = (s: string) => /[一-鿿]/.test(s);
/** 字形或讀音完全相同的排前面（避免「踊れる」跑出「踊らされる」） */
export function exactFirst<T extends JishoResult>(data: T, word: string): T {
  if (!Array.isArray(data)) return data;
  const same = (r?: string) => !!r && toHira(r) === toHira(word);
  const hit = (e: JishoEntry) => (e.japanese || []).some(j => j.word === word || (same(j.reading) && (!j.word || !hasKanji(word))));
  return [...data.filter(hit), ...data.filter(e => !hit(e))] as T;
}
export const hasExact = (data: JishoResult, word: string) => Array.isArray(data) && data.length > 0
  && (exactFirst(data, word)[0]!.japanese || []).some(j => j.word === word || (!!j.reading && toHira(j.reading) === toHira(word)));

const E2U: Record<string, string> = { え: 'う', け: 'く', げ: 'ぐ', せ: 'す', て: 'つ', ね: 'ぬ', べ: 'ぶ', め: 'む', れ: 'る' };
/** 可能形（踊れる、書ける）→ 原本的五段動詞（踊る、書く） */
export function potentialBase(w: DictWord) {
  if (w.pos !== '動詞' || !/[えけげせてねべめれ]る$/.test(w.basic)) return null;
  return w.basic.slice(0, -2) + E2U[w.basic.at(-2)!];
}

/** onBase：字典先好了就先顯示，英文解釋的中文等一下再補 */
export async function lookupWord(w: DictWord, src: DictSource, onBase?: (r: Lookup) => void): Promise<Lookup> {
  let word = w.basic || w.surface, note = '';
  let [jisho, zh] = await Promise.all([src.jisho(word), src.zh ? src.zh(word) : null]);
  const base = hasExact(jisho, word) ? null : potentialBase(w);
  if (base) {
    const j2 = await src.jisho(base);
    if (hasExact(j2, base)) {
      jisho = j2; note = `「${word}」是「${base}」的可能形（會～、能～）`; word = base;
      if (src.zh) zh = (await src.zh(base)) || zh;
    }
  }
  jisho = exactFirst(jisho, word);
  // 同一個寫法有好幾種讀音（辛い＝からい／つらい）：跟歌詞唸法一樣的那一筆排到最前面。
  // Google 只看得到寫法，翻的是最常見的那個意思，所以不用它的，中文意思改用這一筆自己的解釋
  const list = Array.isArray(jisho) ? jisho : [];
  const moved = pickEntry(list, word, [{ s: w.surface, r: w.reading }]).i;
  if (moved) { jisho = [list[moved]!, ...list.filter((_, k) => k !== moved)]; zh = null; }
  const out: Lookup = { jisho, zh, zhSenses: null, lookWord: word, note, moved, pending: !!src.zh && list.length > 0 };
  if (onBase) onBase({ ...out });
  if (out.pending) out.zhSenses = await translateSenses(jisho as JishoEntry[], src.zh!);
  out.pending = false;
  return out;
}
/** 英文解釋翻成中文（前 3 筆、每筆前 4 個意思，一次送出） */
async function translateSenses(entries: JishoEntry[], zh: NonNullable<DictSource['zh']>) {
  const defs = entries.slice(0, 3).flatMap((e, i) => (e.senses || []).slice(0, 4).map((s, k) => ({ at: `${i}:${k}`, en: (s.english_definitions || []).join('; ').replace(/\n/g, ' ') })));
  if (!defs.length) return null;
  const lines = (await zh(defs.map(d => d.en).join('\n'), 'en'))?.text.split('\n') || [];
  return lines.length === defs.length ? Object.fromEntries(defs.map((d, n) => [d.at, lines[n]!.trim()])) : null;
}

/** 請 AI 校驗字典時附上的字典結果（/ai/dict） */
export function aiDictResult(r?: Partial<Pick<Lookup, 'jisho' | 'zh' | 'lookWord'>> | null) {
  const jisho = (Array.isArray(r?.jisho) ? r.jisho : []).slice(0, 3).map((e) => {
    const jp = e.japanese?.[0] || {};
    return { word: jp.word || jp.reading || e.slug, reading: jp.reading || '', senses: (e.senses || []).slice(0, 4).map(s => (s.english_definitions || []).join('; ')) };
  });
  const dict = r?.zh?.dict || [];
  return { lookWord: r?.lookWord, jisho, zh: dict.length ? dict.slice(0, 3).map(d => d.terms.slice(0, 4).join('、')).join('；') : r?.zh?.text || '' };
}
