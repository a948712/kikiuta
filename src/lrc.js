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

  const api = { parse, stringify, indexAt, videoId, fmt };
  if (typeof module !== 'undefined') module.exports = api; else root.LRC = api;
})(this);
