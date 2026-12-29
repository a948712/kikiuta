// 重新產生「推薦給你」的歌單 src/core/songpool.ts（要連網路）：
//   node scripts/songpool.js         只查新加的歌
//   node scripts/songpool.js --all   全部重查（約 7 分鐘）
// 要加歌就在 scripts/songpool.txt 加一行「影片ID|歌名|歌手|歌詞庫裡的歌名（不一樣才要寫）」。每一首都會確認：
//   1. 影片可以嵌入播放（YouTube 的 oEmbed 回 200）
//   2. 用這個程式找歌詞的方法，會自動套用同一首歌的日文同步歌詞
// 只存「用到哪些詞」（原形、不重複、照字典順序），不存歌詞。
const fs = require('node:fs'), path = require('node:path');
const LRCLIB = require('../src/core/lrclib.ts'), LRC = require('../src/core/lrc.ts'), Furigana = require('../src/core/furigana.ts');
const { countable, baseOf } = require('../src/core/words.ts');

const ROOT = path.join(__dirname, '..'), LIST = path.join(__dirname, 'songpool.txt'), OUT = path.join(ROOT, 'src', 'core', 'songpool.ts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tokenizer = new Promise((ok, no) => {
  const dir = path.dirname(require.resolve('kuromoji/package.json', { paths: [ROOT, path.join(ROOT, 'web')] }));
  require(dir).builder({ dicPath: path.join(dir, 'dict/') }).build((e, t) => (e ? no(e) : ok(t)));
});
// LRCLIB 是免費服務，問太快會被擋：失敗就等久一點再試
async function get(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'kikiuta-songpool/1.0' } }).catch(() => null);
    if (r && (r.ok || r.status === 401 || r.status === 404)) return r;
    if (i >= 3) throw new Error(`${r ? 'HTTP ' + r.status : '連不上'}：${url.split('?')[0]}`);
    await sleep(3000 * (i + 1));
  }
}
const same = (a, b) => { const x = LRCLIB.norm(a), y = LRCLIB.norm(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

// 範例歌之前已經用影片長度確認過會套用對的歌詞；這裡不知道長度，挑不出來時直接用歌名、歌手找
const trusted = new Set(require('../src/core/samples.ts').SAMPLES.map((x) => x.id));
const old = process.argv.includes('--all') || !fs.existsSync(OUT) ? new Map() : new Map(require(OUT).POOL.map((r) => [r[0], r]));

async function check([id, title, artist, alias = title], tk) {
  if (old.has(id)) return { by: '已經有了', words: old.get(id)[3].split(' ') };
  const o = await get('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
  if (!o.ok) return { why: '影片不能嵌入' };
  const v = await o.json();
  const want = { ...LRCLIB.parseTitle(v.title, v.author_name), title: v.title, author: v.author_name, duration: 0 };
  const find = async (w) => { const list = await LRCLIB.find(w, (u) => get('https://lrclib.net/api' + u.replace(/^\/lrclib/, ''))); return list[LRCLIB.pick(list, list.want || w)]; };
  let hit = await find(want);
  if (trusted.has(id) && (!hit?.syncedLyrics || ![title, alias].some((n) => same(hit.trackName, n)))) hit = await find({ track: title, artist, duration: 0 });
  if (!hit || !hit.syncedLyrics) return { why: '不會自動套用同步歌詞' };
  if (![title, alias].some((n) => same(hit.trackName, n))) return { why: `套用到別首：${hit.trackName}／${hit.artistName}` };
  const words = new Set();
  for (const l of LRC.parse(hit.syncedLyrics)) for (const t of l.text ? Furigana.tokenize(tk, l.text) : []) if (countable(t)) words.add(baseOf(t));
  if (words.size < 20) return { why: `只有 ${words.size} 個詞` };
  return { by: hit.artistName, words: [...words].sort() };
}

(async () => {
  const tk = await tokenizer, rows = fs.readFileSync(LIST, 'utf8').split(/\r?\n/).filter((l) => l && l[0] !== '#').map((l) => l.split('|'));
  const got = new Array(rows.length);
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < rows.length) {
      const i = next++, r = await check(rows[i], tk).catch((e) => ({ why: e.message }));
      got[i] = r;
      console.log(r.words ? 'ok' : '不要', rows[i].join('｜'), r.why || `${r.by}，${r.words.length} 個詞`);
    }
  }));
  const good = rows.map((r, i) => [r[0], r[1], r[2], got[i].words]).filter((r) => r[3]);
  const text = '// 由 scripts/songpool.js 產生，不要直接改。推薦用的歌：[影片 ID, 歌名, 歌手, 用到的詞（原形、照字典順序，不是歌詞）]\n'
    + 'export const POOL: [id: string, title: string, artist: string, words: string][] = [\n'
    + good.map((r) => '  ' + JSON.stringify([r[0], r[1], r[2], [...r[3]].join(' ')])).join(',\n') + ',\n];\n';
  fs.writeFileSync(OUT, text);
  console.log(`完成：${good.length}／${rows.length} 首，${Math.round(Buffer.byteLength(text) / 1024)} KB`);
})();
