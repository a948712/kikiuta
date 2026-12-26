import * as ZhTw from '../../core/zhtw.ts';
import type { AiAnswer } from '../base/saved.ts';
import { store } from '../base/store.ts';
import { aiCfg, provCfg } from './config.ts';

// AI 結果快取（查字典、文法解說共用的做法）：
//  - 最近用過的排到最後，滿了先刪最久沒用的（不是最早加入的）
//  - 自己選了特定模型時，別的模型的舊結果不算（「自動」就都可以用）
const aiRecent = {};   // storeKey → 上次寫入後用過的 key（照使用順序）
type CacheKey = 'aiDict' | 'aiGram' | 'aiExplain' | 'aiTitle2';
export function aiCacheGet(storeKey: CacheKey, key: string): AiAnswer | undefined {
  const peek = store.peek(storeKey, {});
  const v = peek[key];
  if (!v) return undefined;
  const want = aiCfg ? provCfg(aiCfg.provider).model : 'auto';
  if (want && want !== 'auto' && v.model && v.model !== want) return undefined;
  // 讀的時候不要整份重寫到硬碟：先記在記憶體，下次 aiCachePut 寫入時再一起排到最後
  const r = aiRecent[storeKey] || (aiRecent[storeKey] = new Set());
  r.delete(key); r.add(key);
  return storeKey === 'aiTitle2' ? v : ZhTw.answer(v);   // 以前存的說明也轉成繁體（歌名是日文，不能轉）
}
/** max：最多留幾筆 */
export function aiCachePut(storeKey: CacheKey, key: string, val: AiAnswer, max: number) {
  const all = store.get(storeKey, {});
  for (const k of aiRecent[storeKey] || []) if (k in all) { const v = all[k]; delete all[k]; all[k] = v; }
  delete aiRecent[storeKey];
  delete all[key]; all[key] = val;
  const keys = Object.keys(all);
  if (keys.length > max) keys.slice(0, keys.length - max).forEach(k => delete all[k]);
  store.set(storeKey, all);
}
