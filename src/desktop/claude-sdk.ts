import { claudeStatus } from '../ai/claude.ts';
import { AiError, abortError, cutError, fetchError, isAbort, slowError } from '../ai/request.ts';
import type { ClaudeTransport } from '../ai/types.ts';

/** 用官方套件呼叫 Claude，邊收邊讀：整首翻譯要好幾分鐘也不會因為等太久被斷線 */
export const claudeSdk: ClaudeTransport = {
  maxTokens: 32000,
  async send(key, request, { fallback, signal }) {
    // maxRetries: 0：套件自己也會重試，跟 tryModels 相乘會變成十幾次；要不要重送只由 tryModels 決定
    const { Anthropic } = await import('@anthropic-ai/sdk');   // 很大，用到才讀
    const client = new Anthropic({ apiKey: key, timeout: 5 * 60 * 1000, maxRetries: 0 });
    const opt = signal ? { signal } : undefined, t0 = Date.now();
    let started = false;   // 已經開始收到回應
    const on = () => { started = true; };
    try {
      return fallback
        ? await client.beta.messages.stream({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, opt).on('connect', on).finalMessage()
        : await client.messages.stream(request, opt).on('connect', on).finalMessage();
    } catch (err) {
      if (isAbort(err, signal)) throw abortError(signal);
      if (err instanceof Anthropic.APIConnectionTimeoutError) throw slowError('Claude');
      if (err instanceof Anthropic.APIError && err.status) throw claudeStatus(err.status, (err.error as any)?.error?.message || err.message);
      if (started) throw (err as any)?.type === 'overloaded_error' ? new AiError('Claude 現在太忙，請稍後再試', 'fatal') : cutError('Claude');
      if (err instanceof Anthropic.APIConnectionError) throw fetchError('Claude', err.cause || err, t0);
      throw new AiError('Claude：' + ((err as Error)?.message || err), 'fatal');
    }
  },
};
