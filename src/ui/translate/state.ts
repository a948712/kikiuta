// 這首歌的中文翻譯：開關、目前用哪個來源、翻好的內容
// 'zhsrc:<影片ID>' = { type: 'lrclib'|'ytcc'|'web'|'paste'|'google'|'ai', label, url?, hit?, total?, sig?, user? }
// ytcc＝影片上傳者附的中文字幕（不含自動翻譯），照時間對到歌詞
// lrclib＝歌詞本身附的中文（LRCLIB／貼上的歌詞裡日文後面帶的中文），由 lyrics/clean.ts 存，另存一份在 'zhlrc:<影片ID>'
import type { TransSource } from '../base/saved.ts';
import type { Dict } from '../../core/types.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { App } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { lyricSig, song } from '../song.ts';

/** 整首歌詞中文翻譯的狀態。翻過的存在 'zh:<影片ID>' */
export const trans = {
  on: store.get('trans', store.isNew()),
  /** 已經替哪一份歌詞選過翻譯來源；改成 null 再 checkTrans() 就會重新選 */
  shownFor: null,
  /** Google 翻譯正在翻哪部影片 */
  busyVid: null,
  /** 進度文字 */
  progress: '',
  /** 每次換翻譯來源 +1：還在跑的 Google 翻譯發現代數變了就不要再寫入 */
  gen: 0,
};
/** 正在跑的 AI 翻譯；other＝翻到一半使用者選了別的翻譯，翻好只存起來、不要蓋掉 */
export interface AiJob { vid: string; ac: AbortController; promise?: Promise<unknown>; other?: boolean }
export const aiJobs = new Map<string, AiJob>();   // 影片 ID → 工作
export const transBusyNow = () => !!song.id && (trans.busyVid === song.id || aiJobs.has(song.id));
export const transKey = () => `zh:${song.id || ''}` as const;
// 以前存的翻譯可能是簡體：讀出來一律先轉成繁體（沒有簡體就是原本那份）
export function transMap(): Dict { return song.id ? ZhTw.map(store.get(transKey(), {})) : {}; }
/** 重新選翻譯來源（等同一輪的換歌、換歌詞都做完才選） */
export function recheckTrans() { trans.shownFor = null; App.emit('transRecheck'); }
export const srcKey = () => `zhsrc:${song.id || ''}` as const;
export function transSrc(): TransSource | null {
  const s = song.id ? store.get(srcKey(), null) : null;
  if (!s) return null;
  if (s.type === 'yt' || s.type === 'ytauto') return null;          // 「用影片的中文字幕」已拿掉，舊的當作沒有
  if ((s.type === 'lrclib' || s.type === 'ytcc') && s.sig !== lyricSig()) return null;     // 換了歌詞，原本附的翻譯不適用
  return s;
}
// 這份歌詞本身附的中文翻譯（沒有就回 null）
export function lrcZh() {
  const z = song.id ? store.get(`zhlrc:${song.id}`, null) : null;
  return z && z.src && z.src.sig === lyricSig() ? z : null;
}
