// 解釋整句文法：有 AI 金鑰就請 AI 講解；沒有金鑰、或 AI 沒成功，用內建的基本說明（core/grammar.ts）
import type { AiAnswer } from '../base/saved.ts';
import { $, hit, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import * as Furigana from '../../core/furigana.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { explainLine, kanaOf } from '../../core/grammar.ts';
import { furiFixes } from '../lyrics/readings.ts';
import { tokenizeAsync } from '../lyrics/tokenizer.ts';
import { esc } from '../base/format.ts';
import { song } from '../song.ts';
import { aiCacheGet, aiCachePut } from '../ai/cache.ts';
import { AI_NAME, aiCfg, aiConfig, aiReady, modelText } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { nearLines } from './pick.ts';
import { closeDict, popCtx } from './popup.ts';
import { info } from '../player/info.ts';
import { playRange } from '../player/repeat.ts';

let gramCtx = null;
const AI_GRAM_MAX = 300;
// 快取規則跟查字典一樣（ai/cache.ts）：最近用過的留著、自己選的模型不一樣就重新問
function gramCache(key: string, val?: AiAnswer): AiAnswer | undefined {
  if (val === undefined) return aiCacheGet('aiGram', key);
  aiCachePut('aiGram', key, val, AI_GRAM_MAX);
}
function placePop(pop, x, y) {
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
}
export async function openGrammar(ctx, x: number, y: number, force = false) {
  if (!ctx || !(ctx.line || '').trim()) return;
  if (!$('#dictPop').hidden) closeDict();
  if (gramCtx && gramCtx.aiAbort) gramCtx.aiAbort.abort();   // 上一次（或按了重新解說）還在跑的請求停掉
  gramCtx = ctx;
  const pop = $('#gramPop'), body = $('#gpBody');
  $('#gpLine').textContent = ctx.line;
  $('#gpModel').textContent = '';
  $('#gpPlay').hidden = ctx.t === null || ctx.t === undefined || ctx.vid !== song.id;
  pop.hidden = false;
  const key = ctx.line.trim();
  const cached = !force && gramCache(key);
  if (cached) { $('#gpRetry').hidden = false; renderGram(cached.g, modelText(cached.model) + '（之前問過）'); placePop(pop, x, y); return; }
  body.innerHTML = '<p class="muted">讀取 AI 設定…</p>';
  placePop(pop, x, y);
  await aiConfig();
  if (gramCtx !== ctx) return;
  $('#gpRetry').hidden = !aiReady();   // 基本說明重算也一樣
  if (!aiReady()) { await showBasic(ctx, '填了 AI 金鑰（設定 → AI 翻譯服務），可以看整句的完整解說。'); placePop(pop, x, y); return; }
  body.innerHTML = `<p class="muted wait">${esc(AI_NAME[aiCfg.provider])} 正在分析這句的文法…（約 5～20 秒）</p>`;
  ctx.aiAbort = new AbortController();
  const r = await postAI('/ai/grammar', {
    line: ctx.line, title: ctx.title || info.track || info.title || '',
    ...nearLines(ctx),
  }, ctx.aiAbort.signal);
  if (gramCtx !== ctx || r.cancelled) return;
  if (!r.error && !r.g) r.error = 'AI 回傳的內容看不懂';
  if (r.error) { await showBasic(ctx, '可以按「重新解說」再試一次。', `<p class="aiwarn">AI 沒有成功：${esc(r.error)}</p>`); placePop(pop, x, y); return; }
  logSpend(r, 'call');
  gramCache(key, { g: r.g, model: r.model });
  renderGram(r.g, modelText(r.model));
  placePop(pop, x, y);
}
// 內建的基本說明：不用連網路。before：先說 AI 為什麼沒成功
async function showBasic(ctx, more: string, before = '') {
  const toks = await tokenizeAsync(ctx.line.trim());
  if (gramCtx !== ctx) return;
  if (!toks || !toks.length) { $('#gpBody').innerHTML = before + `<p class="muted">振假名字典還沒載入好，等一下再開一次。${esc(more)}</p>`; return; }
  const fixes = furiFixes(), zh = ctx.vid ? store.peek(`zh:${ctx.vid}`, {})[ctx.line.trim()] : '';
  const g = explainLine(toks, (t) => Furigana.withFixes(t.surface_form, t.reading, fixes) || kanaOf(t));
  renderGram({ zh: zh ? ZhTw.text(zh) : '', ...g }, '基本說明', `依詞性和常見句型自動判斷，看不出省略和語氣。${more}`, before);
}
// AI 回的 JLPT 可能是 "N3"、3、"N3～N2" 或沒有：都轉成字串再找
function jlptBadge(v) {
  const m = String(v == null ? '' : v).match(/N?([1-5])/i);
  return m ? ` <span class="jlbadge jl${m[1]}">N${m[1]}</span>` : '';
}
function renderGram(g, model, warn = 'AI 解說僅供參考，可能有錯。', before = '') {
  $('#gpModel').textContent = model || '';
  const h = [before];
  if (g.zh) h.push(`<div class="gpzh">${esc(g.zh)}</div>`);
  if (g.parts && g.parts.length) {
    h.push('<div class="gph">拆解</div><div class="gpparts">' + g.parts.map(p =>
      `<span class="gpp"><b>${esc(p.jp)}</b>${p.kana && p.kana !== p.jp ? `<i>${esc(p.kana)}</i>` : ''}<small>${esc(p.role)}</small></span>`).join('') + '</div>');
  }
  if (g.points && g.points.length) {
    h.push('<div class="gph">句型</div><ol class="gppts">' + g.points.map(p =>
      `<li><div><b class="gppat">${esc(p.pattern)}</b>${jlptBadge(p.jlpt)}</div>` +
      `${p.here ? `<div class="gpex">這句：${esc(p.here)}</div>` : ''}<div>${esc(p.explain)}</div>${p.example ? `<div class="gpex">例：${esc(p.example)}</div>` : ''}</li>`).join('') + '</ol>');
  }
  if (g.note) h.push(`<div class="gph">補充</div><div class="gpnote">${esc(g.note)}</div>`);
  h.push('<p class="muted gpwarn">' + esc(warn) + '</p>');
  $('#gpBody').innerHTML = h.join('');
}
function closeGram() {
  if (gramCtx && gramCtx.aiAbort) gramCtx.aiAbort.abort();   // 視窗關了：AI 不用再跑（不再計費）
  $('#gramPop').hidden = true; gramCtx = null;
}

export function initGrammar() {
  $('#gpClose').onclick = closeGram;
  $('#gpRetry').onclick = (e) => { e.target.blur(); if (gramCtx) { const r = $('#gramPop').getBoundingClientRect(); openGrammar(gramCtx, r.left + r.width / 2, r.top - 14, true); } };
  $('#gpPlay').onclick = (e) => {
    e.target.blur();
    if (!gramCtx || gramCtx.vid !== song.id || gramCtx.t === null) return;
    playRange(gramCtx.t, gramCtx.end || gramCtx.t + 8);
  };
  $('#gpCopy').onclick = async (e) => {
    e.target.blur();
    const txt = $('#gpLine').textContent + '\n' + $('#gpBody').innerText;
    try { await navigator.clipboard.writeText(txt); showToast('已複製文法解說。'); } catch { showToast('複製失敗。'); }
  };
  $('#dpGram').onclick = (e) => {
    e.target.blur();
    const ctx = popCtx && popCtx.line ? { ...popCtx } : null;
    if (!ctx) { showToast('這個單字沒有例句。請在歌詞的單字以外處按右鍵。'); return; }
    const r = $('#dictPop').getBoundingClientRect();
    openGrammar(ctx, r.left + r.width / 2, r.top);
  };
  document.addEventListener('click', (e) => {
    if (!$('#gramPop').hidden && !hit(e, '#gramPop, #dpGram')) closeGram();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#gramPop').hidden) { closeGram(); e.stopPropagation(); }
  }, true);
}
