import * as Furigana from '../core/furigana.ts';
import * as FastTok from '../core/fasttok.ts';
import { readDict } from '../shared/dictfile.ts';

// 背景執行緒載入字典並斷詞，避免阻塞主畫面操作。
// 平常用 fasttok（結果跟 kuromoji 一樣，載入快很多）；瀏覽器太舊或字典讀不到時改用原本的 kuromoji
const worker = self as unknown as DedicatedWorkerGlobalScope & { window: unknown; kuromoji: any };
worker.window = worker;   // kuromoji 找的是 window
const ERR = (err, what) => worker.postMessage({ type: 'error', error: err && err.message ? err.message : what });
let tk = null;

const dictFile = (name) => readDict('/kuromoji/dict/' + name);

function loadKuromoji() {
  try { importScripts('/kuromoji/build/kuromoji.js'); } catch (err) { return ERR(err, 'kuromoji load error'); }
  worker.kuromoji.builder({ dicPath: '/kuromoji/dict/' }).build((err, tokenizer) => {
    if (err) return ERR(err, 'kuromoji build error');
    tk = tokenizer;
    worker.postMessage({ type: 'ready' });
  });
}

// 解壓縮最花時間的幾個檔案分給另外兩個執行緒同時做（這支程式自己再開自己，網址後面加檔名）
const HELP = new URLSearchParams(self.location.search).get('dict');
const shared = new Map();
function helper(names) {
  let w;
  try { w = new Worker('/kuromoji-worker.js?dict=' + names.join()); } catch { return; }   // 不能再開執行緒：自己做
  for (const n of names) {
    shared.set(n, new Promise((resolve) => {
      const self_ = () => resolve(dictFile(n));
      w.addEventListener('message', (e) => { if (e.data.name === n) { if (e.data.buf) resolve(e.data.buf); else self_(); } });
      w.addEventListener('error', self_);
    }));
  }
  Promise.all(names.map(n => shared.get(n))).finally(() => w.terminate()).catch(() => {});
}

// 電腦版用過一次之後，主程式會準備好整理過的字典（src/desktop/dictpack.ts），不用解壓縮
async function packed() {
  if (!/^(127\.0\.0\.1|localhost)$/.test(self.location.hostname)) return null;
  try {
    const r = await fetch('/kuromoji/pack');
    return r.ok ? FastTok.fromPack(await r.arrayBuffer()) : null;
  } catch (err) { console.warn('[字典快取]', err); return null; }
}
// 解壓縮很吃 CPU：boot.ts 提早開的話，等畫面出來（app.ts 說 go）再開始，不要拖慢開啟
let go = () => {};
const pageUp = new Promise<void>((r) => { go = r; if (self.location.search !== '?early') r(); else setTimeout(r, 2000); });
function fromFiles() {
  helper(['tid_pos.dat.gz']); helper(['base.dat.gz', 'check.dat.gz']);
  return FastTok.load(n => shared.get(n) || dictFile(n));
}

if (HELP) {
  for (const n of HELP.split(',')) dictFile(n).then(buf => worker.postMessage({ name: n, buf }, [buf]), () => worker.postMessage({ name: n }));
} else {
  try {
    packed().then(async t => t || (await pageUp, fromFiles())).then((t) => { tk = t; worker.postMessage({ type: 'ready' }); }, loadKuromoji);
  } catch (err) { ERR(err, 'kuromoji load error'); }
}

function slim(t) {
  return {
    surface_form: t.surface_form,
    reading: t.reading,
    pronunciation: t.pronunciation,
    basic_form: t.basic_form,
    pos: t.pos,
    pos_detail_1: t.pos_detail_1,
    conjugated_form: t.conjugated_form,
    word_position: t.word_position,
  };
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === 'go') go();
  if (msg.type !== 'tokenize' || !tk) return;
  const results = {};
  for (const text of msg.texts || []) {
    if (typeof text !== 'string' || !text) continue;
    try { results[text] = Furigana.tokenize(tk, text).map(slim); } catch { results[text] = []; }
  }
  worker.postMessage({ type: 'tokens', id: msg.id, results });
};
