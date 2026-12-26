/* Kikiuta 擴充功能的歌詞引擎（背景程式與側邊欄共用）：
 * 整理歌詞、斷詞加振假名與 JLPT 等級、產生影片字幕資料（storage 'ov:<影片ID>'）。
 * tokenizer 由呼叫的人提供（tokenizer.ts）。 */
import * as Furigana from '../core/furigana.ts';
import { JLPT } from '../core/jlpt.ts';
import { levelOfToken } from '../core/jlptlevel.ts';
import * as LRC from '../core/lrc.ts';
import * as LyricClean from '../core/lyricclean.ts';
import * as ZhTw from '../core/zhtw.ts';
import { OV_VER } from './config.ts';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 一行 → HTML：每個詞一個 <span class="w">（點了查字典），漢字加 <ruby>，有 JLPT 等級的加 jl1～jl5
// （要不要上色、標哪些等級由畫面的 CSS 決定，換設定不用重新斷詞）
export function lineHtml(tokenizer, text) {
  if (!tokenizer || !text) return esc(text);
  let out = '';
  for (const t of Furigana.tokenize(tokenizer, text)) {
    const reading = t.reading && t.reading !== '*' ? t.reading : '';
    const inner = Furigana.align(t.surface_form, reading)
      .map(s => s.ruby ? `<ruby>${esc(s.text)}<rt>${esc(s.ruby)}</rt></ruby>` : esc(s.text)).join('');
    if (t.pos === '記号' || !t.surface_form.trim()) { out += inner; continue; }
    const basic = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
    const n = levelOfToken(JLPT, t);
    out += `<span class="w${n ? ' jl' + n : ''}" data-b="${esc(basic)}" data-s="${esc(t.surface_form)}" data-r="${esc(Furigana.toHira(reading))}" data-p="${esc(t.pos)}">${inner}</span>`;
  }
  return out;
}

// 找歌詞的結果（api.js 的格式）→ 要存的歌曲資料
export function songFromResult(r) {
  return {
    lrc: r.syncedLyrics || r.plainLyrics || '', track: r.trackName || '', artist: r.artistName || '',
    src: r.src === 'ytm' ? 'YouTube Music' + (r.ytmSource ? `（${r.ytmSource}）` : '') : 'LRCLIB', offset: 0, zh: null,
  };
}
// 第一次套用：解析 LRC，拿掉附帶的其他語言（附的中文存成翻譯）。之後 song.lines 就是正本
export function prepare(song) {
  if (!Array.isArray(song.lines)) {
    const c = LyricClean.clean(LRC.parse(song.lrc || ''));
    if (Object.keys(c.zh).length) song.zh = { ...(song.zh || {}), ...ZhTw.map(c.zh) };
    song.lines = c.lines.filter(l => (l.text || '').trim() || l.time !== null).map(l => ({ time: l.time, text: l.text || '' }));
    delete song.lrc; delete song.clean;
  }
  return song;
}
// 影片字幕資料：有時間的行（空白行＝間奏，字幕消失）
export function buildOv(song, tokenizer, cache?: Map<string, string>) {
  const zh = song.zh || {};
  const all = song.lines.filter(l => l.time !== null).map((l) => {
    const p = l.text.trim();
    if (!p) return { t: l.time, p: '', z: '', h: '' };
    let h = cache && cache.get(l.text);
    if (h === undefined) { h = lineHtml(tokenizer, l.text); if (cache) cache.set(l.text, h); }
    return { t: l.time, p: l.text, z: zh[p] || '', h };
  }).sort((a, b) => a.t - b.t);
  return { v: OV_VER, title: song.track || '', artist: song.artist || '', src: song.src || '', offset: song.offset || 0, lines: all };
}

// 找歌詞結果的摘要（影片上的選單「換一份歌詞」只需要這些）
export function brief(r, i) {
  const lyr = String(r.plainLyrics || r.syncedLyrics || '').replace(/\[[^\]]*\]/g, '').split('\n').map(s => s.trim()).filter(Boolean);
  return { i, track: r.trackName || '', artist: r.artistName || '', album: r.albumName || '', duration: r.duration || 0,
    diff: r.diff === undefined ? null : r.diff, ytm: r.src === 'ytm', synced: !!r.syncedLyrics, ja: !!r.ja, prev: lyr.slice(0, 2).join(' / ') };
}
