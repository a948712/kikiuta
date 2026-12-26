import type { Provider } from './models.ts';
import type { AiError } from './request.ts';

/** 使用者的 AI 設定。金鑰從哪裡來由各版本決定：電腦版在 ai.json（加密），手機版和擴充功能在瀏覽器裡 */
export interface AiConfig {
  provider?: string;
  geminiKey?: string | null; geminiModel?: string;
  deepseekKey?: string | null; deepseekModel?: string;
  claudeKey?: string | null; claudeModel?: string;
  /** 最近一次整首翻譯的用量（設定畫面估花費用） */
  last?: Partial<Record<Provider, LastUse>>;
  /** 執行時遇到的已停用 Gemini 模型 */
  geminiGone?: string[];
}
export interface LastUse { model: string; lines: number; chars: number; inTok: number; outTok: number }

export interface ChatOptions { quick?: boolean; json?: boolean; provider?: string }
export interface ChatReply { text: string; model: string; inTok: number; outTok: number; cacheRead?: number; cacheWrite?: number }
/** usd：null＝不知道這個模型的價格 */
export interface Usage { inTok: number; outTok: number; usd: number | null; free: boolean }

/** 送給 Claude 的內容（Messages API） */
export interface ClaudeRequest {
  model: string; max_tokens: number; system: string;
  messages: { role: 'user'; content: string }[];
  output_config?: { effort: 'low' | 'medium' };
}
export interface ClaudeMessage {
  model?: string; stop_reason?: string | null;
  content: { type: string; text?: string }[];
  usage?: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
}
/**
 * 怎麼把請求送到 Claude。電腦版用官方套件邊收邊讀（src/desktop/claude-sdk.ts），很長的回應也不會逾時；
 * 手機版的雲端小幫手 CPU 時間很少、擴充功能要小，直接呼叫 API（claude-fetch.ts）。
 */
export interface ClaudeTransport {
  maxTokens: number;
  /** fallback：這個模型拒絕時，讓 Anthropic 在同一個請求裡換別的模型。出錯丟 AiError */
  send(key: string, request: ClaudeRequest, options: { fallback: boolean; signal?: AbortSignal }): Promise<ClaudeMessage>;
}

/** 做一件 AI 的事需要的東西 */
export interface AiJob {
  config: AiConfig;
  claude: ClaudeTransport;
  signal?: AbortSignal;
  /** 某個 Gemini 模型已經停用：電腦版會記進設定檔 */
  onGeminiGone?: (model: string) => void;
}
export type { AiError };
