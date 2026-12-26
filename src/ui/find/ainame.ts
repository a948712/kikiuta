// 找歌詞：AI 從影片標題認出歌名、歌手
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { aiCacheGet, aiCachePut } from '../ai/cache.ts';
import { AI_NAME, aiCfg, aiConfig, aiReady } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';

let titleAi = store.get('titleAi', true);
const AI_TITLE_MAX = 300;
export async function aiSongName(title, author, duration, signal) {
  if (!titleAi || !title) return null;
  await aiConfig();
  if (!aiReady() || (signal && signal.aborted)) return null;
  const key = title + '|' + (author || '');
  // 'aiTitle2'：給 AI 的指示改過（日文原名優先），以前存的回答（'aiTitle'）不再用
  const cached = aiCacheGet('aiTitle2', key, AI_TITLE_MAX);
  if (cached) return { ...cached.t, model: cached.model, cached: true };
  $('#fStatus').textContent = `${AI_NAME[aiCfg.provider] || 'AI'} 正在從影片標題認出歌名和歌手…`;
  const r = await postAI('/ai/title', { title, author: author || '', duration: duration || 0 }, signal);
  if (r.error || !r.t || !r.t.track) { if (!r.cancelled) console.warn('[AI 認歌名]', r.error || '沒有結果'); return null; }
  logSpend(r, 'call');
  aiCachePut('aiTitle2', key, { t: r.t, model: r.model }, AI_TITLE_MAX);
  return { ...r.t, model: r.model };
}

export function initAiName() {
  $('#setTitleAi').checked = titleAi;
  $('#setTitleAi').onchange = (e) => { titleAi = e.target.checked; store.set('titleAi', titleAi); };
}
