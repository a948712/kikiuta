// LRC 解析與輸出（純函式，方便測試）
import type { Line, Word } from './types.ts';

const TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const INLINE_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** minT：同一行有好幾個時間標籤時最早的那個，補沒有時間的行才用得到 */
type Draft = Line & { minT?: number };
/** YouTube 網址裡有什麼 */
export interface YtLink { music: boolean; id?: string; list?: string; browse?: string }

function parse(text: unknown): Line[] {
  const lines: Draft[] = [];
  let offsetMs = 0;
  let hasTime = false;
  for (const raw0 of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const raw = raw0.trimStart();
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) { offsetMs = parseInt(off[1], 10); continue; }
    // [ar:] [ti:] [id:] [tool:] [au:] [#:] … 這類整行都是標籤的資訊行：略過（時間標籤是數字開頭，不會被當成這種）
    if (/^\[[a-z#][\w#-]*:[^\]]*\]\s*$/i.test(raw) || /^\[(ar|ti|al|by|re|ve|length):/i.test(raw)) continue;
    const times = [];
    let m, last = 0;
    TAG.lastIndex = 0;
    // 連續的時間標籤之間可以有空白：[00:12.00] [00:30.00]歌詞
    while ((m = TAG.exec(raw)) && (m.index === last || !raw.slice(last, m.index).trim())) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
      times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
      last = TAG.lastIndex;
    }
    // 逐字時間也有人用方括號寫（[00:12:00]君[00:12:50]の，日本的歌詞工具常見）：換成 <…> 一起處理，不然標籤會留在歌詞文字裡
    const body = times.length ? raw.slice(last).replace(TAG, t => '<' + t.slice(1, -1) + '>') : raw.slice(last);
    const words = body.replace(INLINE_TAG, '').trim();
    if (times.length) {
      hasTime = true;
      // 不用 Math.min(...times)：一行有幾十萬個時間標籤時展開參數會超過呼叫堆疊
      let minT = times[0];
      for (const t of times) if (t < minT) minT = t;
      // 逐字時間（Enhanced LRC：[00:12.00]<00:12.00>今日<00:12.50>は<00:13.10>）：存成相對這行開頭的秒數，
      // 這樣整行調時間、歌詞時間微調時，字的時間會跟著一起移動
      const wt = words ? inlineWords(body, minT) : null;
      for (const t of times) lines.push(wt ? { time: t, text: words, minT, words: wt.map(w => ({ ...w })) } : { time: t, text: words, minT });   // 重複時間標籤的每行各有一份逐字資料
    } else if (words) {
      lines.push({ time: null, text: words });
    }
  }
  if (!hasTime) return lines.map(l => ({ time: null, text: l.text }));
  // 有時間軸的歌詞裡夾了沒標時間的行：不要丟掉，依前後兩行的時間平均分配
  fillMissing(lines);
  // LRC 的 offset 為正代表歌詞提早出現
  const shift = offsetMs / 1000;
  const timed = lines.map(l => {
    const o: Line = { time: Math.round(Math.max(0, l.time! - shift) * 1000) / 1000, text: l.text };
    if (l.words) o.words = l.words;
    return o;
  });
  timed.sort((a, b) => a.time! - b.time!);   // sort 是穩定排序，同時間的行維持原本順序
  return timed;
}

function fillMissing(lines: Draft[]) {
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time !== null) continue;
    let j = i;
    while (j < lines.length && lines[j].time === null) j++;
    // 前一行有多個時間標籤時，以它最早的時間為準（不是最後一個）
    const prev = i > 0 ? (lines[i - 1].minT ?? lines[i - 1].time) : null;
    const next = j < lines.length ? lines[j].time : null;
    const n = j - i;
    for (let k = 0; k < n; k++) {
      let t;
      if (prev !== null && next !== null && next > prev) t = prev + (next - prev) * (k + 1) / (n + 1);
      else if (next !== null) t = Math.max(0, next - 0.01 * (n - k));   // 放在下一行前面
      else t = (prev || 0) + 0.01 * (k + 1);
      lines[i + k].time = Math.round(t * 1000) / 1000;
    }
    i = j - 1;
  }
}

const tagSec = (tag: string) => {
  const m = tag.match(/<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0) : 0;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
// 一行裡的 <時間>字 → [{ text, t: 相對這行開頭的秒數, e: 結束（相對，可能是 null） }]；沒有逐字時間就傳回 null
function inlineWords(body: string, lineT: number): Word[] | null {
  const re = new RegExp(INLINE_TAG.source, 'g');
  const parts: { text: string; at: number }[] = [];
  let m, last = 0, cur: { text: string; at: number } | null = null;
  while ((m = re.exec(body))) {
    const seg = body.slice(last, m.index);
    const at = tagSec(m[0]);
    if (cur) { cur.text = seg; parts.push(cur); }
    else if (seg.trim()) parts.push({ text: seg, at: lineT });   // 第一個時間標籤前面還有字：從這行開頭開始唱
    cur = { text: '', at };
    last = re.lastIndex;
  }
  if (cur) { cur.text = body.slice(last); parts.push(cur); }
  if (!parts.some(p => p.at !== lineT || parts.length > 1)) return null;
  const out: Word[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p.text) {   // 空的一段＝前一個字的結束時間（中間停頓）
      if (out.length && out[out.length - 1].e === null) out[out.length - 1].e = r3(Math.max(0, p.at - lineT));
      continue;
    }
    out.push({ text: p.text, t: r3(Math.max(0, p.at - lineT)), e: null });
  }
  // 頭尾整段都是空白的字先拿掉，剩下的才能跟 trim 過的文字拼得起來
  while (out.length && !out[0].text.trim()) out.shift();
  while (out.length && !out[out.length - 1].text.trim()) out.pop();
  if (!out.length) return null;
  // 去掉整行頭尾的空白（這行的文字也是 trim 過的）
  out[0].text = out[0].text.replace(/^\s+/, '');
  out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
  return out.filter(w => w.text);
}

