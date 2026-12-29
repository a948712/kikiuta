// 手機網頁版：資料只存在瀏覽器裡，太久沒備份就提醒。這裡只算「現在該不該提醒」

const DAY = 864e5;
/** 備份過：隔這麼久、而且之後又改過才提醒 */
const EVERY = 14 * DAY;
/** 從來沒備份過：第一次存東西之後這麼久就提醒（iPhone 的瀏覽器一個星期沒打開就可能清掉） */
const FIRST = 3 * DAY;
export const SNOOZE = 7 * DAY;

interface Dated { upd?: number; added?: number }
export interface BackupFacts {
  library: Record<string, Dated>; vocab: Record<string, Dated>;
  /** 上次備份（或同步）的時間，0＝沒有過 */
  last: number;
  /** 按了「過幾天再說」：這之前不要再提醒 */
  later: number;
}
/** 該提醒就回傳有幾首歌、幾個單字、幾天沒備份（從來沒備份過是 null）；不用提醒回傳 null */
export function backupDue(f: BackupFacts, now: number): { songs: number; words: number; days: number | null } | null {
  const songs = Object.keys(f.library).length, words = Object.keys(f.vocab).length;
  if (!songs && words < 5) return null;   // 沒什麼好弄丟的
  // 手機時間往回調過：記下來的時間在未來，當成沒有，不然永遠不會提醒
  const last = f.last > now ? 0 : f.last || 0;
  if (f.later > now && f.later <= now + SNOOZE) return null;
  let first = Infinity, newest = 0;
  for (const x of [...Object.values(f.library), ...Object.values(f.vocab)]) {
    const added = x.added || x.upd || 0;
    if (added < first) first = added;
    newest = Math.max(newest, x.upd || 0, x.added || 0);
  }
  if (last ? newest <= last || now - last < EVERY : now - first < FIRST) return null;
  return { songs, words, days: last ? Math.floor((now - last) / DAY) : null };
}
