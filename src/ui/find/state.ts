// 找歌詞的狀態：正在找什麼、找到了哪些
import type { Found, Want } from '../../core/lrclib.ts';

/** 「找歌詞」列出來的結果；applied＝套用的是第幾筆（-1＝都不是） */
export const results = { list: [] as Found, applied: -1 };
/** 自動找歌詞的狀態 */
export const finder = {
  /** 這部影片找過了（失敗要重試時改回 null） */
  doneFor: null as string | null,
  /** 現在這部影片要找什麼；userPicked：使用者自己選了、改了歌詞 */
  want: null as { id: string; want: Want; author: string; userPicked: boolean } | null,
  /** 自動套用的那份歌詞（lyricSig）：使用者改過就不要再自動換 */
  appliedSig: null as string | null,
  /** 歌手欄的值是程式從標題猜的（不是使用者填的、YouTube Music 或 AI 認的）：搜尋時先只用歌名 */
  artistGuess: null as string | null,
  /** 正在找的有幾個（自動找、「找歌詞」分頁的搜尋） */
  busy: 0,
};
/** 使用者自己選了、改了歌詞：自動找歌詞不要再換掉 */
export function userPicked() { if (finder.want) finder.want.userPicked = true; }
export function resetFind() { results.list = []; results.applied = -1; finder.doneFor = null; finder.want = null; }