// 逐字時間能不能拼回這行的文字（拼不回來＝文字被改過，逐字時間不能用）
function wordsOk(l: Line | null | undefined) {
  return !!(l && Array.isArray(l.words) && l.words.length && l.words.map(w => w.text).join('') === l.text);
}

function fmt(t: unknown) {
  const cs = Math.round(Math.max(0, Number(t) || 0) * 100);
  const m = Math.floor(cs / 6000);
  const s = (cs % 6000) / 100;
  return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
}

function stringify(lines: Line[]) {
  return lines.map(l => {
    if (l.time === null) return l.text;
    if (!wordsOk(l)) return fmt(l.time) + l.text;
    // Enhanced LRC：每個字前面放開始時間；字和下一個字中間有停頓、或最後一個字有結束時間，就多放一個結束時間
    const at = l.time, words = l.words!;
    let s = fmt(at);
    words.forEach((w, i) => {
      s += '<' + fmt(at + w.t).slice(1, -1) + '>' + w.text;
      const nx = words[i + 1];
      if (w.e !== null && w.e !== undefined && (!nx || Math.abs(nx.t - w.e) > 0.005)) s += '<' + fmt(at + w.e).slice(1, -1) + '>';
    });
    return s;
  }).join('\n');
}

// 傳回目前時間應高亮的行（最後一個 time <= t），沒有則 -1
function indexAt(lines: Line[], t: number) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const mt = lines[mid] && lines[mid].time;
    if (mt !== null && mt !== undefined && mt <= t) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans;
}

// 歌詞檔的位元組 → 文字。舊的日文 .lrc 常是 Shift_JIS，記事本存的可能是 UTF-16；都不是就照 UTF-8 讀
function decode(buf: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const b = new Uint8Array(buf);
  const enc = b[0] === 0xff && b[1] === 0xfe ? ['utf-16le'] : b[0] === 0xfe && b[1] === 0xff ? ['utf-16be'] : ['utf-8', 'shift_jis', 'big5'];
  for (const e of enc) { try { return new TextDecoder(e, { fatal: true }).decode(b); } catch { /* 換下一種 */ } }
  return new TextDecoder().decode(b);
}

function videoId(raw: unknown) {
  const input = String(raw || '').trim();
  if (/^[\w-]{11}$/.test(input)) return input;
  const m = input.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/|live\/|\/v\/|\/watch\/)([\w-]{11})/);
  return m ? m[1] : null;
}

// 看懂各種 YouTube／YouTube Music 網址 → { id（影片）, list（播放清單）, browse（專輯頁 MPREb_…）, music（是不是 music.youtube.com） }
// 例：music.youtube.com/watch?v=…&list=…、music.youtube.com/playlist?list=OLAK5uy_…、music.youtube.com/browse/MPREb_…、
//     youtu.be/…?si=…、youtube.com/shorts/…、m.youtube.com/watch?app=desktop&v=…
function ytLink(raw: unknown): Partial<YtLink> {
  const input = String(raw || '').trim();
  if (/^[\w-]{11}$/.test(input)) return { id: input };
  let u = null;
  try { u = new URL(/^[a-z]+:\/\//i.test(input) ? input : 'https://' + input); } catch { /* 不是網址 */ }
  if (!u || !/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(u.hostname)) {
    const id = videoId(input);
    return id ? { id } : {};
  }
  const out: YtLink = { music: /^music\./i.test(u.hostname) };
  const v = u.searchParams.get('v');
  let m;
  if (v && /^[\w-]{11}$/.test(v)) out.id = v;
  else if (/youtu\.be$/i.test(u.hostname) && (m = u.pathname.match(/^\/([\w-]{11})/))) out.id = m[1];
  else if ((m = u.pathname.match(/\/(?:embed|shorts|live|v|e|watch)\/([\w-]{11})/))) out.id = m[1];
  const list = u.searchParams.get('list');
  if (list && /^[\w-]{2,}$/.test(list)) out.list = list;
  if ((m = u.pathname.match(/^\/browse\/((?:MPRE|VL)[\w-]+)/))) {
    if (m[1].startsWith('VL')) out.list = m[1].slice(2); else out.browse = m[1];
  }
  return out;
}
// 能不能匯入的播放清單：一般清單（PL）、專輯（OLAK5uy_）、YouTube Music 精選（RDCLAK5uy_）可以；
// 自動產生的合輯（RD…）、稍後觀看（WL）、喜歡的影片（LL、LM）是每個人不同或不公開的，不行
const listOk = (list?: string | null) => !!list && !/^(RD(?!CLAK)|WL$|LL$|LM$)/.test(list);

export { parse, stringify, indexAt, decode, videoId, ytLink, listOk, fmt, wordsOk };
