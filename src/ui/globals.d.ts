// 不是我們寫的全域變數：YouTube 播放器（iframe_api）、備用的 kuromoji、建置時填入的值
declare const YT: any;
declare const kuromoji: any;
declare const __APP_VERSION__: string;
declare const __TEST__: boolean;
/** 手機網頁版：沒有主程式，資料存在瀏覽器裡 */
declare const __WEB__: boolean;
/** 有人接手之前就收到的那個訊息先記在 early */
type EarlyWorker = Worker & { early?: { data: any } };
interface Window {
  onYouTubeIframeAPIReady(): void;
  /** 電腦版：boot.ts 先開始載入的斷詞執行緒 */
  __kmWorker?: EarlyWorker;
  /** 關視窗前主程式會呼叫（src/desktop/main.ts） */
  __kkBeforeClose(choice?: string): Promise<string>;
  App: any;
}
/** 舊版 Safari 的全螢幕 */
interface Element { webkitRequestFullscreen?(options?: FullscreenOptions): void }
interface Document { webkitFullscreenElement?: Element | null; webkitExitFullscreen?(): void }
