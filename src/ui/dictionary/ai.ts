// 查字典：AI 依照這句歌詞校驗
import type { AiAnswer } from '../base/saved.ts';
import { aiDictResult } from '../../shared/dictionary.ts';
import { $, el, setIcon } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { aiCacheGet, aiCachePut } from '../ai/cache.ts';
import { AI_NAME, aiCfg, aiConfig, aiReady, modelText } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { hira } from './lookup.ts';
import { nearLines } from './pick.ts';

let dictAi = store.get('dictAi', true);
const AI_DICT_MAX = 400;
function aiDictCache(key: string, val?: AiAnswer): AiAnswer | undefined {
  if (val === undefined) return aiCacheGet('aiDict', key);
  aiCachePut('aiDict', key, val, AI_DICT_MAX);
}
// ctx：字典小視窗現在查的字（關掉、換查別的字時 ctx.aiAbort 會取消）；done：AI 答好、可能改變讀音之後要做的事
export async function aiCheckDict(ctx, done) {
  const w = ctx.word, { signal } = ctx.aiAbort;
  if (!dictAi || signal.aborted) return;
  await aiConfig();
  if (!aiReady() || signal.aborted) return;
  const key = w.surface + '|' + (ctx.line || '');
  const box = $('#dpAi');
  const cached = aiDictCache(key), moved = ctx.moved || 0;
  // AI 說的「第幾筆」是照當時字典的順序：順序不一樣的舊回答不用
  if (cached && (cached.mv || 0) === moved) { ctx.ai = cached.ai; renderAi(ctx, cached.model, true); done(); return; }
  box.hidden = false;
  box.innerHTML = '';
  box.appendChild(aiHead('AI 依照歌詞校驗'));
  box.appendChild(el('div', 'wait', `${AI_NAME[aiCfg.provider]} 正在看這句歌詞確認意思…`));
  const r = await postAI('/ai/dict', {
    word: { surface: w.surface, basic: w.basic, reading: w.reading, pos: w.pos, detail: w.detail, form: w.form },
    line: ctx.line || '', ...nearLines(ctx),
    ...aiDictResult(ctx),
  }, signal);
  if (signal.aborted || r.cancelled) return;
  if (!r.error && !r.ai) r.error = 'AI 回傳的內容看不懂';
  if (r.error) {
    box.innerHTML = '';
    box.appendChild(aiHead('AI 校驗'));
    box.appendChild(el('div', 'aiwarn', '沒有成功：' + r.error));
    return;
  }
  logSpend(r, 'call');
  ctx.ai = r.ai;
  aiDictCache(key, { ai: r.ai, model: r.model, ...(moved ? { mv: moved } : {}) });
  renderAi(ctx, r.model, false);
  done();
}
const aiHead = (text) => { const d = el('div', 'ait'); setIcon(d, 'ai', text); return d; };
function renderAi(ctx, model, cached) {
  const { ai, word: w } = ctx;
  const box = $('#dpAi');
  box.innerHTML = '';
  box.hidden = false;
  const t = aiHead('AI 依照這句歌詞校驗');
  t.appendChild(el('span', 'muted', modelText(model) + (cached ? '（之前查過）' : '')));
  box.appendChild(t);
  const m = el('div', 'aim', ai.meaning);
  const rd = ai.surfaceReading || ai.reading;
  if (rd) m.appendChild(el('span', 'air', rd));
  box.appendChild(m);
  const facts = [];
  if (ai.base && ai.base !== w.basic) facts.push(`原形：${ai.base}${ai.reading ? '（' + ai.reading + '）' : ''}`);
  if (ai.pos) facts.push(ai.pos);
  if (facts.length) box.appendChild(el('div', 'ail', facts.join('　')));
  if (ai.explain) box.appendChild(el('div', 'aix', ai.explain));
  if (ai.lineZh) box.appendChild(el('div', 'ail', '整句：' + ai.lineZh));
  const ok = !ai.check || /^ok\b|^正確|^全部正確/i.test(ai.check.trim());
  const chk = el('div', ok ? 'aiok' : 'aiwarn'); setIcon(chk, ok ? 'check' : 'warn', ok ? '字典結果沒有問題' : ai.check); box.appendChild(chk);
  if (rd && !w.own && w.surface === w.basic && hira(rd) !== hira($('#dpRead').textContent || rd)) $('#dpRead').textContent = rd;
  markBest(ctx);
}
// 把 AI 認為最符合的解釋標出來（例如 "1-2" = 第 1 筆第 2 個解釋）
export function markBest(ctx) {
  document.querySelectorAll('#dpBody li.best').forEach(li => li.classList.remove('best'));
  const b = ctx && ctx.ai && String(ctx.ai.best || '').match(/(\d+)\D+(\d+)/);
  if (!b) return;
  const ent = document.querySelectorAll('#dpBody .dpent')[+b[1] - 1];
  const li = ent && ent.querySelectorAll('li')[+b[2] - 1];
  if (li) li.classList.add('best');
}

export function initAiDict() {
  $('#setDictAi').checked = dictAi;
  $('#setDictAi').onchange = (e) => { dictAi = e.target.checked; store.set('dictAi', dictAi); };
}
