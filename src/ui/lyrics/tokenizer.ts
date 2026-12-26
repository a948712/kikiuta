// 振假名（Web Worker 背景斷詞 + 同步快取）
import * as Furigana from '../../core/furigana.ts';
import { App } from '../base/bus.ts';
import { $ } from '../base/dom.ts';
import { song } from '../song.ts';
import { repaintLyrics } from './view.ts';

export let tokenizer = null;       // { tokenize(text) -> Token[] }
export let tkReady = false;
export const furiCache = new Map();
export const tokenCache = new Map();
export let kmWorker = null, kmSeq = 0;
const kmWait = new Map();
let pendingTokenTexts = new Set(), batchTimer = 0;
// 快取滿了只丟最舊的一批（不要整個清空：畫面上的歌詞會失去斷詞、振假名閃一下）
export function trimCache(map, max) {
  if (map.size <= max) return;
  let n = map.size - Math.floor(max * 0.8);
  for (const k of map.keys()) { if (n-- <= 0) break; map.delete(k); }
}
function trimTokenCache() { trimCache(tokenCache, 3000); }
// 一次斷很多行，結果直接給（Map 文字 → 詞），不放進 tokenCache：整個歌曲清單一起算時才不會把正在看的歌擠掉
export function tokenizeMany(texts) {
  const out = new Map(), todo = [];
  for (const t of new Set(texts)) if (tokenCache.has(t)) out.set(t, tokenCache.get(t)); else if (t) todo.push(t);
  if (!todo.length) return Promise.resolve(out);
  if (!tkReady) return Promise.resolve(null);
  if (!kmWorker) { for (const t of todo) out.set(t, tokenizer.tokenize(t)); return Promise.resolve(out); }
  return new Promise((resolve) => {
    const id = ++kmSeq;
    kmWait.set(id, (r) => { if (!r) return resolve(null); for (const t of todo) out.set(t, r[t] || []); resolve(out); });
    kmWait.get(id).direct = true;
    kmWorker.postMessage({ type: 'tokenize', id, texts: todo });
  });
}
export function preTokenize(texts) {
  if (!tkReady || !kmWorker) return;
  const todo = texts.filter(t => t && !tokenCache.has(t));
  if (!todo.length) return;
  const id = ++kmSeq;
  kmWorker.postMessage({ type: 'tokenize', id, texts: todo });
  kmWait.set(id, () => { repaintLyrics(); });
}
export function tokenizeAsync(text) {
  if (!text) return Promise.resolve([]);
  if (tokenCache.has(text)) return Promise.resolve(tokenCache.get(text));
  if (!tkReady) return Promise.resolve(null);
  if (kmWorker) {
    return new Promise((resolve) => {
      const id = ++kmSeq;
      kmWait.set(id, () => resolve(tokenCache.get(text) || (tokenizer && !kmWorker && tkReady ? tokenizer.tokenize(text) : [])));
      kmWorker.postMessage({ type: 'tokenize', id, texts: [text] });
    });
  }
  return Promise.resolve(tokenizer ? tokenizer.tokenize(text) : null);
}
export function queueTokenize(text) {
  if (!tkReady || !kmWorker || !text || tokenCache.has(text)) return;
  pendingTokenTexts.add(text);
  if (batchTimer) return;
  batchTimer = setTimeout(() => {
    batchTimer = 0;
    const texts = [...pendingTokenTexts];
    pendingTokenTexts.clear();
    if (texts.length) preTokenize(texts);
  }, 16);
}
function loadTokenizerMainThread() {
  const state = $('#furiState');
  const sc = document.createElement('script');
  sc.src = '/kuromoji/build/kuromoji.js';
  sc.onerror = () => { state.textContent = '（找不到斷詞字典，請重新開啟程式）'; };
  sc.onload = () => {
    kuromoji.builder({ dicPath: '/kuromoji/dict/' }).build((err, tk) => {
      if (err) { state.textContent = '（字典載入失敗）'; return; }
      tokenizer = {
        tokenize(text) {
          if (tokenCache.has(text)) return tokenCache.get(text);
          const res = Furigana.tokenize(tk, text);
          trimTokenCache();
          tokenCache.set(text, res);
          return res;
        },
      };
      tkReady = true; state.textContent = '';
      repaintLyrics();
      App.emit('tokenizerReady');
    });
  };
  document.head.appendChild(sc);
}
// Worker 壞掉改用主執行緒時：等待中的斷詞請求全部結束掉（不然查字典會一直等）
function workerFailed() {
  if (kmWorker) { try { kmWorker.terminate(); } catch {} kmWorker = null; }
  clearTimeout(kmLoadTimer);
  const waits = [...kmWait.values()]; kmWait.clear();
  tkReady = false;
  loadTokenizerMainThread();
  for (const cb of waits) { try { cb(); } catch {} }
}
let kmLoadTimer = 0;
function loadTokenizer() {
  const state = $('#furiState');
  state.textContent = '（字典載入中…）';
  if (typeof Worker === 'undefined') return loadTokenizerMainThread();
  try {
    kmWorker = window.__kmWorker || new Worker('kuromoji-worker.js');   // 電腦版：boot.js 已經先開始載入了
  } catch {
    kmWorker = null;
    return loadTokenizerMainThread();
  }
  kmLoadTimer = setTimeout(() => { if (!tkReady && kmWorker) workerFailed(); }, 30000);   // 30 秒還沒載好就改用主執行緒
  kmWorker.onmessage = (e) => {
    const msg = e.data || {};
    if (msg.type === 'ready') {
      clearTimeout(kmLoadTimer);
      tkReady = true;
      state.textContent = '';
      tokenizer = {
        tokenize(text) {
          if (!text) return [];
          if (tokenCache.has(text)) return tokenCache.get(text);
          queueTokenize(text);
          return [];
        },
      };
      const uniq = [...new Set(song.lines.map(l => l.text).filter(Boolean))];
      if (uniq.length) preTokenize(uniq);
      else repaintLyrics();
      App.emit('tokenizerReady');
    } else if (msg.type === 'tokens') {
      const cb = kmWait.get(msg.id);
      kmWait.delete(msg.id);
      if (cb && cb.direct) return cb(msg.results || {});
      trimTokenCache();
      for (const [text, toks] of Object.entries(msg.results || {})) tokenCache.set(text, toks);
      if (cb) cb();
    } else if (msg.type === 'error') {
      workerFailed();
    }
  };
  kmWorker.onerror = () => workerFailed();
  if (window.__kmWorker) addEventListener('load', () => kmWorker && kmWorker.postMessage({ type: 'go' }));
  if (kmWorker.early) setTimeout(() => kmWorker && kmWorker.onmessage(kmWorker.early));
}

export function initTokenizer() {
  loadTokenizer();
}
