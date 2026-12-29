// AI 的八件事：整首翻譯、查字典、文法解說、聽寫講解、認歌名、聽影片對時、聽影片逐字對時、聽跟唱的錄音。
// 電腦版（src/desktop/ai.ts）、手機版的雲端小幫手（src/worker）、擴充功能都呼叫 runAi，只差在金鑰放哪裡、怎麼連 Claude。
import { claudeChat } from './claude.ts';
import { deepseekChat } from './deepseek.ts';
import { geminiChat, geminiHear, geminiListen, geminiModels, geminiPick } from './gemini.ts';
import { AUTO_ORDER, KNOWN_MODELS, PRICES, PRICES_CHECKED, PROVIDERS, PROVIDER_NAME, USD_TWD, costOf, deepseekPeak, isGeminiFlash, isProvider, priceOf, type Provider } from './models.ts';
import { aiParse, alignParse, cleanTitleReply, pickJson, wordsParse } from './parse.ts';
import { ALIGN_SYSTEM, DICT_SYSTEM, EXPLAIN_SYSTEM, GRAMMAR_SYSTEM, HEAR_SYSTEM, TITLE_SYSTEM, TRANSLATE_SYSTEM, WORDS_SYSTEM, aiPrompt, aiPromptPick, alignPrompt, clip, wordsPrompt } from './prompts.ts';
import { AiError, abortError, isAbort } from './request.ts';
import type { AiConfig, AiJob, ChatOptions, ChatReply, LastUse, Usage } from './types.ts';

export type { AiConfig, AiJob, ClaudeTransport, LastUse } from './types.ts';

const CHAT: Record<Provider, (job: AiJob, system: string, user: string, opt?: ChatOptions) => Promise<ChatReply>> = { claude: claudeChat, gemini: geminiChat, deepseek: deepseekChat };
export const keyOf = (c: AiConfig, p: Provider) => c[`${p}Key`] || '';
const providerOf = (c: AiConfig): Provider => (isProvider(c.provider) ? c.provider : PROVIDERS.find((p) => keyOf(c, p)) || 'gemini');
const isFree = (model: string) => Boolean(PRICES[model]?.free);
const BAD_FORMAT = 'AI 回傳的格式看不懂，請再試一次';

interface Answer { text: string; provider: Provider; model: string; usage: Usage }
async function ask(job: AiJob, system: string, user: string, opt: ChatOptions = {}): Promise<Answer> {
  const provider = isProvider(opt.provider) ? opt.provider : providerOf(job.config);
  if (!keyOf(job.config, provider)) throw new Error(`還沒填 ${PROVIDER_NAME[provider]} 金鑰`);
  const r = await CHAT[provider](job, system, user, opt);
  return { text: r.text, provider, model: r.model, usage: { inTok: r.inTok, outTok: r.outTok, usd: costOf(r.model, r.inTok, r.outTok, r.cacheRead, r.cacheWrite), free: isFree(r.model) } };
}
/** 短問題：先用便宜、快的模型，回 JSON */
const askJson = async (job: AiJob, system: string, user: (string | false)[]) => {
  const r = await ask(job, system, user.filter(Boolean).join('\n'), { quick: true, json: true });
  return { j: pickJson(r.text), by: { provider: r.provider, model: r.model, usage: r.usage } };
};

type Body = Record<string, any>;
const list = (v: unknown, n: number): any[] => (Array.isArray(v) ? v.slice(0, n) : []);
const around = (b: Body) => (b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '');
const partsOf = (v: unknown) => list(v, 20).map((x) => ({ jp: clip(x?.jp, 60), kana: clip(x?.kana, 80), role: clip(x?.role, 160) })).filter((x) => x.jp);

