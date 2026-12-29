// 歌詞裡哪些詞要算進單字（跳過助詞、助動詞、一個假名、名字等），熟悉度、難度、預習、推薦共用
import type { Token } from './types.ts';

type Tok = Pick<Token, 'surface_form' | 'basic_form' | 'pos' | 'pos_detail_1'>;
const SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
const SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
const JP = /[ぁ-ゖァ-ヺ一-鿿々]/;
export const isKana = (s: string) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
export const baseOf = (t: Tok) => (t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form);
export function countable(t: Tok) {
  if (SKIP_POS.has(t.pos) || SKIP_DETAIL.has(t.pos_detail_1)) return false;
  const b = baseOf(t);
  return JP.test(b) && !(b.length < 2 && isKana(b));
}
