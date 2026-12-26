// YouTube Music：乾淨的歌名歌手、歌詞
// /yt/music/info?id= → { ok, title, artist, album, length(秒), type: ATV(歌曲)/OMV(官方 MV)/UGC(一般影片), lyrics: { synced, plain, source } }
// /yt/music/find?track=&artist= → 同樣格式：在 YouTube Music 找到的「歌曲」版本（MV、翻唱影片通常沒有時間軸歌詞）
// 結果放在記憶體裡（同一首不重複問）；連不上、看不懂都當作沒有（回 null），不影響 LRCLIB
import * as LRCLIB from '../../core/lrclib.ts';
import type { LyricRecord } from '../../core/types.ts';
import { api } from '../base/api.ts';

const ytmCache = new Map();
export function ytmGet(path) {
  if (!ytmCache.has(path)) {
    const p = Promise.race([
      api(path).then(r => r.ok ? r.json() : null),
      new Promise(res => setTimeout(() => res(null), 15000)),
    ]).then(r => (r && r.ok ? r : null)).catch(() => null);
    ytmCache.set(path, p);
    p.then(r => { if (!r) setTimeout(() => ytmCache.delete(path), 60000); });   // 失敗的一分鐘後可以再試
  }
  return ytmCache.get(path);
}
export const ytmInfo = (id) => ytmGet('/yt/music/info?id=' + encodeURIComponent(id));
const ytmFind = (track, artist) => ytmGet('/yt/music/find?' + new URLSearchParams({ track: track || '', artist: artist || '' }));
// YouTube Music 認得這首歌（歌曲或官方 MV），歌名歌手就不用從影片標題猜。
// 但官方上傳的動畫 OP、宣傳影片等，YouTube Music 給的「歌名」常常還是整串影片標題：這種還是照原本的方式（AI／拆標題）
export const ytmClean = (m) => !!(m && m.title && m.artist && /^(ATV|OMV|OFFICIAL_SOURCE_MUSIC)$/.test(m.type || '') && !LRCLIB.isLong(m.title));
// 換成跟 LRCLIB 結果一樣的格式，才能放在同一個清單排序、套用
export function ytmEntry(m): LyricRecord {
  const ly = m.lyrics || {};
  return {
    id: 'ytm:' + m.id, src: 'ytm', ytmType: m.type || '', ytmSource: ly.source || '',
    trackName: m.title || '', artistName: m.artist || '', albumName: m.album || '', duration: m.length || 0,
    syncedLyrics: ly.synced || null, plainLyrics: ly.plain || '', instrumental: false,
  };
}
// 給 LRCLIB.find 用：某個歌名在 YouTube Music 的歌曲版。這部影片自己就有時間軸歌詞時不用另外找
export const ytmSong = (id) => async (track, artist) => {
  const own = id ? await ytmInfo(id) : null;
  if (own && own.lyrics && own.lyrics.synced) return null;
  const f = await ytmFind(track, artist);
  return f && f.lyrics && f.id !== id ? ytmEntry(f) : null;
};