/** 整首翻譯。250 行以內一次翻完；更長的分段翻，每段都附上整首的日文當前後文，避免人稱、用詞前後不一 */
async function translate(job: AiJob, b: Body) {
  const lines = list(b.lines, 800).map((x) => String(x || '').slice(0, 300));
  if (!lines.length) throw new AiError('沒有歌詞', 'fatal', 400);
  const title = clip(b.title, 200), artist = clip(b.artist, 200), opt = { provider: b.provider };
  const LIMIT = 250, CHUNK = 200, step = lines.length <= LIMIT ? lines.length : CHUNK;
  const out = new Array<string>(lines.length).fill(''), whole = clip(lines.join('\n'), 6000);
  const sum: Usage = { inTok: 0, outTok: 0, usd: 0, free: true };
  let last!: Answer;
  const add = (r: Answer) => {
    last = r;
    sum.inTok += r.usage.inTok; sum.outTok += r.usage.outTok;
    sum.usd = sum.usd == null || r.usage.usd == null ? null : sum.usd + r.usage.usd;
    sum.free &&= r.usage.free;
  };
  for (let off = 0; off < lines.length; off += step) {
    const part = lines.slice(off, off + step);
    const r = await ask(job, TRANSLATE_SYSTEM, aiPrompt(part, title, artist, off, step < lines.length ? whole : ''), opt);
    aiParse(r.text, part.length, off).forEach((x, i) => { out[off + i] = x; });
    add(r);
  }
  // AI 漏掉的行：再用一個小請求補翻一次（只送漏掉的行）
  const missing = lines.map((l, i) => [i, l] as const).filter(([i, l]) => !out[i] && /[^\s\p{P}\p{S}]/u.test(l));
  if (missing.length && missing.length <= 80 && out.some(Boolean)) {
    try {
      const r = await ask(job, TRANSLATE_SYSTEM, aiPromptPick(missing, title, artist, whole), opt);
      const parsed = aiParse(r.text, lines.length);
      for (const [i] of missing) out[i] = parsed[i] || '';
      add(r);
    } catch (err) { if (isAbort(err, job.signal)) throw abortError(job.signal); /* 補翻失敗就算了，前端會用 Google 補 */ }
  }
  const hit = out.filter(Boolean).length;
  if (!hit) throw new Error(BAD_FORMAT);
  // 最近一次的實際用量：存起來，設定畫面拿來估花費。「測試金鑰」只有一行，不要拿來估
  const use: LastUse = { model: last.model, lines: lines.length, chars: lines.join('').length, inTok: sum.inTok, outTok: sum.outTok };
  const _last = b.test !== true && lines.length >= 5 ? { [last.provider]: use } : null;
  return { lines: out, hit, total: lines.length, provider: last.provider, model: last.model, usage: sum, ...(_last ? { _last } : {}) };
}

/** 查字典：依照這句歌詞校驗字典內容 */
async function dict(job: AiJob, b: Body) {
  const w = b.word || {}, jisho = list(b.jisho, 3);
  const { j, by } = await askJson(job, DICT_SYSTEM, [
    `歌詞這一句：${clip(b.line, 200) || '（沒有上下文）'}`,
    (b.prev || b.next) && `前後句：${clip(b.prev, 120)}／${clip(b.next, 120)}`,
    `學習者點的詞：${clip(w.surface, 40)}`,
    `自動斷詞結果：原形 ${clip(w.basic, 40)}、讀音 ${clip(w.reading, 40)}、詞性 ${clip(w.pos, 20)}${w.detail ? '（' + clip(w.detail, 20) + '）' : ''}${w.form ? '、活用 ' + clip(w.form, 20) : ''}`,
    b.lookWord && b.lookWord !== w.basic && `字典改查：${clip(b.lookWord, 40)}`,
    'Jisho 字典結果：',
    jisho.map((e, i) => `${i + 1}. ${clip(e.word, 30)}【${clip(e.reading, 30)}】 ` + list(e.senses, 4).map((x, k) => `(${k + 1}) ${clip(x, 120)}`).join(' ')).join('\n') || '（查不到）',
    b.zh && `Google 辭典的中文：${clip(b.zh, 200)}`,
  ]);
  if (!j?.meaning) throw new Error('AI 回傳的格式看不懂');
  const ai: Record<string, string> = {};
  for (const k of ['word', 'base', 'reading', 'surfaceReading', 'pos', 'meaning', 'explain', 'lineZh', 'check', 'best']) ai[k] = clip(j[k], 400);
  return { ai, ...by };
}

/** 解釋一句歌詞的文法句型 */
async function grammar(job: AiJob, b: Body) {
  const line = clip(b.line, 300).trim();
  if (!line) throw new Error('沒有歌詞');
  const { j, by } = await askJson(job, GRAMMAR_SYSTEM, [b.title && `歌曲：${clip(b.title, 120)}`, around(b), `要講解的這句：${line}`]);
  if (!j || (!j.zh && !Array.isArray(j.points))) throw new Error(BAD_FORMAT);
  const points = list(j.points, 6).map((x) => ({ pattern: clip(x?.pattern, 60), jlpt: clip(x?.jlpt, 8), explain: clip(x?.explain, 500), example: clip(x?.example, 300) }));
  return { g: { zh: clip(j.zh, 400), note: clip(j.note, 600), parts: partsOf(j.parts), points: points.filter((x) => x.pattern || x.explain) }, ...by };
}

