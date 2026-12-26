// 聽寫的 AI 講解
// 講解這行答錯的字（沒答錯就講挖空的字），再講整句。還沒答完按下去會先顯示答案（算「看了答案」）。
import { App } from '../base/bus.ts';
import { $, icoHtml } from '../base/dom.ts';
import { esc } from '../base/format.ts';
import { song } from '../song.ts';
import { aiCacheGet, aiCachePut } from '../ai/cache.ts';
import { AI_NAME, aiCfg, aiConfig, aiReady, modelText } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { dict, dictReveal, stopAutoNext } from './dictation.ts';
import { info } from '../player/info.ts';

const AI_EXPLAIN_MAX = 300;
let explainAbort = null, explainFor = -1;
function explainTargets() {
  const slots = dict.blocks.filter(b => !b.fixed);
  const missed = Object.keys(dict.misses).map(Number).sort((a, b) => a - b);
  const idx = missed.length ? missed : slots.map((_, i) => i);
  return idx.filter(i => slots[i]).map(i => ({ word: slots[i].text, wrong: dict.misses[i] || [] }));
}
function hideExplain() {
  if (explainAbort) { explainAbort.abort(); explainAbort = null; }
  explainFor = -1;
  const box = $('#dExplainBox'); box.hidden = true; box.innerHTML = '';
}
async function runExplain(force) {
  if (!dict) return;
  stopAutoNext();                    // 剛答對、正要自動跳下一行：留在這行看講解
  if (!dict.done) dictReveal();          // 講解會說出答案：先把答案顯示出來
  const i = dict.idx, line = (song.lines[i] && song.lines[i].text) || '';
  if (!line) return;
  const words = explainTargets();
  const box = $('#dExplainBox');
  box.hidden = false;
  explainFor = i;
  const key = line.trim() + '|' + words.map(w => w.word + ':' + w.wrong.join('/')).join(',');
  const cached = !force && aiCacheGet('aiExplain', key);
  if (cached) { renderExplain(cached.e, modelText(cached.model) + '（之前問過）'); return; }
  box.innerHTML = '<p class="muted">讀取 AI 設定…</p>';
  await aiConfig();
  if (explainFor !== i) return;
  if (!aiReady()) {
    box.innerHTML = '<p class="aiwarn">請先到「設定 → AI 翻譯服務」填金鑰。</p>';
    return;
  }
  box.innerHTML = `<p class="muted wait">${esc(AI_NAME[aiCfg.provider])} 正在講解${words.some(w => w.wrong.length) ? '答錯的字' : '這句'}…（約 5～20 秒）</p>`;
  if (explainAbort) explainAbort.abort();
  const ac = explainAbort = new AbortController();
  const r = await postAI('/ai/explain', {
    line, words, title: info.track || info.title || '',
    prev: i > 0 && song.lines[i - 1] ? song.lines[i - 1].text : '', next: song.lines[i + 1] ? song.lines[i + 1].text : '',
  }, ac.signal);
  if (explainFor !== i || r.cancelled) return;
  explainAbort = null;
  if (!r.error && !r.e) r.error = 'AI 回傳的內容看不懂';
  if (r.error) { box.innerHTML = `<p class="aiwarn">沒有成功：${esc(r.error)}</p><p><button class="link" id="dExRetry">${icoHtml('redo')}再試一次</button></p>`; $('#dExRetry').onclick = () => runExplain(true); return; }
  logSpend(r, 'call');
  aiCachePut('aiExplain', key, { e: r.e, model: r.model }, AI_EXPLAIN_MAX);
  renderExplain(r.e, modelText(r.model));
}
const jlBadge = (v) => { const m = String(v == null ? '' : v).match(/N?([1-5])/i); return m ? ` <span class="jlbadge jl${m[1]}">N${m[1]}</span>` : ''; };
function renderExplain(e, model) {
  const h = [`<div class="exhead"><b>AI 講解</b><span class="muted">${esc(model || '')}</span>` +
    `<button class="link" id="dExRedo" title="請 AI 重新講解">${icoHtml('redo')}重新講解</button><button class="link" id="dExClose" aria-label="關閉講解">${icoHtml('x')}</button></div>`];
  if (e.words && e.words.length) {
    h.push('<ol class="exwords">' + e.words.map(w => `<li><div><b class="exw">${esc(w.word)}</b>` +
      `${w.kana && w.kana !== w.word ? `<span class="muted">（${esc(w.kana)}）</span>` : ''}　${esc(w.meaning)}</div>` +
      `${w.explain ? `<div>${esc(w.explain)}</div>` : ''}` +
      `${w.mistake ? `<div class="exmiss">${esc(w.mistake)}</div>` : ''}</li>`).join('') + '</ol>');
  }
  if (e.zh) h.push(`<div class="gph">整句</div><div class="gpzh">${esc(e.zh)}</div>`);
  if (e.parts && e.parts.length) {
    h.push('<div class="gpparts">' + e.parts.map(p =>
      `<span class="gpp"><b>${esc(p.jp)}</b>${p.kana && p.kana !== p.jp ? `<i>${esc(p.kana)}</i>` : ''}<small>${esc(p.role)}</small></span>`).join('') + '</div>');
  }
  if (e.points && e.points.length) {
    h.push('<ol class="gppts">' + e.points.map(p => `<li><div><b class="gppat">${esc(p.pattern)}</b>${jlBadge(p.jlpt)}</div><div>${esc(p.explain)}</div></li>`).join('') + '</ol>');
  }
  if (e.tip) h.push(`<div class="extip">小技巧：${esc(e.tip)}</div>`);
  h.push('<p class="muted gpwarn">AI 講解僅供參考，可能有錯。</p>');
  const box = $('#dExplainBox');
  box.innerHTML = h.join('');
  $('#dExRedo').onclick = () => runExplain(true);
  $('#dExClose').onclick = () => hideExplain();
}

export function initAiExplain() {
  App.on('dictLoad', hideExplain);
  App.on('videoChange', hideExplain);
  $('#dExplain').onclick = (e) => { e.target.blur(); runExplain(false); };
}
