// 不是我們寫的全域變數：YouTube 播放器（iframe_api）、備用的 kuromoji、建置時填入的值
declare const YT: any;
declare const kuromoji: any;
declare const __APP_VERSION__: string;
declare const __BUILD__: string;
declare const __DICT__: string;
declare const __TEST__: boolean;
declare function importScripts(...urls: string[]): void;
interface Window {
  onYouTubeIframeAPIReady(): void;
  /** 電腦版：boot.ts 先開始載入的斷詞執行緒 */
  __kmWorker?: Worker & { early?: MessageEvent };
  /** 關視窗前主程式會呼叫（src/desktop/main.ts） */
  __kkBeforeClose(choice?: string): Promise<string>;
  App: any;
}
