// 備份與還原
import type { SavedKey } from '../base/saved.ts';
import * as BackupMerge from '../../core/backupmerge.ts';
import { api } from '../base/api.ts';
import { askDialog } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { download, stamp } from '../base/format.ts';
import { dataBroken, store } from '../base/store.ts';
import { saveIfDirty } from '../library/library.ts';
import { LOOK_DEFAULT } from '../lyrics/look.ts';
import { flushStats, reloadStats } from '../stats/record.ts';
import { vocabAll } from '../vocab/cards.ts';

const BK_APP = 'jp-lyrics-player';   // 舊名，保留讓以前的備份檔還能還原
// 哪些資料可以還原、格式檢查、合併規則：在 backupmerge.js（純函式，有單元測試）
const { isObj, bkAllowed, restoreValue } = BackupMerge;

/** 把備份檔交給使用者。false＝使用者自己取消 */
async function handOver(name: string, text: string): Promise<boolean> {
  // iPhone（網頁版）：下載的檔案不好找，改開分享選單，可以選「儲存到檔案」
  if (__WEB__ && /iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare) {
    const files = [new File([text], name, { type: 'application/json' })];
    if (navigator.canShare({ files })) {
      try { await navigator.share({ files }); return true; } catch (err) { if ((err as Error).name === 'AbortError') return false; }
    }
  }
  download(name, text, 'application/json');
  return true;
}
/** 備份到檔案。有交出去才算備份過 */
export async function saveBackup(): Promise<boolean> {
  flushStats();
  const data = {};
  // 只匯出還原時認得的資料（網頁版的 AI 金鑰 webAiCfg 等設定不會寫進備份檔）
  for (const k of store.keys()) { if (!bkAllowed(k)) continue; const v = store.raw(k); if (v != null) data[k] = v; }
  const lib = store.peek('library', {}), voc = vocabAll();
  const d = new Date(), at = d.getTime();
  const out = { app: BK_APP, ver: 1, at: d.toISOString(), songs: Object.keys(lib).length, words: Object.keys(voc).length, data };
  if (!await handOver(`jp-lyrics-backup-${stamp(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`, JSON.stringify(out))) return false;
  store.set('lastBackup', at);
  $('#bkState').textContent = `已備份：${out.songs} 首歌、${out.words} 個單字。`;
  return true;
}

