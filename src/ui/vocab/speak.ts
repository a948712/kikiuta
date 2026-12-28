// 唸出單字：電腦或手機自己有日文語音就用它（沒網路也能唸），沒有才用 Google 的
import * as Furigana from '../../core/furigana.ts';
import { api } from '../base/api.ts';
import { setIcon, showToast } from '../base/dom.ts';
import { tokenizeAsync, trimCache } from '../lyrics/tokenizer.ts';

/** 要唸的字和它的讀音 */
export interface Say { w: string; r?: string }
let audio: HTMLAudioElement | null = null, seq = 0;
const clips = new Map<string, string>();   // 唸過的字 → 聲音（blob 網址）

// 送漢字，語音的重音比較自然；但「辛い」會唸成からい還是つらい，它自己決定不了：斷詞的讀音跟卡片不一樣時改送假名
async function textOf({ w, r }: Say) {
  if (!r || Furigana.toHira(r) === Furigana.toHira(w)) return w;
  const toks = await tokenizeAsync(w).catch(() => null);
  const auto = (toks || []).map((t) => (t.reading && t.reading !== '*' ? t.reading : t.surface_form)).join('');
  return Furigana.toHira(auto) === Furigana.toHira(r) ? w : r;
}
const jaVoice = () => (window.speechSynthesis ? speechSynthesis.getVoices().find((v) => /^ja\b/i.test(v.lang)) : undefined);
// 唸得出來就是 true。有些電腦列得出語音、實際上不會動：3 秒沒開始就當成不行
const bySystem = (text: string, voice: SpeechSynthesisVoice) => new Promise<boolean>((resolve) => {
  const u = new SpeechSynthesisUtterance(text), timer = setTimeout(() => { speechSynthesis.cancel(); resolve(false); }, 3000);
  const done = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
  u.voice = voice; u.lang = 'ja-JP'; u.rate = 0.9;
  u.onstart = u.onend = () => done(true);
  u.onerror = (e) => done(e.error === 'canceled' || e.error === 'interrupted');   // 接著唸別的字：不是壞掉
  speechSynthesis.cancel(); speechSynthesis.speak(u);
});
async function byGoogle(text: string, mine: () => boolean) {
  let url = clips.get(text);
  if (!url) {
    const res = await api('/tts?q=' + encodeURIComponent(text));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    clips.set(text, url = URL.createObjectURL(await res.blob()));
    trimCache(clips, 200);
  }
  if (!mine()) return;
  audio ??= new Audio();   // 一直用同一個：手機只准點過的那個播放器出聲
  audio.src = url;
  await audio.play();
}
/** 唸一個字，唸不出來就是 false */
export async function speak(what: Say): Promise<boolean> {
  const me = ++seq, mine = () => me === seq;
  hush();
  const text = await textOf(what), voice = jaVoice();
  if (!mine()) return true;
  if (voice && await bySystem(text, voice)) return true;
  if (!mine()) return true;
  try { await byGoogle(text, mine); return true; } catch { return !mine(); }
}
/** 不要再唸了 */
export function hush() {
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (audio) audio.pause();
}
export async function speakOrTell(what: Say) {
  const ok = await speak(what);
  if (!ok) showToast('現在唸不出來，請檢查網路。');
  return ok;
}
/** 唸單字的小喇叭；字可能會換，所以按的時候才問 */
export function sayButton(b: HTMLButtonElement, what: () => Say | null, name = '') {
  b.classList.add('say'); b.type = 'button'; setIcon(b, 'sound');
  b.title = '唸這個字'; b.setAttribute('aria-label', name ? `唸「${name}」` : '唸這個字');
  b.onclick = (e) => { e.stopPropagation(); if (e.detail) b.blur(); const s = what(); if (s) speakOrTell(s); };
  return b;
}

export function initSpeak() {
  if (window.speechSynthesis) speechSynthesis.getVoices();   // 第一次問是空的，先問好讓瀏覽器去準備
}
