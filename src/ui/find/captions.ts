// 影片字幕（有時間的字幕）→ 歌詞
// /yt/captions?id= → { ok, all: [{ lang, name, asr }], tracks: [{ lang, name, asr, cues: [{ s, e, text, segs }] }] }
// 人工上傳的日文字幕：直接當歌詞。其他語言的人工字幕：只用時間（自動產生、自動翻譯的字幕都不用），歌詞文字用 LRCLIB／YouTube Music 找到的那份
// （跟「不用影片字幕做中文翻譯」不衝突：這裡只拿來當歌詞來源和時間）
import * as CCAlign from '../../core/ccalign.ts';
import * as LRC from '../../core/lrc.ts';
import * as LRCLIB from '../../core/lrclib.ts';
import type { LyricRecord } from '../../core/types.ts';
import * as ZhTw from '../../core/zhtw.ts';
import { lyricSig, song } from '../song.ts';
import { foundWordLines } from './wordlines.ts';
import { ytmGet } from './ytmusic.ts';
import { info } from '../player/info.ts';

export const ccInfo = (id) => ytmGet('/yt/captions?id=' + encodeURIComponent(id));
const ccJa = (cc) => (cc && cc.tracks || []).find(t => !t.asr && /^ja/i.test(t.lang));
const ccLangName = (t) => (t.name || t.lang || '') + (t.asr ? '（自動產生）' : '');
// 人工上傳的中文字幕 → 中文翻譯（自動翻譯的字幕不在清單裡；自動產生的字幕不算）。照時間對到目前的歌詞
// → { map, src } 或 null。src.type 'ytcc'，sig 記住是哪份歌詞（換了歌詞就不適用）
const zhPref = (l) => { const i = ['zh-tw', 'zh-hant', 'zh-hk', 'zh', 'zh-cn', 'zh-hans', 'zh-sg'].indexOf(String(l).toLowerCase()); return i < 0 ? 99 : i; };
export async function ccZh(id) {
  if (!id || typeof CCAlign === 'undefined' || !song.lines.length) return null;
  const cc = await ccInfo(id);
  if (id !== song.id || !cc || !cc.tracks) return null;
  const zh = cc.tracks.filter(t => !t.asr && /^zh/i.test(t.lang)).sort((a, b) => zhPref(a.lang) - zhPref(b.lang))[0];
  if (!zh) return null;
  const r = CCAlign.zhFromCues(song.lines, zh.cues, song.offset);
  if (!r) return null;
  return { map: r.map, src: { type: 'ytcc', label: `影片的中文字幕「${ZhTw.text(zh.name || zh.lang)}」（上傳者附的）`, hit: r.hit, total: r.total, sig: lyricSig() } };
}
// 這部影片的字幕做成的候選（放在清單最前面）
export async function ccCands(id: string, want: LRCLIB.Want, list: LyricRecord[]): Promise<LyricRecord[]> {
  if (!id) return [];
  const cc = await ccInfo(id);
  if (!cc || !cc.tracks || !cc.tracks.length) return [];
  const dur = want.duration || 0;
  const ja = ccJa(cc);
  const jaLines = ja ? CCAlign.fromJaCues(ja.cues) : null;
  if (jaLines) {
    const last = jaLines[jaLines.length - 1].time;
    return [{
      id: 'cc:ja:' + id, src: 'cc', ccKind: 'ja', ccTrack: ccLangName(ja), pin: true,
      trackName: want.track || info.track || '', artistName: want.artist || info.artist || '', albumName: '',
      duration: dur || Math.round(last + 5), syncedLyrics: LRC.stringify(jaLines),
      plainLyrics: jaLines.map(l => l.text).join('\n'), instrumental: false,
    }];
  }
  // 只拿時間：對上 LRCLIB／YouTube Music 找到的那份歌詞
  const bi = LRCLIB.basePick(list, want);
  const base = list[bi];   // 要拿它的文字
  if (!base) return [];
  const text = base.syncedLyrics || base.plainLyrics;
  if (!text || foundWordLines(base)) return [];   // 有逐字時間的就不動它
  const tracks = cc.tracks.filter(t => t !== ja && !t.asr);   // 自動產生的字幕時間不準，不用
  const baseLines = LRC.parse(text);
  if (baseLines.some(l => LRC.wordsOk(l))) return [];   // Enhanced LRC 的逐字時間也一樣不動
  const r = CCAlign.align(baseLines, tracks);
  if (!r) return [];
  return [{
    ...base, id: 'cc:' + base.id, src: 'cc', ccKind: 'time', baseSrc: base.src === 'ytm' ? 'ytm' : 'lrclib', pin: true,
    ccTrack: ccLangName(r.track), ccHow: r.how,
    syncedLyrics: LRC.stringify(r.lines), plainLyrics: base.plainLyrics || r.lines.map(l => l.text).join('\n'),
  }];
}
