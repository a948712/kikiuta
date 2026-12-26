// 送請求給 AI、錯誤分類、要不要重送。
//
// AI 是按用量收錢的：送到之後才斷線、等太久沒回應，對方可能已經算完、照樣收錢，所以不自動重送，
// 要不要再送由使用者決定。唯一會自動重送的地方是 tryModels（test/aispend.test.js 守著這些規則）。

/**
 * busy＝伺服器忙：等一下再試一次，還是不行就換下一個模型
 * net ＝根本沒連上：再試一次就好，換模型也是連同一台伺服器
 * skip＝這個模型不能用（額度用完、沒有這個模型、拒絕處理）：直接換下一個
 * fatal＝停下來；abort＝使用者取消
 */
export type ErrorKind = 'busy' | 'net' | 'skip' | 'fatal' | 'abort';
export class AiError extends Error {
  kind: ErrorKind;
  /** 對方有回應、但狀態碼是錯誤 */
  httpStatus: number;
  constructor(message: string, kind: ErrorKind, httpStatus = 0) {
    super(message);
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const withSignal = (ms: number, signal?: AbortSignal) => (signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms));

export const isAbort = (err: any, signal?: AbortSignal) => !!(signal && signal.aborted) || err?.name === 'AbortError' || err?.kind === 'abort';
export function abortError(signal?: AbortSignal) {
  return new AiError(signal?.reason?.name === 'TimeoutError' ? 'AI 太久沒有回應，請再試一次或換模型' : '已取消', 'abort');
}
// 等太久沒回應（自己設的時限，或 Node 等回應標頭的 5 分鐘上限）
const isTimeout = (err: any) => err?.name === 'TimeoutError' || err?.cause?.code === 'UND_ERR_HEADERS_TIMEOUT';
export const slowError = (name: string) => new AiError(`${name} 太久沒有回應，請稍後再試或換別的模型`, 'fatal');
export const cutError = (name: string) => new AiError(`和 ${name} 的連線中斷了，請再試一次`, 'fatal');

/** fetch 失敗：分辨「根本沒連上」和「送出去等了幾秒才斷」。連線階段的錯誤（找不到主機、拒絕連線、連線逾時）一定沒送到 */
export function fetchError(name: string, err: any, t0: number, signal?: AbortSignal) {
  if (signal?.aborted) return abortError(signal);
  if (isTimeout(err)) return slowError(name);
  const c = err?.cause || {};
  const never = /CONNECT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UNREACH/.test(c.code || '') || c.syscall === 'connect';
  return !never && Date.now() - t0 > 3000 ? cutError(name) : new AiError(`連不到 ${name}：${c.code || err?.message}`, 'net');
}

export interface Reply { ok: boolean; status: number; body: any; message: string }
/** 送出並讀完 JSON 回應。連線的問題丟 AiError；狀態碼是錯誤的照樣回傳，由各家自己解釋 */
export async function requestJson(name: string, url: string, init: RequestInit, ms: number, signal?: AbortSignal): Promise<Reply> {
  const t0 = Date.now();
  let r: Response;
  try { r = await fetch(url, { ...init, signal: withSignal(ms, signal) }); } catch (err) { throw fetchError(name, err, t0, signal); }
  let body: any;
  try { body = await r.json(); } catch (err) {
    if (signal?.aborted) throw abortError(signal);
    if (isTimeout(err)) throw slowError(name);
    if (r.ok) throw cutError(name);   // 成功的回應讀到一半斷線，不能當成「沒有內容」；錯誤的回應看狀態碼就好
    body = {};
  }
  return { ok: r.ok, status: r.status, body, message: body?.error?.message || `HTTP ${r.status}` };
}

/** 依序試每個模型；錯誤的種類（ErrorKind）決定下一步 */
export async function tryModels<T>(list: readonly string[], run: (model: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
  let last: AiError | null = null;
  const tried: string[] = [];
  for (const model of list) {
    tried.push(model);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw abortError(signal);
      try { return await run(model); } catch (err) {
        if (isAbort(err, signal)) throw abortError(signal);
        if (!(err instanceof AiError)) throw err;
        last = err;
        if ((err.kind === 'busy' || err.kind === 'net') && attempt === 0) { await wait(2500); continue; }
        if (err.kind === 'busy' || err.kind === 'skip') break;
        throw err;
      }
    }
  }
  // 附上用過哪些模型，畫面上看得出換模型後是不是真的換了
  if (last) throw new AiError(`${last.message}（用的模型：${tried.join('、')}）`, last.kind, last.httpStatus);
  throw new Error('翻譯失敗');
}
