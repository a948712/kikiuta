// 手動改讀音
import * as Furigana from '../../core/furigana.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { store } from '../base/store.ts';
import { song } from '../song.ts';
import { repaintLyrics } from './view.ts';

const FIX_ALL = 'furiFix:*';
const fixKey = () => 'furiFix:' + (song.id || '');
// 畫每一行都會用到：兩份資料都沒變就用上次合併好的（不要每行重新解析）
let fixMemo = null;
export function furiFixes() {
  const a = store.raw(FIX_ALL), b = song.id ? store.raw(fixKey()) : null;
  if (!fixMemo || fixMemo.a !== a || fixMemo.b !== b) {
    fixMemo = { a, b, v: { ...store.peek(FIX_ALL, {}), ...(song.id ? store.peek(fixKey(), {}) : {}) } };
  }
  return fixMemo.v;
}
function setFix(key, base, reading) {
  const m = store.get(key, {});
  if (reading) m[base] = reading; else delete m[base];
  store.set(key, m);
}
let editing = null;
export function openFuriEdit(ruby, at = ruby) {   // at：小視窗要放在哪個元件旁邊
  const box = $('#furiEdit');
  const base = ruby.dataset.base, orig = ruby.dataset.orig;
  editing = { base, orig };
  const own = song.id ? store.get(fixKey(), {})[base] : null;
  const all = store.get(FIX_ALL, {})[base];
  $('#feBase').textContent = base;
  $('#feOrig').textContent = `字典讀音：${orig}`;
  $('#feInput').value = own || all || orig;
  $('#feAll').checked = !own && !!all;
  box.hidden = false;
  const r = at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (r.bottom + 8 + h > innerHeight ? r.top - h - 8 : r.bottom + 8) + 'px';
  $('#feInput').focus(); $('#feInput').select();
}
function closeFuriEdit() { $('#furiEdit').hidden = true; editing = null; }
function saveFuriEdit(reading) {
  if (!editing) return;
  const { base, orig } = editing;
  reading = Furigana.toHira((reading || '').trim());
  if (reading === orig) reading = '';
  if ($('#feAll').checked) {
    setFix(FIX_ALL, base, reading);
    if (song.id) setFix(fixKey(), base, '');
  } else if (song.id) {
    // 「所有歌曲」已經改過這個字，但這首要唸字典原本的讀音：要存下來，不然會一直套用全部歌曲的那個
    setFix(fixKey(), base, reading || (store.peek(FIX_ALL, {})[base] ? orig : ''));
  } else {
    setFix(FIX_ALL, base, reading);
  }
  closeFuriEdit();
  repaintLyrics();
}

export function initReadings() {
  document.addEventListener('click', (e) => {
    const ruby = e.target.closest && e.target.closest('ruby[data-base]');
    // 版面「劇院」：點字是查字典（study.js），改讀音在字典裡（layout.js）
    if (ruby && !App.wordClick && (ruby.closest('#lyrics') || (ruby.closest('#nowLine') && !document.body.classList.contains('sub-overlay')))) {
      e.stopPropagation(); e.preventDefault();
      return openFuriEdit(ruby);
    }
    if (editing && !e.target.closest('#furiEdit')) closeFuriEdit();
  }, true);
  $('#feSave').onclick = () => saveFuriEdit($('#feInput').value);
  $('#feReset').onclick = () => {
    if (!editing) return;
    setFix(FIX_ALL, editing.base, ''); if (song.id) setFix(fixKey(), editing.base, '');
    closeFuriEdit(); repaintLyrics();
  };
  $('#feCancel').onclick = () => closeFuriEdit();
  $('#feInput').onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); saveFuriEdit(e.target.value); }
    if (e.key === 'Escape') { e.preventDefault(); closeFuriEdit(); }
  };
}
