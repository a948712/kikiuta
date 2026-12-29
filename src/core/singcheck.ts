// 錄音跟唱的回饋：把 AI 聽到的假名跟歌詞的讀音比，找出哪幾個詞沒聽出來。只說有沒有聽到，不打分數（純函式，有單元測試）
import { toHira } from './furigana.ts';

/** 歌詞裡的一個詞和它的讀音 */
export interface SungWord { text: string; kana: string }
/** miss：沒聽出來；skip：不檢查（標點、沒有讀音的外文） */
export interface SungMark { text: string; state: 'ok' | 'miss' | 'skip' }
/** marks＝null：幾乎都對不上，可能唱了別句或太小聲，標了也沒有意義 */
export interface SungResult { marks: SungMark[] | null; missed: number }

const ROW: Record<string, string> = {};
for (const [v, list] of Object.entries({ あ: 'あかさたなはまやらわがざだばぱゃぁ', い: 'いきしちにひみりぎじぢびぴぃ', う: 'うくすつぬふむゆるぐずづぶぷゅぅゔ', え: 'えけせてねへめれげぜでべぺぇ', お: 'おこそとのほもよろをごぞどぼぽょぉ' })) for (const c of list) ROW[c] = v;
const SAME: Record<string, string> = { を: 'お', ぢ: 'じ', づ: 'ず', ゔ: 'ぶ', ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お' };
/**
 * 唱起來一樣的寫成一樣：片假名、を／お、長音（おう＝おお＝おー、えい＝ええ）。
 * 唱歌本來就會拉長或縮短，所以長音、促音整個拿掉不比；一直重複的母音也只留一個。
 */
export function soundOf(kana: string): string {
  let out = '', vowel = '';
  for (const c of toHira(kana || '').normalize('NFC')) {
    if (c === 'ー' || c === 'っ' || !ROW[c] && c !== 'ん') continue;
    const same = SAME[c] || c, long = /[あいうえお]/.test(same) && (same === vowel || (vowel === 'お' && same === 'う') || (vowel === 'え' && same === 'い'));
    if (!long) out += same;
    vowel = ROW[c] || '';
  }
  return out;
}
/** 助詞的 は、へ 唱成 わ、え：聽寫的人兩種都可能寫 */
const alike = (a: string, b: string) => a === b || (a === 'は' && b === 'わ') || (a === 'へ' && b === 'え');

/** ref 的每個音有沒有在 heard 裡照順序出現（編輯距離最小的對法） */
function matched(ref: string[], heard: string[]): boolean[] {
  const n = ref.length, m = heard.length, d = Array.from({ length: n + 1 }, (_, i) => new Array<number>(m + 1).fill(0).map((__, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (alike(ref[i - 1]!, heard[j - 1]!) ? 0 : 1));
  const hit = new Array<boolean>(n).fill(false);
  for (let i = n, j = m; i > 0 && j > 0;) {
    const same = alike(ref[i - 1]!, heard[j - 1]!);
    if (d[i]![j] === d[i - 1]![j - 1]! + (same ? 0 : 1)) { hit[--i] = same; j--; } else if (d[i]![j] === d[i - 1]![j]! + 1) i--; else j--;
  }
  return hit;
}

export function checkSung(words: SungWord[], heard: string): SungResult {
  const units: { i: number; sound: string }[] = [];
  let all = '';
  words.forEach((w, i) => {
    // 跨詞的長音（思い|出 之類）也要一起拿掉：整句接起來算，再看這個詞多了哪些音
    const next = soundOf(words.slice(0, i + 1).map((x) => x.kana).join(''));
    units.push({ i, sound: next.slice(all.length) }); all = next;
  });
  const hit = matched([...all], [...soundOf(heard)]), good = hit.filter(Boolean).length;
  if (!all || good < 2 || good / all.length < 0.25) return { marks: null, missed: 0 };
  let at = 0;
  const rate = units.map((u) => { const h = hit.slice(at, at += u.sound.length); return h.length ? { n: h.length, r: h.filter(Boolean).length / h.length } : null; });
  const low = rate.map((x) => !!x && x.r < 0.6);
  // 只有一個音的詞（多半是助詞）常常只是聽漏：前後的詞也沒聽到才標
  const near = (i: number, step: number) => { let k = i + step; while (rate[k] === null) k += step; return rate[k] ? low[k]! && rate[k]!.n > 1 : false; };
  const marks = words.map((w, i): SungMark => ({ text: w.text, state: !rate[i] ? 'skip' : low[i] && (rate[i]!.n > 1 || near(i, -1) || near(i, 1)) ? 'miss' : 'ok' }));
  return { marks, missed: marks.filter((m) => m.state === 'miss').length };
}

/** 單聲道的聲音 → 16 位元 WAV 檔（Gemini 每個模型都收） */
export function wavOf(samples: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2), v = new DataView(out.buffer);
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => { v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true); });
  return out;
}
