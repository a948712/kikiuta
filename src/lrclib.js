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
    if (segs.length >= 2) return { track: segs[1], artist: segs[0] };
    // 歌手「歌名」／歌手『歌名』（日本 MV 最常見）。「」優先（『』常是動畫名）；結尾有「by 歌手」就用它當歌手
    const q = t.match(/^(.*?)[「“"]([^」”"]+)[」”"]/) || t.match(/^(.*?)『([^』]+)』/);
    const by = t.match(/(?:^|[\s」』”"])by\s+([^「」『』]+?)\s*$/i);
    if (q && strip(q[2])) return { track: strip(q[2]), artist: (by && strip(by[1])) || strip(q[1]) || artist };
    return { track: strip(t), artist };
  }

  const BRACKETS = /[【\[［(（][^】\]］)）]*[】\]］)）]/g;
  const SEP = /\s+[-–—~〜×]\s+|\s+x\s+|[／/|｜]|\s+[:：]\s+/;

  function cleanAuthor(a) {
    return String(a || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/\s*(official\s*(youtube\s*)?channel|official|公式チャンネル|公式|オフィシャル|チャンネル|VEVO)\s*$/i, '')
      .trim();
  }

  // 標題裡常見、跟歌名歌手無關的字
  const NOISE = new RegExp([
    'official\\s*(music\\s*)?video', 'music\\s*video', 'lyrics?\\s*video', 'official\\s*audio', 'official',
    'full\\s*ver(sion)?\\.?', 'short\\s*ver(sion)?\\.?', 'TV\\s*size', 'OP', 'ED', 'M\\/V', 'MV', 'PV', 'lyrics?', 'audio',
    'covered\\s*by\\s*[^/|｜／\\-]*', 'cover(ed)?', 'remaster(ed)?', 'live', '4K', 'HD', 'HQ', 'THE\\s*FIRST\\s*TAKE',
  ].map(s => `\\b${s}\\b`).join('|') + '|' + [
    '歌ってみた', '弾いてみた', '踊ってみた', '歌詞付き?', '歌詞', '中日字幕', '中文字幕', '中日歌詞', '動態歌詞', '中字',
    '日文歌詞', '羅馬拼音', '中文翻譯', '翻譯', '翻译', '字幕', '高音質', '高画質', '公式', 'ミュージックビデオ',
    'TV\\s*アニメ', 'アニメ', 'オープニング(テーマ)?', 'エンディング(テーマ)?', '主題歌', '挿入歌', 'テーマソング',
  ].join('|'), 'gi');

  // 拿掉【】［］() 裡的 MV、Official 等雜訊
  function strip(s) {
    return String(s || '')
      .replace(BRACKETS, ' ')
      .replace(NOISE, ' ')
      .replace(/\s*(feat\.|ft\.|feat\s).*$/i, '')
      .replace(/[\s　]+/g, ' ')
      .replace(/^[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+|[\s\-–—／/|｜:：~〜#＃"“”'「」『』]+$/g, '')
      .trim();
  }

  const norm = (s) => String(s || '').toLowerCase().replace(/[\s　・\-–—'"’!！?？、。,.()（）「」『』【】\[\]]/g, '');

  // 長標題拆成多組 { track, artist } 候選，最可能的排前面
  function candidates(title, author) {
    const out = [], seen = new Set();
    const auth = cleanAuthor(author);
    const add = (track, artist) => {
      track = strip(track); artist = strip(artist || '');
      const nt = norm(track);
      if (!nt || nt.length < 2 && !/[㐀-鿿]/.test(nt)) return;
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

  async function call(kind, params, fetchFn) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const res = await (fetchFn || fetch)(`/lrclib/${kind}?${qs}`);
    if (res.status === 404) return kind === 'get' ? null : [];
    if (!res.ok) throw new Error(`LRCLIB 回應 ${res.status}`);
    return res.json();
  }

  // 是不是長標題（需要拆分多組去找）
  function isLong(s) {
    s = String(s || '');
    return s.length > 22 || /[【】\[\]［］()（）「」『』／/|｜]|\s[-–—~〜]\s/.test(s);
  }

  // 依多組關鍵字搜尋，合併結果，選出找到最多／最匹配的那組來排序。
  // want: { track, artist, duration, title?, author? }（title 是影片原標題，有的話會拆分）
  // 回傳排序好的陣列，另外掛 .want（選中的那組關鍵字）與 .tried（試過的組數）
  async function find(want, fetchFn) {
    const { track, artist, duration } = want;
    const title = want.title || (isLong(track) ? track : '');
    const author = want.author !== undefined ? want.author : artist;
    let cands = title && isLong(track) ? [] : [{ track, artist }];
    if (title) for (const c of candidates(title, author))
      if (!cands.some(x => norm(x.track) === norm(c.track) && norm(x.artist) === norm(c.artist))) cands.push(c);
    cands = cands.filter(c => norm(c.track)).slice(0, 6);
    if (!cands.length) return Object.assign([], { want, tried: 0 });

    // 要送出的查詢（去重複）
    const jobs = [], keys = new Set();
    const job = (p) => { const k = JSON.stringify(p); if (!keys.has(k)) { keys.add(k); jobs.push(p); } };
    cands.forEach((c, i) => {
      if (c.artist) job({ track_name: c.track, artist_name: c.artist });
      if (i < 3) job({ q: [c.track, c.artist].filter(Boolean).join(' ') });
      if (i === 0 || !c.artist) job({ track_name: c.track });
    });
    if (title) { const whole = strip(title).replace(/[「」『』"“”]/g, ' ').replace(/\s+/g, ' ').trim(); if (whole) job({ q: whole }); }

    const seen = new Map();
    let firstErr = null, ok = 0;
    const settled = await Promise.allSettled(jobs.slice(0, 12).map(p => call('search', p, fetchFn)));
    for (const s of settled) {
      if (s.status === 'rejected') { firstErr = firstErr || s.reason; continue; }
      ok++;
      for (const r of s.value || []) if (r && !seen.has(r.id)) seen.set(r.id, r);
    }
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
      s -= i * 0.01;  // 同分時前面的（較可能）優先
      if (s > bestScore) { bestScore = s; best = c; }
    });
    const chosen = { ...want, track: best.track, artist: best.artist, ...ctx };
    return Object.assign(rank(all, chosen), { want: chosen, tried: jobs.length });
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
    const na = norm(r.artistName); if (!na) return false;
    const wa = norm(artist);
    if (wa && (na.includes(wa) || wa.includes(na))) return true;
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
    if (track && norm(r.trackName) === norm(track)) s += 40;
    else if (track && (norm(r.trackName).includes(norm(track)) || norm(track).includes(norm(r.trackName)))) s += 15;
    if (artistOk(r, want)) s += 25;
    if (duration && r.duration) s -= Math.min(60, Math.abs(r.duration - duration) * 2);
    return s;
  }

  function nameOk(r, track) {
    const nt = norm(r.trackName), wt = norm(track);
    return !!(wt && nt && (nt === wt || nt.includes(wt) || wt.includes(nt)));
  }
  const hasLyrics = (r) => !r.instrumental && !!(r.syncedLyrics || r.plainLyrics);
  // 歌詞的日文程度：有假名的行佔多少（三成以上就當日文歌詞；附中文翻譯的日文歌詞也算）
  function jaRatio(r) {
    const ls = String(r.syncedLyrics || r.plainLyrics || '').replace(/\[[^\]]*\]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return ls.length ? ls.filter(l => /[ぁ-ゖァ-ヺ]/.test(l)).length / ls.length : 0;
  }
  const isJa = (r) => jaRatio(r) >= 0.3;

  // 排序：有歌詞的在前 → 歌名對得上的在前 → 日文歌詞在前 → 時長越接近越前面（同樣接近時有時間軸的優先）
  // 不知道影片時長時，改用綜合分數
  function rank(list, want) {
    const d = want.duration || 0;
    return list.map(r => ({
      ...r,
      score: score(r, want),
      nameOk: nameOk(r, want.track),
      ja: isJa(r),
      diff: d && r.duration ? Math.round(Math.abs(r.duration - d)) : null,
    })).sort((a, b) =>
      (hasLyrics(b) - hasLyrics(a)) ||
      (b.nameOk - a.nameOk) ||
      (b.ja - a.ja) ||
      (a.diff !== null && b.diff !== null ? (a.diff - b.diff) || (!!b.syncedLyrics - !!a.syncedLyrics) : 0) ||
      (b.score - a.score));
  }

  // 要自動套用哪一筆（排序後的索引），沒有夠可信的就回 -1：
  // 日文歌詞、有時間軸、歌名對得上、時長差 4 秒內，取最接近的；不知道時長時要歌手也對上
  function pick(list, want) {
    const { duration } = want;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r.syncedLyrics || r.instrumental || !r.nameOk || !isJa(r)) continue;
      if (duration && r.duration) { if (Math.abs(r.duration - duration) <= 4) return i; continue; }
      if (artistOk(r, want)) return i;
    }
    return -1;
  }

  const api = { parseTitle, candidates, strip, find, findAi, rank, pick, jaRatio, isLong };
  if (typeof module !== 'undefined') module.exports = api; else root.LRCLIB = api;
})(this);
