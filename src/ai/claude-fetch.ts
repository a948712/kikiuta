import { claudeStatus } from './claude.ts';
import { requestJson } from './request.ts';
import type { ClaudeTransport } from './types.ts';

/** 直接呼叫 Messages API、一次收完整個回應（手機版的雲端小幫手、擴充功能） */
export const claudeFetch: ClaudeTransport = {
  maxTokens: 16000,
  async send(key, request, { fallback, signal }) {
    const r = await requestJson('Claude', 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
        ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
      },
      body: JSON.stringify(fallback ? { ...request, fallbacks: 'default' } : request),
    }, 5 * 60 * 1000, signal);
    if (!r.ok) throw claudeStatus(r.status, r.message);
    return { ...r.body, content: Array.isArray(r.body?.content) ? r.body.content : [] };
  },
};
