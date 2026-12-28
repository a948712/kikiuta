// 查字典的小視窗：字典結果、AI 校驗、加入單字本
import type { SongCard } from '../base/saved.ts';
import { posZh } from '../../shared/dictionary.ts';
import { App } from '../base/bus.ts';
import { $, el, hit, setIcon } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { aiCheckDict, markBest } from './ai.ts';
import { hira, lookupAll } from './lookup.ts';
import { pickSense, readingFor } from './sense.ts';
import { logDay } from '../stats/record.ts';
import { vocabKeyFor } from '../vocab/cards.ts';
import { ensureJlpt, jlptOfWord } from '../vocab/jlpt.ts';

export let popCtx = null;       // { word, line, vid, t, end, title }
export function openDict(w, ctx, x, y) {
  const pop = $('#dictPop');
  if (popCtx) popCtx.aiAbort.abort();   // 換查別的字：上一個字的 AI 校驗停掉
  const me = popCtx = { ...(ctx || {}), word: w, aiAbort: new AbortController() };
  $('#dpWord').textContent = w.basic;
  $('#dpRead').textContent = w.reading && w.basic === w.surface ? w.reading : '';
  const morph = [];
  if (w.surface !== w.basic) morph.push(`歌詞裡是「${w.surface}」`);
  if (w.pos) morph.push(`詞性：${w.pos}${w.detail ? '（' + w.detail + '）' : ''}`);
  if (w.form) morph.push(`活用：${w.form}`);
  $('#dpMorph').textContent = morph.join('　');
  $('#dpNote').value = '';
  setAddBtn();   // 也會把這張卡（真正的卡片鍵）的筆記填進筆記欄
  $('#dpBody').innerHTML = '<p class="muted">查詢中…</p>';
  pop.hidden = false;
  const W = pop.offsetWidth, H = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, x - W / 2)) + 'px';
  pop.style.top = (y + 14 + H > innerHeight ? Math.max(8, y - H - 14) : y + 14) + 'px';
  logDay('lookups');
  const show = (res) => { if (popCtx === me) { Object.assign(popCtx, res); renderDict(res); setAddBtn(); } };
  $('#dpAi').hidden = true;
  lookupAll(w, show).then((res) => { show(res); aiCheckDict(me, setAddBtn); });   // 先顯示字典，英文解釋的中文翻譯好了再補上，最後 AI 校驗
  App.emit('dictOpen', w);
}
export function closeDict() {
  if (popCtx) popCtx.aiAbort.abort();   // 視窗關了：AI 校驗不用再跑（不再計費）
  $('#dictPop').hidden = true; popCtx = null;
}
function renderDict(res) {
  const body = $('#dpBody'); body.innerHTML = '';
  const { jisho, zh, zhSenses, note, lookWord } = res;
  if (note) body.appendChild(el('p', 'dpnote', note));
  // 中文意思
  if (zh && (zh.dict.length || zh.text)) {
    const box = el('div', 'dpzh');
    box.appendChild(el('div', 'dpzht', '中文意思'));
    if (zh.dict.length) {
      for (const d of zh.dict.slice(0, 4)) {
        const row = el('div', 'dpzhrow');
        if (d.pos) row.appendChild(el('span', 'dppos', d.pos));
        row.appendChild(document.createTextNode(d.terms.join('、')));
        box.appendChild(row);
      }
    } else if (zh.text && zh.text !== lookWord) box.appendChild(el('div', 'dpzhrow', zh.text));
    body.appendChild(box);
  }
  if (!Array.isArray(jisho)) {
    if (!zh) body.appendChild(el('p', 'muted', '連不到字典，請檢查網路，或按下面的按鈕開網頁查。'));
    return;
  }
  if (!jisho.length) {
    if (!zh) body.appendChild(el('p', 'muted', '查不到這個詞，可以按下面的按鈕開網頁查。'));
    return;
  }
  jisho.slice(0, 3).forEach((ent, i) => {
    const div = el('div', 'dpent');
    const jp = (ent.japanese || [])[0] || {};
    const h = el('div', 'dph');
    h.appendChild(el('b', '', jp.word || jp.reading || ent.slug));
    if (jp.word && jp.reading) h.appendChild(el('span', 'dpr', jp.reading));
    const tags = [];
    if (ent.is_common) tags.push('常用');
    for (const l of ent.jlpt || []) tags.push(l.replace('jlpt-', '').toUpperCase());
    for (const t of tags) h.appendChild(el('span', 'dptag', t));
    div.appendChild(h);
    const ol = el('ol');
    (ent.senses || []).slice(0, 4).forEach((s, k) => {
      const li = el('li');
      const pos = (s.parts_of_speech || []).map(posZh).filter((v, n, a) => a.indexOf(v) === n);
      if (pos.length) li.appendChild(el('span', 'dppos', pos.join('、')));
      const en = (s.english_definitions || []).join('; ');
      const z = zhSenses && zhSenses[i + ':' + k];
      if (z) { li.appendChild(document.createTextNode(z)); li.appendChild(el('div', 'dpen', en)); }
      else li.appendChild(document.createTextNode(en));
      ol.appendChild(li);
    });
    div.appendChild(ol);
    body.appendChild(div);
  });
  if (res.pending) body.appendChild(el('p', 'dpsrc', '解釋的中文翻譯載入中…'));
  if (zh || zhSenses) body.appendChild(el('p', 'dpsrc', '中文由 Google 翻譯，僅供參考。'));
  markBest(popCtx);
}
function meaningOf(res) {
  if (!res) return '';
  if (res.ai && res.ai.meaning) return res.ai.meaning;
  if (res.zh && res.zh.dict && res.zh.dict.length) return res.zh.dict.slice(0, 2).map(d => d.terms.slice(0, 4).join('、')).join('；');
  const data = res.jisho;
  if (!Array.isArray(data) || !data.length) return res.zh && res.zh.text || '';
  const zs = res.zhSenses;
  return (data[0].senses || []).slice(0, 3).map((s, k) => (zs && zs['0:' + k]) || (s.english_definitions || []).join('; ')).join(' / ');
}
// 字典視窗對應到單字本的哪張卡：從單字本點開的就是那張；否則依原形＋讀音算（可能形存成原形、同形異音加【讀音】）
function popCardKey(voc) {
  if (popCtx.cardKey && voc[popCtx.cardKey]) return popCtx.cardKey;
  const base = popCtx.lookWord || popCtx.word.basic, key = vocabKeyFor(voc, base, readingFor(popCtx));
  // 寂しい（さびしい／さみしい）這種同一筆字典的不同唸法是同一個詞：已經有卡就用那張
  const old = voc[base], ent = !voc[key] && old && Array.isArray(popCtx.jisho) && popCtx.jisho[pickSense(popCtx).i];
  return ent && (ent.japanese || []).some(j => j.word === base && hira(j.reading) === hira(old.r)) ? base : key;
}
function setAddBtn() {
  if (!popCtx) return;
  const voc = store.peek('vocab', {});
  const key = popCardKey(voc);
  setIcon($('#dpAdd'), voc[key] ? 'check' : 'plus', voc[key] ? '已在單字本（更新筆記）' : '加入單字本');
  // 筆記欄顯示「這張卡」的筆記（查字典結果回來後卡片鍵可能會變）；使用者已經在打字就不要蓋掉
  if (!popCtx.noteTouched && popCtx.noteKey !== key) {
    popCtx.noteKey = key;
    $('#dpNote').value = (voc[key] && voc[key].note) || '';
  }
}

