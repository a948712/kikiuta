import * as TransAlign from '../../core/transalign.ts';
import { $, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { AI_NAME, aiCfg, aiCfgSig, aiConfig, aiFailed, aiLabel, aiModelLabel, aiReady, aiTried } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { readJson } from '../ai/request.ts';
import { info } from '../player/info.ts';
import {
  aiJobs, checkTrans, paintAiCancel, paintTrans, setTransBtn, trans, transBusyNow, transMap,
} from './display.ts';
import { lyricTexts, setTranslation, transSrc, useGoogle } from './sources.ts';

export function translateAI(manual) {
  if (!song.id || !song.lines.length) return Promise.resolve(null);
  const cur = aiJobs.get(song.id);
  if (cur) { if (manual) cur.other = false; return cur.promise; }   // 這首已經在翻：等同一個結果，不要再付一次錢
  const job = { vid: song.id, ac: new AbortController() };
  aiJobs.set(job.vid, job);
  paintAiCancel();
  job.promise = runAI(job, manual).finally(() => {
    if (aiJobs.get(job.vid) === job) aiJobs.delete(job.vid);
    paintAiCancel();
  });
  return job.promise;
}
async function runAI(job, manual) {
  const { vid, ac } = job;
  await aiConfig();
  if (!aiReady()) { showToast('還沒設定 AI 金鑰：請到「設定」→「中文翻譯」填入。'); return null; }
  if (ac.signal.aborted || vid !== song.id) return null;
  const src = song.lines;
  const textsNow = () => [...new Set(lyricTexts().map(t => t.trim()).filter(t => t && norm2(t)))];
  const texts = textsNow();
  if (!texts.length) return null;
  const prov = AI_NAME[aiCfg.provider];
  const usedCfg = aiCfgSig();
  trans.progress = `${prov} 翻譯中…`; setTransBtn(); paintTrans();
  const t0 = Date.now();
  const tick = setInterval(() => {
    if (aiJobs.get(vid) !== job) return clearInterval(tick);
    if (vid !== song.id) return;
    trans.progress = `${prov} 翻譯中…${Math.round((Date.now() - t0) / 1000)} 秒`; setTransBtn();
  }, 1000);
  if (manual) $('#trStatus').textContent = `${prov} 翻譯整首歌中，大約要 10～60 秒…`;
  let r;
  try {
    const res = await fetch('/ai/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
      body: JSON.stringify({ lines: texts, title: info.track || info.title || '', artist: info.artist || '' }),
      signal: ac.signal,
    });
    r = await readJson(res);
  } catch (err) { r = { error: ac.signal.aborted ? '已取消' : '連不到程式本身：' + err.message, cancelled: ac.signal.aborted }; }
  if (ac.signal.aborted && !r.cancelled) r = { error: '已取消', cancelled: true };
  if (aiJobs.get(vid) === job) aiJobs.delete(vid);
  paintAiCancel();
  clearInterval(tick);
  // 不能直接套用時，結果照樣另存一份、記花費（已經付過錢）
  const keep = () => {
    if (r.error || !Array.isArray(r.lines)) return null;
    const map = {};
    texts.forEach((t, i) => { if (r.lines[i]) map[t] = r.lines[i]; });
    const aiSrc = { type: 'ai', label: aiLabel(AI_NAME[r.provider] || prov, r.model), hit: Object.keys(map).length, total: texts.length };
    store.set('zhai:' + vid, { map, src: aiSrc });
    logSpend(r);
    return { map, aiSrc };
  };
  if (vid !== song.id) {
    // 翻好時已經換歌了：結果照樣存給原本那首，下次播那首直接用；再替現在這首重新檢查
    const k = keep();
    if (k) {
      const oldSrc = store.get('zhsrc:' + vid, null);
      if (!job.other && (!oldSrc || oldSrc.type === 'ai' || oldSrc.type === 'google')) { store.set('zh:' + vid, k.map); store.set('zhsrc:' + vid, k.aiSrc); }
    }
    if (!transBusyNow()) { trans.progress = ''; setTransBtn(); }
    trans.shownFor = null; checkTrans();
    return null;
  }
  trans.progress = '';
  if (r.cancelled) { setTransBtn(); paintTrans(); $('#trStatus').textContent = 'AI 翻譯已取消。'; return null; }
  if (job.other) {   // 等的時候已經選了別的翻譯：不要蓋掉
    const k = keep();
    setTransBtn(); paintTrans();
    if (manual) $('#trStatus').textContent = k ? 'AI 翻譯完成，但你已改選別的翻譯，沒有套用。' : 'AI 翻譯失敗：' + r.error;
    return null;
  }
  // 歌詞真的換了才重翻；只是重新載入同一首、改了時間（文字都一樣）就照樣套用，不要再付一次錢
  if (src !== song.lines && textsNow().some(t => !texts.includes(t))) {
    keep();
    setTransBtn(); trans.shownFor = null; checkTrans(); return null;
  }
  if (r.error) {
    // 翻譯途中到設定換了服務或模型：直接用新選的再翻一次
    if (aiCfgSig() !== usedCfg) {
      $('#trStatus').textContent = `剛才的模型失敗了（${r.error}），改用新選的 ${aiModelLabel()} 重新翻譯…`;
      setTransBtn(); return translateAI(true);   // 上面已經把這首的工作移掉，這裡會開一個新的
    }
    aiFailed[vid] = true;
    // 只在一個地方說：自己按的看「找歌詞」分頁的狀態列，自動翻的跳提示
    if (manual) $('#trStatus').textContent = 'AI 翻譯失敗：' + r.error + '　可以再試一次，或到「設定」換模型。';
    else showToast('AI 翻譯失敗：' + r.error + '。先用 Google 翻譯；到「設定」換模型會自動重翻。');
    if (!manual && !Object.keys(transMap()).length) useGoogle();
    setTransBtn(); paintTrans();
    return null;
  }
  aiTried[vid] = new Set([...(aiTried[vid] || []), ...texts]);
  const old = (transSrc() || {}).type === 'ai' ? transMap() : {};
  const map = { ...old };
  texts.forEach((t, i) => { if (r.lines[i]) map[t] = r.lines[i]; });
  const total = texts.length, hit = texts.filter(t => map[t]).length;
  const aiSrc = { type: 'ai', label: aiLabel(AI_NAME[r.provider] || prov, r.model), hit, total };
  setTranslation(map, aiSrc);
  store.set('zhai:' + vid, { map, src: aiSrc });     // 另存一份：取消網路翻譯後改回 AI 時不用再花錢翻
  setTransBtn();
  const cost = logSpend(r);
  if (manual) $('#trStatus').textContent = `AI 翻譯完成（${hit}/${total} 行${cost ? '，' + cost : ''}）。`;
  else showToast(`${AI_NAME[r.provider] || prov} 翻譯完成${cost ? '（' + cost + '）' : ''}`);
  return r;
}
export const norm2 = (t) => TransAlign.norm(t);
// 換了服務或模型：這首剛才 AI 翻失敗的話，用新的設定重翻
export function aiSwitched() {
  const failed = song.id && aiFailed[song.id];
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  if (failed && trans.on && !aiJobs.has(song.id) && aiReady()) {
    showToast(`已換成 ${aiModelLabel()}，重新翻譯這首歌…`);
    translateAI(true);
  } else { trans.shownFor = null; checkTrans(); }
}
