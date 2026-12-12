/* 字典結果的畫面（側邊欄與影片上的小視窗共用）。資料格式同桌面版 study.js 的 renderDict。 */
(function (root) {
  'use strict';
  const POS_ZH = [
    ['Noun', '名詞'], ['Godan verb', '五段動詞'], ['Ichidan verb', '一段動詞'], ['Suru verb', 'する動詞'],
    ['Kuru verb', 'くる動詞'], ['Transitive verb', '他動詞'], ['Intransitive verb', '自動詞'],
    ['I-adjective', 'い形容詞'], ['Na-adjective', 'な形容詞'], ['No-adjective', '可接「の」'],
    ['Pre-noun adjectival', '連體詞'], ['Adverb', '副詞'], ['Particle', '助詞'], ['Auxiliary verb', '助動詞'],
    ['Auxiliary adjective', '補助形容詞'], ['Expressions', '慣用語'], ['Pronoun', '代名詞'], ['Conjunction', '連接詞'],
    ['Interjection', '感嘆詞'], ['Suffix', '接尾詞'], ['Prefix', '接頭詞'], ['Counter', '量詞'], ['Numeric', '數詞'],
    ['Place', '地名'], ['Wikipedia definition', '維基百科'], ['Auxiliary', '補助'],
  ];
  const posZh = (p) => { const m = POS_ZH.find(([en]) => p.startsWith(en)); return m ? m[1] : p; };

  function el(doc, tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // 一句話的中文摘要（加入單字本時存起來）
  function summary(res) {
    if (!res) return '';
    if (res.ai && res.ai.meaning) return res.ai.meaning;
    const { zh, zhSenses, jisho } = res;
    if (zh && zh.dict && zh.dict.length) return zh.dict.slice(0, 2).map(d => d.terms.slice(0, 3).join('、')).join('；');
    if (zhSenses && zhSenses['0:0']) return zhSenses['0:0'];
    if (zh && zh.text && zh.text !== res.lookWord) return zh.text;
    if (Array.isArray(jisho) && jisho[0]) return ((jisho[0].senses || [])[0] || {}).english_definitions?.slice(0, 3).join('; ') || '';
    return '';
  }

  function render(body, res) {
    const doc = body.ownerDocument;
    body.textContent = '';
    if (!res) { body.appendChild(el(doc, 'p', 'kk-muted', '查詢中…')); return; }
    if (res.error) { body.appendChild(el(doc, 'p', 'kk-muted', '連不到字典：' + res.error)); return; }
    const { jisho, zh, zhSenses, note, lookWord } = res;
    if (note) body.appendChild(el(doc, 'p', 'kk-note', note));
    if (zh && ((zh.dict && zh.dict.length) || zh.text)) {
      const box = el(doc, 'div', 'kk-zh');
      box.appendChild(el(doc, 'div', 'kk-zht', '中文意思'));
      if (zh.dict && zh.dict.length) {
        for (const d of zh.dict.slice(0, 4)) {
          const row = el(doc, 'div', 'kk-zhrow');
          if (d.pos) row.appendChild(el(doc, 'span', 'kk-pos', d.pos));
          row.appendChild(doc.createTextNode(d.terms.join('、')));
          box.appendChild(row);
        }
      } else if (zh.text && zh.text !== lookWord) box.appendChild(el(doc, 'div', 'kk-zhrow', zh.text));
      body.appendChild(box);
    }
    if (!Array.isArray(jisho)) { if (!zh) body.appendChild(el(doc, 'p', 'kk-muted', '連不到字典（檢查網路）。')); return; }
    if (!jisho.length) { if (!zh) body.appendChild(el(doc, 'p', 'kk-muted', '字典查不到這個詞。')); return; }
    jisho.slice(0, 3).forEach((ent, i) => {
      const div = el(doc, 'div', 'kk-ent');
      const jp = (ent.japanese || [])[0] || {};
      const h = el(doc, 'div', 'kk-h');
      h.appendChild(el(doc, 'b', '', jp.word || jp.reading || ent.slug));
      if (jp.word && jp.reading) h.appendChild(el(doc, 'span', 'kk-r', jp.reading));
      const tags = [];
      if (ent.is_common) tags.push('常用');
      for (const l of ent.jlpt || []) tags.push(String(l).replace('jlpt-', '').toUpperCase());
      for (const t of tags) h.appendChild(el(doc, 'span', 'kk-tag', t));
      div.appendChild(h);
      const ol = el(doc, 'ol');
      (ent.senses || []).slice(0, 4).forEach((s, k) => {
        const li = el(doc, 'li');
        const pos = (s.parts_of_speech || []).map(posZh).filter((v, n, a) => a.indexOf(v) === n);
        if (pos.length) li.appendChild(el(doc, 'span', 'kk-pos', pos.join('、')));
        const zhs = zhSenses && zhSenses[i + ':' + k];
        if (zhs) li.appendChild(el(doc, 'span', 'kk-zhs', zhs));
        li.appendChild(el(doc, 'span', zhs ? 'kk-en' : '', (s.english_definitions || []).join('; ')));
        ol.appendChild(li);
      });
      div.appendChild(ol);
      body.appendChild(div);
    });
  }

  // ---- AI 依照歌詞校驗字典（同桌面版 study.js 的 renderAi） ----
  // 送給 /ai/dict 的內容
  function aiDictBody(w, res, line, prev, next) {
    const jisho = res && Array.isArray(res.jisho) ? res.jisho.slice(0, 3).map(e => {
      const jp = (e.japanese || [])[0] || {};
      return { word: jp.word || jp.reading || e.slug, reading: jp.reading || '', senses: (e.senses || []).slice(0, 4).map(x => (x.english_definitions || []).join('; ')) };
    }) : [];
    const zh = res && res.zh ? (res.zh.dict && res.zh.dict.length ? res.zh.dict.slice(0, 3).map(d => d.terms.slice(0, 4).join('、')).join('；') : res.zh.text || '') : '';
    return { word: { surface: w.surface, basic: w.basic, reading: w.reading, pos: w.pos }, line: line || '', prev: prev || '', next: next || '', lookWord: res && res.lookWord, jisho, zh };
  }
  function renderAi(box, st, w) {
    const doc = box.ownerDocument;
    box.textContent = '';
    if (!st) { box.hidden = true; return; }
    box.hidden = false;
    const t = el(doc, 'div', 'kk-ait', '🤖 AI 依照這句歌詞校驗');
    if (st.model) t.appendChild(el(doc, 'span', 'kk-muted', ' ' + st.model + (st.cached ? '（之前查過）' : '')));
    box.appendChild(t);
    if (st.wait) { box.appendChild(el(doc, 'div', 'kk-muted', 'AI 正在看這句歌詞確認意思…')); return; }
    if (st.error) { box.appendChild(el(doc, 'div', 'kk-warn', '沒有成功：' + st.error)); return; }
    const ai = st.ai;
    const m = el(doc, 'div', 'kk-aim', ai.meaning);
    const rd = ai.surfaceReading || ai.reading;
    if (rd) m.appendChild(el(doc, 'span', 'kk-r', '　' + rd));
    box.appendChild(m);
    const facts = [];
    if (ai.base && w && ai.base !== w.basic) facts.push(`原形：${ai.base}${ai.reading ? '（' + ai.reading + '）' : ''}`);
    if (ai.pos) facts.push(ai.pos);
    if (facts.length) box.appendChild(el(doc, 'div', 'kk-ail', facts.join('　')));
    if (ai.explain) box.appendChild(el(doc, 'div', 'kk-aix', ai.explain));
    if (ai.lineZh) box.appendChild(el(doc, 'div', 'kk-ail', '整句：' + ai.lineZh));
    const ok = !ai.check || /^ok\b|^正確|^全部正確/i.test(ai.check.trim());
    if (!ok) box.appendChild(el(doc, 'div', 'kk-warn', '⚠ ' + ai.check));
  }

  // ---- AI 文法解說（同桌面版 extra.js） ----
  function renderGrammar(body, st) {
    const doc = body.ownerDocument;
    body.textContent = '';
    if (!st || st.wait) { body.appendChild(el(doc, 'p', 'kk-muted', 'AI 正在講解這句的文法…')); return; }
    if (st.error) { body.appendChild(el(doc, 'p', 'kk-warn', '沒有成功：' + st.error)); return; }
    const g = st.g;
    if (g.zh) body.appendChild(el(doc, 'div', 'kk-gzh', g.zh));
    if (g.parts && g.parts.length) {
      const tb = el(doc, 'div', 'kk-parts');
      for (const x of g.parts) {
        const row = el(doc, 'div', 'kk-part');
        const jp = el(doc, 'b', '', x.jp);
        if (x.kana && x.kana !== x.jp) jp.appendChild(el(doc, 'span', 'kk-r', '（' + x.kana + '）'));
        row.appendChild(jp);
        row.appendChild(el(doc, 'span', '', x.role));
        tb.appendChild(row);
      }
      body.appendChild(tb);
    }
    for (const p of g.points || []) {
      const d = el(doc, 'div', 'kk-pt');
      const h = el(doc, 'div', 'kk-pth', p.pattern);
      if (p.jlpt) h.appendChild(el(doc, 'span', 'kk-tag', p.jlpt));
      d.appendChild(h);
      if (p.explain) d.appendChild(el(doc, 'div', '', p.explain));
      if (p.example) d.appendChild(el(doc, 'div', 'kk-ex', '例：' + p.example));
      body.appendChild(d);
    }
    if (g.note) body.appendChild(el(doc, 'div', 'kk-note', g.note));
    if (st.model) body.appendChild(el(doc, 'div', 'kk-muted', '🤖 ' + st.model + (st.cached ? '（之前問過）' : '')));
  }

  // storage 裡的小快取（AI 查過的字典、文法），最多 max 筆
  async function cacheGet(B, name, key) { const r = await B.storage.local.get(name); return (r[name] || {})[key]; }
  async function cacheSet(B, name, key, val, max = 400) {
    const all = (await B.storage.local.get(name))[name] || {};
    all[key] = val;
    const keys = Object.keys(all);
    if (keys.length > max) keys.slice(0, keys.length - max).forEach(k => delete all[k]);
    await B.storage.local.set({ [name]: all });
  }

  root.KikiutaDict = { render, summary, posZh, aiDictBody, renderAi, renderGrammar, cacheGet, cacheSet };
})(typeof self !== 'undefined' ? self : this);