export function initBackup() {
  $('#bkSave').onclick = (e) => { e.target.blur(); void saveBackup(); };
  $('#bkLoad').onclick = (e) => {
    e.target.blur();
    // 唯讀（有資料檔讀不到）時什麼都寫不進去，不要讓人以為會在背景重試
    if (dataBroken) { askDialog('讀不到學習資料，現在不能從檔案還原。請重開程式，或用「從自動備份還原」。', ['知道了']); return; }
    $('#bkFile').click();
  };
  $('#bkFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let bk;
    try { bk = JSON.parse(await f.text()); } catch { askDialog('這個檔案讀不懂，不是這個程式的備份檔。', ['知道了']); return; }
    if (!bk || bk.app !== BK_APP || !isObj(bk.data)) { askDialog('這不是聴き歌的備份檔。', ['知道了']); return; }
    const when = bk.at ? new Date(bk.at).toLocaleString() : '不明';
    if ((await askDialog(`要從這個備份還原嗎？\n\n備份時間：${when}\n內容：${bk.songs ?? '?'} 首歌、${bk.words ?? '?'} 個單字\n\n會和目前的資料合併，兩邊都有的保留較新的。備份之後刪掉的歌和單字會再出現。`, ['還原', '取消'])) !== 0) return;
    await saveIfDirty();   // 重新整理時來不及寫大的歌曲清單：改過的歌詞／時間先存
    flushStats();
    let n = 0, same = 0, skipped = 0, failed = 0;
    let bad = 0;
    const defaults = { look: LOOK_DEFAULT, subPos: 'below' };
    const now = Date.now();
    for (const [k, raw] of Object.entries(bk.data) as [SavedKey, unknown][]) {
      if (typeof raw !== 'string' || !bkAllowed(k)) { skipped++; continue; }
      // 一項出錯（格式被改壞）只略過那一項，不要讓整個還原停在一半
      try {
        const r = restoreValue(k, store.get(k, null), JSON.parse(raw), now, defaults[k]), was = store.raw(k);
        bad += r.bad;
        if (r.value === undefined) { skipped++; continue; }
        if (!store.set(k, r.value)) failed++; else if (store.raw(k) === was) same++; else n++;
      } catch (err) { console.warn('[restore]', k, err); skipped++; }
    }
    reloadStats();   // 記憶體裡的學習紀錄換成合併後的，之後再存檔才不會把舊的寫回去
    // 先確定寫進檔案再重新整理畫面；沒寫成功就不要重新整理（不然看到的是舊資料，卻以為還原好了）
    if (!(await store.flush())) {
      await askDialog('有些資料還沒寫進檔案（可能是硬碟被鎖住或空間不足）。\n程式會繼續重試，請先不要關閉，過一會兒再還原一次確認。', ['知道了']);
      return;
    }
    await askDialog(`已還原 ${n} 項資料${same ? `，其他 ${same} 項沒有比較新的，保留目前的` : ''}${skipped ? `，略過 ${skipped} 項不認得或格式不對的資料` : ''}${bad ? `（另有 ${bad} 筆內容格式不對，沒有還原）` : ''}${failed ? `；有 ${failed} 項沒有還原（儲存失敗）` : ''}，畫面會重新整理。`, ['好']);
    location.reload();
  };
  // 從自動備份還原（主程式每天第一次開啟時把學習資料複製一份，保留 7 天）
  $('#bkAuto').onclick = async (e) => {
    e.target.blur();
    let list = [];
    try { list = (await (await api('/data/backups')).json()).list || []; } catch {}
    if (!list.length) { askDialog('還沒有自動備份。程式每天會自動備份一次，保留最近 7 天。', ['知道了']); return; }
    const label = (b) => {
      const m = b.name.match(/^(\d{4}-\d{2}-\d{2})(-before-restore-(\d+))?$/);
      return m[2] ? `${new Date(+m[3]).toLocaleString()}（還原前的資料）` : m[1];
    };
    const shown = list.slice(0, 10);   // 最多就是 7 天＋3 份還原前的資料，全部列出來
    const pick = await askDialog('要還原到哪一天的資料？\n\n所有學習資料會整個換成那天的內容。' +
      '目前的資料會先另存，之後可以選「還原前的資料」改回來。', [...shown.map(label), '取消']);
    if (pick < 0 || pick >= shown.length) return;
    await saveIfDirty();   // 改過還沒存的也要進「還原前的資料」
    flushStats();
    await store.flush();
    await store.pause();   // 還原時不要把畫面上舊的資料送去寫檔（會蓋掉剛還原的）
    let r = null;
    try {
      r = await (await api('/data/restore', { json: { name: shown[pick].name } })).json();
    } catch (err) { r = { error: err.message }; }
    if (!r || r.error || !r.ok) {
      const partial = r && Array.isArray(r.failed) && r.failed.length;
      if (!partial) { store.resume(); askDialog('還原失敗：' + ((r && r.error) || '沒有回應'), ['知道了']); return; }
      // 只有部分寫進檔案：主程式裡的資料已經換了，畫面上的是舊的，不能再寫回去
      store.freeze();
      await askDialog(`還原時有 ${r.failed.length} 項沒寫進檔案（可能是硬碟被鎖住）。畫面會重新整理，之後請再還原一次，或選「還原前的資料」改回來。`, ['好']);
      location.reload();
      return;
    }
    store.freeze();   // 重新整理前不要再把畫面上舊的資料（例如學習紀錄）寫回去（等對話框時也不行）
    await askDialog(`已還原到 ${label(shown[pick])} 的資料，畫面會重新整理。`, ['好']);
    location.reload();
  };
  (() => {
    const t = store.get('lastBackup', 0);
    $('#bkState').textContent = t ? `上次備份：${new Date(t).toLocaleDateString()}` : '還沒備份過';
  })();
}
