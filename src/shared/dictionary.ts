// 字典和 Google 翻譯的網址、格式。Jisho 連不上時改用 Jotoba
export interface JishoEntry {
  slug: string; is_common: boolean; jlpt: string[];
  japanese: { word?: string; reading?: string }[];
  senses: { english_definitions: string[]; parts_of_speech: string[] }[];
}

/** 翻成繁體中文；sl 只有日文（預設）和英文 */
export const googleZhUrl = (text: string | null, sl: string | null, max = 2000) => 'https://translate.googleapis.com/translate_a/single?'
  + new URLSearchParams({ client: 'gtx', sl: sl === 'en' ? 'en' : 'ja', tl: 'zh-TW', hl: 'zh-TW', q: String(text || '').slice(0, max) }) + '&dt=t&dt=bd';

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
