// LRCLIB（https://lrclib.net）歌詞搜尋：標題整理、拆分、多組關鍵字搜尋、排序。
// 實際連線走 main.js 的本機轉送 /lrclib/<search|get>?...，避開跨網域限制。
(function (root) {
  // 把 YouTube 影片標題拆成 { track, artist }（最可能的一組）
  function parseTitle(title, author) {
    const artist = cleanAuthor(author);
    // 先拿掉【】[]() 裡的雜訊（MV、動畫名等）
    const t = String(title || '').replace(BRACKETS, ' ');
    // 某一段剛好是「歌手「歌名」」（「」在那段的最後）：最可靠，直接用。
    // 例：TVアニメ『ヤニねこ』ノンクレジットオープニング映像｜忘れらんねえよ「なんもねえ」
    // （『』常是動畫名，不算；「」後面還有字的，例如 Aimer「鬼滅の刃」遊郭編OP，「」裡多半是作品名，也不算）
    for (const seg of t.split(SEP)) {
      const q = seg.replace(NOISE, ' ').trim().match(/^(.+?)\s*[「“"]([^」”"]+)[」”"]$/);
      if (q && strip(q[1]) && strip(q[2]) && !/[『』]/.test(q[1])) return { track: strip(q[2]), artist: strip(q[1]) };
    }
    // 歌手 - 歌名 | 其他…：有分隔符號時，第一段當歌手、第二段當歌名
    const segs = t.split(SEP).map(strip).filter(Boolean);
    if (segs.length >= 2) {
      // 「歌名 / 歌手」也很常見：第二段跟頻道名對得上、第一段對不上，就反過來
      const na = norm(artist), isAuth = (s) => { const n = norm(s); return n === na || (n.length >= 2 && na.length >= 2 && (na.includes(n) || n.includes(na))); };
      if (na && isAuth(segs[1]) && !isAuth(segs[0])) return { track: segs[0], artist: segs[1] };
      return { track: segs[1], artist: segs[0] };
    }
    // 歌手「歌名」／歌手『歌名』（日本 MV 最常見）。「」優先（『』常是動畫名）；結尾有「by 歌手」就用它當歌手
    const q = t.match(/^(.*?)[「“"]([^」”"]+)[」”"]/) || t.match(/^(.*?)『([^』]+)』/);
    const by = t.match(/(?:^|[\s」』”"])by\s+([^「」『』]+?)\s*$/i);
    if (q && strip(q[2])) return { track: strip(q[2]), artist: (by && strip(by[1])) || strip(q[1]) || artist };
    return { track: strip(t), artist };
  }

  const BRACKETS = /[【\[［(（][^】\]］)）]*[】\]］)）]/g;
  // 全形「：」前後不一定有空白（Vaundy：踊り子）；半形「:」要有空白才算（避免 Re:ゼロ、12:00）
  const SEP = /\s+[-–—~〜×]\s+|\s+x\s+|[／/|｜]|\s+:\s+|\s*：\s*/;

  function cleanAuthor(a) {
    return String(a || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/\s*(official\s*(youtube\s*)?channel|official|公式チャンネル|公式|オフィシャル|チャンネル|VEVO)\s*$/i, '')
      .trim();
  }

  // 標題裡常見、跟歌名歌手無關的字
  // 英文的雜訊字後面直接接假名／漢字時不算（「Official髭男dism」是團名，不是 Official）
  const NOISE = new RegExp([
    'official\\s*(music\\s*)?video', 'music\\s*video', 'music\\s*clip', 'lyrics?\\s*video', 'official\\s*audio', 'official',
    'full\\s*ver(sion)?\\.?', 'short\\s*ver(sion)?\\.?', 'TV\\s*size', 'M\\/V', 'lyrics?', 'audio',
    'covered\\s*by\\s*[^/|｜／\\-]*', 'cover(ed)?', 'remaster(ed)?', 'THE\\s*FIRST\\s*TAKE',
  ].map(s => `\\b${s}\\b(?![\\u3040-\\u30ff\\u3400-\\u9fff])`).join('|') + '|' + [
    '歌ってみた', '弾いてみた', '踊ってみた', '歌詞付き?', '中日字幕', '中文字幕', '中日歌詞', '動態歌詞', '中字',
    '日文歌詞', '羅馬拼音', '中文翻譯', '翻譯', '翻译', '字幕', '高音質', '高画質', 'ミュージックビデオ',
    'TV\\s*アニメ', 'アニメ', 'オープニング(テーマ)?', 'エンディング(テーマ)?', '主題歌', '挿入歌', 'テーマソング',
  ].join('|'), 'gi');

  // 縮寫只比對全大寫（不分大小寫的話「Ed Sheeran」的 Ed、「Op」也會被刪掉）
  const NOISE_UPPER = /\b(OP|ED|MV|PV|HD|HQ|4K)\d*\b/g;

  // 拿掉【】［］() 裡的 MV、Official 等雜訊
  function strip(s) {
    return String(s || '').normalize('NFC')   // Mac 上傳的標題，濁音常是「か＋゛」兩個字，不合起來會搜不到
      .replace(BRACKETS, ' ')
      .replace(NOISE, ' ')
      .replace(NOISE_UPPER, ' ')
      .replace(/\s*(feat\.|ft\.|feat\s).*$/i, '')
      .replace(/[\s　]+/g, ' ')
      .replace(/^[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+|[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+$/g, '')
      .trim();
  }

  const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s　・\-–—'"’!！?？、。,.()（）「」『』【】\[\]]/g, '');

  // 長標題拆成多組 { track, artist } 候選，最可能的排前面
  function candidates(title, author) {
    const out = [], seen = new Set();
    const auth = cleanAuthor(author);
    const add = (track, artist) => {
      track = strip(track); artist = strip(artist || '');
      const nt = norm(track);
      if (!nt || (nt.length < 2 && !/[㐀-鿿]/.test(nt))) return;
      if (norm(artist) === nt) artist = '';
      const key = nt + '|' + norm(artist);
      if (seen.has(key)) return;
      seen.add(key); out.push({ track, artist });
    };
    const raw = String(title || '');
    const base = parseTitle(raw, author);
    add(base.track, base.artist);
    if (base.artist && auth && norm(base.artist) !== norm(auth)) add(base.track, auth);

    // 「」『』"" 裡的字（可能是歌名，也可能是動畫名）
    for (const m of raw.replace(BRACKETS, ' ').matchAll(/[「『“"]([^」』”"]+)[」』”"]/g)) add(m[1], base.artist || auth);

    // 去掉括號後依分隔符號切段：歌手 - 歌名 / 歌名 | 動畫名 …
    const segs = raw
      .replace(BRACKETS, ' | ')
      .replace(/[「『“"」』”"]/g, ' | ')
      .split(SEP)
      .map(strip).filter(s => norm(s));
    const uniq = [...new Set(segs)];
    if (uniq.length >= 2) {
      for (let i = 0; i < uniq.length; i++)
        for (let j = i + 1; j < uniq.length; j++) { add(uniq[j], uniq[i]); add(uniq[i], uniq[j]); }
    }
    for (const s of uniq) add(s, auth);
    return out.slice(0, 8);
  }

  // ---- 羅馬拼音 ----
  // 歌詞庫裡有些日文歌是用羅馬拼音登記的（Yoru ni Kakeru），有些影片標題也只寫拼音。拼法很多種
  // （toukyou／tōkyō／tokyo、si／shi、wo／o），先化成同一種再比，空格、大小寫、長音都不管
  const romaKey = (s) => String(s || '').replace(BRACKETS, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/sy([auo])/g, 'sh$1').replace(/ty([auo])/g, 'ch$1').replace(/[zj]y([auo])/g, 'j$1')
    .replace(/si/g, 'shi').replace(/ti/g, 'chi').replace(/tu/g, 'tsu').replace(/(?<![cs])hu/g, 'fu').replace(/zi|di/g, 'ji').replace(/dzu|du/g, 'zu')
    .replace(/m(?=[bpm])/g, 'n').replace(/tch/g, 'cch').replace(/wo/g, 'o')
    .replace(/ou|oo|oh(?![aiueo])/g, 'o').replace(/uu/g, 'u');
  const JP = /[\u3040-\u30ff\u3400-\u9fff々]/;
  // 拼音搜尋要送的字。斷詞的空格不一定跟歌詞庫一樣（てねてね 會拆成 te nete ne，歌詞庫寫 tenetene），
  // 所以有空格、連在一起的都送；再加上長音縮短（toukyou → tokyo）和訓令式拼法（utsubo → utubo）
  const kunrei = (s) => s.replace(/sh(?=[auo])/g, 'sy').replace(/tch|cch/g, 'tty').replace(/ch(?=[auo])/g, 'ty').replace(/j(?=[auo])/g, 'zy')
    .replace(/ttyi/g, 'tti').replace(/shi/g, 'si').replace(/chi/g, 'ti').replace(/tsu/g, 'tu').replace(/fu/g, 'hu').replace(/ji/g, 'zi');
  const romaForms = (r) => {
    const a = r.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim(), j = a.replace(/[ ']/g, '');
    const short = (s) => s.replace(/ou|oo/g, 'o').replace(/uu/g, 'u');
    return [...new Set([a, j, short(a), short(j), kunrei(a), kunrei(j)])].filter(Boolean);
  };

  // 用歌名的拼音再找一輪。roma(text) → Promise<拼音>（由畫面提供，要用振假名字典）。
  //   歌名是日文：用拼音搜；歌名本來就是拼音：列出這位歌手的歌，把日文歌名轉成拼音來比。
  // 找到的筆數加上 r.roma（拼音對得上的長度）、r.romaArtist（歌手的拼音對得上），排序和自動套用時當成歌名／歌手對得上
  async function findRoma(cand, roma, fetchFn) {
    const track = strip(cand.track), artist = strip(cand.artist || '');
    const jp = JP.test(track);
    const tr = jp ? await roma(track) : track;
    const key = romaKey(tr);
    if (key.length < 2 || JP.test(tr)) return { list: [], tried: 0, text: '' };   // 有字讀不出來：拼音不完整，不用
    const ar = JP.test(artist) ? await roma(artist) : artist, part = JP.test(ar);
    // 歌手有讀不出來的漢字（悒うつぼ → 悒 utsu bo）：剩下的夠長就用剩下的比
    let akey = romaKey(part ? ar.replace(new RegExp(JP.source, 'g'), ' ') : ar);
    if (part && akey.length < 4) akey = '';
    const forms = jp ? romaForms(tr) : [], jobs = [];
    if (forms.length) {
      if (artist) jobs.push({ q: `${forms[0]} ${artist}` });
      for (const f of forms) jobs.push({ track_name: f });
    }
    if (artist) jobs.push({ q: artist });
    if (akey && !part && akey !== romaKey(artist)) jobs.push({ q: romaForms(ar)[0] });
    const settled = await Promise.allSettled(jobs.map(p => call('search', p, fetchFn)));
    const seen = new Map();
    for (const s of settled) if (s.status === 'fulfilled') for (const r of s.value || []) if (r && !seen.has(r.id)) seen.set(r.id, r);
    const keyOf = async (s) => { s = strip(s); return romaKey(JP.test(s) ? (jp ? '' : await roma(s)) : s); };   // 兩邊都是日文的，一般搜尋就比過了
    const list = [];
    for (const r of seen.values()) {
      if (await keyOf(r.trackName) !== key) continue;
      const na = akey && !JP.test(r.artistName || '') ? romaKey(r.artistName) : '';
      list.push({ ...r, roma: key.length, ...(na && (na === akey || (akey.length >= 4 && na.includes(akey))) ? { romaArtist: true } : {}) });
    }
    return { list, tried: jobs.length, text: jp ? (/^[\u3040-\u30ff\s]+$/.test(track) ? tr.replace(/ /g, '') : tr) : '' };
  }

  async function call(kind, params, fetchFn) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const fn = fetchFn || ((u) => fetch(u, { headers: { 'X-App': 'lyrics-player' } }));
    const res = await fn(`/lrclib/${kind}?${qs}`);
    if (res.status === 404) return kind === 'get' ? null : [];
    if (!res.ok) throw new Error(`LRCLIB 回應 ${res.status}`);
    return res.json();
  }

  // 是不是長標題（需要拆分多組去找）
  function isLong(s) {
    s = String(s || '');
    return s.length > 22 || /[【】\[\]［］()（）「」『』／/|｜]|\s[-–—~〜]\s/.test(s);
  }

  // 依多組關鍵字搜尋，分批送出以免同時過多請求觸發限流
  async function find(want, fetchFn) {
    const { track, artist, duration } = want;
    const title = want.title || (isLong(track) ? track : '');
    const author = want.author !== undefined ? want.author : artist;
    // AI 從標題認出來的歌名／歌手（want.hints）排最前面，接著才是規則拆出來的
    const hints = (Array.isArray(want.hints) ? want.hints : [])
      .filter(h => h && norm(h.track)).map(h => ({ track: String(h.track), artist: String(h.artist || ''), ai: true }));
    let cands = hints.slice(0, 4);
    const addC = (c) => { if (!cands.some(x => norm(x.track) === norm(c.track) && norm(x.artist) === norm(c.artist))) cands.push(c); };
    if (!(title && isLong(track))) addC({ track, artist });
    if (title) for (const c of candidates(title, author)) addC(c);
    cands = cands.filter(c => norm(c.track)).slice(0, hints.length ? 7 : 6);
    if (!cands.length) return Object.assign([], { want, tried: 0 });

    const jobs = [], keys = new Set();
    const job = (p) => { const k = JSON.stringify(p); if (!keys.has(k)) { keys.add(k); jobs.push(p); } };
    cands.forEach((c, i) => {
      if (c.artist) job({ track_name: c.track, artist_name: c.artist });
      if (i < 3) job({ q: [c.track, c.artist].filter(Boolean).join(' ') });
      if (i === 0 || !c.artist || (c.ai && i < 2)) job({ track_name: c.track });
    });
    if (title) { const whole = strip(title).replace(/[「」『』"“”]/g, ' ').replace(/\s+/g, ' ').trim(); if (whole) job({ q: whole }); }

    const seen = new Map();
    let firstErr = null, ok = 0, tried = 0;
    const runBatch = async (batch) => {
      if (!batch.length) return;
      tried += batch.length;
      const settled = await Promise.allSettled(batch.map(p => call('search', p, fetchFn)));
      for (const s of settled) {
        if (s.status === 'rejected') { firstErr = firstErr || s.reason; continue; }
        ok++;
        for (const r of s.value || []) if (r && !seen.has(r.id)) seen.set(r.id, r);
      }
    };

    const capped = jobs.slice(0, 12);
    await runBatch(capped.slice(0, 4));
    const hasSyncedJa = [...seen.values()].filter(r => r.syncedLyrics && !r.instrumental && isJa(r)).length;
    if (hasSyncedJa < 2 && capped.length > 4) await runBatch(capped.slice(4));
    if (!ok && firstErr) throw firstErr;
    const all = [...seen.values()];

    // 替每組關鍵字打分：對得上的歌越多、有時間軸、歌手也對上、時長接近 → 分數越高
    const ctx = { title: title || '', author: author || '' };
    let best = cands[0], bestScore = -1;
    cands.forEach((c, i) => {
      const w = { ...c, duration, ...ctx };
      let s = 0;
      for (const r of all) {
        if (!hasLyrics(r) || !nameOk(r, c.track)) continue;
        s += 1;
        if (r.syncedLyrics) s += 1;
        if (artistOk(r, w)) s += 3;
        if (duration && r.duration && Math.abs(r.duration - duration) <= 4) s += 3;
      }
      if (c.ai && s > 0) s += 6;   // AI 認的歌名有找到歌詞：優先（規則拆的常把動畫名當歌名，結果反而比較多）
      s -= i * 0.01;  // 同分時前面的（較可能）優先
      if (s > bestScore) { bestScore = s; best = c; }
    });
    const chosen = { ...want, track: best.track, artist: best.artist, ...ctx, byAi: !!best.ai };
    delete chosen.roma;
    let list = rank(all, chosen), romaText = '';
    // 沒有可以直接套用的：很可能歌詞庫（或影片標題）用的是歌名的羅馬拼音，換成拼音再找一輪
    if (typeof want.roma === 'function' && pick(list, chosen) < 0) {
      try {
        const x = await findRoma(chosen, want.roma, fetchFn);
        tried += x.tried; romaText = x.text;
        if (x.list.length) {
          for (const r of x.list) seen.set(r.id, r);
          list = rank([...seen.values()], chosen);
        }
      } catch { /* 拼音只是多找一輪，失敗就用原本的結果 */ }
    }
    return Object.assign(list, { want: chosen, tried, roma: romaText });
  }

  // 用 AI 辨識出來的歌名、歌手搜尋。song: { track, artist, altTracks, altArtists }
  // 「歌名＋歌手」和「只用歌名」兩種都搜，比較各找到幾筆對得上歌名的歌詞：
  // 只用歌名找到的比較多（例如歌手名寫法跟 LRCLIB 不一樣），就改用只用歌名的結果。
  // 回傳排序好的陣列，掛 .want、.tried、.ai = { withArtist, titleOnly, used: 'artist' | 'title' }
  async function findAi(song, want, fetchFn) {
    const tracks = [...new Set([song.track, ...(song.altTracks || [])].map(s => String(s || '').trim()).filter(s => norm(s)))].slice(0, 3);
    const artists = [...new Set([song.artist, ...(song.altArtists || [])].map(s => String(s || '').trim()).filter(s => norm(s)))].slice(0, 2);
    if (!tracks.length) return Object.assign([], { want, tried: 0, ai: null });
    const A = [], B = [];
    tracks.slice(0, 2).forEach((t, i) => artists.forEach((a, k) => { if (i === 0 || k === 0) A.push({ track_name: t, artist_name: a }); }));
    if (artists[0]) A.push({ q: `${tracks[0]} ${artists[0]}` });
    tracks.forEach((t, i) => { B.push({ track_name: t }); if (i === 0) B.push({ q: t }); });
    const run = (jobs) => Promise.allSettled(jobs.slice(0, 6).map(p => call('search', p, fetchFn)));
    const [ra, rb] = await Promise.all([run(A), run(B)]);
    const collect = (settled) => {
      const m = new Map(); let ok = 0, err = null;
      for (const s of settled) {
        if (s.status === 'rejected') { err = err || s.reason; continue; }
        ok++;
        for (const r of s.value || []) if (r && !m.has(r.id)) m.set(r.id, r);
      }
      return { m, ok, err };
    };
    const ca = collect(ra), cb = collect(rb);
    if (!ca.ok && !cb.ok && (ca.err || cb.err)) throw ca.err || cb.err;
    // 只算「有歌詞、歌名對得上」的筆數
    const good = (m) => [...m.values()].filter(r => hasLyrics(r) && tracks.some(t => nameOk(r, t))).length;
    const withArtist = good(ca.m), titleOnly = good(cb.m);
    const used = artists.length && withArtist >= titleOnly ? 'artist' : 'title';
    const merged = new Map(used === 'artist' ? ca.m : [...cb.m, ...ca.m]);
    // 排序時歌手照樣拿來加分（只用歌名搜尋時，也是原唱排前面）
    const chosen = { ...want, track: tracks[0], artist: artists[0] || '', title: want.title || '', author: want.author || '' };
    const list = rank([...merged.values()], chosen);
    return Object.assign(list, { want: chosen, tried: Math.min(A.length, 6) + Math.min(B.length, 6), ai: { withArtist, titleOnly, used } });
  }

  function artistOk(r, { artist, title, author }) {
    if (r.romaArtist) return true;
    const na = norm(r.artistName); if (!na) return false;
    const wa = norm(artist);
    if (wa && (na === wa || (wa.length >= 2 && na.length >= 2 && (na.includes(wa) || wa.includes(na))))) return true;
    // 歌手名出現在影片標題或頻道名裡
    if (na.length >= 2) for (const s of [title, author]) { const n = norm(s); if (n && n.includes(na)) return true; }
    return false;
  }

  function score(r, want) {
    const { track, duration } = want;
    let s = 0;
    if (r.syncedLyrics) s += 100;
    else if (r.plainLyrics) s += 30;
    if (r.instrumental) s -= 200;
    if (r.roma || (track && norm(r.trackName) === norm(track))) s += 40;
    else if (track && (norm(r.trackName).includes(norm(track)) || norm(track).includes(norm(r.trackName)))) s += 15;
    if (artistOk(r, want)) s += 25;
    if (duration && r.duration) s -= Math.min(60, Math.abs(r.duration - duration) * 2);
    return s;
  }

  function nameOk(r, track) {
    if (r.roma) return true;
    const nt = norm(r.trackName), wt = norm(track);
    return !!(wt && nt && (nt === wt || nt.includes(wt) || wt.includes(nt)));
  }
  const hasLyrics = (r) => !r.instrumental && !!(r.syncedLyrics || r.plainLyrics);
  // 歌詞的日文程度：有假名的行佔多少（三成以上就當日文歌詞；附中文翻譯的日文歌詞也算）
  function jaRatio(r) {
    const ls = String(r.syncedLyrics || r.plainLyrics || '').replace(/\[[^\][]*\]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return ls.length ? ls.filter(l => /[ぁ-ゖァ-ヺ]/.test(l)).length / ls.length : 0;
  }
  const isJa = (r) => jaRatio(r) >= 0.3;

  // 排序：有歌詞的在前 → 歌名對得上的在前 → 日文歌詞在前 → 有時間軸在前（若時長差在 15 秒內）→ 時長越接近越前面
  function rank(list, want) {
    const d = want.duration || 0;
    // 先算出一組固定的排序鍵再比（原本的比較函式在「時長差 15 秒內／外」用不同規則，排序結果會不穩定）
    const rows = list.map(r => {
      const diff = d && r.duration ? Math.round(Math.abs(r.duration - d)) : null;
      return {
        ...r,
        score: score(r, want),
        nameOk: nameOk(r, want.track),
        ja: isJa(r),
        diff,
        _close: diff !== null && diff <= 15 ? 1 : 0,
      };
    });
    // pin：用影片字幕做出來的那筆（這部影片自己的時間），一定排第一
    const key = (r) => [
      r.pin ? 1 : 0, hasLyrics(r) ? 1 : 0, r.nameOk ? 1 : 0, r.ja ? 1 : 0,
      r._close, r._close ? (r.syncedLyrics ? 1 : 0) : 0,
      r.diff === null ? -1e6 : -r.diff,
      r.syncedLyrics ? 1 : 0, r.score,
    ];
    const keys = new Map(rows.map(r => [r, key(r)]));
    return rows.sort((a, b) => {
      const ka = keys.get(a), kb = keys.get(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
      return 0;
    }).map(({ _close, ...r }) => r);
  }

  // 這筆是不是同一首歌：歌手對上 3 ＞ 只有歌名完全一樣 1 ＞ 歌名只有一部分一樣、歌手也不對（「花」→「花火」）0＝不能用
  // 只有拼音一樣的（はな：花／鼻）：歌手對上才算；拼音夠長（8 個字母以上）不容易剛好一樣，才可以不看歌手
  const trust = (r, want) => { const same = r.roma ? r.roma >= 8 || artistOk(r, want) : norm(r.trackName) === norm(want.track); return artistOk(r, want) ? (same ? 3 : 2) : same ? 1 : 0; };

  // 要自動套用哪一筆（排序後的索引），沒有夠可信的就回 -1：
  // 日文歌詞、有時間軸、歌名對得上、時長差 4 秒內，取最接近的；不知道時長時要歌手也對上
  // 4 秒內有好幾首時，歌手對得上的優先，再來是歌名完全一樣的（同名的歌很多，時長剛好更接近的可能是別人的歌）
  function pick(list, want) {
    const { duration } = want;
    let best = -1, bestS = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.pin && r.syncedLyrics) return i;
      if (!r.syncedLyrics || r.instrumental || !r.nameOk || !isJa(r)) continue;
      if (duration && r.duration) { if (Math.abs(r.duration - duration) <= 4) { const s = trust(r, want); if (s > bestS) { bestS = s; best = i; } } continue; }
      if (artistOk(r, want)) return best >= 0 ? best : i;
    }
    return best;
  }

  // 拿影片字幕的時間來對的那份歌詞：能自動套用的那筆；沒有的話（例如只有純文字），
  // 歌名對上的日文歌詞，而且歌手對上或時長差 20 秒內
  function basePick(list, want) {
    const i = pick(list, want);
    if (i >= 0) return i;
    const d = want.duration || 0;
    let best = -1, bestS = 0;
    for (let k = 0; k < list.length; k++) {
      const r = list[k];
      if (r.pin || !hasLyrics(r) || !nameOk(r, want.track) || !isJa(r)) continue;
      const s = trust(r, want);
      if (s > bestS && (s >= 2 || (d && r.duration && Math.abs(r.duration - d) <= 20))) { bestS = s; best = k; }
    }
    return best;
  }

  const api = { romaKey, parseTitle, candidates, strip, find, findAi, rank, pick, basePick, jaRatio, isLong };
  if (typeof module !== 'undefined') module.exports = api; else root.LRCLIB = api;
})(this);
