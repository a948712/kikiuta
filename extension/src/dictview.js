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

  root.KikiutaDict = { render, summary, posZh };
})(typeof self !== 'undefined' ? self : this);
