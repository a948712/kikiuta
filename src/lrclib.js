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
    // 只用空格或 OP／ED 等字隔開的（「動畫名 OP 歌名」「歌手 歌名」）：再照這些地方拆。
    // 英文字之間的空格不拆（Racing into the Night 是一個歌名）；拆出太多塊的比較像一句話，不用
    for (const s of raw.replace(BRACKETS, ' | ').replace(/[「『“"」』”"]/g, ' | ').split(SEP)) {
      const parts = [];
      for (const chunk of s.replace(NOISE, ' | ').replace(NOISE_UPPER, ' | ').split('|')) {
        let en = [];
        const flush = () => { if (en.length) parts.push(en.join(' ')); en = []; };
        for (const w of chunk.split(/[\s　]+/).filter(Boolean)) { if (JP.test(w)) { flush(); parts.push(w); } else en.push(w); }
        flush();
      }
      const ps = [...new Set(parts.map(strip).filter(x => norm(x)))];
      if (ps.length < 2 || ps.length > 5) continue;
      for (const a of ps) for (const b of ps) if (a !== b) add(a, b);
    }
    return out.slice(0, 16);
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

  // 標題拆出來的字是不是 AI 認出的動畫／作品名（寫法可能差一點：標題是全名、AI 只寫簡稱，或反過來）
  function isTie(s, tie) {
    const n = norm(s), m = norm(tie);
    if (!n || !m) return false;
    return n === m || (m.length >= 4 && n.includes(m)) || (n.length >= 4 && n.length >= m.length * 0.6 && m.includes(n));
  }

  // AI 從標題認出的結果 → 搜尋計畫。title、author：影片標題、頻道；roma(text) → Promise<拼音>（可省略）
  //   track／artist：優先用的歌名、歌手。AI 給拼音、標題裡有讀音相同的日文歌名時，換成日文
  //   hints：AI 的歌名、歌手，跟規則拆的一起比分；people：AI 認出的歌手（find 不拿來當歌名）
  //   jaName：確定有日文歌名（find 選歌名時不算非日文歌詞）；tie：動畫名（find 不拿它當歌名、歌手）
  async function aiPlan(t, title, author, roma) {
    const artist = t.artist || '', tie = t.tie || '', trackAlt = t.trackAlt || [], artistAlt = t.artistAlt || [];
    const rule = candidates(title, author);
    let track = t.track;
    const key = JP.test(track) ? '' : romaKey(track);
    if (key.length >= 2 && typeof roma === 'function') {
      for (const name of new Set([...rule.map(c => c.track), ...trackAlt].filter(s => JP.test(s)))) {
        const r = await Promise.resolve(roma(name)).catch(() => '');
        if (r && !JP.test(r) && romaKey(r) === key) { track = name; break; }
      }
    }
    const hints = [{ track, artist, ai: true }];
    const add = (tr, ar, ai) => { if (tr && !hints.some(h => norm(h.track) === norm(tr) && norm(h.artist) === norm(ar))) hints.push({ track: tr, artist: ar, ai }); };
    if (artistAlt[0]) add(track, artistAlt[0], true);
    // 其他寫法也比比看；只是同一個歌名的拼音就不用（find 本來就會用拼音再找一輪）
    if (trackAlt[0]) {
      const r = JP.test(track) && !JP.test(trackAlt[0]) && typeof roma === 'function' ? await Promise.resolve().then(() => roma(track)).catch(() => '') : '';
      if (!r || romaKey(r) !== romaKey(trackAlt[0])) add(trackAlt[0], artist, true);
    }
    return { track, artist, tie, hints, people: [artist, ...artistAlt, t.singer].filter(Boolean), jaName: JP.test(track) };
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

  // ---- 評分：AI 認的、規則從標題拆的歌名都用同一套比 ----
  const near = (r, duration) => !!(duration && r.duration && Math.abs(r.duration - duration) <= 4);
  // 這筆的歌手有沒有出現在影片標題或頻道名（只拿來比對，不拿去搜尋）
  function artistShown(r, track, title, author) {
    return String(r.artistName || '').split(/\s+-\s+|[、,，&＆/／×]|\s+x\s+|\s*feat\.?\s/i).map(norm)
      .some(a => a.length >= 2 && a !== norm(track) && [title, author].some(s => norm(s).includes(a)));
  }
  // 歌名完全相同（或拼音相同）4／部分相同 1、日文 3、有時間軸 2、長度差 4 秒內 3、歌手出現在標題或頻道名 2（滿分 14）
  // 歌名對不上、沒歌詞是 0；jaName（確定有日文歌名）時，英文翻唱、拼音歌詞也是 0
  function nameScore(r, track, { title, author, duration, jaName }) {
    if (!hasLyrics(r) || !nameOk(r, track) || (jaName && !isJa(r))) return 0;
    const same = r.roma ? r.roma >= 8 || r.romaArtist : norm(r.trackName) === norm(track);
    return (same ? 4 : 1) + (isJa(r) ? 3 : 0) + (r.syncedLyrics ? 2 : 0) + (near(r, duration) ? 3 : 0)
      + (r.romaArtist || artistShown(r, track, title, author) ? 2 : 0);
  }
  const NAME_FULL = 14;
  const MANY = 10;       // 歌名對得上的有這麼多筆：很常見的歌名，要靠歌手分
  const FULL_ROUNDS = 4; // 最多幾個歌名找完整一輪（加歌手、拼音、YouTube Music）

  // 候選組合 → 歌名清單 [{ track, ai, artists }]：AI 認的最前面，沒拆開的整串標題最後面
  function nameList(cands) {
    const m = new Map();
    for (const c of cands) {
      const k = norm(c.track); if (!k) continue;
      if (!m.has(k)) m.set(k, { track: c.track, ai: !!c.ai, artists: [] });
      const n = m.get(k), a = c.artist;
      if (norm(a) && !n.artists.some(x => norm(x) === norm(a))) n.artists.push(a);
    }
    const all = [...m.entries()];
    const whole = (k) => all.filter(([x]) => x !== k && k.includes(x)).length >= 2;
    const order = ([k, n]) => (n.ai ? 0 : whole(k) ? 2 : 1);
    return all.sort((a, b) => order(a) - order(b)).map(([, n]) => n).slice(0, 6);
  }

  // 找歌詞。want: { track, artist, duration, title, author, … }
  //   hints／tie／people／jaName：aiPlan 的結果；artistKnown：可靠的歌手（使用者填的）；artistGuess：artist 只是程式猜的
  //   roma(text) → Promise<拼音>；ytm(track, artist) → Promise<YouTube Music 的一筆或 null>（都可省略）
  // 1. 每個歌名先只用歌名搜（猜的歌手常常是動畫名；可靠的歌手才直接一起搜）
  // 2. 最像的幾個歌名各自找完整一輪：太多筆或沒有能自動套用的才加歌手、還是沒有就用拼音、再加上 YouTube Music
  // 3. 比整份結果：最好那筆的分數高的 → 日文歌詞多的 → 筆數多的 → 排在前面的
  async function find(want, fetchFn) {
    const { track, artist, duration } = want;
    const title = want.title || (isLong(track) ? track : '');
    const author = want.author !== undefined ? want.author : artist;
    const hints = (Array.isArray(want.hints) ? want.hints : []).filter(h => h && norm(h.track))
      .map(h => ({ track: String(h.track), artist: String(h.artist || ''), ai: true }));
    // 歌手可不可靠：使用者填的、YouTube Music 認得的（沒有另外給標題）可以直接搜；規則猜的、AI 判斷的都先不用
    const known = want.artistKnown || (!want.title && !hints.length && !want.artistGuess ? artist : '') || '';
    const cands = [...hints];
    if (!(title && isLong(track))) cands.push({ track, artist });
    // AI 說是動畫名、歌手名的不當歌名；歌手先試 AI 認的，再試規則猜的
    const people = [known, ...(want.people || [])].map(norm).filter(Boolean);
    if (title) for (const c of candidates(title, author)) {
      if (isTie(c.track, want.tie) || people.includes(norm(c.track))) continue;
      if (hints.length && hints[0].artist) cands.push({ track: c.track, artist: hints[0].artist });
      cands.push({ track: c.track, artist: isTie(c.artist, want.tie) ? '' : c.artist });
    }
    const names = nameList(cands);
    if (!names.length) return Object.assign([], { want, tried: 0 });

    let firstErr = null, ok = 0, tried = 0;
    // 一次最多 6 個請求，避免觸發限流
    const search = async (jobs) => {
      const m = new Map();
      for (let i = 0; i < jobs.length; i += 6) {
        const batch = jobs.slice(i, i + 6); tried += batch.length;
        for (const s of await Promise.allSettled(batch.map(p => call('search', p, fetchFn)))) {
          if (s.status === 'rejected') { firstErr = firstErr || s.reason; continue; }
          ok++;
          for (const r of s.value || []) if (r && !m.has(r.id)) m.set(r.id, r);
        }
      }
      return m;
    };
    const ctx = { title, author: author || '', duration, jaName: want.jaName };
    const scores = (n, rows) => rows.map(r => nameScore(r, n.track, ctx)).filter(Boolean);
    const topOf = (n, rows) => Math.max(0, ...scores(n, rows));

    // 1. 只用歌名（三個歌名一批）
    const first = async (n) => { n.rows = await search([
      ...(known ? [{ track_name: n.track, artist_name: known }, { q: `${n.track} ${known}` }] : []), { track_name: n.track }, { q: n.track }]); };
    for (let i = 0; i < names.length; i += 3) {
      await Promise.all(names.slice(i, i + 3).map(first));
      if (!ok && firstErr) break;   // 連不上：後面的不用再試
    }
    const online = ok > 0 || !firstErr;
    for (const n of names) { n.rows = n.rows || new Map(); n.top = topOf(n, [...n.rows.values()]); }

    // 2. 完整一輪
    const byArtist = (r, a) => !!a && artistOk(r, { artist: a, title: '', author: '' });
    const wantOf = (n) => ({ ...want, track: n.track, artist: n.artist, title, author: author || '' });
    const canPick = (n) => { const w = wantOf(n); return pick(rank([...n.rows.values()], w), w) >= 0; };
    const setArtist = (n) => { n.artist = known || n.artists.find(a => [...n.rows.values()].some(r => nameOk(r, n.track) && byArtist(r, a))) || n.artists[0] || ''; };
    const addArtist = async (n) => {
      const more = [];
      n.artists.slice(0, 3).forEach((a, i) => { more.push({ track_name: n.track, artist_name: a }); if (!i) more.push({ q: `${n.track} ${a}` }); });
      const extra = await search(more);
      // 採用條件：歌名、歌手都對上、日文、有時間軸、長度差 4 秒內（還不知道影片長度時不看），分數不低於只用歌名的
      let hit = '', hitS = 0;
      for (const a of n.artists.slice(0, 3)) for (const r of extra.values()) {
        if (!r.syncedLyrics || !isJa(r) || !byArtist(r, a) || (duration && !near(r, duration))) continue;
        const s = nameScore(r, n.track, ctx);
        if (s && s >= n.top && s > hitS) { hitS = s; hit = a; }
      }
      // 只用歌名什麼都沒對上：加歌手找到的還是列出來讓使用者選
      if (hit || !n.top) for (const [k, r] of extra) if (!n.rows.has(k)) n.rows.set(k, r);
      if (hit) { n.artist = hit; n.byArtist = true; }
    };
    let run = names.map((n, i) => ({ n, i })).sort((a, b) => b.n.top - a.n.top || a.i - b.i).slice(0, FULL_ROUNDS).map(x => x.n);
    if (names[0].ai && !run.includes(names[0])) run[run.length - 1] = names[0];   // AI 認的一定要比到
    // 已經有滿分的（連歌手都出現在標題裡）：其他歌名贏不了，不用再多花請求去找
    if (run.some(n => n.top >= NAME_FULL)) run = run.filter(n => n.top >= NAME_FULL);
    run.forEach(setArtist);
    // YouTube Music 各歌名同時問；LRCLIB 一個歌名接一個歌名
    const yt = typeof want.ytm === 'function' ? run.map(n => Promise.resolve().then(() => want.ytm(n.track, n.artist)).catch(() => null)) : [];
    if (online) for (const n of run) {
      if (!known && n.artists.length && (scores(n, [...n.rows.values()]).length >= MANY || !canPick(n))) await addArtist(n);
      // 沒有可以直接套用的：很可能歌詞庫（或影片標題）用的是歌名的羅馬拼音，換成拼音再找一輪
      if (typeof want.roma === 'function' && !canPick(n)) {
        try {
          const x = await findRoma(n, want.roma, fetchFn);
          tried += x.tried; n.roma = x.text;
          for (const r of x.list) n.rows.set(r.id, r);
        } catch { /* 拼音只是多找一輪，失敗就用原本的結果 */ }
      }
    }
    const yts = await Promise.all(yt);
    // 條件一樣時 YouTube Music 排前面
    run.forEach((n, i) => { n.list = [...(yts[i] ? [yts[i]] : []), ...n.rows.values()]; });
    if (!online && !run.some(n => n.list.length)) throw firstErr;

    // 3. 比整份結果
    const total = (n) => { const good = n.list.filter(r => nameScore(r, n.track, ctx)); return [topOf(n, n.list), good.filter(isJa).length, good.length]; };
    let best = null, bestT = null;
    for (const n of names.filter(x => run.includes(x))) {
      const t = total(n), k = bestT ? t.findIndex((v, i) => v !== bestT[i]) : 0;
      if (!best || (k >= 0 && t[k] > bestT[k])) { best = n; bestT = t; }
    }
    const chosen = { ...wantOf(best), byAi: best.ai, byArtist: !!best.byArtist };
    delete chosen.roma; delete chosen.ytm;
    return Object.assign(rank(best.list, chosen), { want: chosen, tried, names: names.length, roma: best.roma || '', error: online ? null : firstErr });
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

  const api = { romaKey, norm, aiPlan, parseTitle, candidates, strip, find, rank, pick, basePick, artistOk, jaRatio, isLong };
  if (typeof module !== 'undefined') module.exports = api; else root.LRCLIB = api;
})(this);
