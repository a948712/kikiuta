// 花費預估
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { AI_NAME, aiCfg, aiConfig, MODEL_NAME, provCfg, usdTwd } from './config.ts';
import { lyricTexts } from '../translate/sources.ts';

export const fmtTWD = (usd) => {
  const t = usd * usdTwd();
  return t < 0.01 ? '不到 NT$0.01' : `約 NT$${t < 1 ? t.toFixed(2) : t < 10 ? t.toFixed(1) : Math.round(t)}`;
};
// 這首歌（或一般長度的歌）大概要多少 tokens
function songSize() {
  const texts = [...new Set(lyricTexts().map(t => t.trim()).filter(Boolean))];
  return texts.length ? { lines: texts.length, chars: texts.join('').length, real: true } : { lines: 40, chars: 600, real: false };
}
function estTokens(prov, model, size) {
  const last = aiCfg && aiCfg.last && aiCfg.last[prov];
  if (last && last.chars > 0 && last.model === model && (last.lines || 0) >= 5) {
    const k = size.chars / last.chars;
    return { inTok: Math.round(last.inTok * k), outTok: Math.round(last.outTok * k) };
  }
  const think = /opus|sonnet/.test(model) ? 2000 : /haiku/.test(model) ? 800 : prov === 'gemini' ? 1500 : 1000;
  return { inTok: Math.round(450 + size.chars * 1.2 + size.lines * 4), outTok: Math.round(size.chars * 1.1 + size.lines * 4 + think) };
}
function firstModel(prov) {
  const pick = provCfg(prov).model || 'auto';
  if (pick !== 'auto') return pick;
  return (aiCfg.auto && aiCfg.auto[prov]) || (aiCfg.models[prov] || [])[0];
}
export function spend() { const s = store.get('aiSpend', { by: {} }); s.by = s.by || {}; return s; }
const escH = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function renderCost() {
  const box = $('#aiCost');
  if (!aiCfg) { box.innerHTML = ''; return; }
  const prov = aiCfg.provider, model = firstModel(prov), price = aiCfg.prices[model];
  const size = songSize(), t = estTokens(prov, model, size);
  const who = size.real ? `這首歌（${size.lines} 行）` : '一首一般長度的歌（約 40 行）';
  const tuned = aiCfg.last && aiCfg.last[prov] && aiCfg.last[prov].model === model && aiCfg.last[prov].chars > 0 && (aiCfg.last[prov].lines || 0) >= 5;
  let html = `<div class="ctitle">預估消耗 <span class="muted">${escH(MODEL_NAME[model] || model)}</span></div>`;
  html += `<div>${who}：約 ${(t.inTok + t.outTok).toLocaleString()} tokens（送出 ${t.inTok.toLocaleString()}＋回傳 ${t.outTok.toLocaleString()}）</div>`;
  if (price) {
    const usd = (t.inTok * price.in + t.outTok * price.out) / 1e6;
    html += `<div class="cbig">每首 ${fmtTWD(usd)} <span class="muted">（US$${usd.toFixed(4)}）</span>｜100 首 ${fmtTWD(usd * 100)}</div>`;
    if (price.free) html += '<div class="cfree">免費額度內不收費；沒綁信用卡的話，超過只會暫時不能用。</div>';
    if (prov === 'deepseek') html += `<div class="muted">${aiCfg.peak ? '現在是尖峰時段（2 倍價格）' : '現在是離峰時段（半價）'}。尖峰：平日 09:00–12:00、14:00–18:00（台灣時間）。</div>`;
  } else html += '<div class="muted">這個模型的價格請看官網。</div>';
  html += `<div class="muted small">每百萬 tokens：輸入 ${price ? 'US$' + escH(price.in) : '?'}／輸出 ${price ? 'US$' + escH(price.out) : '?'}（${escH(aiCfg.pricesChecked || '2026-11')} 的價格，以官網為準；1 美元＝${usdTwd()} 台幣）。${tuned ? '已依上次實際用量校正。' : ''}</div>`;
  const mine = spend().by[prov];
  if (mine && (mine.songs || mine.calls || mine.aligns)) html += `<div class="cspent">${AI_NAME[prov]} ${[mine.songs ? `已翻 ${mine.songs} 首` : '', mine.calls ? `查字典／文法解說 ${mine.calls} 次` : '', mine.aligns ? `AI 對時 ${mine.aligns} 次` : ''].filter(Boolean).join('、')}，實際花費 ${mine.usd ? fmtTWD(mine.usd) : 'NT$0'}${mine.free ? `（其中 ${mine.free} 首在免費額度內可能不收費）` : ''} <button id="aiSpendReset" class="link">歸零</button></div>`;
  box.innerHTML = html;
  const rb = $('#aiSpendReset');
  if (rb) rb.onclick = () => { const s = spend(); delete s.by[prov]; store.set('aiSpend', s); renderCost(); };
}
export function logSpend(r, kind = 'song') {
  if (!r || !r.usage) return '';
  const s = spend();
  const m = s.by[r.provider] || (s.by[r.provider] = { songs: 0, usd: 0, free: 0 });
  if (kind === 'song') m.songs++; else if (kind === 'align') m.aligns = (m.aligns || 0) + 1; else m.calls = (m.calls || 0) + 1;
  if (r.usage.usd) m.usd += r.usage.usd;
  if (r.usage.free && kind === 'song') m.free++;
  store.set('aiSpend', s);
  if (kind === 'song') aiConfig({});      // 重新讀主程式記下的實際用量，校正預估（讀好前沿用舊設定，不然這時候開始翻的歌會以為沒有金鑰）
  return r.usage.usd != null ? `花了 ${fmtTWD(r.usage.usd)}${r.usage.free ? '，免費額度內不收費' : ''}` : '';
}
// 換歌、換歌詞、打開設定頁時更新預估（事件觸發，取代輪詢）
const costRefresh = () => { if (aiCfg && $('#settings').classList.contains('active')) renderCost(); };

export function initAiCost() {
  App.on('tabChange', (n) => { if (n === 'settings') costRefresh(); });
  App.on('linesChange', costRefresh);
  App.on('videoChange', costRefresh);
}
