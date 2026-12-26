import { AUTO_ORDER } from './models.ts';
import { AiError, requestJson, tryModels } from './request.ts';
import type { AiJob, ChatOptions, ChatReply } from './types.ts';

export async function deepseekChat(job: AiJob, system: string, user: string, opt: ChatOptions = {}): Promise<ChatReply> {
  const { config: c, signal } = job, pick = c.deepseekModel || 'auto';
  const list = pick === 'auto' ? AUTO_ORDER.deepseek[opt.quick ? 'quick' : 'full'] : [pick];
  const send = (body: object) => requestJson('DeepSeek', 'https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + c.deepseekKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, 3 * 60 * 1000, signal);
  return tryModels(list, async (model) => {
    const plain = { model, stream: false, max_tokens: 16000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
    // DeepSeek 預設會先「深度思考」很久（整首歌要好幾分鐘），翻譯、查字典、文法解說都用不到，關掉
    let r = await send({ ...plain, thinking: { type: 'disabled' }, ...(opt.json ? { response_format: { type: 'json_object' } } : {}) });
    if (r.status === 400 && /thinking|response_format/i.test(r.message)) r = await send(plain);
    const { status, message: msg, body: j } = r, fail = (text: string, kind: AiError['kind']) => new AiError(text, kind, status);
    if (!r.ok) {
      if (status === 401) throw fail('DeepSeek 金鑰不正確', 'fatal');
      if (status === 402) throw fail('DeepSeek 帳戶餘額不足，請先儲值', 'fatal');
      if (status === 429) throw fail('DeepSeek 請求太頻繁，請稍後再試', 'busy');
      if (status >= 500) throw fail('DeepSeek 現在太忙，請稍後再試', 'busy');
      if (/model/i.test(msg) && (status === 400 || status === 404)) throw fail('DeepSeek 沒有這個模型：' + msg, 'skip');
      throw fail('DeepSeek：' + msg, /max_tokens/i.test(msg) ? 'skip' : 'fatal');
    }
    const text = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    if (!text) throw new AiError('DeepSeek 沒有回傳內容', 'skip');
    const u = j.usage || {};
    return { text, model: j.model || model, inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0, cacheRead: u.prompt_cache_hit_tokens || 0 };
  }, signal);
}
