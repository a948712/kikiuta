// 振假名：用 kuromoji 斷詞取得讀音，再把讀音對到漢字上（送假名不重複標）。
(function (root) {
  const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/;
  const KANJI_RUN = /[㐀-䶿一-鿿豈-﫿々〆ヶ]+/g;

  const toHira = (s) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const toKata = (s) => String(s || '').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // 一個詞 → [{ text, ruby? }]，例：駆ける/かける → [{text:'駆',ruby:'か'},{text:'ける'}]
  function align(surface, reading) {
    if (!KANJI.test(surface) || !reading) return [{ text: surface }];
    const parts = [];
    let last = 0, m;
    KANJI_RUN.lastIndex = 0;
    while ((m = KANJI_RUN.exec(surface))) {
      if (m.index > last) parts.push({ text: surface.slice(last, m.index) });
      parts.push({ text: m[0], kanji: true });
      last = m.index + m[0].length;
    }
    if (last < surface.length) parts.push({ text: surface.slice(last) });
    const pattern = '^' + parts.map(p => p.kanji ? '(.+?)' : esc(toHira(p.text))).join('') + '$';
    const hit = toHira(reading).match(new RegExp(pattern));
    if (!hit) return [{ text: surface, ruby: toHira(reading) }];
    let g = 1;
    return parts.map(p => (p.kanji ? { text: p.text, ruby: hit[g++] } : { text: p.text }));
  }

  // 斷詞會切錯或讀錯的常見詞，直接指定讀音
  const FIXED = {
    '一人': 'ひとり', '二人': 'ふたり', '大人': 'おとな', '今朝': 'けさ', '昨日': 'きのう',
    '明後日': 'あさって', '一昨日': 'おととい', '今年': 'ことし', '眼鏡': 'めがね', '景色': 'けしき',
  };
  const FIXED_RE = new RegExp(Object.keys(FIXED).sort((a, b) => b.length - a.length).join('|'), 'g');

  // 整行 → 片段陣列；tokenizer 是 kuromoji 的 tokenizer
  function annotate(tokenizer, text) {
    text = text || '';
    const out = [];
    const push = (seg) => {
      const prev = out[out.length - 1];
      if (!seg.ruby && prev && !prev.ruby) prev.text += seg.text; else out.push(seg);
    };
    let last = 0, m;
    FIXED_RE.lastIndex = 0;
    while ((m = FIXED_RE.exec(text))) {
      if (m.index > last) tokens(tokenizer, text.slice(last, m.index), push);
      push({ text: m[0], ruby: FIXED[m[0]] });
      last = m.index + m[0].length;
    }
    if (last < text.length) tokens(tokenizer, text.slice(last), push);
    return out;
  }

  function tokens(tokenizer, text, push) {
    for (const t of tokenizer.tokenize(text)) {
      const reading = t.reading && t.reading !== '*' ? t.reading : null;
      for (const seg of align(t.surface_form, reading)) push(seg);
    }
  }

  const api = { align, annotate, toHira, toKata };
  if (typeof module !== 'undefined') module.exports = api; else root.Furigana = api;
})(this);
