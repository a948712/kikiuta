// 背景執行緒載入並執行 kuromoji 斷詞，避免阻塞主畫面操作
self.window = self;
try {
  importScripts('/kuromoji/build/kuromoji.js', '/furigana.js');
} catch (err) {
  self.postMessage({ type: 'error', error: err && err.message ? err.message : 'kuromoji load error' });
}

let tk = null;
if (self.kuromoji) {
  self.kuromoji.builder({ dicPath: '/kuromoji/dict/' }).build((err, tokenizer) => {
    if (err) {
      self.postMessage({ type: 'error', error: err && err.message ? err.message : 'kuromoji build error' });
      return;
    }
    tk = tokenizer;
    self.postMessage({ type: 'ready' });
  });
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
  if (msg.type !== 'tokenize' || !tk) return;
  const results = {};
  for (const text of msg.texts || []) {
    if (typeof text !== 'string' || !text) continue;
    try { results[text] = Furigana.tokenize(tk, text).map(slim); } catch { results[text] = []; }
  }
  self.postMessage({ type: 'tokens', id: msg.id, results });
};
