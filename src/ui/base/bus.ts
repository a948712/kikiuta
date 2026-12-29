// 功能之間互相通知用的事件，和幾個大家都要看的狀態。
// 誰要在什麼時候做什麼，由收的人自己登記；發的人不用認識收的人，所以檔案之間不會互相依賴。
// 同一個事件，先登記的先收到（順序就是 start.ts 裡 init 的順序）
import type { Line, Token } from '../../core/types.ts';
import { showNotice } from './notice.ts';

/** 每個事件帶的資料 */
export interface Events {
  // ---- 播放器 ----
  /** 換了一首歌（song.id 已經是新的，歌詞還沒換）；bareId：輸入的只有 11 個字的影片 ID，可能其實是歌名 */
  videoChange: { id: string; bareId: boolean };
  /** 載入一部影片（同一首重新載入也算）：影片 ID */
  videoLoad: string;
  /** 影片標題可能有了 */
  videoTitle: void;
  /** 影片長度有了 */
  videoLength: void;
  /** 影片不能播（已刪除、不公開、地區限制…） */
  videoError: { id: string; why: string };
  /** 內嵌播放器的狀態：-1 還沒開始、0 播完、1 播放、2 暫停、3 緩衝、5 載入好了 */
  playerState: number;
  /** 每一格畫面：先 tick（該不該停、要不要跳），再 paint（照現在的時間畫）。見 clock.ts */
  tick: void;
  paint: void;

  // ---- 歌詞 ----
  /** 換了一份歌詞（song.lines 已經是新的） */
  linesChange: Line[];
  /** 使用者改了歌詞或時間 */
  edited: void;
  /** 時間微調改了 */
  offsetChange: void;
  /** 字要怎麼顯示變了（振假名、顏色、羅馬字、跟唱…）：每一行重畫 */
  textStyle: void;
  /** 每一行重畫好了 */
  repaint: void;
  /** 套用了沒有時間軸的歌詞：found 找到的、paste 自己貼的 */
  needTiming: 'found' | 'paste';
  /** 斷詞字典載好了 */
  tokenizerReady: void;

  // ---- 畫面 ----
  /** 換分頁：先 panelChange（版面換好欄寬），再 tabChange（畫內容） */
  panelChange: string;
  tabChange: string;
  /** 換版面：classic／b 劇院／k 深夜卡拉 OK */
  layoutChange: string;
  /** 字幕和歌詞的大小、顏色改了 */
  lookChange: void;
  /** 字幕放回原本的位置 */
  subReset: void;

  // ---- 找歌、歌曲清單 ----
  /** 選了一首歌（還沒載入）；true＝從搜尋結果選的 */
  pickVideo: boolean;
  /** 存進歌曲清單：影片 ID */
  save: string;
  /** 從歌曲清單刪除；all：連翻譯、成績、讀音一起刪 */
  deleteSong: { id: string; all: boolean };
  /** 推薦用的歌單池載好了 */
  recommendReady: void;
  /** 歌曲清單裡的難度重算好了 */
  levelsChange: void;

  // ---- 學習 ----
  /** 打開字典視窗：查的字 */
  dictOpen: Word;
  /** 開始練這首歌（聽寫答完一行、加了單字）：影片 ID */
  practice: string;
  /** 聽寫換題：第幾行 */
  dictLoad: number;
  /** 單字本改了（加、刪、改、複習完） */
  vocabChange: void;
  /** 單字本「只看這首歌」開關了，或這首歌的詞算好了 */
  songWords: void;
  /** 單字的熟悉度改了 */
  wordStatus: void;
  /** JLPT 等級資料載好了 */
  jlptReady: void;

  // ---- AI、翻譯 ----
  /** AI 設定讀好、改了 */
  aiConfig: void;
  /** 換了一份中文翻譯 */
  transChange: void;
  /** 要重新選中文翻譯的來源 */
  transRecheck: void;

  // ---- 資料 ----
  /** 開程式後才讀的資料讀好了 */
  dataReady: void;
  /** 資料讀不到，改成唯讀 */
  dataBroken: void;
  /** 同步帶來了別台的修改：改了哪些 key。自己把設定讀進變數的，要重新讀 */
  dataSynced: string[];
  /** 要關程式了：還沒存的趕快存 */
  beforeClose: void;
}
/** 歌詞裡點到的一個詞（own：使用者自己改過讀音） */
export interface Word { surface: string; basic: string; reading: string; pos?: string; detail?: string; form?: string; own?: boolean; token?: Token }

type Name = keyof Events;
type Listener<K extends Name> = (data: Events[K]) => unknown;
const listeners = new Map<Name, Listener<never>[]>();
let errShown = false;
export const App = {
  on<K extends Name>(ev: K, fn: Listener<K>) {
    const list = listeners.get(ev);
    if (list) list.push(fn); else listeners.set(ev, [fn]);
  },
  off<K extends Name>(ev: K, fn: Listener<K>) {
    const list = listeners.get(ev), i = list ? list.indexOf(fn) : -1;
    if (i >= 0) list!.splice(i, 1);
  },
  emit<K extends Name>(ev: K, ...data: Events[K] extends void ? [] : [Events[K]]) {
    for (const fn of [...(listeners.get(ev) || [])] as Listener<K>[]) {
      try { fn(data[0] as Events[K]); } catch (err) {
        // 不要默默吞掉：畫面上看不到錯誤，就不知道哪裡斷線
        console.error(`[App.emit ${ev}]`, err);
        if (!errShown) { errShown = true; try { showNotice(`程式錯誤（${ev}）：${(err as Error)?.message || err}`); } catch {} }
      }
    }
  },
  /** 現在開著的分頁（showTab） */
  currentTab: 'view',
  /** 版面「劇院」：每一行的字都可以點來查字典（點時間才跳到那一行） */
  wordClick: false,
  /** 字典固定在畫面上（不是浮出的小視窗）：點別的地方不用關掉 */
  dictDock: false,
  /** 手機版自己排字幕、自己做全螢幕：有設就交給它（web/mobile.ts） */
  layoutSubHook: null as (() => void) | null,
  fullscreenHook: null as ((on?: boolean) => void) | null,
};
