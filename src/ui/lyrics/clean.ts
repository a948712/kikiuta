// 整理歌詞：拿掉附在日文後面的其他語言，中文存成這首的翻譯
import type { TransSource } from '../base/saved.ts';
import * as LyricClean from '../../core/lyricclean.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { store } from '../base/store.ts';
import { lyricSig, song } from '../song.ts';
import { setLines } from './view.ts';

export const CN_NOTE = '（簡體已轉成繁體）';
export function cleanLyrics(parsed, label) {
  const c = LyricClean.clean(parsed);
  setLines(c.lines);
  const zh = ZhTw.map(c.zh);   // 附的是簡體就轉成繁體
  const n = Object.keys(zh).length;
  if (song.id && n) {
    const total = new Set(c.lines.map(l => (l.text || '').trim()).filter(Boolean)).size;
    const src: TransSource = { type: 'lrclib', label: `${label}附的中文翻譯${zh === c.zh ? '' : CN_NOTE}`, hit: n, total, sig: lyricSig() };
    store.set(`zhlrc:${song.id}`, { map: zh, src });
    // 只附了少數幾行：不當成整首的翻譯，照平常的順序用 AI 或 Google 翻（translate/sources.ts 的 autoTranslate）
    if (LyricClean.enough(c.lines.map(l => l.text), zh)) { store.set(`zh:${song.id}`, zh); store.set(`zhsrc:${song.id}`, src); }
  } else if (song.id) store.set(`zhlrc:${song.id}`, null);
  return { removed: c.removed, zh: n };
}
export const cleanNote = (c) => c.removed ? `已拿掉歌詞裡附帶的其他語言（${c.removed} 處）${c.zh ? `，其中 ${c.zh} 行中文存成中文翻譯` : ''}。` : '';
