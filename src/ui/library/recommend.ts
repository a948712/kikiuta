// 「推薦給你」：照熟悉度（單字本、自己標的、當作已會的等級）從 songpool.ts 挑歌。歌單池約 120 KB，要用時才載入
import { levelOfWord } from '../../core/jlptlevel.ts';
import { recommend, type Pick, type PoolSong } from '../../core/recommend.ts';
import { App } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { stats } from '../stats/record.ts';
import { famData, statusOf } from '../vocab/familiarity.ts';
import { JLPT, loadJlpt } from '../vocab/jlpt-data.ts';

let pool: PoolSong[] | null = null, loading: Promise<void> | null = null;
let memo: { ver: number; lib: unknown; prog: unknown; list: Pick[] } | null = null;
const LISTENED = 60;   // 聽超過一分鐘就算聽過了

function load() {
  if (loading) return;
  loading = Promise.all([import('../../core/songpool.ts'), loadJlpt()]).then(([m]) => {
    pool = m.POOL.map(([id, title, artist, words]) => ({ id, title, artist, words: words.split(' ') }));
    App.emit('recommendReady');
  }).catch(() => { loading = null; });   // 沒網路（手機版）：下次再試
}
/** 推薦的歌，最適合的在前面。還沒載好就先回傳空的，載好會發 recommendReady */
export function recommended(): Pick[] {
  if (!pool) { load(); return []; }
  const ver = famData().ver, lib = store.raw('library'), prog = store.raw('progress');
  if (memo && memo.ver === ver && memo.lib === lib && memo.prog === prog) return memo.list;
  const saved = store.peek('library', {}), done = store.peek('progress', {});
  const list = recommend(pool, (w) => statusOf(w, JLPT ? levelOfWord(JLPT, w) : 0).st,
    (id) => !!saved[id] || !!done[id] || ((stats.songs || {})[id]?.listen || 0) >= LISTENED);
  memo = { ver, lib, prog, list };
  return list;
}
/** 歌單池裡這首歌的名字（正在聽的歌可能已經不在推薦裡） */
export const poolSong = (id: string) => pool?.find((s) => s.id === id);
export const newWords = (p: Pick) => `生字 ${p.unk} 個`;
