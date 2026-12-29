// 推薦下一首歌：從歌單池挑「生字不會太多、也不會全都會」的歌（純函式，有單元測試）
export type Known = 'known' | 'learning' | 'unknown';
export interface PoolSong { id: string; title: string; artist: string; words: string[] }
export interface Pick extends Omit<PoolSong, 'words'> { unk: number; learning: number; known: number; total: number }

/** 一首歌大約學這麼多個新字最剛好（預習一次最多列 20 個） */
export const GOOD_NEW = 12;
/**
 * 新字離 12 個越遠、會的字比例越低，排越後面。剛開始學的人每首歌生字都很多，自然會先推薦最少的。
 * 正在學的字這首歌也有：多聽幾次剛好複習，稍微往前排。
 */
const cost = (p: Pick) => Math.abs(p.unk - GOOD_NEW) + 40 * (p.unk / p.total) - Math.min(5, p.learning) * 0.6;
export function recommend(pool: PoolSong[], statusOf: (word: string) => Known, skip: (id: string) => boolean, max = 20): Pick[] {
  const list = pool.filter((s) => !skip(s.id)).map(({ words, ...s }): Pick => {
    const n = { known: 0, learning: 0, unknown: 0 };
    for (const w of words) n[statusOf(w)]++;
    return { ...s, unk: n.unknown, learning: n.learning, known: n.known, total: words.length };
  });
  return list.filter((p) => p.total && p.unk >= 3).map((p) => [cost(p), p] as const).sort((a, b) => a[0] - b[0]).slice(0, max).map((x) => x[1]);
}
