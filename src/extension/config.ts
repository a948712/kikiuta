// 設定（背景程式、側邊欄、影片頁共用）
export const DEF_CFG = {
  overlay: true, ovZh: false, ovFuri: true, subSize: 30, subY: 12, subBg: 55, pauseOnLookup: true, dictZh: true,
  listFuri: true, listZh: false, jlptList: false, jlptSub: false, jlptMode: 'all', autoFind: true,
  aiSong: true, zhAi: true, dictAi: true,
};
/** 影片字幕資料（storage 'ov:<影片ID>'）的格式版本：改了格式就加 1，舊的會重做 */
export const OV_VER = 2;
export type Config = typeof DEF_CFG;
/** 擴充功能的 API：Firefox 叫 browser，Chrome／Edge 叫 chrome */
export const B: any = (globalThis as any).browser ?? (globalThis as any).chrome;
