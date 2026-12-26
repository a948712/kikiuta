// 套用一份翻譯
import type { TransSource } from '../base/saved.ts';
import type { Dict } from '../../core/types.ts';
import * as LyricClean from '../../core/lyricclean.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { App } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { CN_NOTE } from '../lyrics/clean.ts';
import { paintTrans } from './display.ts';
import { translateAll } from './google.ts';
import { aiJobs, lrcZh, srcKey, trans, transKey } from './state.ts';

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
