import { GEMINI_GONE, KNOWN_MODELS, PRICES, geminiVer, isGeminiFlash } from './models.ts';
import { AiError, requestJson, tryModels } from './request.ts';
import type { AiJob, ChatOptions, ChatReply } from './types.ts';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

// 每把金鑰各記一份：能用的模型不一樣（雲端小幫手同時服務好幾個人）。用 SHA-256 當索引，不留金鑰本身
interface KeyState { list: string[] | null; listAt: number; good: string | null; gone: Set<string> }
const LIST_TTL = 10 * 60 * 1000, MAX_KEYS = 50;
const states = new Map<string, KeyState>();
async function stateOf(key: string): Promise<KeyState> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const h = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  let st = states.get(h);
  if (!st) {
    states.set(h, st = { list: null, listAt: 0, good: null, gone: new Set() });
    if (states.size > MAX_KEYS) states.delete(states.keys().next().value!);
  }
  return st;
}
/** 使用者重新存了金鑰：下次重抓模型清單 */
export const forgetGemini = () => states.clear();

const goneSet = (job: AiJob, st: KeyState) => new Set([...GEMINI_GONE, ...st.gone, ...(Array.isArray(job.config.geminiGone) ? job.config.geminiGone : [])]);
const keyOf = (job: AiJob) => String(job.config.geminiKey || '');

/** 設定裡選的 Gemini 模型；已經停用的當成「自動」 */
export function geminiPick(config: AiJob['config']) {
  const m = config.geminiModel || 'auto';
  return m !== 'auto' && (GEMINI_GONE.has(m) || config.geminiGone?.includes(m)) ? 'auto' : m;
}

async function call(job: AiJob, path: string, body: object | null, ms: number): Promise<any> {
  const r = await requestJson('Gemini', API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': keyOf(job), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, ms, job.signal);
  if (r.ok) return r.body;
  const { status, message: msg } = r, fail = (text: string, kind: AiError['kind']) => new AiError(text, kind, status);
  if (status === 400 && /API key/i.test(msg)) throw new AiError('Gemini 金鑰不正確', 'fatal', 401);   // Google 用 400 回，不要跟「設定不支援」混在一起
  if (status === 429) throw fail('Gemini 免費額度暫時用完了，請晚點或明天再試', 'skip');
  if (status === 404 && /no longer available|deprecated|retired|shut ?down/i.test(msg)) {
    const m = (path.match(/^\/([^:/?]+):/) || [])[1] || '';
    if (m) await markGone(job, m);
    throw fail(`Gemini 已經停用 ${m || '這個模型'}${m && job.onGeminiGone ? '，設定已改回「自動」' : ''}，請換別的模型`, 'skip');
  }
  if (status === 404) throw fail('Gemini 沒有這個模型：' + msg, 'skip');
  if (status >= 500 || /high demand|overloaded/i.test(msg)) throw fail('Gemini 現在太多人用（伺服器忙碌），請稍後再試', 'busy');
  throw fail('Gemini：' + msg, 'fatal');
}
async function markGone(job: AiJob, model: string) {
  if (!/^[\w.-]{1,60}$/.test(model)) return;
  const st = await stateOf(keyOf(job));
  st.gone.add(model); st.list = null;
  if (st.good === model) st.good = null;
  job.onGeminiGone?.(model);
}
const generate = (job: AiJob, model: string, body: object, ms = 3 * 60 * 1000) => call(job, `/${encodeURIComponent(model)}:generateContent`, body, ms);

/** 這把金鑰能用的模型。抓不到清單（不用錢，怎麼斷都沒關係）就用內建的；金鑰不對才丟錯誤 */
export async function geminiModels(job: AiJob): Promise<string[]> {
  const st = await stateOf(keyOf(job));
  if (st.list && Date.now() - st.listAt < LIST_TTL) return st.list;
  const gone = goneSet(job, st), builtin = KNOWN_MODELS.gemini.filter((n) => !gone.has(n));
  let names: string[];
  try {
    const j = await call(job, '?pageSize=200', null, 60 * 1000);
    names = (j.models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m: any) => String(m.name || '').replace(/^models\//, ''))
      .filter((n: string) => !gone.has(n) && (/^gemini-[\d.]+-(flash(-lite)?|pro)(-preview)?$/.test(n) || Boolean(PRICES[n])));
  } catch (err) {
    if (err instanceof AiError && (err.kind === 'abort' || (err.kind === 'fatal' && err.httpStatus))) throw err;
    return builtin;
  }
  // 排序：Flash（新的在前）→ Flash 預覽版 → Gemini 4 等旗艦（貴）→ Flash-Lite
  const rank = (n: string) => (/-flash$/.test(n) ? 0 : /-flash-preview$/.test(n) ? 20 : /-flash-lite(-preview)?$/.test(n) ? 100 : 50) - geminiVer(n);
  st.listAt = Date.now();
  return (st.list = [...new Set(names.length ? names : builtin)].sort((a, b) => rank(a) - rank(b)));
}

/** 回應裡的文字和用量；what：拒絕時說的是「這段歌詞」還是「這部影片」 */
function read(j: any, what: string) {
  const cand = (j.candidates || [])[0], why = j.promptFeedback?.blockReason, u = j.usageMetadata || {};
  if (!cand) throw new AiError(`Gemini 拒絕處理${what}${why ? `（${why}）` : ''}`, 'skip');
  return {
    text: ((cand.content?.parts || []) as any[]).filter((p) => !p.thought).map((p) => p.text || '').join(''),
    finish: String(cand.finishReason || ''), inTok: u.promptTokenCount || 0, outTok: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
  };
}

export async function geminiChat(job: AiJob, system: string, user: string, opt: ChatOptions = {}): Promise<ChatReply> {
  const pick = geminiPick(job.config), st = await stateOf(keyOf(job));
  let list = pick === 'auto' ? (await geminiModels(job)).filter(isGeminiFlash).slice(0, 4) : [pick];
  if (pick === 'auto' && st.good) list = [st.good, ...list.filter((m) => m !== st.good)];
  // 少思考（快、便宜）：Gemini 3 以後用 thinkingLevel（有些模型不准把思考關掉，thinkingBudget: 0 會回 400 invalid argument），2.x 用 thinkingBudget: 0
  const body = (model: string, think: boolean) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.4, maxOutputTokens: 32000, ...(opt.json ? { responseMimeType: 'application/json' } : {}),
      ...(think ? { thinkingConfig: geminiVer(model) >= 3 ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 } } : {}),
    },
  });
  try {
    return await tryModels(list, async (model) => {
      let j: any;
      try { j = await generate(job, model, body(model, true)); } catch (e) {
        // 400 常常只寫「Request contains an invalid argument」，看不出是哪個設定：拿掉思考設定再送一次
        if (!(e instanceof AiError) || e.httpStatus !== 400) throw e;
        j = await generate(job, model, body(model, false));
      }
      const { text, finish, inTok, outTok } = read(j, '這段歌詞');
      // 有回應但沒有內容（例如 RECITATION、SAFETY 擋下來）：換下一個模型試，也不要記成「好用的模型」
      if (!text.trim()) throw new AiError('Gemini 沒有回傳內容' + (finish && finish !== 'STOP' ? `（${finish}）` : ''), 'skip');
      if (pick === 'auto') st.good = model;
      return { text, model, inTok, outTok };
    }, job.signal);
  } catch (err) { if (st.good && list[0] === st.good) st.good = null; throw err; }
}

