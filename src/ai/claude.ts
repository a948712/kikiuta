import { AUTO_ORDER } from './models.ts';
import { AiError, tryModels } from './request.ts';
import type { AiJob, ChatOptions, ChatReply, ClaudeMessage, ClaudeRequest } from './types.ts';

/** Claude 回的狀態碼 → 給使用者看的說明，和要不要換模型 */
export function claudeStatus(status: number, message: string): AiError {
  if (status === 401) return new AiError('Claude 金鑰不正確', 'fatal', status);
  if (status === 403) return new AiError('這把 Claude 金鑰沒有權限（帳戶可能還沒儲值）', 'fatal', status);
  if (status === 404) return new AiError('Claude 沒有這個模型', 'skip', status);
  if (status === 429) return new AiError('Claude 使用量超過上限，請稍後再試', 'skip', status);
  if (status >= 500) return new AiError('Claude 現在太忙，請稍後再試', 'busy', status);
  if (/credit|balance/i.test(message)) return new AiError('Claude 帳戶餘額不足，請先儲值', 'fatal', status);
  return new AiError('Claude：' + message, 'fatal', status);
}

export async function claudeChat(job: AiJob, system: string, user: string, opt: ChatOptions = {}): Promise<ChatReply> {
  const { config: c, claude, signal } = job, key = String(c.claudeKey);
  const pick = c.claudeModel || 'auto';
  const list = pick === 'auto' ? AUTO_ORDER.claude[opt.quick ? 'quick' : 'full'] : [pick];
  return tryModels(list, async (model) => {
    const haiku = model.includes('haiku');
    const base: ClaudeRequest = { model, max_tokens: claude.maxTokens, system, messages: [{ role: 'user', content: user }] };
    const send = (request: ClaudeRequest, fallback: boolean) => claude.send(key, request, { fallback, ...(signal ? { signal } : {}) });
    let msg: ClaudeMessage;
    try {
      msg = await send({ ...base, output_config: { effort: opt.quick || haiku ? 'low' : 'medium' } }, !haiku);
    } catch (err) {
      // 這個模型不收 fallbacks 或 output_config：拿掉再送一次（400 還沒開始算，不收錢）
      if (haiku || !(err instanceof AiError) || err.httpStatus !== 400 || !/beta|fallback|output_config/i.test(err.message)) throw err;
      msg = await send(base, false);
    }
    if (msg.stop_reason === 'refusal') throw new AiError('Claude 拒絕處理這段歌詞', 'skip');
    const u = msg.usage || {}, cacheRead = u.cache_read_input_tokens || 0, cacheWrite = u.cache_creation_input_tokens || 0;
    return {
      text: msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'), model: msg.model || model,
      inTok: (u.input_tokens || 0) + cacheRead + cacheWrite, outTok: u.output_tokens || 0, cacheRead, cacheWrite,
    };
  }, signal);
}
