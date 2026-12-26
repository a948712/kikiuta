// 一個詞的 JLPT 等級（5 = N5 … 1 = N1，0 = 表裡沒有）。單字表（jlpt.ts，約 210 KB）由呼叫的人傳進來，才能晚一點再載入
import { toHira } from './furigana.ts';
import type { JLPT } from './jlpt.ts';
import type { Token } from './types.ts';

type Table = typeof JLPT;
const SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
const SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
const isKana = (s: string) => /^[ぁ-ゖァ-ヺー]+$/.test(s);

export const levelOfWord = (table: Table, base: string, surface = '') =>
  table.W[base] || table.W[surface] || (isKana(base) ? table.K[toHira(base)] : 0) || 0;

export function levelOfToken(table: Table, t: Pick<Token, 'surface_form' | 'basic_form' | 'pos' | 'pos_detail_1'>) {
  if (SKIP_POS.has(t.pos) || SKIP_DETAIL.has(t.pos_detail_1)) return 0;
  const base = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
  if (base.length < 2 && isKana(base)) return 0;   // 一個假名的詞太容易認錯
  return levelOfWord(table, base, t.surface_form);
}
