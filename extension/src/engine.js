/* Kikiuta 擴充功能的歌詞引擎（背景程式與側邊欄共用）：
 * 整理歌詞、斷詞加振假名與 JLPT 等級、產生影片字幕資料（storage 'ov:<影片ID>'）。
 * 需要先載入 LRC、LyricClean、Furigana、JLPT（lib/）。tokenizer 由呼叫的人提供（kuromoji）。 */
/* global LRC, LyricClean, Furigana, JLPT */
(function (root) {
  'use strict';
  const OV_VER = 2;
  // 設定預設值（背景、側邊欄、影片頁共用）
  const DEF_CFG = {
    overlay: true, ovZh: false, ovFuri: true, subSize: 30, subY: 12, subBg: 55, pauseOnLookup: true, dictZh: true,
    listFuri: true, listZh: false, jlptList: false, jlptSub: false, jlptMode: 'all', autoFind: true,
    aiSong: true, zhAi: true, dictAi: true,
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---- JLPT 等級（同桌面版 extra.js） ----
  const JL_SKIP_POS = new Set(['助詞', '助動詞', '記号', '接頭詞', 'フィラー', 'その他', '感動詞']);
  const JL_SKIP_DETAIL = new Set(['非自立', '接尾', '数', '代名詞', '固有名詞']);
  const isKana = (s) => /^[ぁ-ゖァ-ヺー]+$/.test(s);
  function jlptOf(t) {
    const J = root.JLPT;
    if (!J || JL_SKIP_POS.has(t.pos) || JL_SKIP_DETAIL.has(t.pos_detail_1)) return 0;
    const base = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
    if (base.length < 2 && isKana(base)) return 0;
    let n = J.W[base] || J.W[t.surface_form] || 0;
    if (!n && isKana(base)) n = J.K[Furigana.toHira(base)] || 0;
    return n;
  }

  // 一行 → HTML：每個詞一個 <span class="w">（點了查字典），漢字加 <ruby>，有 JLPT 等級的加 jl1～jl5
  // （要不要上色、標哪些等級由畫面的 CSS 決定，換設定不用重新斷詞）
  function lineHtml(tokenizer, text) {
    if (!tokenizer || !text) return esc(text);
    let out = '';
    for (const t of Furigana.tokenize(tokenizer, text)) {
      const reading = t.reading && t.reading !== '*' ? t.reading : '';
      const inner = Furigana.align(t.surface_form, reading)
        .map(s => s.ruby ? `<ruby>${esc(s.text)}<rt>${esc(s.ruby)}</rt></ruby>` : esc(s.text)).join('');
      if (t.pos === '記号' || !t.surface_form.trim()) { out += inner; continue; }
      const basic = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
      const n = jlptOf(t);
      out += `<span class="w${n ? ' jl' + n : ''}" data-b="${esc(basic)}" data-s="${esc(t.surface_form)}" data-r="${esc(Furigana.toHira(reading))}" data-p="${esc(t.pos)}">${inner}</span>`;
    }
    return out;
  }

  // 找歌詞的結果（api.js 的格式）→ 要存的歌曲資料
  function songFromResult(r) {
    return {
      lrc: r.syncedLyrics || r.plainLyrics || '', track: r.trackName || '', artist: r.artistName || '',
      src: r.src === 'ytm' ? 'YouTube Music' + (r.ytmSource ? `（${r.ytmSource}）` : '') : 'LRCLIB', offset: 0, zh: null,
    };
  }
  // 中文翻譯一律用繁體（zhtw.js 由背景程式、側邊欄載入；影片頁用不到）
  const toTw = (m) => (root.ZhTw ? root.ZhTw.map(m) : m);
  // 第一次套用：解析 LRC，拿掉附帶的其他語言（附的中文存成翻譯）。之後 song.lines 就是正本
  function prepare(song) {
    if (!Array.isArray(song.lines)) {
      const c = LyricClean.clean(LRC.parse(song.lrc || ''));
      if (Object.keys(c.zh).length) song.zh = { ...(song.zh || {}), ...toTw(c.zh) };
      song.lines = c.lines.filter(l => (l.text || '').trim() || l.time !== null).map(l => ({ time: l.time, text: l.text || '' }));
      delete song.lrc; delete song.clean;
    }
    return song;
  }
  // 影片字幕資料：有時間的行（空白行＝間奏，字幕消失）
  function buildOv(song, tokenizer, cache) {
    const zh = song.zh || {};
    const all = song.lines.filter(l => l.time !== null).map((l) => {
      const p = l.text.trim();
      if (!p) return { t: l.time, p: '', z: '', h: '' };
      let h = cache && cache.get(l.text);
      if (h === undefined) { h = lineHtml(tokenizer, l.text); if (cache) cache.set(l.text, h); }
      return { t: l.time, p: l.text, z: zh[p] || '', h };
    }).sort((a, b) => a.t - b.t);
    return { v: OV_VER, title: song.track || '', artist: song.artist || '', src: song.src || '', offset: song.offset || 0, lines: all };
  }

  // 找歌詞結果的摘要（影片上的選單「換一份歌詞」只需要這些）
  function brief(r, i) {
    const lyr = String(r.plainLyrics || r.syncedLyrics || '').replace(/\[[^\]]*\]/g, '').split('\n').map(s => s.trim()).filter(Boolean);
    return { i, track: r.trackName || '', artist: r.artistName || '', album: r.albumName || '', duration: r.duration || 0,
      diff: r.diff === undefined ? null : r.diff, ytm: r.src === 'ytm', synced: !!r.syncedLyrics, ja: !!r.ja, prev: lyr.slice(0, 2).join(' / ') };
  }

  root.KikiutaEngine = { OV_VER, DEF_CFG, esc, lineHtml, jlptOf, songFromResult, prepare, buildOv, brief };
})(typeof self !== 'undefined' ? self : this);
