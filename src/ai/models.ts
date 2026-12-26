// AI 的模型、價格、「自動」模式的順序。電腦版、手機網頁版、擴充功能都用這一份
export const PROVIDERS = ['gemini', 'deepseek', 'claude'] as const;
export type Provider = typeof PROVIDERS[number];
export const PROVIDER_NAME: Record<Provider, string> = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };
export const isProvider = (x: unknown): x is Provider => PROVIDERS.includes(x as Provider);
// 模型清單、價格、自動模式的順序只放在這裡一份，前端由 /ai/config 取得（價格最後核對：PRICES_CHECKED）
export const PRICES_CHECKED = '2026-12';
export const USD_TWD = 32;   // 大約的匯率，只用來顯示
export const KNOWN_MODELS: Record<Provider, string[]> = {
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'],
};
// cacheRead：讀快取的價格（沒寫就當輸入價的 0.1 倍）。next：到 until 那天（UTC）以後改用的價格（優惠期結束）
interface Rate { in: number; out: number; cacheRead?: number }
interface Price extends Rate { free?: boolean; until?: string; next?: Partial<Rate>; offpeak?: Rate }
export const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.20 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.10 },
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'gemini-4-carbon': { in: 4, out: 20 },
  'gemini-4-neon': { in: 3, out: 15 },
  'gemini-4-hydrogen': { in: 1.50, out: 7.50, free: true },
  'gemini-helium': { in: 1.50, out: 7.50, free: true },
  'gemini-3.8-flash': { in: 0.75, out: 3.75, free: true, until: '2027-01-01', next: { in: 1.50, out: 7.50 } },
  'gemini-3.6-flash': { in: 0.75, out: 3.75, free: true, until: '2027-01-01', next: { in: 1.50, out: 7.50 } },
  'gemini-3.5-flash-lite': { in: 0.30, out: 2.50, free: true },
  'gemini-3.1-flash-lite': { in: 0.25, out: 1.50, free: true },
  'gemini-3-flash-preview': { in: 0.50, out: 3.00, free: true },
  'deepseek-flash': { in: 0.30, out: 1.20, cacheRead: 0.006, offpeak: { in: 0.15, out: 0.60, cacheRead: 0.003 } },
  'deepseek-v4-pro': { in: 1.32, out: 3.96, cacheRead: 0.044, offpeak: { in: 0.66, out: 1.98, cacheRead: 0.022 } },
  'deepseek-chat': { in: 0.30, out: 1.20, cacheRead: 0.006, offpeak: { in: 0.15, out: 0.60, cacheRead: 0.003 } },
};

// Google 已經停用、新使用者叫不動的 Gemini 模型（模型清單 API 還是會列出來，選了只會得到 404「no longer available」）。
// 執行時遇到新的停用模型會自動記進 ai.json 的 geminiGone，不用每次改這裡。
export const GEMINI_GONE = new Set(['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-4-argon', 'gemini-3.7-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);
// 「自動」只用 Flash／Flash-Lite（便宜、有免費額度）；Gemini 4 這類旗艦模型很貴，要使用者自己選
export const isGeminiFlash = (n: string) => /-flash(-lite)?(-preview)?$/.test(n);
export const geminiVer = (n: string) => parseFloat((String(n).match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || '0');

// 「自動」模式的順序：整首翻譯先用 Sonnet（準、價格約 Opus 一半）；查字典、文法解說這種短問題先用最便宜的 Haiku。
// 不放 Opus：只有使用者自己選才用（設定畫面也是這樣寫的）。
export const AUTO_ORDER: Record<'claude' | 'deepseek', { full: string[]; quick: string[] }> = {
  claude: { full: ['claude-sonnet-5-5', 'claude-haiku-5-5'], quick: ['claude-haiku-5-5', 'claude-sonnet-5-5'] },
  deepseek: { full: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'], quick: ['deepseek-flash', 'deepseek-chat'] },
};

// DeepSeek 尖峰時段（UTC；台灣時間平日 09:00–12:00、14:00–18:00），官方調整時要跟著改
export function deepseekPeak(d = new Date()) {
  const h = d.getUTCHours(), wd = d.getUTCDay();
  return wd >= 1 && wd <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}
export function priceOf(model: string, d = new Date()) {
  let p = PRICES[model];
  if (!p) return null;
  if (p.until && p.next && d >= new Date(p.until + 'T00:00:00Z')) p = { ...p, ...p.next };
  const { until, next, offpeak, ...base } = p;
  return offpeak && !deepseekPeak(d) ? { ...base, ...offpeak, now: '離峰' } : base;
}
// inTok 是總輸入（含快取），cacheRead／cacheWrite 另外計價：讀快取用各模型的快取價（沒寫就 0.1 倍）、寫快取約 1.25 倍輸入價
export const costOf = (model: string, inTok: number, outTok: number, cacheRead = 0, cacheWrite = 0, d?: Date) => {
  const p = priceOf(model, d);
  if (!p) return null;
  const plain = Math.max(0, inTok - cacheRead - cacheWrite);
  const cr = p.cacheRead != null ? p.cacheRead : p.in * 0.1;
  return (plain * p.in + cacheRead * cr + cacheWrite * p.in * 1.25 + outTok * p.out) / 1e6;
};