/** 聽聲音用哪些模型。自動：先用一般的 Flash（聽聲音比 Lite 準），Lite 放最後 */
async function earModels(job: AiJob) {
  const pick = geminiPick(job.config), flash = pick === 'auto' ? (await geminiModels(job)).filter(isGeminiFlash) : [pick], lite = (m: string) => /-lite/.test(m);
  return [...flash.filter((m) => !lite(m)), ...flash.filter(lite)].slice(0, 3);
}
/** 一個一個模型試到看得懂回覆為止。wasted：沒採用的那幾次，Google 一樣會收錢 */
async function listen<T>(job: AiJob, what: string, send: (model: string) => Promise<any>, parse: (text: string) => T | null, bad: string) {
  const wasted: { model: string; inTok: number; outTok: number }[] = [];
  const r = await tryModels(await earModels(job), async (model) => {
    const { text, inTok, outTok } = read(await send(model), what), value = parse(text);
    if (value === null) { wasted.push({ model, inTok, outTok }); throw new AiError(bad, 'skip'); }
    return { value, model, inTok, outTok };
  }, job.signal);
  return { ...r, wasted };
}

/** 聽一段錄音（WAV，base64） */
export function geminiHear<T>(job: AiJob, audio: string, system: string, parse: (text: string) => T | null) {
  const body = (plain: boolean) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio } }] }],
    generationConfig: { ...(plain ? {} : { temperature: 0 }), maxOutputTokens: 8000, responseMimeType: 'application/json' },
  });
  const send = async (model: string) => {
    try { return await generate(job, model, body(false), 90 * 1000); } catch (e) {
      if (!(e instanceof AiError) || e.httpStatus !== 400) throw e;
      return await generate(job, model, body(true), 90 * 1000).catch((e2) => { throw e2 instanceof AiError && e2.httpStatus === 400 ? new AiError(e2.message, 'skip', 400) : e2; });
    }
  };
  return listen(job, '這段錄音', send, parse, 'Gemini 回傳的格式看不懂');
}

/** 聽一部公開的 YouTube 影片（官方 API 直接收網址，不用下載音檔）。parse 看不懂回覆就換下一個模型，花掉的也算進用量 */
export function geminiListen<T>(job: AiJob, videoId: string, system: string, prompt: string, parse: (text: string) => T | null) {
  // 只要聽聲音：畫面用最低解析度、每 5 秒一張（省 token）。舊模型不支援這些設定就一步一步拿掉再送：
  // level 0 全部都有 → 1 拿掉每 5 秒一張和溫度（保留低解析度，不然畫面 token 會多好幾倍）→ 2 全部拿掉
  const video = { fileData: { fileUri: `https://www.youtube.com/watch?v=${videoId}` } };
  const body = (level: number) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [level ? video : { ...video, videoMetadata: { fps: 0.2 } }, { text: prompt }] }],
    generationConfig: {
      ...(level ? {} : { temperature: 0.1 }), maxOutputTokens: 32000, responseMimeType: 'application/json',
      ...(level < 2 ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}),
    },
  });
  // 明確說影片不能看的才算影片的問題；其他 400（例如這個模型不支援 YouTube 網址）換下一個模型試
  const videoErr = (msg: string) => /private|unavailable|permission|not (?:public|found|accessible)|\bage\b|restricted|region/i.test(msg);
  const send = async (model: string) => {
    for (let level = 0; ; level++) {
      try { return await generate(job, model, body(level), 6 * 60 * 1000); } catch (e) {
        if (!(e instanceof AiError) || e.httpStatus !== 400) throw e;
        if (videoErr(e.message)) throw new AiError('Gemini 讀不到這部影片（可能是私人、不公開、有年齡限制或地區限制的影片）：' + e.message, 'fatal', 400);
        if (level >= 2) throw new AiError(e.message, 'skip', 400);   // 400 常常只寫「invalid argument」：前兩次先拿掉一些設定再送
      }
    }
  };
  return listen(job, '這部影片', send, parse, 'Gemini 回傳的時間看不懂');
}