// JLPT 等級（等級資料可能還沒載好：等它，視窗還開著同一個字才加）
async function addLevel(w) {
  await ensureJlpt();
  if (!popCtx || popCtx.word !== w) return;
  const n = jlptOfWord(w.basic, w.surface), m = $('#dpMorph');
  if (n && !m.querySelector('.jlbadge')) { const b = el('span', 'jlbadge jl' + n, 'JLPT N' + n); m.prepend(b, ' '); }
}

export function initDictPopup() {
  App.on('dictOpen', addLevel);
  $('#dpClose').onclick = () => closeDict();
  $('#dpJisho').onclick = () => { if (popCtx) window.open('https://jisho.org/search/' + encodeURIComponent(popCtx.word.basic)); };
  $('#dpWeblio').onclick = () => { if (popCtx) window.open('https://cjjc.weblio.jp/content/' + encodeURIComponent(popCtx.lookWord || popCtx.word.basic)); };
  $('#dpNote').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('#dpAdd').click(); if (e.key === 'Escape') closeDict(); };
  $('#dpNote').oninput = () => { if (popCtx) popCtx.noteTouched = true; };
  $('#dpAdd').onclick = () => {
    if (!popCtx) return;
    const w = popCtx.word;
    const voc = store.peek('vocab', {});   // 只讀：要改的那張是另外複製的
    const base = popCtx.lookWord || w.basic;   // 可能形會存成原形（踊れる → 踊る）
    const key = popCardKey(voc);
    const old = voc[key];
    const card: SongCard = old ? { ...old } : {
      w: base, added: Date.now(), due: Date.now(), ivl: 0, ease: 2.5, reps: 0, lapses: 0,
    };
    if (key !== base) card.k = key;
    card.r = card.r || readingFor(popCtx);
    card.m = old && /[一-鿿]/.test(old.m || '') ? old.m : (meaningOf(popCtx) || card.m || '');
    card.pos = card.pos || w.pos || '';
    // 沒動過筆記欄就保留原本的筆記（不要因為筆記欄沒顯示到而清空）
    card.note = popCtx.noteTouched || !old ? $('#dpNote').value.trim() : (old.note || '');
    popCtx.noteKey = key; popCtx.noteTouched = false;
    card.upd = Date.now();
    if (!card.line && popCtx.line) Object.assign(card, { line: popCtx.line, vid: popCtx.vid, t: popCtx.t, end: popCtx.end, title: popCtx.title });
    store.put('vocab', key, card);
    if (!old) logDay('words');
    setAddBtn();
    App.emit('vocabChange');
    if (card.vid && card.vid === popCtx.vid) App.emit('practice', card.vid);
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#dictPop').hidden && !hit(e, '#furiEdit')) { closeDict(); e.stopPropagation(); }   // 正在改讀音：先關改讀音的小視窗
  }, true);
}
