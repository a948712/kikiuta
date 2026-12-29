// 拆開一個詞的漢字：意思、音讀、訓讀、大概的等級。資料（kanji.ts，約 310 KB）由呼叫的人傳進來，才能晚一點再載入
import { toKata } from './furigana.ts';

export interface KanjiInfo { k: string; jl: number; on: string[]; kun: string[]; en: string }
const HAN = /\p{Script=Han}/u;
/** 詞裡的漢字，重複的只算一次（人々 的 々 不是字） */
export const kanjiOf = (text: string) => [...new Set([...String(text || '')].filter((c) => HAN.test(c) && c !== '々' && c !== '〆'))];
export function findKanji(data: string, k: string): KanjiInfo | null {
  const at = data.indexOf('\n' + k + '|');
  if (at < 0) return null;
  const [, jl, on, kun, en] = data.slice(at + 1, data.indexOf('\n', at + 1)).split('|');
  const list = (s = '') => s.split(' ').filter(Boolean);
  return {
    k, jl: Number(jl) || 0, on: list(on).map(toKata), en: en || '',
    // おも.う → おも（う）：括號裡是送假名
    kun: list(kun).map((x) => x.replace(/\.(.+)$/, '（$1）')),
  };
}
