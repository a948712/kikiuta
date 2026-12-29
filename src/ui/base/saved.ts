// 存在使用者電腦（手機版是瀏覽器）裡的每一筆資料，長什麼樣子。
// 這些是使用者的歌單、單字本和學習紀錄：欄位只能加、不能改意思，不然舊資料會讀錯。
// store 的 get／peek／set／put 都照這張表檢查，鍵打錯字、型別不對，檢查時就會發現。
import type { Card, Dict } from '../../core/types.ts';

/** 歌曲清單裡的一首；lrc 是 LRC 格式的歌詞 */
export interface SavedSong {
  title: string; lrc: string; offset?: number; upd?: number;
  info?: { track?: string; artist?: string; album?: string; lyricDur?: number };
}
/** 單字卡，加上從哪首歌、哪一句加入的 */
export interface SongCard extends Card { pos?: string; line?: string; vid?: string; t?: number | null; end?: number | null; title?: string; /** 上次複習的時間（算每日上限） */ rev?: number }
export type Familiarity = 'known' | 'learning' | 'unknown';
export type Progress = 'new' | 'learning' | 'done';
/** 聽寫一行的結果：一次就對、重試後對、看了答案 */
export type DictResult = 'ok' | 'retry' | 'shown';
/** 一首歌的難度；sig 是算的時候的歌詞和熟悉度，變了才重算 */
export interface SongLevel { lv: number; total: number; unk: number; learning: number; known: number; at?: number; sig?: string }
export interface DayStats { listen?: number; dictLines?: number; dictOk?: number; tries?: number; reviews?: number; lookups?: number; words?: number; /** 錄了幾句 */ sings?: number; /** 達成每日目標（1） */ goal?: number }
export interface SongStats { title?: string; listen?: number; plays?: number; lines?: number; tries?: number; last?: number }
/** 中文翻譯是哪裡來的；sig＝那時候的歌詞，user＝使用者自己選的 */
export interface TransSource {
  type: 'lrclib' | 'ytcc' | 'web' | 'paste' | 'google' | 'ai' | 'yt' | 'ytauto';
  label?: string; url?: string; hit?: number; total?: number; sig?: string; user?: boolean;
}
export interface Look { sub: number; list: number; rt: number; color: string; bg: number; zh: number; zhList: number; zhColor: string; zhWhere: string; fx: string }
export interface Spend { songs: number; usd: number; free: number; calls?: number; aligns?: number }

export interface Saved {
  // ---- 學習資料 ----
  library: Record<string, SavedSong>;
  vocab: Record<string, SongCard>;
  /** 自己標的熟悉度：原形 → 會不會 */
  wordStatus: Record<string, Familiarity>;
  /** 自己標的學習進度；沒標的依聽寫紀錄判斷 */
  progress: Record<string, Progress>;
  /** cur＝現在開著的歌單，'*' 是全部已儲存的歌曲 */
  playlists: { lists?: Record<string, string[]>; cur?: string };
  /** 從播放清單匯入、還沒存歌詞的歌 */
  plMeta: Record<string, { title: string; artist: string }>;
  stats: { days?: Record<string, DayStats>; songs?: Record<string, SongStats> };
  songLevel: Record<string, SongLevel>;
  /** 聽寫的最高分：影片 ID 加難度 → 分數 */
  dictBest: Record<string, number>;
  /** 聽寫成績：「時間|歌詞」→ 結果 */
  [dict: `dict:${string}`]: Record<string, DictResult>;
  /** 自己改的讀音：漢字 → 讀音；'furiFix:*' 是每首歌都用的 */
  [fix: `furiFix:${string}`]: Record<string, string>;
  // ---- 中文翻譯：現在用的、它的來源、歌詞附的、AI 翻的 ----
  [zh: `zh:${string}`]: Dict;
  [src: `zhsrc:${string}`]: TransSource | null;
  [lrc: `zhlrc:${string}`]: { map: Dict; src: TransSource } | null;
  [ai: `zhai:${string}`]: { map: Dict; src: TransSource };
  // ---- AI 查過的（重複查不用再花錢） ----
  aiDict: Record<string, AiAnswer>;
  aiGram: Record<string, AiAnswer>;
  aiExplain: Record<string, AiAnswer>;
  aiTitle2: Record<string, AiAnswer>;
  aiSpend: { by: Record<string, Spend> };
  aiAlignLast: { model: string; sec: number; lines: number; inTok: number; outTok: number } | null;
  // ---- 設定 ----
  theme: string; layout: string; look: Partial<Look>; big: boolean;
  subPos: string; subPosB: string; subXY: { x: number; y: number } | null;
  furi: string; romaji: boolean; roWhere: string; sing: string; progOn: boolean;
  jlpt: string; jlptOn: boolean; jlptSub: boolean; famOn: boolean; famSub: boolean; famAuto: string;
  trans: boolean; titleAi: boolean; dictZh: boolean; dictAi: boolean; aiAlignAuto: boolean;
  dMode: string; dLevel: string; dInput: string; dAuto: boolean;
  speed: number; loopOne: boolean; autoPause: boolean; plAuto: boolean; plShuffle: boolean;
  /** 單字複習：'word' 看字、'listen' 聽音選義、'mix' 混合；每天最多幾張（0＝不限）；翻開答案時唸出單字 */
  vMode: string; vMax: number; vSpeak: boolean;
  /** 每日目標：'off'／'easy'／'normal'／'hard'；每天提醒的時間 'hh:mm' */
  goal: string; remindOn: boolean; remindAt: string;
  /** 跟唱錄音時同時放原唱 */
  recWith: boolean;
  /** 同意過把跟唱的錄音傳給 Gemini 辨識 */
  singSend: boolean;
  // ---- 記得做過什麼 ----
  newUser: boolean; studySub: string; hintShown: boolean; mHint: boolean;
  lastAnki: { at: number; n: number } | null; lastBackup: number;
  /** 手機版：在這之前不要再提醒備份 */
  bkLater: number;
  // ---- 電腦和手機同步（ui/sync）：不放進備份檔 ----
  /** seq＝拿到雲端第幾號，at＝上次成功的時間 */
  syncState: { host: string; code: string; seq: number; at: number } | null;
  /** base＝上次同步時每一筆的樣子；pend＝送出去、還不知道有沒有收到的 */
  syncBase: { base: Record<string, string>; pend?: { tag: string; sent: Record<string, string | null> } };
}
/** AI 的一次回答，和回答的模型 */
export interface AiAnswer { model?: string; [answer: string]: any }
export type SavedKey = keyof Saved;
/** 裡面是「鍵 → 一筆」的那幾種：可以用 store.put 只改一筆 */
export type SavedMap = { [K in SavedKey]: Saved[K] extends Record<string, unknown> ? (string extends keyof Saved[K] ? K : never) : never }[SavedKey];
