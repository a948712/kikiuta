import * as LRC from '../../core/lrc.ts';
import { App } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { lyricSig, song } from '../song.ts';

// 這首歌目前歌詞的「時間|歌詞」（聽寫成績用這個當鍵）；調過時間後舊的鍵就不算，避免「已練 45/40 行」
const dictKeyCache = new Map();
function validDictLines(id) {
  const cur = id === song.id && song.lines.length;
  const s = cur ? null : store.peek('library', {})[id];
  if (!cur && !s) return null;
  const sig = cur ? lyricSig() + '|' + song.lines.map(l => l.time).join(',') : s.lrc;
  const hit = dictKeyCache.get(id);
  if (hit && hit.sig === sig) return hit.map;
  const map = new Map();   // 歌詞 → [時間…]
  for (const l of (cur ? song.lines : LRC.parse(s.lrc || ''))) {
    if (l.time === null) continue;
    if (!map.has(l.text)) map.set(l.text, []);
    map.get(l.text).push(l.time);
  }
  if (dictKeyCache.size > 3000) dictKeyCache.clear();
  dictKeyCache.set(id, { sig, map });
  return map;
}
function dictKeyValid(map, key) {
  const bar = key.indexOf('|');
  const t = parseFloat(key.slice(0, bar)), text = key.slice(bar + 1);
  const ts = map.get(text);
  return !!ts && ts.some(x => Math.abs(x - t) < 0.02);   // 存檔時時間會四捨五入到 0.01 秒
}
// 每首歌的聽寫成績；成績和歌詞都沒變的歌用上次算好的
const totalsCache = new Map();   // 影片 ID → { raw, valid, r }
function totalOf(id) {
  const k = `dict:${id}` as const, raw = store.raw(k), valid = validDictLines(id), old = totalsCache.get(id);
  if (old && old.raw === raw && old.valid === valid) return old.r;
  const r = { ok: 0, retry: 0, shown: 0 }, entries = Object.entries(store.peek(k, {}));
  // 一行都對不上（例如舊資料格式）就全部照算，不要把紀錄算成 0
  const useValid = valid && valid.size && entries.some(([key]) => dictKeyValid(valid, key));
  for (const [key, v] of entries) {
    if (useValid && !dictKeyValid(valid, key)) continue;
    if (r[v] !== undefined) r[v]++;
  }
  totalsCache.set(id, { raw, valid, r });
  return r;
}
const dictIds = () => store.keys().filter(k => k.startsWith('dict:') && k !== 'dict:').map(k => k.slice(5));
export function dictTotals() { return Object.fromEntries(dictIds().map(id => [id, totalOf(id)])); }

export function initStatsTotals() {
  // 開程式之後趁空檔先算好，第一次打開學習紀錄、歌單才不用等
  App.on('dataReady', () => {
    const ids = dictIds(), step = (d) => {
      do { if (!ids.length) return; totalOf(ids.pop()); } while (d.timeRemaining() > 2);
      requestIdleCallback(step);
    };
    requestIdleCallback(step);
  });
}
