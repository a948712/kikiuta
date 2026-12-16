// 聽寫：把一行歌詞切成方塊、打亂、對答案（純函式，方便測試）
(function (root) {
  const PARTICLES = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'か', 'ね', 'よ', 'な', 'さ', 'わ', 'から', 'まで', 'より', 'けど', 'だけ', 'ほど', 'など', 'でも', 'には', 'では', 'とは', 'へと', 'のに', 'ので']);
  const HIRA = /^[ぁ-ゟー]+$/;
  const KANJI_END = /[一-鿿々]$/;
  const PUNCT = /^[\s\p{P}\p{S}]+$/u;
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

  // 回傳 [{text, fixed}]；fixed = 標點符號，直接顯示、不用填
  // mode: 'word'（詞，預設）或 'char'（一個字一塊）
  function split(text, mode) {
    const out = [];
    const parts = String(text || '').split(/\s+/).filter(Boolean);
    for (const part of parts) {
      let toks;
      if (mode === 'char') toks = [...part];
      else if (seg) toks = [...seg.segment(part)].map(s => s.segment);
      else toks = [...part];
      if (mode !== 'char') toks = mergeOkurigana(toks);
      for (const t of toks) {
        if (PUNCT.test(t)) out.push({ text: t, fixed: true });
        else out.push({ text: t, fixed: false });
      }
    }
    return out;
  }

  // 「取|って」→「取って」、「探|し|てる」→「探してる」、「飛|ん|で|る」→「飛んでる」
  function mergeOkurigana(toks) {
    const out = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      const next = toks[i + 1] || '';
      const prev = out[out.length - 1];
      const isDeVerb = t === 'で' && prev && /[んいっ]$/.test(prev) && /^[るたいてみお]/.test(next);
      const isNaNeg = t === 'な' && prev && /[一-鿿ぁ-ゖ]$/.test(prev) && /^い/.test(next);
      const canJoin = prev && !PUNCT.test(prev) && HIRA.test(t) && (!PARTICLES.has(t) || isDeVerb || isNaNeg)
        && (KANJI_END.test(prev) || (HIRA.test(prev.slice(-1)) && /[一-鿿]/.test(prev)))
        && (prev + t).length <= 7;
      if (canJoin) out[out.length - 1] = prev + t; else out.push(t);
    }
    return out;
  }

  function shuffle(arr, rnd = Math.random) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    // 避免打亂後剛好跟原本一樣
    if (a.length > 1 && a.every((x, i) => x === arr[i])) a.push(a.shift());
    return a;
  }

  // blocks: split() 的結果；answer: 每個空格填的文字（null = 空）
  // 回傳每格對錯陣列，比文字而不是比方塊編號（重複的字放哪個都算對）
  function check(blocks, answer) {
    const slots = blocks.filter(b => !b.fixed);
    return slots.map((b, i) => answer[i] === b.text);
  }

  const api = { split, shuffle, check, mergeOkurigana };
  if (typeof module !== 'undefined') module.exports = api; else root.Dictation = api;
})(this);
