// 錄音跟唱的「哪裡沒唱清楚」：錄音傳給 Gemini 寫下聽到的假名，再在這裡跟歌詞比（core/singcheck.ts）
import { withFixes } from '../../core/furigana.ts';
import { checkSung, wavOf, type SungResult } from '../../core/singcheck.ts';
import { aiConfig, provCfg } from '../ai/config.ts';
import { logSpend } from '../ai/cost.ts';
import { postAI } from '../ai/request.ts';
import { confirmAsk } from '../base/dialog.ts';
import { el } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { furiFixes } from '../lyrics/readings.ts';
import { tokenizeAsync } from '../lyrics/tokenizer.ts';

/** 檢查的結果；kana：AI 聽到的假名 */
export interface Heard extends SungResult { kana: string }

const RATE = 16000;
/** 瀏覽器錄的格式各不相同（webm、mp4）：統一轉成 16 kHz 單聲道 WAV */
async function toWav(blob: Blob) {
  const raw = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(raw.duration * RATE)), RATE), src = off.createBufferSource();
  src.buffer = raw; src.connect(off.destination); src.start();
  return wavOf((await off.startRendering()).getChannelData(0), RATE);
}
function base64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** 這一行的詞和讀音（自己改過的讀音優先） */
async function wordsOf(text: string) {
  const fixes = furiFixes(), kana = (r?: string) => (r && r !== '*' ? r : '');
  return (await tokenizeAsync(text) || []).map((t) => ({ text: t.surface_form, kana: withFixes(t.surface_form, t.reading, fixes) || kana(t.reading) || t.surface_form }));
}
/** 第一次用先說清楚：錄音會離開這台電腦 */
export async function maySend() {
  await aiConfig();
  if (!provCfg('gemini').has) return '要用 Gemini 聽錄音，請先到「設定 → AI 翻譯服務」填 Gemini 金鑰。';
  if (store.peek('singSend', false)) return '';
  if (!await confirmAsk('會把這一句的錄音傳給 Google 的 Gemini 辨識，用你的金鑰計費。只有按「哪裡沒唱清楚」時才會傳。', '同意並開始')) return '沒有傳送錄音。';
  store.set('singSend', true);
  return '';
}
/** 聽錄音、跟歌詞比。出錯丟 Error，訊息直接給使用者看 */
export async function checkTake(blob: Blob, text: string, signal: AbortSignal): Promise<Heard> {
  let audio: string;
  try { audio = base64(await toWav(blob)); } catch { throw new Error('讀不懂這段錄音，請重錄一次。'); }
  const words = await wordsOf(text);
  if (signal.aborted) throw new Error('已取消');
  const r = await postAI('/ai/hear', { audio }, signal);
  if (r.error) throw new Error(r.error);
  logSpend(r, 'call');
  return { ...checkSung(words, r.kana), kana: r.kana };
}
export function paintHeard(box: HTMLElement, h: Heard | undefined) {
  box.hidden = !h; box.replaceChildren();
  if (!h) return;
  const line = el('div', 'sungline'); line.lang = 'ja';
  for (const m of h.marks || []) line.append(m.state === 'miss' ? el('mark', '', m.text) : m.text);
  const heard = el('span', '', h.kana || '（沒有聽到歌聲）'); heard.lang = 'ja';
  const what = el('p', 'muted', '聽到的是：'); what.append(heard);
  box.append(el('b', '', !h.marks ? '聽不出是這一句。靠近麥克風、唱大聲一點再試。' : h.missed ? '畫線的地方沒聽清楚：' : '每個字都聽得出來。'));
  if (h.missed) box.append(line);
  box.append(what, el('p', 'muted', '試用功能，只供參考：唱歌會拉長音、有伴奏，AI 常常聽錯。'));
}
