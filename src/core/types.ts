// 三個版本（電腦、手機網頁、擴充功能）共用的資料形狀。存在使用者電腦上的檔案也是這個樣子，改之前要想好怎麼讀舊資料。

/** 逐字時間：t、e 是從這一行開始算的秒數；e＝null 表示唱到下一個字為止 */
export interface Word { text: string; t: number; e: number | null }

/** 一行歌詞；time＝null 表示還沒有對時 */
export interface Line { time: number | null; text: string; words?: Word[] }

/** 日文原句 → 中文 */
export type Dict = Record<string, string>;

/** 斷詞的結果（欄位名稱跟 kuromoji 一樣） */
export interface Token {
  surface_form: string;
  basic_form: string;
  pos: string;
  pos_detail_1: string;
  conjugated_form: string;
  word_position?: number;
  reading?: string;
  pronunciation?: string;
}
export interface Tokenizer { tokenize(text: string): Token[] }

/** 一小段字和它的讀音 */
export interface Ruby { text: string; ruby?: string }

/** 影片字幕的一句：s、e 是秒 */
export interface Cue { s: number; e: number; text: string }

/** LRCLIB 的一筆歌詞（YouTube Music、影片字幕找到的也整理成一樣的形狀） */
export interface LyricRecord {
  id: number | string;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  /** 使用者指定的來源：固定排第一 */
  pin?: boolean;
  /** 用拼音找到的，數字是對上的程度 */
  roma?: number;
  ja?: boolean;
  nameOk?: boolean;
  /** 跟影片差幾秒 */
  diff?: number | null;
  /** 歌詞裡附了別的語言（畫面列出來的時候才算） */
  mixed?: boolean;
  print?: string;
  // ---- 不是 LRCLIB 來的 ----
  /** 從哪裡找到的：YouTube Music、影片字幕 */
  src?: 'ytm' | 'cc';
  /** YouTube Music：影片種類（ATV 歌曲版、OMV 官方 MV）、歌詞提供者 */
  ytmType?: string; ytmSource?: string;
  /** 影片字幕：ja＝日文字幕直接當歌詞；time＝歌詞來自 baseSrc，只用字幕的時間（ccHow：怎麼對上的） */
  ccKind?: 'ja' | 'time'; ccTrack?: string; ccHow?: string; baseSrc?: 'ytm' | 'lrclib';
}

/** 單字卡 */
export interface Card {
  w: string; r?: string; m?: string; note?: string; k?: string;
  added?: number; upd?: number; due?: number; ivl?: number; ease?: number; reps?: number; lapses?: number;
  [extra: string]: unknown;
}
