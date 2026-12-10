// LRC 解析與輸出（純函式，方便測試）
(function (root) {
  const TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  function parse(text) {
    const lines = [];
    let offsetMs = 0;
    let hasTime = false;
    for (const raw of text.replace(/\r/g, '').split('\n')) {
      const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
      if (off) { offsetMs = parseInt(off[1], 10); continue; }
      if (/^\s*\[(ar|ti|al|by|re|ve|length):/i.test(raw)) continue;
      const times = [];
      let m, last = 0;
      TAG.lastIndex = 0;
      while ((m = TAG.exec(raw)) && m.index === last) {
        const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
        times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
        last = TAG.lastIndex;
      }
      const words = raw.slice(last).trim();
      if (times.length) {
        hasTime = true;
        for (const t of times) lines.push({ time: t, text: words });
      } else if (words) {
        lines.push({ time: null, text: words });
      }
    }
    // LRC 的 offset 為正代表歌詞提早出現
    const shift = offsetMs / 1000;
    const timed = lines.filter(l => l.time !== null).map(l => ({ time: Math.max(0, l.time - shift), text: l.text }));
    timed.sort((a, b) => a.time - b.time);
    return hasTime ? timed : lines.map(l => ({ time: null, text: l.text }));
  }

  function fmt(t) {
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
  }

  function stringify(lines) {
    return lines.map(l => (l.time === null ? '' : fmt(l.time)) + l.text).join('\n');
  }

  // 傳回目前時間應高亮的行（最後一個 time <= t），沒有則 -1
  function indexAt(lines, t) {
    let lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].time !== null && lines[mid].time <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function videoId(input) {
    input = (input || '').trim();
    if (/^[\w-]{11}$/.test(input)) return input;
    const m = input.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([\w-]{11})/);
    return m ? m[1] : null;
  }

  // 看懂各種 YouTube／YouTube Music 網址 → { id（影片）, list（播放清單）, browse（專輯頁 MPREb_…）, music（是不是 music.youtube.com） }
  // 例：music.youtube.com/watch?v=…&list=…、music.youtube.com/playlist?list=OLAK5uy_…、music.youtube.com/browse/MPREb_…、
  //     youtu.be/…?si=…、youtube.com/shorts/…、m.youtube.com/watch?app=desktop&v=…
  function ytLink(input) {
    input = (input || '').trim();
    if (/^[\w-]{11}$/.test(input)) return { id: input };
    let u = null;
    try { u = new URL(/^[a-z]+:\/\//i.test(input) ? input : 'https://' + input); } catch { /* 不是網址 */ }
    if (!u || !/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(u.hostname)) {
      const id = videoId(input);
      return id ? { id } : {};
    }
    const out = { music: /^music\./i.test(u.hostname) };
    const v = u.searchParams.get('v');
    let m;
    if (v && /^[\w-]{11}$/.test(v)) out.id = v;
    else if (/youtu\.be$/i.test(u.hostname) && (m = u.pathname.match(/^\/([\w-]{11})/))) out.id = m[1];
    else if ((m = u.pathname.match(/\/(?:embed|shorts|live|v|e)\/([\w-]{11})/))) out.id = m[1];
    const list = u.searchParams.get('list');
    if (list && /^[\w-]{2,}$/.test(list)) out.list = list;
    if ((m = u.pathname.match(/^\/browse\/((?:MPRE|VL)[\w-]+)/))) {
      if (m[1].startsWith('VL')) out.list = m[1].slice(2); else out.browse = m[1];
    }
    return out;
  }
  // 能不能匯入的播放清單：一般清單（PL）、專輯（OLAK5uy_）、YouTube Music 精選（RDCLAK5uy_）可以；
  // 自動產生的合輯（RD…）、稍後觀看（WL）、喜歡的影片（LL、LM）是每個人不同或不公開的，不行
  const listOk = (list) => !!list && !/^(RD(?!CLAK)|WL$|LL$|LM$)/.test(list);

  const api = { parse, stringify, indexAt, videoId, ytLink, listOk, fmt };
  if (typeof module !== 'undefined') module.exports = api; else root.LRC = api;
})(this);
