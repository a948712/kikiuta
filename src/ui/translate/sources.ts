// 自動選翻譯來源（現成的人工翻譯優先），和「找歌詞」分頁裡自己選來源的地方
import * as LRCLIB from '../../core/lrclib.ts';
import * as LyricClean from '../../core/lyricclean.ts';
import * as TransAlign from '../../core/transalign.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { api } from '../base/api.ts';
import { App } from '../base/bus.ts';
import { $, showToast } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import { store } from '../base/store.ts';
import { lyricSig, lyricTexts, song } from '../song.ts';
import { aiConfig, aiFailed, aiReady, aiTried, srcText } from '../ai/config.ts';
import { ccZh } from '../find/captions.ts';
import { info } from '../player/info.ts';
import { norm2, translateAI } from './ai.ts';
import { setTranslation, useGoogle } from './apply.ts';
import { paintAiCancel, paintTrans } from './display.ts';
import { translateAll } from './google.ts';
import { aiJobs, lrcZh, recheckTrans, srcKey, trans, transKey, transMap, transSrc } from './state.ts';

let trCands = [];       // 網路翻譯候選
export function showSrc() {
  const s = transSrc();
  const cov = s && s.total ? `（對到 ${s.hit}/${s.total} 行）` : '';
  $('#trSrc').textContent = s ? `目前使用：${srcText(s.label)}${cov}` : (song.id ? '這首歌還沒有中文翻譯。' : '');
  const z = lrcZh();
  $('#trLrc').hidden = !z || (s && s.type === 'lrclib');
  const cz = ccZhNow();
  $('#trCc').hidden = !cz || (s && s.type === 'ytcc');
  $('#trClear').hidden = !s || !['web', 'paste'].includes(s.type);
  $('#trSrcView').textContent = trans.on && s ? `中文翻譯來源：${s.label}${s.type === 'google' ? '' : cov}　（到「找歌詞」分頁可以換）` : '';
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
// 沒有歌名資料時，用跟找歌詞一樣的方式從影片標題拆出歌名／歌手（不要整段亂刪：「Official髭男dism」是團名）
function searchQuery() {
  let t = info.track, a = info.track ? info.artist || '' : '';
  if (!t) {
    const p = LRCLIB.parseTitle(info.title || '', info.author || info.artist || '');
    t = (p && p.track) || (info.title || '').replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）|\bofficial\s*(music\s*)?video\b|\bmusic\s*video\b|\bM\/?V\b/ig, ' ');
    a = (p && p.artist) || '';
  }
  return `${t} ${a} 中文 歌詞 翻譯`.replace(/\s+/g, ' ').trim();
}
async function findWeb() {
  if (!song.id || !song.lines.length) return [];
  const vid = song.id, src = song.lines;
  const q = searchQuery();
  $('#trStatus').textContent = `搜尋中：${q}…`;
  let results = [], why = '';
  try { const j = await (await api('/web/search?q=' + encodeURIComponent(q))).json(); results = j.results || []; why = j.why || ''; } catch { /* 沒網路 */ }
  if (vid !== song.id) return [];
  if (!results.length) { $('#trStatus').textContent = why ? `搜尋失敗：${why}。可以自己貼上翻譯。` : '沒搜到翻譯文章，可以自己貼上翻譯。'; trCands = []; renderCands(); return []; }
  $('#trStatus').textContent = `找到 ${results.length} 個網頁，正在比對歌詞…`;
  const texts = lyricTexts();
  const cands = [];
  let next = 0;
  const work = async () => {
    while (next < Math.min(results.length, 10)) {
      const r = results[next++];
      try {
        const pg = await (await api('/web/page?url=' + encodeURIComponent(r.url))).json();
        if (!pg.lines || !pg.lines.length) continue;
        const a = TransAlign.alignPage(texts, pg.lines, { title: pg.title || r.title || '', keys: [info.track, info.artist] });
        if (a.hit) cands.push({ url: r.url, title: r.title || pg.title || r.url, host: hostOf(r.url), ...a });
      } catch { /* 這個網頁抓不到 */ }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  if (vid !== song.id || src !== song.lines) return [];
  cands.sort((a, b) => b.hit - a.hit);
  trCands = cands;
  $('#trStatus').textContent = cands.length
    ? `有 ${cands.length} 篇對得上歌詞，點一篇套用（數字＝對到幾行）。`
    : '搜到的網頁都對不上歌詞。可以自己貼上，或用 Google 翻譯。';
  renderCands();
  return cands;
}
function renderCands() {
  const ol = $('#trResults'); ol.innerHTML = '';
  const cur = transSrc();
  for (const c of trCands) {
    const li = document.createElement('li');
    if (cur && cur.url === c.url) li.classList.add('applied');
    if (c.hit / c.total < 0.5) li.classList.add('weak');
    const b = document.createElement('b'); b.textContent = c.title.slice(0, 60);
    const meta = document.createElement('span'); meta.className = 'meta'; meta.textContent = `${c.host} · 對到 ${c.hit}/${c.total} 行`;
    const a = document.createElement('a'); a.href = '#'; a.textContent = '開網頁';
    a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); window.open(c.url); };
    const peek = document.createElement('div'); peek.className = 'peek';
    peek.textContent = Object.entries(ZhTw.map(c.map)).slice(0, 2).map(([j, z]) => `${j} → ${z}`).join('\n');
    li.append(b, meta, a, peek);
    li.title = li.classList.contains('applied') ? '再點一次取消套用' : '點一下套用這篇翻譯';
    li.onclick = () => {
      if (li.classList.contains('applied')) return clearTranslation();
      setTranslation(c.map, { type: 'web', label: `${c.host}「${c.title.slice(0, 40)}」`, url: c.url, hit: c.hit, total: c.total });
      showToast(`已套用 ${c.host} 的翻譯（再點一次可以取消）`);
    };
    ol.appendChild(li);
  }
}
// 影片的人工中文字幕做成的翻譯（同一首、同一份歌詞、同樣的時間微調只算一次）
const ccZhCache = new Map();   // 影片 ID → { key, val }
const ccZhKey = () => lyricSig() + '|' + song.offset;
function ccZhNow() { const c = song.id && ccZhCache.get(song.id); return c && c.key === ccZhKey() ? c.val : null; }
async function ccZhLoad(vid) {
  const key = ccZhKey(), c = ccZhCache.get(vid);
  if (c && c.key === key) return c.val;
  const val = await ccZh(vid).catch(() => null);
  if (vid === song.id && key === ccZhKey()) ccZhCache.set(vid, { key, val });
  return val;
}
// 打開翻譯時自動選來源：已選過就沿用；沒有的話用 AI 翻譯（有金鑰）→ 沒金鑰用 Google
export async function autoTranslate() {
  if (!trans.on || !song.id || !song.lines.length) { showSrc(); return; }
  await aiConfig();
  let s = transSrc();
  // 歌詞只附了少數幾行中文（以前的版本會存成整首的翻譯，其他行就一直空白）：當作還沒有翻譯。自己選的（user）不動
  if (s && s.type === 'lrclib' && !s.user && !LyricClean.enough(lyricTexts(), transMap())) { store.set(srcKey(), null); store.set(transKey(), {}); s = null; }
  showSrc();
  // 背景先看影片有沒有人工中文字幕：就算這次不自動用，也要讓「用影片的中文字幕」按鈕出現
  { const v0 = song.id; ccZhLoad(v0).then(() => { if (v0 === song.id) showSrc(); }, () => {}); }
  if (s && s.type === 'ai') {
    const map = transMap();
    const tried = aiTried[song.id] || new Set();
    // 歌詞改過、有新的行才重翻；純符號（♪）和 AI 翻過但漏掉的行不算，避免一直重翻白花錢
    if (!aiFailed[song.id] && lyricTexts().some(t => t.trim() && norm2(t) && !(t.trim() in map) && !tried.has(t.trim()))) translateAI(false);
    else paintTrans();
    return;
  }
  if (s && s.type !== 'google') { paintTrans(); return; }
  const z = lrcZh();
  if (!s && z && LyricClean.enough(lyricTexts(), z.map)) { setTranslation(z.map, z.src); return; }
  // 影片有人工上傳的中文字幕：直接當中文翻譯，不用 AI、Google
  const vid = song.id, sig = lyricSig();
  const cz = await ccZhLoad(vid);
  if (vid !== song.id || sig !== lyricSig() || !trans.on) return;
  // 等字幕的時候使用者可能自己選了來源（改用 Google、網路翻譯、貼上、AI）：不要蓋掉，也不要自動花錢跑 AI
  const s2 = transSrc();
  if ((s2 && s2.type) !== (s && s.type) || (s2 && s2.user && !(s && s.user))) { showSrc(); paintTrans(); return; }
  showSrc();
  // 這裡的 s 只會是沒有或 Google；使用者自己按「改用 Google 翻譯」的（user）就不換掉
  if (cz && !(s && s.user)) { setTranslation(cz.map, cz.src); return; }
  const ai = store.get(`zhai:${song.id}`, null);
  if (!s && ai && ai.map && !lyricTexts().some(t => t.trim() && norm2(t) && !(t.trim() in ai.map))) { setTranslation(ai.map, ai.src); return; }
  // 自己選了 Google 的歌，下次打開也不要自動改用（付費的）AI
  if (!(s && s.user) && aiReady() && !aiFailed[song.id]) { translateAI(false); return; }
  if (!s) useGoogle(); else translateAll();
}
// 取消套用網路／貼上的翻譯：清掉，改回自動選（歌詞附的中文 → AI → Google）
function clearTranslation() {
  if (!song.id) return;
  store.set(srcKey(), null); store.set(transKey(), {});
  { const job = aiJobs.get(song.id); if (job) job.other = false; }
  showSrc(); renderCands(); paintTrans();
  $('#trStatus').textContent = '已取消套用這篇翻譯' + (trans.on ? '，改回自動選的翻譯。' : '。');
  trans.gen++;
  recheckTrans();
}

