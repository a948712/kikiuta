import * as LRC from '../../core/lrc.ts';
import { showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { fetchZh, zhPauseUntil } from '../dictionary/lookup.ts';
import { now } from '../player/youtube.ts';
import { aiJobs, checkTrans, paintTrans, setTransBtn, trans, transBusyNow, transMap } from './display.ts';
import { transSrc } from './sources.ts';

// 翻譯整首：從目前唱到的地方開始，分成小批、同時送 4 批，翻好一批就先顯示
export async function translateAll() {
  if (!song.id || trans.busyVid === song.id) return;
  const srcInfo = transSrc();
  if (!srcInfo || srcInfo.type !== 'google') return;   // 只有選了 Google 翻譯才用機器翻譯補
  const vid = song.id, src = song.lines, gen = trans.gen;
  const map = transMap();
  const still = () => vid === song.id && trans.on && gen === trans.gen && (transSrc() || {}).type === 'google';
  const cur = Math.max(0, LRC.indexAt(src, now() - song.offset));
  const order = src.map((l, i) => i).sort((a, b) => {
    const da = a >= cur ? a - cur : (a - cur) * -3, db = b >= cur ? b - cur : (b - cur) * -3;   // 先翻後面要唱的
    return da - db;
  });
  const todo = [...new Set(order.map(i => (src[i].text || '').trim()).filter(t => t && !(t in map)))];
  if (!todo.length) { trans.progress = ''; setTransBtn(); return paintTrans(); }
  trans.busyVid = vid;
  const batches = []; let b = [];
  for (const t of todo) {
    const size = batches.length === 0 ? 120 : 300;       // 第一批小一點，最快出來
    if (b.length && (b.join('\n') + '\n' + t).length > size) { batches.push(b); b = []; }
    b.push(t);
  }
  if (b.length) batches.push(b);
  let done = 0, failed = false, next = 0, stop = false;
  // 連不上或被限流（fetchZh 回 null）：同一批等一下再送，最多送 3 次；還是不行就整首先停，不要一直占著、一直送
  const ask = async (text) => {
    for (let k = 1; !stop && still(); k++) {
      const r = await fetchZh(text, 'ja');
      if (r) return r;
      if (k >= 3) {
        if (!stop && still()) showToast('Google 翻譯暫時不能用。晚點把中文翻譯關掉再打開，就會接著翻。');
        stop = true;
      } else if (zhPauseUntil <= Date.now()) await new Promise(res => setTimeout(res, k * 2000));   // 被限流時 fetchZh 自己會等
    }
    return null;
  };
  trans.progress = `翻譯中 0/${todo.length} 行`; setTransBtn(); paintTrans();
  const work = async () => {
    while (next < batches.length && !stop && still()) {
      const batch = batches[next++];
      const r = await ask(batch.join('\n'));
      if (!r) { failed = true; return; }
      const out = r.text ? r.text.split('\n') : [];
      if (out.length === batch.length) batch.forEach((t, i) => { map[t] = out[i].trim(); });
      else {
        // 行數對不上：一行一行翻
        for (const t of batch) {     // 一行一行慢慢補，不要一次噴出幾十個請求（Google 會限流）
          if (!still()) return;
          const r1 = await ask(t);
          if (r1 && r1.text) map[t] = r1.text.trim(); else failed = true;
          if (!r1) break;   // 已經停了：這批翻好的幾行還是要存
        }
      }
      done += batch.length;
      if (!still()) return;   // 翻到一半換了影片或改用 AI／貼上的翻譯：不要蓋掉新的
      store.set('zh:' + vid, map);
      trans.progress = done < todo.length ? `翻譯中 ${done}/${todo.length} 行` : '';
      setTransBtn();
      if (src === song.lines) paintTrans();
    }
  };
  await Promise.all([work(), work()]);
  if (trans.busyVid === vid) trans.busyVid = null;
  if (vid !== song.id) {   // 翻到一半換了歌：替新歌重新檢查；按鈕上不要留著上一首的進度
    if (!transBusyNow()) { trans.progress = ''; setTransBtn(); }
    trans.shownFor = null; checkTrans(); return;
  }
  // 翻到一半換了歌詞、或又按了一次「改用 Google 翻譯」：剛才因為還在翻而沒開始的，現在補翻
  if ((src !== song.lines || gen !== trans.gen) && trans.on && !aiJobs.has(vid) && (transSrc() || {}).type === 'google') return translateAll();
  trans.progress = failed && still() ? '部分沒翻成功' : '';
  setTransBtn();
  if (src === song.lines) paintTrans();
}
