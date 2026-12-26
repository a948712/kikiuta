// 字典資料
// Jisho（日英，JMdict）＋ Google 翻譯的辭典結果（日→繁中）；英文解釋也翻成中文。
import * as Furigana from '../../core/furigana.ts';
import { lookupWord, parseGoogleZh } from '../../shared/dictionary.ts';
import { $, showToast } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { jishoCache } from './popup.ts';
import { trimCache } from '../lyrics/tokenizer.ts';

const zhCache = new Map();
export const API_HEADERS = { 'X-App': 'lyrics-player' };   // 本機 API 會檢查這個標頭，擋掉其他網頁借用
async function getJSON(url) {
  const res = await fetch(url, { headers: API_HEADERS });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function fetchJisho(word) {
  if (jishoCache.has(word)) return jishoCache.get(word);
  try {
    const j = await getJSON('/jisho?keyword=' + encodeURIComponent(word));
    const data = (j.data || []).slice(0, 6);
    trimCache(jishoCache, 500);
    jishoCache.set(word, data);
    return data;
  } catch (err) {
    return { error: err.message };
  }
}
// 回傳 { text: 整體翻譯, dict: [{ pos, terms:[…] }] }；sl='en' 時翻英文
// Google 翻譯的非官方介面太密集會被限流（429）：全程式同時最多 2 個請求；被限流就暫停一段時間
export let zhActive = 0, zhPauseUntil = 0;
const zhWaiters = [];
// 名額直接交給排隊的人（不先減再加），中間插進來的請求才不會讓同時數量超過 2
async function zhSlot() {
  if (zhActive >= 2) await new Promise(r => zhWaiters.push(r));
  else zhActive++;
  // 等的時候別的請求可能又被限流、把時間往後延：醒來要再看一次
  for (let wait; (wait = zhPauseUntil - Date.now()) > 0;) await new Promise(r => setTimeout(r, wait));
}
function zhRelease() { const n = zhWaiters.shift(); if (n) n(); else zhActive--; }
export async function fetchZh(text, sl = 'ja') {
  const key = sl + '|' + text;
  if (zhCache.has(key)) return zhCache.get(key);
  await zhSlot();
  try {
    const res = await fetch(`/zh?sl=${sl}&q=${encodeURIComponent(text)}`, { headers: API_HEADERS });
    if (res.status === 429) { zhPauseUntil = Date.now() + 60 * 1000; showToast('Google 翻譯暫時限制使用次數，1 分鐘後再繼續。'); throw new Error('429'); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const out = parseGoogleZh(await res.json());
    if (zhCache.size > 500) zhCache.delete(zhCache.keys().next().value);
    zhCache.set(key, out);
    return out;
  } catch {
    return null;
  } finally { zhRelease(); }
}
export const hira = (s) => Furigana.toHira(s || '');
let dictZh = store.get('dictZh', true);   // 設定：字典顯示中文（Google 翻譯）
export const lookupAll = (w, onBase) => lookupWord(w, { jisho: fetchJisho, zh: dictZh ? fetchZh : null }, onBase);

export function initLookup() {
  $('#setDictZh').checked = dictZh;
  $('#setDictZh').onchange = (e) => {
    dictZh = e.target.checked; store.set('dictZh', dictZh);
    if (dictZh) showToast('字典會顯示中文意思（Google 翻譯，僅供參考）。');
  };
}
