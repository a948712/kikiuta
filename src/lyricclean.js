// 整理日文歌詞：把附在日文後面的其他語言（中文翻譯、羅馬拼音、英文、韓文）拿掉，
// 中文的部分另外存成 { 日文: 中文 } 當中文翻譯用。
(function (root) {
  const KANA = /[ぁ-ゖァ-ヺ]/;
  const KANA_G = /[ぁ-ゖァ-ヺ]/g;
  const HAN_G = /[㐀-鿿豈-﫿]/g;
  const LATIN_G = /[A-Za-zÀ-ž]/g;
  const HANGUL = /[가-힣ᄀ-ᇿ]/;
  const cnt = (s, re) => (String(s).match(re) || []).length;

  // 一段文字是什麼語言：ja（有假名）、zh（只有漢字沒有假名）、latin（羅馬拼音／英文）、ko、''（看不出來）
  function langOf(s) {
    s = String(s || '');
    if (KANA.test(s)) return 'ja';
    if (HANGUL.test(s)) return 'ko';
    const han = cnt(s, HAN_G), lat = cnt(s, LATIN_G);
    if (han && han >= lat) return 'zh';
    if (lat >= 2) return 'latin';
    return '';
  }
  const isForeign = (s) => ['zh', 'latin', 'ko'].includes(langOf(s));

  // 這份歌詞的日文程度（0～1）：有假名的行佔多少
  function jaRatio(text) {
    const ls = String(text || '').replace(/\[[^\]]*\]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!ls.length) return 0;
    return ls.filter(l => KANA.test(l)).length / ls.length;
  }

  const unwrap = (s) => String(s || '').trim().replace(/^[【\[［（(「『]\s*|\s*[】\]］）)」』]$/g, '').trim();

  // 一行日文後面有沒有附帶別的語言 → { head, tail, strong }（strong：用【】包起來，幾乎一定是翻譯）
  function splitTail(text) {
    const t = String(text || '').trim();
    let m = t.match(/^(.*?\S)\s*[【［\[]([^】］\]]+)[】］\]]\s*$/);
    if (m && KANA.test(m[1]) && isForeign(m[2])) return { head: m[1].trim(), tail: m[2].trim(), strong: true, kind: 'br' };
    m = t.match(/^(.*?\S)\s*[（(]([^）)]+)[）)]\s*$/);
    if (m && KANA.test(m[1]) && isForeign(m[2])) return { head: m[1].trim(), tail: m[2].trim(), kind: 'paren' };
    // 用 /、｜、兩個以上空白、全形空白、一個空白隔開：從左邊找第一個「後面完全沒有假名」的切點
    const re = /\s*[／/|｜]\s*|\s{2,}|　+|\s/g;
    let mm;
    while ((mm = re.exec(t))) {
      const head = t.slice(0, mm.index), tail = t.slice(mm.index + mm[0].length);
      if (!tail) break;
      if (KANA.test(head) && !KANA.test(tail) && isForeign(tail)) {
        const kind = /[／/|｜]/.test(mm[0]) ? 'slash' : mm[0] === ' ' ? 'space' : 'space2';
        return { head: head.trim(), tail: unwrap(tail), kind };
      }
    }
    return null;
  }

  // lines: [{time, text}] → { lines, zh: {日文: 中文}, removed: 拿掉幾行／幾段 }
  function clean(lines) {
    const out = { lines, zh: {}, removed: 0 };
    if (!lines || !lines.length) return out;
    const jaIdx = lines.map((l, i) => (KANA.test(l.text || '') ? i : -1)).filter(i => i >= 0);
    if (jaIdx.length < 2 || jaIdx.length < lines.filter(l => (l.text || '').trim()).length * 0.3) return out;   // 不是日文歌詞

    // ① 同一行後面附帶的翻譯
    // 只採用這首歌裡最常見的那種寫法（例如都是「日文 / 拼音」），避免把正常的「君と 永遠」也切掉
    const tails = lines.map(l => splitTail(l.text));
    const kinds = {};
    tails.forEach(t => { if (t) kinds[t.kind] = (kinds[t.kind] || 0) + 1; });
    const [mainKind, nTail] = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0] || ['', 0];
    const useTail = nTail >= Math.max(2, jaIdx.length * 0.3);

    // ② 日文的下一行是翻譯（時間相同或差不到 1 秒；沒時間軸的就看順序）
    const pairOf = lines.map(() => -1);
    for (let i = 1; i < lines.length; i++) {
      const a = lines[i - 1], b = lines[i];
      if (!KANA.test(a.text || '') || !isForeign(b.text)) continue;
      if (a.time !== null && b.time !== null && Math.abs(b.time - a.time) > 1) continue;
      pairOf[i] = i - 1;
    }
    const nPair = pairOf.filter(x => x >= 0).length;
    const usePair = nPair >= Math.max(2, jaIdx.length * 0.3);
    if (!useTail && !usePair && !tails.some(t => t && t.strong)) return out;

    const zh = {};
    const addZh = (ja, z) => {
      ja = ja.trim(); z = unwrap(z);
      if (!ja || !z || langOf(z) !== 'zh') return;
      zh[ja] = zh[ja] && zh[ja] !== z ? zh[ja] + ' ' + z : z;
    };
    const res = [];
    lines.forEach((l, i) => {
      if (usePair && pairOf[i] >= 0) {
        const prev = res.length && res[res.length - 1];
        if (prev) addZh(prev.text, l.text);
        out.removed++;
        return;
      }
      const t = tails[i];
      if (t && ((useTail && t.kind === mainKind) || t.strong)) {
        res.push({ time: l.time, text: t.head });
        addZh(t.head, t.tail);
        out.removed++;
        return;
      }
      res.push(l);
    });
    out.lines = res;
    out.zh = zh;
    return out;
  }

  const api = { langOf, jaRatio, splitTail, clean };
  if (typeof module !== 'undefined') module.exports = api; else root.LyricClean = api;
})(this);
