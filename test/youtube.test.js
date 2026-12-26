// YouTube 相關：網址、長播放清單、開瀏覽器登入失敗、搜尋字
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const LRC = require('../src/core/lrc.ts');
const YT = require('../src/shared/ytparse.ts');

test('ytLink：各種影片網址', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [`youtu.be/${id}?si=abc`, `https://www.youtube.com/shorts/${id}?feature=share`, `https://youtube.com/live/${id}?si=x`,
    `https://music.youtube.com/watch?v=${id}&si=x`, `https://m.youtube.com/watch?app=desktop&v=${id}`, `https://www.youtube.com/watch/${id}`]) assert.equal(LRC.ytLink(u).id, id, u);
});

const song = (n) => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: 'v' + String(n).padStart(10, '0') },
  flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: '歌' + n }] } } }] } });
const songs = (a, b) => Array.from({ length: b - a }, (_, i) => song(a + i));
const more = (token) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
const first = { sectionListRenderer: { continuations: [{ nextContinuationData: { continuation: 'RELATED' } }],
  contents: [{ musicPlaylistShelfRenderer: { contents: [...songs(0, 100), more('T1')] } }] } };
const reply = (items) => ({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] });

test('播放清單超過 100 首：接著讀完；中途失敗保留已讀到的並標 more', async () => {
  const asked = [];
  const call = (fail) => async (ep, p) => {
    if (p.browseId) return first;
    asked.push(p.continuation);
    if (p.continuation === 'T1') return reply([...songs(100, 200), more('T2')]);
    if (fail) throw new Error('timeout');
    return reply(songs(200, 250));
  };
  const r = await YT.musicPlaylist({ list: 'PLx' }, call(false));
  assert.equal(r.items.length, 250); assert.equal(r.more, false); assert.deepEqual(asked, ['T1', 'T2']);
  const r2 = await YT.musicPlaylist({ list: 'PLx' }, call(true));
  assert.equal(r2.items.length, 200); assert.equal(r2.more, true);
  // 只有推薦的接續碼（清單本身已經完整）：不要多問
  const short = { sectionListRenderer: { ...first.sectionListRenderer, contents: [{ musicPlaylistShelfRenderer: { contents: songs(0, 5) } }] } };
  const r3 = await YT.musicPlaylist({ list: 'PLx' }, async (ep, p) => { assert.ok(p.browseId); return short; });
  assert.equal(r3.items.length, 5); assert.equal(r3.more, false);
});

test('登入：spawn 直接丟錯時算「開不了」，會清掉暫存資料夾', async () => {
  const cp = require('child_process'), old = cp.spawn, oldEnv = process.env.JPLP_LOGIN_BROWSER, oldTmp = process.env.TMPDIR;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-yt-test-'));
  const file = require.resolve('../src/desktop/yt-auth.ts');
  cp.spawn = () => { throw new Error('spawn UNKNOWN'); };
  delete require.cache[file];
  try {
    const { createYtService } = require('../src/desktop/yt-auth.ts');
    process.env.JPLP_LOGIN_BROWSER = process.execPath; process.env.TMPDIR = tmp;
    const ses = { cookies: { get: async () => [] } };
    const svc = createYtService({ session: { defaultSession: ses, fromPartition: () => ses }, getMainWin: () => null });
    const out = await new Promise((ok) => svc.ytRoute('/yt/login', { url: '/yt/login', method: 'POST' },
      { on() {}, writeHead() {}, end: (s) => ok(JSON.parse(s)) }));
    assert.match(out.why, /開不了 .+：spawn UNKNOWN/);
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    cp.spawn = old; delete require.cache[file];
    for (const [k, v] of [['JPLP_LOGIN_BROWSER', oldEnv], ['TMPDIR', oldTmp]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