/** 聽寫的「AI 講解」：講解答錯（或要問）的字，再講整句 */
async function explain(job: AiJob, b: Body) {
  const line = clip(b.line, 300).trim();
  if (!line) throw new Error('沒有歌詞');
  const words = list(b.words, 12)
    .map((w) => ({ word: clip(w?.word, 40).trim(), wrong: list(w?.wrong, 4).map((x) => clip(x, 40).trim()).filter(Boolean) })).filter((w) => w.word);
  const { j, by } = await askJson(job, EXPLAIN_SYSTEM, [
    b.title && `歌曲：${clip(b.title, 120)}`, around(b), `這句歌詞：${line}`,
    words.length ? '要講解的字：\n' + words.map((w, i) => `${i + 1}. ${w.word}${w.wrong.length ? `（學生答成：${w.wrong.join('、')}）` : ''}`).join('\n')
      : '學生沒有答錯，請挑這句裡 1～3 個值得學的字講解。',
  ]);
  if (!j || (!Array.isArray(j.words) && !j.zh)) throw new Error(BAD_FORMAT);
  return {
    e: {
      words: list(j.words, 12).map((x) => ({ word: clip(x?.word, 40), kana: clip(x?.kana, 60), meaning: clip(x?.meaning, 200), explain: clip(x?.explain, 500), mistake: clip(x?.mistake, 500) })).filter((x) => x.word),
      zh: clip(j.zh, 400), tip: clip(j.tip, 300), parts: partsOf(j.parts),
      points: list(j.points, 6).map((x) => ({ pattern: clip(x?.pattern, 60), jlpt: clip(x?.jlpt, 8), explain: clip(x?.explain, 500) })).filter((x) => x.pattern || x.explain),
    }, ...by,
  };
}

/** 從 YouTube 影片標題判斷歌名、歌手（找歌詞用） */
async function title(job: AiJob, b: Body) {
  const name = clip(b.title, 300).trim();
  if (!name) throw new Error('沒有影片標題');
  const { j, by } = await askJson(job, TITLE_SYSTEM, [
    `影片標題：${name}`, b.author && `頻道名稱：${clip(b.author, 120)}`, b.duration && `影片長度：${Math.round(Number(b.duration) || 0)} 秒`,
  ]);
  const t = cleanTitleReply(j);
  if (!t) throw new Error('AI 回傳的格式看不懂');
  return { t, ...by };
}

/**
 * AI 對時：聽影片找每一行開始唱的時間。只有 Gemini 聽得到聲音；
 * DeepSeek、Claude 的 API 只收文字，給出來的時間只能用猜的，所以不用它們。
 */
async function align(job: AiJob, b: Body) {
  const videoId = String(b.videoId || '');
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('影片 ID 不正確');
  const lines = list(b.lines, 400).map((x) => clip(x, 200).replace(/[\r\n]+/g, ' ').trim());
  if (!lines.some(Boolean)) throw new Error('沒有歌詞');
  if (!job.config.geminiKey) throw new AiError('AI 對時要用 Gemini，請先到「設定 → AI 翻譯服務」填 Gemini 金鑰', 'fatal');
  const duration = Math.max(0, Math.round(Number(b.duration) || 0));
  const r = await geminiListen(job, videoId, ALIGN_SYSTEM, alignPrompt(lines, { title: clip(b.title, 200), duration }), (text) => {
    const p = alignParse(text, lines.length, duration);
    return p.hit ? p : null;
  });
  return { ...r.value, provider: 'gemini', model: r.model, usage: heardUsage(r) };
}
/** 換下一個模型之前花掉的，一起算進這次的用量 */
function heardUsage(r: { model: string; inTok: number; outTok: number; wasted: { model: string; inTok: number; outTok: number }[] }): Usage {
  let { inTok, outTok } = r, usd = costOf(r.model, inTok, outTok);
  for (const w of r.wasted) { inTok += w.inTok; outTok += w.outTok; if (usd != null) usd += costOf(w.model, w.inTok, w.outTok) || 0; }
  return { inTok, outTok, usd, free: isFree(r.model) };
}

/**
 * AI 逐字對時：聽影片找每個字開始唱的時間（卡拉 OK 的演唱進度用）。每行送「切好的字」（畫面的 tapUnits）和大約的開始時間，
 * 回傳每個字的影片秒數；怎麼用（只取行內節奏、對齊原本的行時間）在畫面那邊（core/karaoke.ts 的 aiWordTaps）。
 */