export function initTransSources() {
  $('#trAi').onclick = (e) => { blurSoon(e); delete aiFailed[song.id]; translateAI(true); };
  $('#trAiCancel').onclick = (e) => { blurSoon(e); const j = song.id && aiJobs.get(song.id); if (j) j.ac.abort(); };
  App.on('videoChange', paintAiCancel);
  App.on('transChange', () => { showSrc(); renderCands(); });
  $('#trFind').onclick = (e) => { blurSoon(e); findWeb(); };
  $('#trClear').onclick = (e) => { blurSoon(e); clearTranslation(); };
  $('#trLrc').onclick = (e) => {
    blurSoon(e);
    const z = lrcZh();
    if (!z) return;
    setTranslation(z.map, { ...z.src, user: true });
    $('#trStatus').textContent = `已改回歌詞附的中文翻譯（對到 ${z.src.hit}/${z.src.total} 行）。`;
  };
  $('#trCc').onclick = (e) => {
    blurSoon(e);
    const c = ccZhNow();
    if (!c) return;
    setTranslation(c.map, c.src);
    $('#trStatus').textContent = `已改用影片的中文字幕（對到 ${c.src.hit}/${c.src.total} 行）。`;
  };
  $('#trGoogle').onclick = (e) => { blurSoon(e); setTranslation({}, { type: 'google', label: 'Google 翻譯（機器翻譯，僅供參考）', user: true }); };
  $('#trPasteApply').onclick = () => {
    const pasted = $('#trPaste').value.split(/\r?\n/);
    const a = TransAlign.alignPage(lyricTexts(), pasted);
    if (!a.hit) { $('#trStatus').textContent = '對不上歌詞：日文要跟歌詞一樣，或中文行數要差不多。'; return; }
    setTranslation(a.map, { type: 'paste', label: '自己貼上的翻譯', hit: a.hit, total: a.total });
    $('#trStatus').textContent = `已套用貼上的翻譯（對到 ${a.hit}/${a.total} 行）。`;
  };
  $('#trPaste').onkeydown = (e) => e.stopPropagation();
  // 換影片時清掉上一首的候選
  App.on('videoChange', () => { trCands = []; renderCands(); $('#trStatus').textContent = ''; showSrc(); });
  showSrc();
}
