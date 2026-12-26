// 套用一份翻譯
import type { TransSource } from '../base/saved.ts';
import type { Dict } from '../../core/types.ts';
import * as LyricClean from '../../core/lyricclean.ts';
import * as TransAlign from '../../core/transalign.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { App } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { lyricSig, lyricTexts, song } from '../song.ts';
import { CN_NOTE } from '../lyrics/clean.ts';
import { paintTrans } from './display.ts';
import { translateAll } from './google.ts';
import { aiJobs, lrcZh, srcKey, trans, transKey, transMap, transSrc } from './state.ts';

// 所有來源的翻譯都從這裡套用：簡體先轉成繁體再存
export function setTranslation(raw: Dict, from: TransSource) {
  if (!song.id) return;
  const map = ZhTw.map(raw), src = map === raw ? from : { ...from, label: from.label + CN_NOTE };
  trans.gen++;
  const job = aiJobs.get(song.id);
  if (job) job.other = true;   // AI 還在翻時選了別的翻譯：AI 翻好只存起來，不要蓋掉
  store.set(transKey(), map); store.set(srcKey(), src);
  App.emit('transChange'); paintTrans();
  if (src.type === 'google') translateAll();
}
// 改用 Google 翻譯。Google 只翻還沒有翻譯的行：歌詞附的那幾行（像句子的才算）照樣用
export function useGoogle() {
  const z = lrcZh();
  const part = z ? Object.fromEntries(Object.entries(z.map).filter(([, t]) => LyricClean.zhLike(t))) : {};
  setTranslation(part, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）' });
}
/**
 * 使用者在編輯框改歌詞之前先叫這個，改完再叫回傳的函式：同一首歌只改了幾行，翻譯就留著
 * （歌詞附的中文是跟著整份歌詞的，不接過去的話改一個字就整首不見；AI 翻的也不用為了一個錯字重翻）
 */
export function holdTranslation() {
  const id = song.id, texts = lyricTexts(), src = transSrc(), own = lrcZh(), map = transMap();
  return () => {
    if (!id || id !== song.id) return;
    const now = lyricTexts();
    // 整份歌詞的來源要記新的歌詞；對到的行不到一半（其實是換了一份歌詞）就不算
    const move = (m: Dict, s: TransSource) => {
      const next = TransAlign.carry(texts, now, m), all = new Set(now.map(t => t.trim()).filter(Boolean));
      if (!LyricClean.enough(now, next)) return null;
      return { map: next, src: { ...s, hit: [...all].filter(t => next[t]).length, total: all.size, sig: lyricSig() } };
    };
    if (own && !lrcZh()) { const z = move(own.map, own.src); if (z) store.set(`zhlrc:${id}`, z); }
    if (!src) return;
    if (!src.sig) { store.set(transKey(), TransAlign.carry(texts, now, map)); return; }
    const z = transSrc() ? null : move(map, src);
    if (z) { store.set(transKey(), z.map); store.set(srcKey(), z.src); }
  };
}
