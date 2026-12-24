const fs = require('fs');
const path = require('path');
const { sendJson } = require('./web');
const { withRetrySync } = require('./retry');

const PROVIDERS = ['gemini', 'deepseek', 'claude'];
// 模型清單、價格、自動模式的順序只放在這裡一份，前端由 /ai/config 取得（價格最後核對：PRICES_CHECKED）
const PRICES_CHECKED = '2026-12';
const USD_TWD = 32;   // 大約的匯率，只用來顯示
const KNOWN_MODELS = {
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'],
};
// cacheRead：讀快取的價格（沒寫就當輸入價的 0.1 倍）。next：到 until 那天（UTC）以後改用的價格（優惠期結束）
const PRICES = {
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
const GEMINI_GONE = new Set(['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-4-argon', 'gemini-3.7-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);
// 「自動」只用 Flash／Flash-Lite（便宜、有免費額度）；Gemini 4 這類旗艦模型很貴，要使用者自己選
const isGeminiFlash = (n) => /-flash(-lite)?(-preview)?$/.test(n);
const geminiVer = (n) => parseFloat((String(n).match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);

// 「自動」模式的順序：整首翻譯先用 Sonnet（準、價格約 Opus 一半）；查字典、文法解說這種短問題先用最便宜的 Haiku。
// 不放 Opus：只有使用者自己選才用（設定畫面也是這樣寫的）。網頁版 web/worker.js 有一樣的一份。
const AUTO_ORDER = {
  claude: { full: ['claude-sonnet-5-5', 'claude-haiku-5-5'], quick: ['claude-haiku-5-5', 'claude-sonnet-5-5'] },
  deepseek: { full: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat'], quick: ['deepseek-flash', 'deepseek-chat'] },
};

// DeepSeek 尖峰時段（UTC；台灣時間平日 09:00–12:00、14:00–18:00），官方調整時要跟著改
function deepseekPeak(d = new Date()) {
  const h = d.getUTCHours(), wd = d.getUTCDay();
  return wd >= 1 && wd <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}
function priceOf(model, d = new Date()) {
  let p = PRICES[model];
  if (!p) return null;
  if (p.until && p.next && d >= new Date(p.until + 'T00:00:00Z')) p = { ...p, ...p.next };
  const { until, next, offpeak, ...base } = p;
  return offpeak && !deepseekPeak(d) ? { ...base, ...offpeak, now: '離峰' } : base;
}
// inTok 是總輸入（含快取），cacheRead／cacheWrite 另外計價：讀快取用各模型的快取價（沒寫就 0.1 倍）、寫快取約 1.25 倍輸入價
const costOf = (model, inTok, outTok, cacheRead = 0, cacheWrite = 0, d) => {
  const p = priceOf(model, d);
  if (!p) return null;
  const plain = Math.max(0, inTok - cacheRead - cacheWrite);
  const cr = p.cacheRead != null ? p.cacheRead : p.in * 0.1;
  return (plain * p.in + cacheRead * cr + cacheWrite * p.in * 1.25 + outTok * p.out) / 1e6;
};

// 平衡括號掃描 JSON，避免前後文含有 { } 時被截斷或破壞。
// 這段在主程式跑、輸入是 AI 的回覆：限制長度，而且每個「{」最多掃一次結尾
// （之前一堆沒關的「{」會每個都掃到字串尾，變成 n² 的時間，整個程式卡住）。
const PICK_MAX = 200000;
function pickJson(text) {
  let s = String(text || '');
  if (s.length > PICK_MAX) s = s.slice(0, PICK_MAX);
  // 最常見的情況：整段就是 JSON
  const t = s.trim();
  if (t[0] === '{' && t[t.length - 1] === '}') {
    try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  }
  // end[i]：從 i 這個「{」開始掃時對應的「}」位置；-1 還不知道、-2 掃到字串尾都沒關（從這裡開始一定不會成功）。
  // 某次掃描時 i 不在字串裡，從 i 開始掃的結果就跟這次一樣，可以直接沿用，不用再掃一次。
  const end = new Int32Array(s.length).fill(-1);
  const stack = [];
  for (let start = s.indexOf('{'); start >= 0; start = s.indexOf('{', start + 1)) {
    if (end[start] === -2) continue;
    if (end[start] < 0) {
      let inStr = false, esc = false;
      stack.length = 0;
      for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') stack.push(i);
        else if (ch === '}') {
          end[stack.pop()] = i;
          if (!stack.length) break;
        }
      }
      for (const k of stack) end[k] = -2;
      if (end[start] < 0) continue;
    }
    try { return JSON.parse(s.slice(start, end[start] + 1)); } catch { /* 換下一個「{」 */ }
  }
  return null;
}

const AI_SYSTEM = [
  '你是專業的日文歌詞翻譯，要把日文歌詞翻成自然、通順、有歌詞味道的繁體中文（台灣用語）。',
  '請先讀完整首歌，掌握故事、人物關係和情緒，再逐行翻譯；同一首歌裡的人稱和用詞要前後一致。',
  '輸出規則（很重要）：',
  '- 每一行輸入對應輸出一行，格式是「編號|中文翻譯」，編號和輸入完全一樣。',
  '- 不可以合併、拆開、跳過或增加行；歌詞只是半句話也要照那一行翻。',
  '- 只有英文、擬聲詞或「ラララ」這類的行，可以保留原文或寫成中文音譯。',
  '- 不要加註解、說明、羅馬拼音或其他文字。',
].join('\n');

// context：分段翻譯時附上整首其他部分的日文（只供理解故事，不要翻）
function aiPrompt(lines, title, artist, offsetIdx = 0, context = '') {
  const head = [title && `歌名：${title}`, artist && `歌手：${artist}`].filter(Boolean).join('\n');
  const ctx = context ? `整首歌的其他部分（只供理解前後文，不要翻譯、不要輸出）：\n${context}\n\n` : '';
  return `${head ? head + '\n\n' : ''}${ctx}以下是要翻譯的歌詞（共 ${lines.length} 行，「編號|日文」）：\n\n` +
    lines.map((l, i) => `${offsetIdx + i + 1}|${l}`).join('\n');
}
// 指定編號的幾行（補翻漏掉的行用）：pairs = [[原本的索引, 日文], …]
function aiPromptPick(pairs, title, artist, context = '') {
  const head = [title && `歌名：${title}`, artist && `歌手：${artist}`].filter(Boolean).join('\n');
  const ctx = context ? `整首歌（只供理解前後文）：\n${context}\n\n` : '';
  return `${head ? head + '\n\n' : ''}${ctx}請只翻譯下面這 ${pairs.length} 行（「編號|日文」，編號照抄）：\n\n` +
    pairs.map(([i, l]) => `${i + 1}|${l}`).join('\n');
}

function aiParse(text, n, offsetIdx = 0) {
  const out = new Array(n).fill('');
  const clean = String(text || '').replace(/\*\*|`/g, '');
  for (const row of clean.split(/\r?\n/)) {
    const m = row.trim().match(/^\[?([0-9０-９]{1,3})\]?\s*[|｜:：.．、]\s*(.*)$/);
    if (m) {
      const i = +m[1].normalize('NFKC') - 1 - offsetIdx;
      if (i >= 0 && i < n && !out[i]) out[i] = m[2].trim();
    }
  }
  return out;
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));
function aiError(msg, kind) { const e = new Error(msg); e.kind = kind; return e; }

const isAbort = (err, signal) => !!(signal && signal.aborted) || (err && (err.name === 'AbortError' || err.kind === 'abort'));
function abortError(signal) {
  const r = signal && signal.reason;
  return aiError(r && r.name === 'TimeoutError' ? 'AI 太久沒有回應，請再試一次或換模型' : '已取消', 'abort');
}

// 依序試每個模型。錯誤的種類（kind）決定下一步，這裡是唯一會自動重送的地方：
//   busy＝伺服器忙：等一下再試一次，還是不行就換下一個模型
//   net ＝根本沒連上：再試一次就好，換模型也是連同一台伺服器
//   skip＝這個模型不能用（額度用完、沒有這個模型、拒絕處理）：直接換下一個
//   其他＝停下來。逾時、送到之後才斷線都屬於這種：對方可能已經算完、照樣收錢，要不要再送由使用者決定
async function tryModels(list, run, signal) {
  let lastErr;
  const tried = [];
  for (const model of list) {
    tried.push(model);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal && signal.aborted) throw abortError(signal);
      try { return await run(model); } catch (err) {
        if (isAbort(err, signal)) throw abortError(signal);
        lastErr = err;
        if ((err.kind === 'busy' || err.kind === 'net') && attempt === 0) { await wait(2500); continue; }
        if (err.kind === 'busy' || err.kind === 'skip') break;
        throw err;
      }
    }
  }
  if (lastErr) throw aiError(`${lastErr.message}（用的模型：${tried.join('、')}）`, lastErr.kind);
  throw new Error('翻譯失敗');
}

const clip = (v, n) => String(v == null ? '' : v).slice(0, n);

const DICT_SYSTEM = [
  '你是日語老師，幫台灣的日語學習者查字典。學習者在歌詞裡點了一個詞，程式用自動斷詞和字典查到了一些結果，但可能有錯（斷詞切錯、原形或讀音錯、字典第一筆不是這裡的意思）。',
  '請依照這句歌詞的上下文判斷，用繁體中文（台灣用語）回答，只輸出一個 JSON 物件，不要其他文字：',
  '{"word":"學習者點的詞在這句裡正確的切法（表記照歌詞）","base":"辭書形／原形","reading":"原形的讀音（平假名）","surfaceReading":"歌詞裡這個寫法的讀音（平假名）",',
  '"pos":"詞性（中文，如 動詞（五段）、名詞、形容詞、助詞）","meaning":"在這句裡的意思（簡短，像字典的中文解釋）",',
  '"explain":"為什麼是這個意思；有活用、文法、慣用說法、歌詞特殊用法的話簡短說明（1～2 句）","lineZh":"整句歌詞的中文翻譯",',
  '"check":"字典結果的檢查：全部正確就寫 ok；有錯就具體說哪裡錯（例如：斷詞把 ○○ 切錯、讀音應該是 ○○、字典第一筆不是這裡的意思）",',
  '"best":"Jisho 結果裡最符合這裡意思的編號，例如 1-2 表示第 1 筆的第 2 個解釋；都不符合就空字串"}',
].join('\n');

const GRAMMAR_SYSTEM = [
  '你是日語老師，替台灣的日語學習者講解一句日文歌詞的文法。用繁體中文（台灣用語），簡單好懂，像在上課。',
  '要把這句拆開講：用到的文法句型（例如 ～ても、～ように、～てしまう、使役、被動、可能形、條件形、古語或歌詞特有的說法）、活用變化、助詞的作用。',
  '只輸出一個 JSON 物件，不要其他文字：',
  '{"zh":"整句自然的中文翻譯",',
  '"parts":[{"jp":"歌詞裡的一小段（照歌詞原文，依順序，接起來大致是整句）","kana":"讀音（平假名，有漢字才需要）","role":"這段的作用或意思（簡短）"}],',
  '"points":[{"pattern":"句型，例如 ～てしまう","jlpt":"大約的 JLPT 等級，例如 N4；不確定就空字串","explain":"在這句裡的意思和用法（1～3 句）","example":"另一個簡單例句（日文）＋（中文）"}],',
  '"note":"歌詞特殊用法、省略、倒裝、口語或古語的說明；沒有就空字串"}',
  'points 列出 1～5 個這句真正用到、值得學的句型，最重要的放前面；不要列太基本的（例如 です、名詞＋の）除非整句只有這些。',
].join('\n');

const EXPLAIN_SYSTEM = [
  '你是日語老師，學生剛做完一句日文歌詞的聽寫，有些字聽錯了。用繁體中文（台灣用語）講解，簡單好懂。',
  '先逐一講解要講的字：讀音、在這句裡的意思、詞性或活用；如果有學生的錯答案，說明錯答案是什麼意思（或不是一個詞）、跟正確答案聽起來哪裡像、怎麼分辨（清濁音、長音、促音、助詞等）。',
  '再講整句：自然的中文翻譯，拆開說明用到的文法句型和助詞。',
  '只輸出一個 JSON 物件，不要其他文字：',
  '{"words":[{"word":"正確的字（照歌詞原文）","kana":"讀音（平假名）","meaning":"在這句裡的意思","explain":"詞性、活用、用法（1～2 句）","mistake":"學生的錯答案為什麼不對、怎麼分辨；沒有錯答案就空字串"}],',
  '"zh":"整句自然的中文翻譯",',
  '"parts":[{"jp":"歌詞裡的一小段（依順序）","kana":"讀音","role":"這段的作用或意思（簡短）"}],',
  '"points":[{"pattern":"句型，例如 ～てしまう","jlpt":"大約的 JLPT 等級，例如 N4；不確定就空字串","explain":"在這句裡的意思和用法（1～2 句）"}],',
  '"tip":"下次聽這種音的小技巧（一句話）；沒有就空字串"}',
  'words 依照學生要問的字的順序；points 列 1～4 個真正用到的句型。',
].join('\n');

// 找歌詞前：從 YouTube 影片標題分出歌名、歌手，丟掉沒用的字
const TITLE_SYSTEM = [
  '你幫一個日文歌詞搜尋程式整理 YouTube 影片標題。標題裡常混著歌名、歌手，還有沒用的字（MV、Official Video、中日字幕、TVアニメ名稱、OP/ED、歌ってみた、covered by、日期、頻道宣傳等）。',
  '請判斷哪些字是歌名、哪些是歌手，只輸出一個 JSON 物件，不要其他文字：',
  '{"track":"歌名（有日文原名就一定填日文；不要加引號、括號、MV 等字）","artist":"歌手（照原文；翻唱或歌ってみた填原唱歌手，不確定原唱就空字串）",',
  '"trackAlt":["歌名的其他寫法，例如官方英文名、羅馬拼音（拼音和英文譯名只能放這裡）、去掉副標的短名；沒有就空陣列"],"artistAlt":["歌手的其他寫法；沒有就空陣列"],',
  '"cover":是否為翻唱（true/false）,"singer":"翻唱時實際唱的人；不是翻唱就空字串","tie":"標題裡的動畫、電影、廣告等名稱；沒有就空字串","sure":判斷的把握（0～1）}',
  '注意：頻道名常常就是歌手（去掉 Official、公式、- Topic、VEVO）；「」『』裡可能是歌名也可能是動畫名，依上下文判斷；動畫名不是歌名。',
  '標題裡有日文歌名就照抄，不要改寫成羅馬拼音或英文，例如「OP『果てのない旅』」的 track 是「果てのない旅」，不是「Hate no Nai Tabi」。標題只有羅馬拼音或英文譯名時，確定知道日文原名才填日文，不確定就照標題寫，不要猜。正式歌名本來就是英文的（例如 Lemon）照英文寫。',
  '你知道這首歌的話，用正式的歌名和歌手名；不知道就只從標題裡挑，不要自己編。',
].join('\n');

// 整理 AI 回的歌名／歌手（拿掉多餘的引號、空白，限制長度）
function cleanTitleReply(j) {
  if (!j || typeof j !== 'object') return null;
  const one = (v) => clip(v, 120).replace(/^[\s「『"“'【\[]+|[\s」』"”'】\]]+$/g, '').replace(/\s+/g, ' ').trim();
  const many = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map(one).filter(Boolean).slice(0, 4);
  const out = {
    track: one(j.track), artist: one(j.artist), trackAlt: many(j.trackAlt), artistAlt: many(j.artistAlt),
    cover: j.cover === true || j.cover === 'true', singer: one(j.singer), tie: one(j.tie),
    sure: Math.max(0, Math.min(1, Number(j.sure) || 0)),
  };
  if (!out.track) return null;
  out.trackAlt = out.trackAlt.filter(x => x !== out.track);
  out.artistAlt = out.artistAlt.filter(x => x !== out.artist);
  return out;
}

// ---- AI 對時（Gemini 聽 YouTube 影片） ----
const ALIGN_SYSTEM = [
  '你是歌詞對時員。你會拿到一部 YouTube 音樂影片和這首歌的歌詞（已經照順序編號）。',
  '請仔細聽影片的歌聲，找出每一行歌詞「開始唱」的時間（以影片開頭為 0 秒）。',
  '規則：',
  '- 每一行都要回，編號照抄；副歌重複出現時，每次出現是不同的行，時間要照順序往後。',
  '- 時間用秒數（數字，精確到 0.1 秒），例如 83.4 表示 1 分 23.4 秒。',
  '- 時間要由小到大；不可以超過影片長度。',
  '- 前奏、間奏不要算進去：時間是那一行的第一個字唱出來的瞬間。',
  '- 聽不到、或影片裡沒有唱這一行（例如影片是短版），start 填 null，不要用猜的。',
  '- sure 是你對這一行時間的把握（0～1）：清楚聽到這一行的字才給高分。',
  '只輸出一個 JSON 物件，不要其他文字：{"lines":[{"n":1,"start":12.3,"sure":0.9}]}',
].join('\n');

function alignPrompt(lines, { title = '', duration = 0 } = {}) {
  return [
    title ? `影片標題：${title}` : '',
    duration ? `影片長度：${duration} 秒` : '',
    `歌詞（共 ${lines.length} 行，「編號|歌詞」，空白的行是間奏，start 填 null）：`,
    lines.map((l, i) => `${i + 1}|${l}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}

// "83.4"、83.4、"1:23.4"、"01:23"、"00:01:23.4" → 秒；看不懂 → null
function alignTime(v) {
  if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : null;
  const t = String(v == null ? '' : v).trim().normalize('NFKC').replace(/^(\d+),(\d+)/, '$1.$2');   // 83,4 → 83.4
  if (!t || /^null$/i.test(t)) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(s|sec|秒)?$/i);
  if (m) return +m[1];
  m = t.match(/^(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]);
  return null;
}

// AI 回的 JSON → times[i]（秒或 null）、sure[i]（0～1 或 null）
function alignParse(text, n, duration = 0) {
  const times = new Array(n).fill(null), sure = new Array(n).fill(null);
  let j = pickJson(text);
  let rows = j && Array.isArray(j.lines) ? j.lines : null;
  if (!rows && Array.isArray(j)) rows = j;
  if (!rows) {
    const t = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { const a = JSON.parse(t); if (Array.isArray(a)) rows = a; else if (a && Array.isArray(a.lines)) rows = a.lines; } catch {}
  }
  // 回應被截斷（超過輸出上限）或 JSON 壞掉：一筆一筆撈出看得懂的 {"n":…,"start":…}，不要整首重跑（重跑要再付一次整部影片的錢）
  if (!rows) {
    rows = [];
    const re = /\{\s*"(?:n|line)"\s*:\s*"?(\d+)"?\s*,\s*"(?:start|time)"\s*:\s*("[^"]*"|[\d.]+|null)(?:\s*,\s*"sure"\s*:\s*([\d.]+|null))?/g;
    for (const m of String(text || '').matchAll(re)) {
      rows.push({ n: +m[1], start: m[2] === 'null' ? null : m[2].replace(/"/g, ''), sure: m[3] == null || m[3] === 'null' ? null : +m[3] });
    }
  }
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const k = parseInt(row.n != null ? row.n : row.line, 10) - 1;
    if (!(k >= 0 && k < n) || times[k] !== null) continue;
    const t = alignTime(row.start != null ? row.start : row.time);
    if (t === null || (duration && t > duration + 2)) continue;
    times[k] = Math.round(t * 100) / 100;
    const s = row.sure == null || row.sure === '' ? NaN : Number(row.sure);   // null 不要變成 0（把握 0%）
    sure[k] = isFinite(s) ? Math.max(0, Math.min(1, s)) : null;
  }
  return { times, sure, hit: times.filter(t => t !== null).length, total: n };
}

function createAiService({ getUserDataDir, safeStorage }) {
  const aiFile = () => path.join(getUserDataDir(), 'ai.json');
  // Linux 沒有系統鑰匙圈時 safeStorage 會退回 basic_text（用寫死在程式裡的密碼「加密」），等於明文，當成不能加密
  // （以前用 basic_text 存的 enc: 金鑰還是解得開，見 canDecrypt）
  const canDecrypt = () => !!(safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable());
  const canEncrypt = () => canDecrypt() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text');

  // 解不開的加密金鑰（換電腦、換 Windows 帳號、系統鑰匙圈暫時不能用）：原樣保留，存檔時寫回去，不要被空字串蓋掉
  const locked = {};
  function decodeKey(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    if (raw.startsWith('enc:')) {
      if (!canDecrypt()) return '';
      try { return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64')); } catch { return ''; }
    }
    return raw;
  }

  function encodeKey(plain) {
    if (!plain) return '';
    if (canEncrypt()) {
      try { return 'enc:' + safeStorage.encryptString(plain).toString('base64'); } catch {}
    }
    return plain;
  }

  // 解密過的設定留在記憶體：每次 AI 請求都要讀設定，不要每次都叫系統鑰匙圈解密。
  // 存檔時清掉；檔案被別的方式改了（修改時間或大小不同）也重新讀。有金鑰暫時解不開時不留，下次再試。
  let cache = null;
  let corruptSig = null;     // 已經另存過的壞檔
  let unreadable = false;    // ai.json 存在但讀不到（不是不存在）
  const readRetry = (f) => withRetrySync(() => fs.readFileSync(f, 'utf8'));
  let plainOnDisk = false;   // 檔案裡有沒有明文金鑰（舊版存的，或加密失敗）
  const fileSig = () => { try { const st = fs.statSync(aiFile()); return st.mtimeMs + ':' + st.size; } catch { return ''; } };

  function aiLoad() {
    const sig = fileSig();
    if (cache && cache.sig === sig) return structuredClone(cache.out);
    cache = null;
    let txt;
    try { txt = readRetry(aiFile()); } catch (err) {
      if (err && err.code === 'ENOENT') { unreadable = false; return {}; }
      // 檔案在但讀不到（被鎖住、沒權限）：不能當成「沒有設定」，不然下次存檔會把金鑰全部蓋掉
      unreadable = true;
      console.error('[ai] 讀不到 ai.json', err && err.code);
      return {};
    }
    unreadable = false;
    let raw;
    try { raw = JSON.parse(txt); } catch { raw = null; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      // 內容壞掉（例如停電寫到一半）：先另存一份，讓使用者還有機會救回金鑰，之後再當成空設定
      // 同一個壞檔只留一份（每次讀設定都會到這裡，不然會越存越多）
      if (sig !== corruptSig) {
        try { fs.copyFileSync(aiFile(), `${aiFile()}.corrupt-${Date.now()}`); corruptSig = sig; } catch {}
      }
      return {};
    }
    const out = { ...raw };
    plainOnDisk = PROVIDERS.some(p => typeof raw[p + 'Key'] === 'string' && raw[p + 'Key'] && !raw[p + 'Key'].startsWith('enc:'));
    for (const p of PROVIDERS) {
      const k = raw[p + 'Key'];
      if (!k) { delete locked[p]; continue; }
      const plain = decodeKey(k);
      if (!plain && String(k).startsWith('enc:')) locked[p] = k; else delete locked[p];
      out[p + 'Key'] = plain;
    }
    if (sig && !Object.keys(locked).length) cache = { sig, out: structuredClone(out) };
    return out;
  }

  function aiSave(c) {
    const file = aiFile();
    if (unreadable && fs.existsSync(file)) {
      aiLoad();   // 再試一次，可能已經解鎖
      if (unreadable) throw new Error('AI 設定檔（ai.json）暫時讀不到，為了不蓋掉金鑰先不存檔，請稍後再試');
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stored = { ...c };
    for (const p of PROVIDERS) {
      if (stored[p + 'Key']) stored[p + 'Key'] = encodeKey(stored[p + 'Key']);
      else if (locked[p] && !(p + 'Key' in c && c[p + 'Key'] === null)) stored[p + 'Key'] = locked[p];
      else { delete stored[p + 'Key']; if (c[p + 'Key'] === null) delete locked[p]; }
    }
    cache = null;
    plainOnDisk = PROVIDERS.some(p => typeof stored[p + 'Key'] === 'string' && !stored[p + 'Key'].startsWith('enc:'));
    const tmp = `${file}.${process.pid}.tmp`;
    // 只有自己這個使用者能讀（Windows 會忽略這個設定，檔案本來就在使用者自己的資料夾）
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(stored, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { withRetrySync(() => fs.renameSync(tmp, file)); } catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
    try { fs.chmodSync(file, 0o600); } catch {}
  }

  const keyHint = (k) => (k ? '…' + k.slice(-4) : '');
  const keyOf = (c, p) => c[p + 'Key'];

  let geminiList = null, geminiListAt = 0, geminiGood = null;
  let Anthropic = null;

  const withSignal = (ms, signal) => (signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms));

  // 等太久沒回應（自己設的時限，或 Node 等回應標頭的 5 分鐘上限）。對方可能已經在算、照樣收錢，不要重送或換模型
  const isTimeout = (err) => !!err && (err.name === 'TimeoutError' || (err.cause && err.cause.code === 'UND_ERR_HEADERS_TIMEOUT'));
  const slowError = (name) => aiError(`${name} 太久沒有回應，請稍後再試或換別的模型`, 'fatal');
  // 請求送到之後才斷線（等到一半、或回應讀到一半）：一樣可能已經算完、照樣收錢，不要重送
  const cutError = (name) => aiError(`和 ${name} 的連線中斷了，請再試一次`, 'fatal');
  // fetch 失敗時分辨「根本沒連上」和「送出去等了幾秒才斷」。連線階段的錯誤（找不到主機、拒絕連線、連線逾時）一定沒送到
  const fetchError = (name, err, t0) => {
    const c = err.cause || {};
    const never = /CONNECT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UNREACH/.test(c.code || '') || c.syscall === 'connect';
    return !never && Date.now() - t0 > 3000 ? cutError(name) : aiError(`連不到 ${name}：${c.code || err.message}`, 'net');
  };

  async function geminiCall(key, url, body, signal, ms = 3 * 60 * 1000) {
    const t0 = Date.now();
    // 沒有 body 是抓模型清單，不用錢：怎麼斷都當成沒連上，geminiModels 會改用內建的清單
    const lost = (err, e) => (body ? e : aiError('連不到 Gemini：' + err.message, 'net'));
    let r;
    try {
      r = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: withSignal(ms, signal),
      });
    } catch (err) {
      if (signal && signal.aborted) throw abortError(signal);
      if (body && isTimeout(err)) throw slowError('Gemini');
      throw lost(err, fetchError('Gemini', err, t0));
    }
    let j;
    try { j = await r.json(); } catch (err) {
      if (signal && signal.aborted) throw abortError(signal);
      if (body && isTimeout(err)) throw slowError('Gemini');
      if (r.ok) throw lost(err, cutError('Gemini'));
      j = {};
    }
    if (!r.ok) {
      const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
      if (r.status === 400 && /API key/i.test(msg)) throw aiError('Gemini 金鑰不正確', 'fatal');
      if (r.status === 429) throw aiError('Gemini 免費額度暫時用完了，請晚點或明天再試', 'skip');
      if (r.status === 404 && /no longer available|deprecated|retired|shut ?down/i.test(msg)) {
        const m = (String(url).match(/models\/([^:/?]+):/) || [])[1] || '';
        if (m) markGeminiGone(m);
        throw aiError(`Gemini 已經停用 ${m || '這個模型'}${m ? '，設定已改回「自動」' : ''}，請換別的模型`, 'skip');
      }
      if (r.status === 404) throw aiError('Gemini 沒有這個模型：' + msg, 'skip');
      if (r.status >= 500 || /high demand|overloaded/i.test(msg)) throw aiError('Gemini 現在太多人用（伺服器忙碌），請稍後再試', 'busy');
      const e = aiError('Gemini：' + msg, 'fatal');
      e.httpStatus = r.status;
      throw e;
    }
    return j;
  }

  // 遇到「這個模型已停用」：記進 ai.json（下次開程式也記得），設定選的是它就改回「自動」，清單重新整理
  const goneSet = () => { const c = aiLoad(); return new Set([...GEMINI_GONE, ...(Array.isArray(c.geminiGone) ? c.geminiGone : [])]); };
  function markGeminiGone(model) {
    if (!/^[\w.\-]{1,60}$/.test(model)) return;
    geminiList = null; geminiListAt = 0;
    if (geminiGood === model) geminiGood = null;
    try {
      const c = aiLoad();
      const gone = new Set(Array.isArray(c.geminiGone) ? c.geminiGone : []);
      if (gone.has(model) && c.geminiModel !== model) return;
      gone.add(model);
      c.geminiGone = [...gone].slice(-50);
      if (c.geminiModel === model) c.geminiModel = 'auto';
      aiSave(c);
    } catch (err) { console.error('[ai] 記錄停用模型失敗', err && (err.code || err.message)); }
  }

  // 設定裡選的 Gemini 模型；已經停用的當成「自動」
  const geminiPick = (c) => { const m = c.geminiModel || 'auto'; return m !== 'auto' && goneSet().has(m) ? 'auto' : m; };

  async function geminiModels(key, signal) {
    if (geminiList && Date.now() - geminiListAt < 10 * 60 * 1000) return geminiList;
    const gone = goneSet();
    let names = [];
    try {
      const j = await geminiCall(key, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', null, signal);
      names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => (m.name || '').replace(/^models\//, ''))
        .filter(n => /^gemini-[\d.]+-(flash(-lite)?|pro)(-preview)?$/.test(n) || Boolean(PRICES[n]));
    } catch (err) { if (err.kind === 'fatal' || err.kind === 'abort') throw err; return KNOWN_MODELS.gemini.filter(n => !gone.has(n)); }
    // 排序：Flash（新的在前）→ Flash 預覽版 → Gemini 4 等旗艦（貴）→ Flash-Lite
    const rank = (n) => (/-flash$/.test(n) ? 0 : /-flash-preview$/.test(n) ? 20 : /-flash-lite(-preview)?$/.test(n) ? 100 : 50) - geminiVer(n);
    names = names.filter(n => !gone.has(n));
    if (!names.length) names = KNOWN_MODELS.gemini.filter(n => !gone.has(n));
    geminiListAt = Date.now();
    return (geminiList = [...new Set(names)].sort((a, b) => rank(a) - rank(b)));
  }

  // t0：送出的時間；started：已經開始收到回應
  function claudeErr(err, t0, started) {
    const A = Anthropic;
    if (err instanceof A.AuthenticationError) return aiError('Claude 金鑰不正確', 'fatal');
    if (err instanceof A.PermissionDeniedError) return aiError('這把 Claude 金鑰沒有權限（帳戶可能還沒儲值）', 'fatal');
    if (err instanceof A.NotFoundError) return aiError('Claude 沒有這個模型', 'skip');
    if (err instanceof A.RateLimitError) return aiError('Claude 使用量超過上限，請稍後再試', 'skip');
    if ((A.OverloadedError && err instanceof A.OverloadedError) || err instanceof A.InternalServerError) return aiError('Claude 現在太忙，請稍後再試', 'busy');
    if (err instanceof A.APIConnectionTimeoutError) return slowError('Claude');
    if (started && err.type === 'overloaded_error') return aiError('Claude 現在太忙，請稍後再試', 'fatal');
    if (started && !err.status) return cutError('Claude');
    if (err instanceof A.APIConnectionError) return fetchError('Claude', err.cause || err, t0);
    if (err instanceof A.BadRequestError && /credit|balance/i.test(err.message)) return aiError('Claude 帳戶餘額不足，請先儲值', 'fatal');
    return aiError('Claude：' + (err.message || err), 'fatal');
  }

  async function claudeChat(c, system, user, opt = {}) {
    if (!Anthropic) {
      try { const m = require('@anthropic-ai/sdk'); Anthropic = m.default || m.Anthropic || m; }
      catch { throw new Error('找不到 Claude 套件：請重新安裝程式（或關掉後重新執行 start.bat）'); }
    }
    // maxRetries: 0：套件自己也會重試，跟 tryModels 相乘會變成十幾次；要不要重送只由 tryModels 決定
    const client = new Anthropic({ apiKey: c.claudeKey, timeout: 5 * 60 * 1000, maxRetries: 0 });
    const pick = c.claudeModel || 'auto';
    const list = pick === 'auto' ? AUTO_ORDER.claude[opt.quick ? 'quick' : 'full'] : [pick];
    const reqOpt = opt.signal ? { signal: opt.signal } : undefined;
    return tryModels(list, async (model) => {
      const params = {
        model, max_tokens: 32000, system,
        messages: [{ role: 'user', content: user }],
        output_config: { effort: opt.quick || model.includes('haiku') ? 'low' : 'medium' },
      };
      const t0 = Date.now();
      let msg, started = false;
      const final = (stream) => stream.on('connect', () => { started = true; }).finalMessage();
      try {
        if (model.includes('haiku')) {
          msg = await final(client.messages.stream(params, reqOpt));
        } else {
          try {
            msg = await final(client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, reqOpt));
          } catch (betaErr) {
            if (betaErr instanceof Anthropic.BadRequestError && /beta|fallback|output_config/i.test(betaErr.message || '')) {
              const { output_config, ...plain } = params;
              msg = await final(client.messages.stream(plain, reqOpt));
            } else throw betaErr;
          }
        }
      } catch (err) { if (isAbort(err, opt.signal)) throw abortError(opt.signal); throw claudeErr(err, t0, started); }
      if (msg.stop_reason === 'refusal') throw aiError('Claude 拒絕處理這段歌詞', 'skip');
      const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
      const u = msg.usage || {};
      return {
        text, model: msg.model || model,
        inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
        outTok: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0,
      };
    }, opt.signal);
  }

  async function geminiChat(c, system, user, opt = {}) {
    const pick = geminiPick(c);
    let list = pick === 'auto' ? (await geminiModels(c.geminiKey, opt.signal)).filter(isGeminiFlash).slice(0, 4) : [pick];
    if (pick === 'auto' && geminiGood) list = [geminiGood, ...list.filter(m => m !== geminiGood)];
    const baseConfig = { temperature: 0.4, maxOutputTokens: 32000 };
    if (opt.json) baseConfig.responseMimeType = 'application/json';
    // 少思考（快、便宜）：Gemini 3 以後用 thinkingLevel（有些模型不准把思考關掉，thinkingBudget: 0 會回 400 invalid argument），2.x 用 thinkingBudget: 0
    const mkBody = (withThink, model) => ({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: withThink
        ? { ...baseConfig, thinkingConfig: geminiVer(model) >= 3 ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 } }
        : baseConfig,
    });
    try {
      return await tryModels(list, async (model) => {
        const ep = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        let j;
        try {
          j = await geminiCall(c.geminiKey, ep, mkBody(true, model), opt.signal);
        } catch (e) {
          // 400 常常只寫「Request contains an invalid argument」，看不出是哪個設定：拿掉思考設定再送一次
          if (e.httpStatus === 400) j = await geminiCall(c.geminiKey, ep, mkBody(false, model), opt.signal);
          else throw e;
        }
        const cand = (j.candidates || [])[0];
        if (!cand) throw aiError('Gemini 拒絕處理這段歌詞' + (j.promptFeedback && j.promptFeedback.blockReason ? `（${j.promptFeedback.blockReason}）` : ''), 'skip');
        const text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
        // 有回應但沒有內容（例如 RECITATION、SAFETY 擋下來）：換下一個模型試，也不要記成「好用的模型」
        if (!text.trim()) throw aiError('Gemini 沒有回傳內容' + (cand.finishReason && cand.finishReason !== 'STOP' ? `（${cand.finishReason}）` : ''), 'skip');
        if (pick === 'auto') geminiGood = model;
        const u = j.usageMetadata || {};
        return { text, model, inTok: u.promptTokenCount || 0, outTok: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
      }, opt.signal);
    } catch (err) { if (geminiGood && list[0] === geminiGood) geminiGood = null; throw err; }
  }

  async function deepseekChat(c, system, user, opt = {}) {
    const pick = c.deepseekModel || 'auto';
    const list = pick === 'auto' ? AUTO_ORDER.deepseek[opt.quick ? 'quick' : 'full'] : [pick];
    return tryModels(list, async (model) => {
      const body = {
        model, stream: false, max_tokens: 16000,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        thinking: { type: 'disabled' },
      };
      if (opt.json) body.response_format = { type: 'json_object' };
      const send = async (b) => {
        const t0 = Date.now();
        try {
          return await fetch('https://api.deepseek.com/chat/completions', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + c.deepseekKey, 'Content-Type': 'application/json' },
            body: JSON.stringify(b),
            signal: withSignal(3 * 60 * 1000, opt.signal),
          });
        } catch (err) {
          if (opt.signal && opt.signal.aborted) throw abortError(opt.signal);
          if (isTimeout(err)) throw slowError('DeepSeek');
          throw fetchError('DeepSeek', err, t0);
        }
      };
      const readJson = async (r) => {
        try { return await r.json(); } catch (err) {
          if (opt.signal && opt.signal.aborted) throw abortError(opt.signal);
          if (isTimeout(err)) throw slowError('DeepSeek');
          if (r.ok) throw cutError('DeepSeek');
          return {};
        }
      };
      let r = await send(body);
      let j = await readJson(r);
      if (r.status === 400 && /thinking|response_format/i.test((j.error && j.error.message) || '')) {
        const { thinking, response_format, ...plain } = body;
        r = await send(plain); j = await readJson(r);
      }
      if (!r.ok) {
        const msg = (j.error && j.error.message) || `HTTP ${r.status}`;
        if (r.status === 401) throw aiError('DeepSeek 金鑰不正確', 'fatal');
        if (r.status === 402) throw aiError('DeepSeek 帳戶餘額不足，請先儲值', 'fatal');
        if (r.status === 429) throw aiError('DeepSeek 請求太頻繁，請稍後再試', 'busy');
        if (r.status >= 500) throw aiError('DeepSeek 現在太忙，請稍後再試', 'busy');
        if (/model/i.test(msg) && (r.status === 400 || r.status === 404)) throw aiError('DeepSeek 沒有這個模型：' + msg, 'skip');
        if (/max_tokens/i.test(msg)) throw aiError('DeepSeek：' + msg, 'skip');
        throw aiError('DeepSeek：' + msg, 'fatal');
      }
      const ch = (j.choices || [])[0];
      const text = ch && ch.message ? String(ch.message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '') : '';
      if (!text) throw aiError('DeepSeek 沒有回傳內容', 'skip');
      const u = j.usage || {};
      return { text, model: j.model || model, inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0, cacheRead: u.prompt_cache_hit_tokens || 0 };
    }, opt.signal);
  }

  const RUN = { claude: claudeChat, gemini: geminiChat, deepseek: deepseekChat };
  const NAME = { claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek' };

  const providerOf = (c) => (PROVIDERS.includes(c.provider) ? c.provider : (PROVIDERS.find(p => keyOf(c, p)) || 'gemini'));

  async function aiPublic(c = aiLoad()) {
    const provider = providerOf(c);
    const models = { ...KNOWN_MODELS };
    if (c.geminiKey) { try { models.gemini = await geminiModels(c.geminiKey); } catch {} }
    const auto = {
      claude: AUTO_ORDER.claude.full[0], deepseek: AUTO_ORDER.deepseek.full[0], gemini: (models.gemini || []).find(isGeminiFlash) || (models.gemini || [])[0] || '',
    };
    const out = {
      provider, models, prices: {}, peak: deepseekPeak(), last: c.last || {}, encrypted: canEncrypt() && !plainOnDisk,
      auto, pricesChecked: PRICES_CHECKED, usdTwd: USD_TWD,
    };
    for (const p of PROVIDERS) {
      out[p] = { has: !!keyOf(c, p), hint: keyHint(keyOf(c, p)), model: (p === 'gemini' ? geminiPick(c) : c[p + 'Model']) || 'auto', locked: !keyOf(c, p) && !!locked[p] };
      for (const m of models[p]) out.prices[m] = priceOf(m);
    }
    return out;
  }

  async function aiRun(system, user, opt = {}) {
    const c = aiLoad();
    const provider = PROVIDERS.includes(opt.provider) ? opt.provider : providerOf(c);   // 不要用 aiPublic：它會先連 Google 抓模型清單
    if (!keyOf(c, provider)) throw new Error(`還沒填 ${NAME[provider]} 金鑰`);
    const r = await RUN[provider](c, system, user, opt);
    const usd = costOf(r.model, r.inTok, r.outTok, r.cacheRead || 0, r.cacheWrite || 0);
    const free = !!(PRICES[r.model] && PRICES[r.model].free);
    return { c, text: r.text, provider, model: r.model, usage: { inTok: r.inTok, outTok: r.outTok, usd, free } };
  }

  async function aiTranslate(lines, title, artist, want, opt = {}) {
    // 250 行以內一次翻完；更長的分段翻（每段 200 行），每段都附上整首其他部分的日文當前後文，避免人稱、用詞前後不一
    const LIMIT = 250, CHUNK = 200;
    const out = new Array(lines.length).fill('');
    let provider = want, model = '', inTok = 0, outTok = 0, usdSum = 0, hasUsd = true, allFree = true;
    const add = (r) => {
      provider = r.provider; model = r.model;
      inTok += r.usage.inTok; outTok += r.usage.outTok;
      if (r.usage.usd == null) hasUsd = false; else usdSum += r.usage.usd;
      if (!r.usage.free) allFree = false;
    };
    const runOpt = { provider: want, signal: opt.signal };
    const whole = lines.join('\n');
    const step = lines.length <= LIMIT ? lines.length : CHUNK;
    for (let off = 0; off < lines.length; off += step) {
      const slice = lines.slice(off, off + step);
      const ctx = step < lines.length ? clip(whole, 6000) : '';
      const r = await aiRun(AI_SYSTEM, aiPrompt(slice, title, artist, off, ctx), runOpt);
      const parsed = aiParse(r.text, slice.length, off);
      for (let i = 0; i < parsed.length; i++) out[off + i] = parsed[i];
      add(r);
    }
    // AI 漏掉的行：再用一個小請求補翻一次（只送漏掉的行）
    const missing = lines.map((l, i) => [i, l]).filter(([i, l]) => !out[i] && /[^\s\p{P}\p{S}]/u.test(l));
    if (missing.length && missing.length <= 80 && out.some(Boolean)) {
      try {
        const r = await aiRun(AI_SYSTEM, aiPromptPick(missing, title, artist, clip(whole, 6000)), runOpt);
        const parsed = aiParse(r.text, lines.length, 0);
        for (const [i] of missing) if (parsed[i]) out[i] = parsed[i];
        add(r);
      } catch (err) { if (err.kind === 'abort') throw err; /* 補翻失敗就算了，前端會用 Google 補 */ }
    }
    const hit = out.filter(Boolean).length;
    if (!hit) throw new Error('AI 回傳的格式看不懂，請再試一次');
    // 「測試金鑰」只有一行，不要拿來校正花費預估
    if (!opt.test && lines.length >= 5) {
      const c = aiLoad();
      c.last = { ...(c.last || {}), [provider]: { model, lines: lines.length, chars: lines.join('').length, inTok, outTok } };
      // 只是花費預估用的統計：存不進去也不能把已經付費、翻譯好的結果丟掉
      try { aiSave(c); } catch (err) { console.error('[ai] 存使用量統計失敗', err && (err.code || err.message)); }
    }
    return {
      lines: out, hit, total: lines.length, provider, model,
      usage: { inTok, outTok, usd: hasUsd ? usdSum : null, free: allFree },
    };
  }

  async function aiDict(b, signal) {
    const w = b.word || {};
    const jisho = Array.isArray(b.jisho) ? b.jisho.slice(0, 3) : [];
    const user = [
      `歌詞這一句：${clip(b.line, 200) || '（沒有上下文）'}`,
      b.prev || b.next ? `前後句：${clip(b.prev, 120)}／${clip(b.next, 120)}` : '',
      `學習者點的詞：${clip(w.surface, 40)}`,
      `自動斷詞結果：原形 ${clip(w.basic, 40)}、讀音 ${clip(w.reading, 40)}、詞性 ${clip(w.pos, 20)}${w.detail ? '（' + clip(w.detail, 20) + '）' : ''}${w.form ? '、活用 ' + clip(w.form, 20) : ''}`,
      b.lookWord && b.lookWord !== w.basic ? `字典改查：${clip(b.lookWord, 40)}` : '',
      'Jisho 字典結果：',
      jisho.length ? jisho.map((e, i) => `${i + 1}. ${clip(e.word, 30)}【${clip(e.reading, 30)}】 ` +
        (e.senses || []).slice(0, 4).map((x, k) => `(${k + 1}) ${clip(x, 120)}`).join(' ')).join('\n') : '（查不到）',
      b.zh ? `Google 辭典的中文：${clip(b.zh, 200)}` : '',
    ].filter(Boolean).join('\n');
    const r = await aiRun(DICT_SYSTEM, user, { quick: true, json: true, signal });
    const j = pickJson(r.text);
    if (!j || !j.meaning) throw new Error('AI 回傳的格式看不懂');
    const out = {};
    for (const k of ['word', 'base', 'reading', 'surfaceReading', 'pos', 'meaning', 'explain', 'lineZh', 'check', 'best']) out[k] = clip(j[k], 400);
    return { ai: out, provider: r.provider, model: r.model, usage: r.usage };
  }

  async function aiGrammar(b, signal) {
    const line = clip(b.line, 300).trim();
    if (!line) throw new Error('沒有歌詞');
    const user = [
      b.title ? `歌曲：${clip(b.title, 120)}` : '',
      b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '',
      `要講解的這句：${line}`,
    ].filter(Boolean).join('\n');
    const r = await aiRun(GRAMMAR_SYSTEM, user, { quick: true, json: true, signal });
    const j = pickJson(r.text);
    if (!j || (!j.zh && !Array.isArray(j.points))) throw new Error('AI 回傳的格式看不懂，請再試一次');
    const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
    const out = {
      zh: clip(j.zh, 400), note: clip(j.note, 600),
      parts: arr(j.parts, 20).map(x => ({ jp: clip(x && x.jp, 60), kana: clip(x && x.kana, 80), role: clip(x && x.role, 160) })).filter(x => x.jp),
      points: arr(j.points, 6).map(x => ({ pattern: clip(x && x.pattern, 60), jlpt: clip(x && x.jlpt, 8), explain: clip(x && x.explain, 500), example: clip(x && x.example, 300) })).filter(x => x.pattern || x.explain),
    };
    return { g: out, provider: r.provider, model: r.model, usage: r.usage };
  }

  // 聽寫的「AI 講解」：講解答錯（或要問）的字，再講整句
  async function aiExplain(b, signal) {
    const line = clip(b.line, 300).trim();
    if (!line) throw new Error('沒有歌詞');
    const words = (Array.isArray(b.words) ? b.words : []).slice(0, 12)
      .map(w => ({ word: clip(w && w.word, 40).trim(), wrong: (Array.isArray(w && w.wrong) ? w.wrong : []).slice(0, 4).map(x => clip(x, 40).trim()).filter(Boolean) }))
      .filter(w => w.word);
    const user = [
      b.title ? `歌曲：${clip(b.title, 120)}` : '',
      b.prev || b.next ? `前一句：${clip(b.prev, 150) || '（無）'}\n後一句：${clip(b.next, 150) || '（無）'}` : '',
      `這句歌詞：${line}`,
      words.length ? '要講解的字：\n' + words.map((w, i) => `${i + 1}. ${w.word}${w.wrong.length ? `（學生答成：${w.wrong.join('、')}）` : ''}`).join('\n') : '學生沒有答錯，請挑這句裡 1～3 個值得學的字講解。',
    ].filter(Boolean).join('\n');
    const r = await aiRun(EXPLAIN_SYSTEM, user, { quick: true, json: true, signal });
    const j = pickJson(r.text);
    if (!j || (!Array.isArray(j.words) && !j.zh)) throw new Error('AI 回傳的格式看不懂，請再試一次');
    const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
    const out = {
      words: arr(j.words, 12).map(x => ({
        word: clip(x && x.word, 40), kana: clip(x && x.kana, 60), meaning: clip(x && x.meaning, 200),
        explain: clip(x && x.explain, 500), mistake: clip(x && x.mistake, 500),
      })).filter(x => x.word),
      zh: clip(j.zh, 400), tip: clip(j.tip, 300),
      parts: arr(j.parts, 20).map(x => ({ jp: clip(x && x.jp, 60), kana: clip(x && x.kana, 80), role: clip(x && x.role, 160) })).filter(x => x.jp),
      points: arr(j.points, 6).map(x => ({ pattern: clip(x && x.pattern, 60), jlpt: clip(x && x.jlpt, 8), explain: clip(x && x.explain, 500) })).filter(x => x.pattern || x.explain),
    };
    return { e: out, provider: r.provider, model: r.model, usage: r.usage };
  }

  async function aiTitle(b, signal) {
    const title = clip(b.title, 300).trim();
    if (!title) throw new Error('沒有影片標題');
    const user = [
      `影片標題：${title}`,
      b.author ? `頻道名稱：${clip(b.author, 120)}` : '',
      b.duration ? `影片長度：${Math.round(Number(b.duration) || 0)} 秒` : '',
    ].filter(Boolean).join('\n');
    const r = await aiRun(TITLE_SYSTEM, user, { quick: true, json: true, signal });
    const out = cleanTitleReply(pickJson(r.text));
    if (!out) throw new Error('AI 回傳的格式看不懂');
    return { t: out, provider: r.provider, model: r.model, usage: r.usage };
  }

  // AI 對時：只有 Gemini 聽得到聲音（官方 API 直接收公開的 YouTube 網址，不用下載音檔）。
  // DeepSeek、Claude 的 API 只收文字，給出來的時間只能用猜的，所以不用它們。
  async function aiAlign(b, signal) {
    const vid = String(b.videoId || '');
    if (!/^[\w-]{11}$/.test(vid)) throw new Error('影片 ID 不正確');
    const lines = Array.isArray(b.lines) ? b.lines.map(x => clip(x, 200).replace(/[\r\n]+/g, ' ').trim()).slice(0, 400) : [];
    if (!lines.some(Boolean)) throw new Error('沒有歌詞');
    const c = aiLoad();
    if (!c.geminiKey) throw aiError('AI 對時要用 Gemini，請先到「設定 → AI 翻譯服務」填 Gemini 金鑰', 'fatal');
    const duration = Math.max(0, Math.round(Number(b.duration) || 0));
    const pick = geminiPick(c);
    // 自動：先用一般的 Flash（聽聲音比 Lite 準），Lite 放最後
    let list = pick === 'auto' ? await geminiModels(c.geminiKey, signal) : [pick];
    if (pick === 'auto') { list = list.filter(isGeminiFlash); list = [...list.filter(m => !/-lite/.test(m)), ...list.filter(m => /-lite/.test(m))].slice(0, 3); }
    const prompt = alignPrompt(lines, { title: clip(b.title, 200), duration });
    // 只要聽聲音：畫面用最低解析度、每 5 秒一張（省 token）。舊模型不支援這些設定就一步一步拿掉再送：
    // level 0 全部都有 → 1 拿掉每 5 秒一張和溫度（保留低解析度，不然畫面 token 會多好幾倍）→ 2 全部拿掉
    const mkBody = (level) => ({
      systemInstruction: { parts: [{ text: ALIGN_SYSTEM }] },
      contents: [{ role: 'user', parts: [
        level ? { fileData: { fileUri: `https://www.youtube.com/watch?v=${vid}` } }
          : { fileData: { fileUri: `https://www.youtube.com/watch?v=${vid}` }, videoMetadata: { fps: 0.2 } },
        { text: prompt },
      ] }],
      generationConfig: {
        ...(level ? {} : { temperature: 0.1 }),
        maxOutputTokens: 32000, responseMimeType: 'application/json',
        ...(level < 2 ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}),
      },
    });
    // 沒採用的那幾次（回應看不懂、換下一個模型）Google 一樣會收錢：加總起來一起算花費
    const wasted = { inTok: 0, outTok: 0, usd: 0 };
    const r = await tryModels(list, async (model) => {
      const ep = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      let j;
      const send = (level) => geminiCall(c.geminiKey, ep, mkBody(level), signal, 6 * 60 * 1000);
      // 明確說影片不能看的才算影片的問題；其他 400（例如這個模型不支援 YouTube 網址）換下一個模型試
      const videoErr = (e) => e.httpStatus === 400 && /private|unavailable|permission|not (?:public|found|accessible)|\bage\b|restricted|region/i.test(e.message);
      for (let level = 0; ; level++) {
        try { j = await send(level); break; } catch (e) {
          if (e.httpStatus !== 400) throw e;
          if (level < 2 && !videoErr(e)) continue;   // 400 常常只寫「invalid argument」：拿掉一些設定再送
          if (videoErr(e)) throw aiError('Gemini 讀不到這部影片（可能是私人、不公開、有年齡限制或地區限制的影片）：' + e.message, 'fatal');
          throw aiError(e.message, 'skip');
        }
      }
      const cand = (j.candidates || [])[0];
      if (!cand) throw aiError('Gemini 拒絕處理這部影片' + (j.promptFeedback && j.promptFeedback.blockReason ? `（${j.promptFeedback.blockReason}）` : ''), 'skip');
      const text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
      const u = j.usageMetadata || {};
      const parsed = alignParse(text, lines.length, duration);
      const inTok = u.promptTokenCount || 0, outTok = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      if (!parsed.hit) {
        wasted.inTok += inTok; wasted.outTok += outTok; wasted.usd += costOf(model, inTok, outTok) || 0;
        throw aiError('Gemini 回傳的時間看不懂', 'skip');
      }
      return { parsed, model, inTok, outTok };
    }, signal);
    const usd0 = costOf(r.model, r.inTok, r.outTok);
    const usd = usd0 == null ? null : usd0 + wasted.usd;
    const free = !!(PRICES[r.model] && PRICES[r.model].free);
    return { ...r.parsed, provider: 'gemini', model: r.model, usage: { inTok: r.inTok + wasted.inTok, outTok: r.outTok + wasted.outTok, usd, free } };
  }

  function readBody(req, max = 512 * 1024) {
    return new Promise((resolve, reject) => {
      let n = 0; const parts = [];
      req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
  }

  async function aiRoute(p, req, res) {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: '請求格式錯誤' }); }
    // 前端取消（換歌、關掉翻譯、按取消）時連線會被關掉：後端也停止對 AI 的請求，不再花錢；另外加一個整體時間上限
    const quick = p === '/ai/dict' || p === '/ai/grammar' || p === '/ai/explain' || p === '/ai/title';
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const signal = AbortSignal.any([ac.signal, AbortSignal.timeout(quick ? 2 * 60 * 1000 : p === '/ai/align' ? 12 * 60 * 1000 : 8 * 60 * 1000)]);
    try {
      if (p === '/ai/config') {
        const c = aiLoad();
        if (PROVIDERS.includes(body.provider)) c.provider = body.provider;
        for (const pv of PROVIDERS) {
          const k = body[pv + 'Key'];
          if (typeof k === 'string') {
            if (k.trim()) c[pv + 'Key'] = k.trim();
            else c[pv + 'Key'] = null;     // 使用者自己按刪除：連解不開的舊金鑰一起刪
          }
          if (typeof k === 'string' && pv === 'gemini') { geminiList = null; geminiListAt = 0; geminiGood = null; }
          const m = body[pv + 'Model'];
          if (typeof m === 'string' && /^[\w.\-]{1,60}$/.test(m)) c[pv + 'Model'] = m;
        }
        if (Object.keys(body).length) aiSave(c);
        return sendJson(res, 200, await aiPublic(c));
      }
      if (p === '/ai/translate') {
        const lines = Array.isArray(body.lines) ? body.lines.map(x => String(x || '').slice(0, 300)).slice(0, 800) : [];
        if (!lines.length) return sendJson(res, 400, { error: '沒有歌詞' });
        return sendJson(res, 200, await aiTranslate(lines, String(body.title || '').slice(0, 200), String(body.artist || '').slice(0, 200),
          body.provider, { signal, test: body.test === true }));
      }
      if (p === '/ai/dict') return sendJson(res, 200, await aiDict(body, signal));
      if (p === '/ai/grammar') return sendJson(res, 200, await aiGrammar(body, signal));
      if (p === '/ai/explain') return sendJson(res, 200, await aiExplain(body, signal));
      if (p === '/ai/title') return sendJson(res, 200, await aiTitle(body, signal));
      if (p === '/ai/align') return sendJson(res, 200, await aiAlign(body, signal));
      res.writeHead(404); res.end();
    } catch (err) {
      sendJson(res, 200, { error: err.message || String(err) });
    }
  }

  return { aiRoute, aiLoad, aiSave };
}

module.exports = { GEMINI_GONE, isGeminiFlash, createAiService, cleanTitleReply, pickJson, alignParse, alignTime, alignPrompt, aiParse, aiPrompt, aiPromptPick, AUTO_ORDER, KNOWN_MODELS, PRICES, deepseekPeak, priceOf, costOf };
