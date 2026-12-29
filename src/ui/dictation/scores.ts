import { App } from '../base/bus.ts';
import * as Dictation from '../../core/dictation.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { logDict } from '../stats/record.ts';

let playCache = { src: null, list: [] };
export function playable() {
  if (playCache.src !== song.lines) {
    playCache = { src: song.lines, list: song.lines.map((l, i) => i).filter(i => song.lines[i].time !== null && Dictation.split(song.lines[i].text).some(b => !b.fixed)) };
  }
  return playCache.list;
}
export function dictStats() { return store.get(`dict:${song.id || ''}`, {}); }
// 聽寫成績的鍵「時間|歌詞」：時間一律四捨五入到 0.01 秒（跟存檔時 LRC.fmt 一樣），存檔重開後才找得到
const t2 = (t) => (Math.round(t * 100) / 100).toFixed(2);
const dictLineKey = (t, text) => t2(t) + '|' + text;
// 舊版用 toFixed(2)（沒有先四捨五入）存的鍵可能差 0.01 秒：找不到時往前後各找一格
function dictKeyIn(s, t, text) {
  for (const d of [0, -0.01, 0.01]) { const k = dictLineKey(t + d, text); if (s[k] !== undefined) return k; }
  return null;
}
export function dictStatOf(s, i) { const k = dictKeyIn(s, song.lines[i].time, song.lines[i].text); return k ? s[k] : undefined; }
// 聽寫成績的鍵是「時間|歌詞」：重新打拍對時、重新套用歌詞後，依「同一句歌詞的第幾次出現」把成績搬到新時間
export function remapDictKeys(oldLines, newLines) {
  if (!song.id || !oldLines || !oldLines.length || oldLines === newLines) return;
  const k = `dict:${song.id}` as const, m = store.get(k, null);
  if (!m || !Object.keys(m).length) return;
  const nth = (arr) => {
    const seen = {}, out = new Map();
    for (const l of arr) {
      if (l.time === null) continue;
      const n = seen[l.text] = (seen[l.text] || 0) + 1;
      out.set(l.text + '#' + n, dictLineKey(l.time, l.text));
    }
    return out;
  };
  const a = nth(oldLines), b = nth(newLines);
  const out = { ...m }, set: typeof out = {};
  let moved = false;
  for (let [id, oldKey] of a) {
    const newKey = b.get(id);
    const oldHit = dictKeyIn(m, Number(oldKey.split('|')[0]), id.replace(/#\d+$/, ''));
    if (oldHit && oldHit !== oldKey) oldKey = oldHit;
    if (newKey && newKey !== oldKey && m[oldKey] !== undefined) { set[newKey] = m[oldKey]; delete out[oldKey]; moved = true; }
  }
  Object.assign(out, set);   // 全部刪完再放：重複的歌詞，前一句的新時間可能剛好是後一句的舊時間
  if (moved) store.set(k, out);
}
export function saveStat(i, v) {
  if (!song.id) return;
  const s = dictStats();
  const key = dictLineKey(song.lines[i].time, song.lines[i].text);
  const old = dictKeyIn(s, song.lines[i].time, song.lines[i].text);
  if (old && old !== key) { if (s[key] === undefined) s[key] = s[old]; delete s[old]; }   // 舊格式的鍵改成新的
  if (!s[key] || v === 'ok' || (v === 'retry' && s[key] === 'shown')) s[key] = v;
  store.set(`dict:${song.id}`, s);
  logDict(v, playable().length);
  App.emit('practice', song.id);
}
