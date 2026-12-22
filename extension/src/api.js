/* Kikiuta 擴充功能：所有對外連線都在背景程式（background.js）裡做。
 * 擴充功能有 host_permissions，可以直接連 LRCLIB、Jisho、Google 翻譯、YouTube Music，不用雲端小幫手。
 * 需要 LRCLIB（../src/lrclib.js）與 YTParse（../lib/ytparse.js 包成全域）先載入。 */
/* global LRCLIB, YTParse */
(function (root) {
  'use strict';
  const UA_NOTE = 'Kikiuta browser extension (https://github.com/a948712/kikiuta)';

  async function getJSON(url, init) {
    const r = await fetch(url, init);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // ---- LRCLIB：lrclib.js 會呼叫 fetchFn('/lrclib/search?...')，這裡換成真正的網址 ----
  const lrclibFetch = (u) => fetch('https://lrclib.net/api/' + u.replace(/^\/lrclib\//, ''), { headers: { 'Lrclib-Client': UA_NOTE } });

  // ---- YouTube Music 內部介面：Origin／Referer 由 background.js 的 declarativeNetRequest 規則補上 ----
  async function ytmCall(ep, payload) {
    if (!/^(next|browse|search)$/.test(ep)) throw new Error('bad endpoint');
    return getJSON(`https://music.youtube.com/youtubei/v1/${ep}?alt=json&prettyPrint=false`, {
      method: 'POST', credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }
  const timeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);

  // 換成跟 LRCLIB 結果一樣的格式（跟桌面版 app.js 的 ytmEntry 一樣）
  function ytmEntry(m) {
    const ly = m.lyrics || {};
    return {
      id: 'ytm:' + m.id, src: 'ytm', ytmType: m.type || '', ytmSource: ly.source || '',
      trackName: m.title || '', artistName: m.artist || '', albumName: m.album || '', duration: m.length || 0,
      syncedLyrics: ly.synced || null, plainLyrics: ly.plain || '', instrumental: false,
    };
  }
  const ytmClean = (m) => !!(m && m.ok !== false && m.title && m.artist && /^(ATV|OMV|OFFICIAL_SOURCE_MUSIC)$/.test(m.type || '') && !LRCLIB.isLong(m.title));

  // 自動找歌詞：流程同桌面版 autoFind／runFind（沒有 AI 認歌名）
  // 回傳 { want, results:[…排序好], pick: 自動套用的索引或 -1, note, error }
  // opts.songFn(id, title, author)：AI 從影片標題認歌名歌手（有填 AI 金鑰才有）；opts.roma(text)：轉成羅馬拼音
  async function findLyrics({ id, title, author, duration, track, artist }, opts = {}) {
    let want;
    let note = '';
    if (track) want = { track, artist: artist || '', duration: Math.round(duration) || 0 };
    else {
      want = LRCLIB.parseTitle(title, author);
      want.duration = Math.round(duration) || 0;
      want.title = title; want.author = author || '';
    }
    // 1. 這部影片自己在 YouTube Music 的資料（歌名歌手、歌詞）
    const own = id ? await timeout(YTParse.musicInfo(id, ytmCall).catch(() => null), 15000) : null;
    if (!track && ytmClean(own)) {
      want = { track: own.title, artist: own.artist, duration: want.duration };
      note = 'YouTube Music 認得這首歌。';
    }
    // 2. YouTube Music 不認得、標題要用猜的：有 AI 就請 AI 認歌名歌手
    let song = null;
    const orig = { ...want };
    if (!track && !ytmClean(own) && opts.songFn) {
      song = await timeout(opts.songFn(id, title, author).catch(() => null), 30000);
      if (song && song.track) { want.track = song.track; want.artist = song.artist || ''; } else song = null;
    }
    // 3. LRCLIB
    let list = [], lrcErr = null;
    try {
      list = song ? await LRCLIB.findAi(song, want, lrclibFetch) : await LRCLIB.find({ ...want, roma: opts.roma }, lrclibFetch);
      if (song) {
        const a = list.ai;
        note = `🤖 AI 認出「${song.track}${song.artist ? ' / ' + song.artist : ''}」` + (a ? `，歌名＋歌手找到 ${a.withArtist} 筆、只用歌名找到 ${a.titleOnly} 筆。` : '。');
        if (!list.length) { note = `🤖 AI 認出「${song.track}」，但用它找不到歌詞，改用影片標題搜尋。`; list = await LRCLIB.find({ ...orig, roma: opts.roma }, lrclibFetch); }
      }
    } catch (err) { lrcErr = err; }
    const w0 = list.want || want;
    // 4. YouTube Music 的歌詞放前面；這部影片沒有時間軸歌詞時，用歌名歌手找歌曲版
    const extra = [];
    if (own && own.lyrics) extra.push(ytmEntry(own));
    if (!(own && own.lyrics && own.lyrics.synced) && w0.track) {
      const f = await timeout(YTParse.musicFind(w0.track, w0.artist, ytmCall).catch(() => null), 25000);
      if (f && f.lyrics && f.id !== id) extra.push(ytmEntry(f));
    }
    const finalWant = { ...w0, duration: want.duration };
    const results = extra.length ? LRCLIB.rank([...extra, ...list], finalWant) : list;
    const pick = LRCLIB.pick(results, finalWant);
    return {
      want: { track: w0.track || '', artist: w0.artist || '', duration: want.duration },
      results: results.slice(0, 30).map(r => ({
        id: r.id, src: r.src || 'lrclib', trackName: r.trackName, artistName: r.artistName, albumName: r.albumName,
        duration: r.duration, diff: r.diff, ja: r.ja, syncedLyrics: r.syncedLyrics || null, plainLyrics: r.plainLyrics || '',
        instrumental: !!r.instrumental, ytmSource: r.ytmSource || '',
      })),
      pick, note,
      error: lrcErr && !results.length ? lrcErr.message : '',
    };
  }

  // ---- Google 翻譯（日→繁中；sl='en' 翻英文） ----
  const zhCache = new Map();
  async function zh(text, sl = 'ja') {
    const key = sl + '|' + text;
    if (zhCache.has(key)) return zhCache.get(key);
    const params = new URLSearchParams({ client: 'gtx', sl: sl === 'en' ? 'en' : 'ja', tl: 'zh-TW', hl: 'zh-TW', q: String(text).slice(0, 4000) });
    try {
      const d = await getJSON(`https://translate.googleapis.com/translate_a/single?${params}&dt=t&dt=bd`);
      const out = {
        text: Array.isArray(d && d[0]) ? d[0].map(x => (x && x[0]) || '').join('') : '',
        dict: Array.isArray(d && d[1]) ? d[1].filter(e => Array.isArray(e) && Array.isArray(e[1]))
          .map(e => ({ pos: String(e[0] || ''), terms: e[1].slice(0, 6) })) : [],
      };
      if (zhCache.size > 800) zhCache.clear();
      zhCache.set(key, out);
      return out;
    } catch { return null; }
  }
  // 整首翻譯：一次送多行（用換行分隔），回傳跟輸入一樣多行的陣列；對不上就回 null
  async function zhLines(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i += 40) {
      const chunk = lines.slice(i, i + 40);
      const r = await zh(chunk.join('\n'));
      const got = r && r.text ? r.text.split('\n') : [];
      if (got.length !== chunk.length) {      // 行數對不上：一行一行翻
        for (const l of chunk) { const x = await zh(l); out.push(x ? x.text : ''); }
      } else out.push(...got.map(s => s.trim()));
    }
    return out;
  }

  // ---- 字典：Jisho（JMdict）；連不上改用 Jotoba ----
  const jishoCache = new Map();
  let jishoDownUntil = 0;
  async function jisho(word) {
    if (jishoCache.has(word)) return jishoCache.get(word);
    let data = null;
    if (Date.now() > jishoDownUntil) {
      try { const j = await getJSON('https://jisho.org/api/v1/search/words?keyword=' + encodeURIComponent(word)); if (Array.isArray(j.data)) data = j.data; }
      catch { jishoDownUntil = Date.now() + 10 * 60 * 1000; }
    }
    if (!data) {
      try { data = (await jotoba(word)).data; } catch (err) { return { error: err.message }; }
    }
    data = data.slice(0, 6);
    if (jishoCache.size > 500) jishoCache.clear();
    jishoCache.set(word, data);
    return data;
  }
  // Jotoba → Jisho 格式（同網頁版 web.js）
  const POS_STR = { Adverb: 'Adverb', AdverbTo: 'Adverb', Particle: 'Particle', Expr: 'Expressions', Pronoun: 'Pronoun',
    Conjungation: 'Conjunction', Conjunction: 'Conjunction', Interjection: 'Interjection', Suffix: 'Suffix', Prefix: 'Prefix',
    Counter: 'Counter', Numeric: 'Numeric', Auxilary: 'Auxiliary', Auxiliary: 'Auxiliary', AuxilaryVerb: 'Auxiliary verb',
    AuxiliaryVerb: 'Auxiliary verb', AuxilaryAdj: 'Auxiliary adjective', AuxiliaryAdj: 'Auxiliary adjective', Copula: 'Auxiliary verb' };
  function jpos(p) {
    if (typeof p === 'string') return POS_STR[p] || p;
    const [k, v] = Object.entries(p || {})[0] || [''];
    const s = typeof v === 'string' ? v : (v && Object.keys(v)[0]) || '';
    if (k === 'Noun') return 'Noun';
    if (k === 'Verb') {
      if (s.startsWith('Godan')) return 'Godan verb';
      return { Ichidan: 'Ichidan verb', IchidanKureru: 'Ichidan verb', Intransitive: 'Intransitive verb', Transitive: 'Transitive verb',
        Kuru: 'Kuru verb', Irregular: 'Suru verb', Suru: 'Suru verb' }[s] || 'Verb';
    }
    if (k === 'Adjective') return { Keiyoushi: 'I-adjective', Ii: 'I-adjective', Na: 'Na-adjective', No: 'No-adjective',
      PreNoun: 'Pre-noun adjectival', PrenounAdjectival: 'Pre-noun adjectival' }[s] || 'Adjective';
    return POS_STR[k] || k;
  }
  async function jotoba(word) {
    const j = await getJSON('https://jotoba.de/api/search/words', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: word, language: 'English', no_english: false }),
    });
    return {
      data: (j.words || []).slice(0, 8).map((w) => {
        const rd = w.reading || {};
        return {
          slug: rd.kanji || rd.kana || '', is_common: !!w.common, jlpt: [],
          japanese: [rd.kanji ? { word: rd.kanji, reading: rd.kana } : { reading: rd.kana }],
          senses: (w.senses || []).filter(s => !s.language || s.language === 'English')
            .map(s => ({ english_definitions: s.glosses || [], parts_of_speech: (s.pos || []).map(jpos) })),
        };
      }),
    };
  }

  // ---- 查一個詞（同桌面版 study.js 的 lookupAll）。w = { basic, surface, reading, pos } ----
  const toHira = (s) => String(s || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  function exactFirst(data, word) {
    if (!Array.isArray(data)) return data;
    const hit = (e) => (e.japanese || []).some(j => j.word === word || (!j.word && toHira(j.reading) === toHira(word)) || (j.reading && toHira(j.reading) === toHira(word) && !/[一-鿿]/.test(word)));
    return [...data.filter(hit), ...data.filter(e => !hit(e))];
  }
  const hasExact = (data, word) => Array.isArray(data) && data.length
    && (exactFirst(data, word)[0].japanese || []).some(j => j.word === word || toHira(j.reading) === toHira(word));
  const E2U = { え: 'う', け: 'く', げ: 'ぐ', せ: 'す', て: 'つ', ね: 'ぬ', べ: 'ぶ', め: 'む', れ: 'る' };
  function potentialBase(w) {
    if (w.pos !== '動詞' || !/[えけげせてねべめれ]る$/.test(w.basic)) return null;
    return w.basic.slice(0, -2) + E2U[w.basic.slice(-2, -1)];
  }
  async function lookup(w, useZh = true) {
    let word = w.basic || w.surface, note = '';
    let [dict, zhRes] = await Promise.all([jisho(word), useZh ? zh(word) : null]);
    if (!hasExact(dict, word)) {
      const pb = potentialBase(w);
      if (pb) {
        const d2 = await jisho(pb);
        if (hasExact(d2, pb)) { dict = d2; note = `「${word}」是「${pb}」的可能形（會～、能～）`; word = pb; if (useZh) zhRes = (await zh(pb)) || zhRes; }
      }
    }
    dict = exactFirst(dict, word);
    let zhSenses = null;
    if (useZh && Array.isArray(dict) && dict.length) {
      const defs = [];
      dict.slice(0, 3).forEach((e, i) => (e.senses || []).slice(0, 4).forEach((s, k) => defs.push({ i, k, en: (s.english_definitions || []).join('; ') })));
      const tr = defs.length ? await zh(defs.map(d => d.en.replace(/\n/g, ' ')).join('\n'), 'en') : null;
      const outLines = tr && tr.text ? tr.text.split('\n') : [];
      if (outLines.length === defs.length) {
        zhSenses = {};
        defs.forEach((d, n) => { zhSenses[d.i + ':' + d.k] = outLines[n].trim(); });
      }
    }
    return { jisho: dict, zh: zhRes, zhSenses, lookWord: word, note };
  }

  root.KikiutaAPI = { findLyrics, lookup, zh, zhLines, ytmCall, lrclibFetch };
})(typeof self !== 'undefined' ? self : this);
