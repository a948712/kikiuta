// LRC 解析與輸出（純函式，方便測試）
(function (root) {
  const TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const INLINE_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

  function parse(text) {
    const lines = [];
    let offsetMs = 0;
    let hasTime = false;
    for (const raw0 of String(text || '').replace(/\r/g, '').split('\n')) {
      const raw = raw0.trimStart();
      const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
      if (off) { offsetMs = parseInt(off[1], 10); continue; }
      // [ar:] [ti:] [id:] [tool:] [au:] [#:] … 這類整行都是標籤的資訊行：略過（時間標籤是數字開頭，不會被當成這種）
      if (/^\[[a-z#][\w#-]*:[^\]]*\]\s*$/i.test(raw) || /^\[(ar|ti|al|by|re|ve|length):/i.test(raw)) continue;
      const times = [];
      let m, last = 0;
      TAG.lastIndex = 0;
      // 連續的時間標籤之間可以有空白：[00:12.00] [00:30.00]歌詞
      while ((m = TAG.exec(raw)) && (m.index === last || !raw.slice(last, m.index).trim())) {
        const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
        times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
        last = TAG.lastIndex;
      }
      const words = raw.slice(last).replace(INLINE_TAG, '').trim();
      if (times.length) {
        hasTime = true;
        // 不用 Math.min(...times)：一行有幾十萬個時間標籤時展開參數會超過呼叫堆疊
        let minT = times[0];
        for (const t of times) if (t < minT) minT = t;
        for (const t of times) lines.push({ time: t, text: words, minT });
      } else if (words) {
        lines.push({ time: null, text: words });
      }
    }
    if (!hasTime) return lines.map(l => ({ time: null, text: l.text }));
    // 有時間軸的歌詞裡夾了沒標時間的行：不要丟掉，依前後兩行的時間平均分配
    fillMissing(lines);
    // LRC 的 offset 為正代表歌詞提早出現
    const shift = offsetMs / 1000;
    const timed = lines.map(l => ({ time: Math.round(Math.max(0, l.time - shift) * 1000) / 1000, text: l.text }));
    timed.sort((a, b) => a.time - b.time);   // sort 是穩定排序，同時間的行維持原本順序
    return timed;
  }

  function fillMissing(lines) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time !== null) continue;
      let j = i;
      while (j < lines.length && lines[j].time === null) j++;
      // 前一行有多個時間標籤時，以它最早的時間為準（不是最後一個）
      const prev = i > 0 ? (lines[i - 1].minT ?? lines[i - 1].time) : null;
      const next = j < lines.length ? lines[j].time : null;
      const n = j - i;
      for (let k = 0; k < n; k++) {
        let t;
        if (prev !== null && next !== null && next > prev) t = prev + (next - prev) * (k + 1) / (n + 1);
        else if (next !== null) t = Math.max(0, next - 0.01 * (n - k));   // 放在下一行前面
        else t = (prev || 0) + 0.01 * (k + 1);
        lines[i + k].time = Math.round(t * 1000) / 1000;
      }
      i = j - 1;
    }
  }

  function fmt(t) {
    const cs = Math.round(Math.max(0, Number(t) || 0) * 100);
    const m = Math.floor(cs / 6000);
    const s = (cs % 6000) / 100;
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
      const mt = lines[mid] && lines[mid].time;
      if (mt !== null && mt !== undefined && mt <= t) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  function videoId(input) {
    input = (input || '').trim();
    if (/^[\w-]{11}$/.test(input)) return input;
    const m = input.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/|live\/|\/v\/|\/watch\/)([\w-]{11})/);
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
