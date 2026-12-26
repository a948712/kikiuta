import type { Line } from '../core/types.ts';
import { App } from './base/bus.ts';

/** 現在這首歌。整個程式共用同一份；換歌（loadVideo）、換歌詞（setLines）時改的是裡面的欄位 */
export const song = {
  /** YouTube 影片 ID；還沒載入是 null */
  id: null as string | null,
  lines: [] as Line[],
  /** 時間微調（秒）：正數＝歌詞延後顯示 */
  offset: 0,
  /** 使用者改過歌詞／時間、還沒存進歌曲清單（自動找到的歌詞不算，下次會再自動找） */
  dirty: false,
  /** 影片載入的時間（lyricsPending 用） */
  loadedAt: 0,
  /** 正在打拍對時（tapsync.ts）：歌詞先停著不跟著播，段落重複、每行暫停也先不管 */
  tapping: false,
};
/** 使用者改了歌詞或時間：換歌前要存；還在自動找的歌詞也不要再蓋掉（'edited'） */
export function markDirty() { if (song.id && song.lines.length) song.dirty = true; App.emit('edited'); }
export const lyricSig = () => song.lines.length + ':' + song.lines.map(l => l.text || '').join('|').slice(0, 300);
// 有沒有真正的歌詞（不是空陣列、也不是只有空白行）
export const hasLyrics = () => song.lines.some(l => (l.text || '').trim());
/** 每一行的文字 */
export const lyricTexts = () => song.lines.map(l => l.text || '');
