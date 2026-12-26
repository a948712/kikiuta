// 查到的字典結果裡，這句歌詞用的是哪一筆、唸什麼
import * as Furigana from '../../core/furigana.ts';

// 這個詞在這句唸什麼 → 是字典的哪一筆。前面的優先：自己改過的讀音 → AI 看整句判斷的 → 斷詞的讀音
export function pickSense(ctx) {
  const w = ctx.word, ai = ctx.ai || {}, base = ctx.lookWord || w.basic;
  const here = { s: w.surface, r: w.reading };
  const byAi = [!ai.base || ai.base === base ? { s: base, r: ai.reading } : null, { s: ai.word || w.surface, r: ai.surfaceReading }];
  return Furigana.pickEntry(ctx.jisho, base, w.own ? [here, ...byAi] : [...byAi, here]);
}
// 這個字典小視窗裡的詞，原形的讀音是什麼（字典裡跟歌詞唸法一樣的那個讀音）
export function readingFor(ctx) {
  return pickSense(ctx).reading || ((ctx.lookWord || ctx.word.basic) === ctx.word.surface ? ctx.word.reading : '') || '';
}
