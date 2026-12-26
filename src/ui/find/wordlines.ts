import * as Lyricsfile from '../../core/lyricsfile.ts';

// LRCLIB 的結果如果附了 Lyricsfile 而且有逐字時間，就用它（演唱進度可以一個字一個字照實際時間亮）
export function foundWordLines(r) {
  if (!r || typeof r.lyricsfile !== 'string' || !r.lyricsfile.trim() || r.lyricsfile.length > 2e6) return null;
  if (r._lfLines !== undefined) return r._lfLines;
  let out = null;
  try { const p = Lyricsfile.parse(r.lyricsfile); if (p.wordLines && p.lines.length) out = p.lines; } catch { /* 讀不懂就照舊用 LRC */ }
  Object.defineProperty(r, '_lfLines', { value: out, enumerable: false, writable: true });
  return out;
}