async function alignWords(job: AiJob, b: Body) {
  const videoId = String(b.videoId || '');
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('影片 ID 不正確');
  const rows = list(b.lines, 400).map((x) => ({
    n: Math.floor(Number(x?.n)), start: x?.start == null || !Number.isFinite(Number(x.start)) ? null : Math.max(0, Number(x.start)),
    units: list(x?.units, 80).map((u) => clip(u, 24).replace(/[\r\n]+/g, ' ')),
  })).filter((r) => r.n > 0 && r.units.length && r.units.every(Boolean));
  if (!rows.length) throw new Error('沒有歌詞');
  if (!job.config.geminiKey) throw new AiError('AI 逐字對時要用 Gemini，請先到「設定 → AI 翻譯服務」填 Gemini 金鑰', 'fatal');
  const duration = Math.max(0, Math.round(Number(b.duration) || 0)), want = new Map(rows.map((r) => [r.n, r.units.length]));
  const r = await geminiListen(job, videoId, WORDS_SYSTEM, wordsPrompt(rows, { title: clip(b.title, 200), duration }), (text) => {
    const p = wordsParse(text, want, duration);
    return p.hit ? p : null;
  });
  return { ...r.value, provider: 'gemini', model: r.model, usage: heardUsage(r) };
}

/**
 * 聽使用者跟唱的錄音，寫下聽到的假名。故意不告訴 AI 歌詞是什麼：知道答案就會照著寫，聽不出哪裡沒唱清楚。
 * 跟歌詞比對在畫面這邊做（core/singcheck.ts）。
 */
async function hear(job: AiJob, b: Body) {
  const audio = String(b.audio || '');
  if (!audio || !/^[A-Za-z0-9+/]+=*$/.test(audio)) throw new Error('沒有錄音');
  if (!job.config.geminiKey) throw new AiError('聽錄音要用 Gemini，請先到「設定 → AI 翻譯服務」填 Gemini 金鑰', 'fatal');
  const r = await geminiHear(job, audio, HEAR_SYSTEM, (text) => { const j = pickJson(text); return typeof j?.kana === 'string' ? clip(j.kana, 400) : null; });
  return { kana: r.value, provider: 'gemini', model: r.model, usage: heardUsage(r) };
}

const ACTIONS: Record<string, (job: AiJob, body: Body) => Promise<object>> = {
  '/ai/translate': translate, '/ai/dict': dict, '/ai/grammar': grammar, '/ai/explain': explain, '/ai/title': title, '/ai/align': align, '/ai/words': alignWords, '/ai/hear': hear,
};
/** 送來的內容最多幾 bytes：錄音最長 40 秒，轉成 16 kHz 的 WAV 再編碼大約 1.7 MB */
export const bodyLimit = (path: string) => (path === '/ai/hear' ? 2560 : 512) * 1024;
/** 整體的時間上限（毫秒）。沒有這個動作時回傳 0 */
export const limitOf = (path: string) => (!ACTIONS[path] ? 0 : path === '/ai/align' || path === '/ai/words' ? 12 * 60_000 : path === '/ai/translate' ? 8 * 60_000 : 2 * 60_000);

/** 做一件 AI 的事。出錯（沒金鑰、對方拒絕、看不懂回覆）丟 Error，訊息可以直接給使用者看 */
export function runAi(path: string, body: Body, job: AiJob): Promise<object> {
  const run = ACTIONS[path];
  if (!run) return Promise.reject(new Error('not found'));
  return run(job, body && typeof body === 'object' ? body : {});
}

/** 給設定畫面看的：每家有沒有金鑰、能用的模型、價格。不含金鑰本身 */
export async function describeAi(job: AiJob) {
  const c = job.config, models: Record<Provider, string[]> = { ...KNOWN_MODELS };
  if (c.geminiKey) { try { models.gemini = await geminiModels(job); } catch { /* 用內建清單 */ } }
  const prices: Record<string, ReturnType<typeof priceOf>> = {};
  for (const p of PROVIDERS) for (const m of models[p]) prices[m] = priceOf(m);
  const one = (p: Provider) => ({ has: !!keyOf(c, p), hint: keyOf(c, p) ? '…' + keyOf(c, p).slice(-4) : '', model: (p === 'gemini' ? geminiPick(c) : c[`${p}Model`]) || 'auto' });
  return {
    provider: providerOf(c), models, prices, peak: deepseekPeak(), last: c.last || {}, pricesChecked: PRICES_CHECKED, usdTwd: USD_TWD,
    auto: { claude: AUTO_ORDER.claude.full[0], deepseek: AUTO_ORDER.deepseek.full[0], gemini: models.gemini.find(isGeminiFlash) || models.gemini[0] || '' },
    gemini: one('gemini'), deepseek: one('deepseek'), claude: one('claude'),
  };
}
