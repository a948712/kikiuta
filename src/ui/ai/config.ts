// AI 翻譯（Gemini / DeepSeek / Claude，金鑰在 ⚙設定）
import { paintAiSettings } from './settings.ts';

export let aiCfg = null;
export const aiFailed = {};          // 這次開程式 AI 翻失敗的影片，不要一直重試
export const aiTried = {};           // 影片 ID → 這次開程式已經送去 AI 翻過的行（AI 漏翻的行不要一直重送）
export const AI_NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
export const AI_INFO = {
  gemini: { ph: '貼上 AIza… 開頭的金鑰', how: '申請：<a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a> → Create API key。免費額度內不用錢。' },
  deepseek: { ph: '貼上 sk-… 開頭的金鑰', how: '申請：<a href="https://platform.deepseek.com/api_keys" target="_blank">platform.deepseek.com</a> 註冊、儲值 → Create new API key。' },
  claude: { ph: '貼上 sk-ant-… 開頭的金鑰', how: '申請：<a href="https://platform.claude.com/settings/keys" target="_blank">platform.claude.com</a> 註冊、儲值 → Create Key。' },
};
export const MODEL_NAME = {
  'claude-opus-5-5': 'Opus 5.5（最準）', 'claude-sonnet-5-5': 'Sonnet 5.5（準、便宜一半）', 'claude-haiku-5-5': 'Haiku 5.5（最便宜、最快）',
  'deepseek-flash': 'DeepSeek Flash（快、便宜）', 'deepseek-v4-pro': 'DeepSeek V4 Pro（較準、較貴）',
};
// 畫面上的模型名稱：claude-opus-5-5 → Claude Opus 5.5、gemini-3.8-flash → Gemini 3.8 Flash（設定的選單另外用 MODEL_NAME，有寫哪個比較準）
export function modelText(id) {
  return String(id || '').replace(/-\d{8}$/, '').replace(/(\d)-(?=\d)/g, '$1.').split('-')
    .map(w => (w === 'deepseek' ? 'DeepSeek' : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
// 錯誤說明裡的模型代號也換成名稱
export const nameModels = (t) => t.replace(/(^|[^\w./-])(?:models\/)?((?:claude|gemini|deepseek)-[\w.-]*\w)/g, (_, a, m) => a + modelText(m));
export const aiLabel = (prov, model) => `AI 翻譯（${model ? modelText(model) : prov}，僅供參考）`;
// 以前存的來源寫的是模型代號（AI 翻譯（Claude claude-opus-5-5，僅供參考）），顯示時換成名稱
export const srcText = (label) => String(label || '').replace(/(?:Claude|Gemini|DeepSeek) ((?:claude|gemini|deepseek)-[\w.-]+)/, (_, m) => modelText(m));
export const AUTO_NOTE = {
  claude: '自動（翻譯用 Sonnet 5.5，查字典用 Haiku 5.5）',
  gemini: '自動（最新的 Flash，忙碌時換別的）',
  deepseek: '自動（Flash，忙碌時換 V4 Pro）',
};
// 大約的匯率，只用來顯示（主程式的 /ai/config 會給 usdTwd）
export const usdTwd = () => (aiCfg && aiCfg.usdTwd) || 32;
export let aiCfgErr = '';   // 最近一次存設定失敗的原因（例如 ai.json 被防毒軟體鎖住）；成功就是 ''
export async function aiConfig(body) {
  if (aiCfg && !body) return aiCfg;
  aiCfgErr = '';
  try {
    const r = await fetch('/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body || {}) });
    if (r.ok) { const j = await r.json(); if (j.models) aiCfg = j; else aiCfgErr = j.error || '讀不懂程式的回應'; }
    else aiCfgErr = 'HTTP ' + r.status;
  } catch (err) { aiCfgErr = err.message; /* 舊版主程式沒有這個功能 */ }
  paintAiSettings();
  return aiCfg;
}
export const provCfg = (p) => (aiCfg && aiCfg[p]) || {};
export function aiReady() { return !!aiCfg && !!provCfg(aiCfg.provider).has; }
// 目前選的服務＋模型（用來判斷翻譯途中有沒有換）
export const aiCfgSig = () => (aiCfg ? aiCfg.provider + ':' + (provCfg(aiCfg.provider).model || 'auto') : '');
export function aiModelLabel() {
  if (!aiCfg) return 'AI';
  const m = provCfg(aiCfg.provider).model || 'auto';
  return `${AI_NAME[aiCfg.provider]} ${m === 'auto' ? '（自動選模型）' : (MODEL_NAME[m] || m)}`;
}

export function initAiConfig() {
  aiConfig();
}
