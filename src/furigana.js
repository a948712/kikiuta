// 振假名：用 kuromoji 斷詞取得讀音，再把讀音對到漢字上（送假名不重複標）。
(function (root) {
  const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヶ\u{20000}-\u{2FA1F}]/u;
  const KANJI_RUN = /[㐀-䶿一-鿿豈-﫿々〆ヶ\u{20000}-\u{2FA1F}]+/gu;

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

  // 斷詞常把熟字訓讀成音讀的詞，在斷詞後依完整 token 修正，避免誤切複合詞（例如「大人数」「一人前」）
  const FIXED = {
    '一人': 'ひとり', '二人': 'ふたり', '大人': 'おとな', '今朝': 'けさ', '昨日': 'きのう',
    '明後日': 'あさって', '一昨日': 'おととい', '今年': 'ことし', '眼鏡': 'めがね', '景色': 'けしき',
  };

  // 整行 → 片段陣列；tokenizer 可以是 kuromoji tokenizer 或已分好詞的 token 陣列
  function annotate(tokenizer, text) {
    text = text || '';
    if (!text) return [];
    const rawTokens = Array.isArray(tokenizer) ? tokenizer : tokenizer.tokenize(text);
    const out = [];
    const push = (seg) => {
      const prev = out[out.length - 1];
      if (!seg.ruby && prev && !prev.ruby) prev.text += seg.text; else out.push(seg);
    };

    for (let i = 0; i < rawTokens.length; i++) {
      // 嘗試合併相鄰 2~3 個剛好構成 FIXED 熟字訓的 token（例如「一」+「昨日」）
      // 前面是數字就不合併：「二十一人」唸「にじゅういちにん」，不是「ひとり」
      let matched = null, skip = 0;
      const afterNum = i > 0 && rawTokens[i - 1].pos_detail_1 === '数';
      for (let len = 3; len >= 2 && !afterNum; len--) {
        if (i + len > rawTokens.length) continue;
        const combined = rawTokens.slice(i, i + len).map(t => t.surface_form).join('');
        if (FIXED[combined]) { matched = { surface: combined, reading: FIXED[combined] }; skip = len - 1; break; }
      }
      if (matched) {
        for (const seg of align(matched.surface, matched.reading)) push(seg);
        i += skip;
        continue;
      }
      const t = rawTokens[i];
      const fixed = FIXED[t.surface_form];
      const reading = fixed || (t.reading && t.reading !== '*' ? t.reading : null);
      for (const seg of align(t.surface_form, reading)) push(seg);
    }
    return out;
  }

  // kuromoji 遇到連續的表情符號（🎵🎵夢を…）會吃掉後面的字，位置也少算一格（它把一個表情符號當 1 個字，
  // JS 字串算 2 個）：先把這些字切出來自己當一個詞，其他部分再交給它斷，最後重算位置。
  // 斷詞出錯（例如奇怪的控制字元）時那一段原樣當一個詞，歌詞才不會整行變空白。
  function tokenize(tk, text) {
    const out = [];
    let at = 1;
    const add = (t) => { out.push({ ...t, word_position: at }); at += t.surface_form.length; };
    const plain = (s, pos) => add({ surface_form: s, basic_form: '*', pos, pos_detail_1: '一般', conjugated_form: '*' });
    for (const part of String(text || '').split(/([\ud800-\udfff]+)/)) {
      if (!part) continue;
      if (/^[\ud800-\udfff]/.test(part)) { plain(part, KANJI.test(part) ? '名詞' : '記号'); continue; }
      let toks = null;
      try { toks = tk.tokenize(part); } catch { /* 下面原樣當一個詞 */ }
      if (toks && toks.length) toks.forEach(add); else plain(part, '記号');
    }
    return out;
  }

  const api = { align, annotate, tokenize, toHira, toKata };
  if (typeof module !== 'undefined') module.exports = api; else root.Furigana = api;
})(this);
