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

  // 難度：只挖掉一部分的方塊（ratio 0～1，1＝整行都要填）。挖空優先選實詞（不是單獨的助詞、一個假名），
  // 其他方塊直接顯示（given: true）。至少挖一格。
  function pickBlanks(blocks, ratio, rnd = Math.random) {
    const idx = blocks.map((b, i) => (b.fixed ? -1 : i)).filter(i => i >= 0);
    if (!(ratio < 1) || idx.length <= 1) return blocks.map(b => ({ ...b }));
    const n = Math.max(1, Math.min(idx.length, Math.round(idx.length * ratio)));
    const weak = (t) => PARTICLES.has(t) || /^[ぁ-ゖァ-ヺー]$/u.test(t);
    const strong = shuffle(idx.filter(i => !weak(blocks[i].text)), rnd);
    const rest = shuffle(idx.filter(i => weak(blocks[i].text)), rnd);
    const chosen = new Set([...strong, ...rest].slice(0, n));
    return blocks.map((b, i) => (b.fixed || chosen.has(i) ? { ...b } : { ...b, fixed: true, given: true }));
  }

  // 手打模式：比對時不分平假名／片假名、全形／半形、大小寫，忽略空白和標點
  const toHira = (s) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  function norm(s) {
    return toHira(String(s || '').normalize('NFKC').toLowerCase()).replace(/[\s\p{P}\p{S}]/gu, '');
  }
  // 打的字對不對：寫法一樣，或打的是讀音（漢字可以只打假名）
  function typedOk(typed, block) {
    const t = norm(typed);
    if (!t) return false;
    return t === norm(block.text) || (!!block.reading && t === norm(block.reading));
  }
  // 幫每個方塊找讀音。segs 是 Furigana.annotate 的結果（[{text, ruby?}]，接起來就是整行）。
  // 方塊的邊界剛好切在一個有振假名的詞中間時，那個方塊就沒有讀音（只能打原本的寫法）。
  function attachReadings(blocks, text, segs) {
    const src = String(text || '');
    // 每個字對應的讀音片段：有振假名的整段算在第一個字上，其他字標成 null（不能從中間切）
    const per = [];
    let ok = true;
    for (const sg of segs || []) {
      if (sg.ruby) { per.push(toHira(sg.ruby)); for (let k = 1; k < sg.text.length; k++) per.push(null); }
      else for (const ch of sg.text) per.push(toHira(ch));
    }
    if (per.length !== src.length) ok = false;
    let at = 0;
    return blocks.map((b) => {
      const pos = src.indexOf(b.text, at);
      if (pos < 0) return { ...b };
      at = pos + b.text.length;
      if (!ok) return { ...b };
      const piece = per.slice(pos, pos + b.text.length);
      if (piece[0] === null || per[pos + b.text.length] === null) return { ...b };   // 切在詞中間
      const reading = piece.filter(x => x !== null).join('');
      return reading && reading !== toHira(b.text) ? { ...b, reading } : { ...b };
    });
  }

  // 一行的分數：每格 10 分（手打 20 分），重試後答對減半，看答案 0 分；在這段還在播的時候答對（搶答）每格再加 5 分
  function linePoints(n, how, typed, early) {
    if (how === 'shown' || !n) return 0;
    const per = typed ? 20 : 10;
    return (how === 'ok' ? n * per : Math.round(n * per / 2)) + (how === 'ok' && early ? n * 5 : 0);
  }

  const api = { split, shuffle, check, mergeOkurigana, pickBlanks, norm, typedOk, attachReadings, linePoints };
  if (typeof module !== 'undefined') module.exports = api; else root.Dictation = api;
})(this);
