import * as LRC from '../../core/lrc.ts';
import * as Lyricsfile from '../../core/lyricsfile.ts';
import { App } from '../base/bus.ts';
import { notify } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { markDirty, song } from '../song.ts';
import { remapDictKeys } from '../dictation/scores.ts';
import { userPicked } from '../find/state.ts';
import { cleanLyrics, cleanNote } from './clean.ts';
import { info, setInfo } from '../player/info.ts';
import { videoDuration } from '../player/youtube.ts';
import { showTab } from '../shell/tabs.ts';
import { holdTranslation } from '../translate/apply.ts';

// 貼上／開啟的歌詞：Lyricsfile（YAML）或 LRC／純文字都可以
function parseLyricsText(text) {
  if (Lyricsfile.looksLike(text)) {
    const r = Lyricsfile.parse(text);
    return { lines: r.lines, lf: r };
  }
  return { lines: LRC.parse(text), lf: null };
}
function downloadText(text: string, name: string, type?: string) {
  const blob = new Blob([text], { type: (type || 'text/plain') + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function initEditor() {
  // 在「編輯／貼上歌詞」打字或貼上：還在自動找的歌詞就不要再蓋掉這裡的內容
  $('#lrcText').addEventListener('input', userPicked);
  $('#applyBtn').onclick = () => {
    let parsed;
    try { parsed = parseLyricsText($('#lrcText').value); }
    catch (e) { return notify(String(e && e.message || e)); }
    const lf = parsed.lf;
    if (lf && lf.instrumental && !lf.lines.some(l => l.text)) return notify('這份 Lyricsfile 標成純音樂（instrumental），沒有歌詞。');
    if (lf && !lf.lines.length) return notify('這份 Lyricsfile 裡沒有歌詞。');
    setInfo(lf ? { source: `Lyricsfile${lf.wordLines ? '（逐字時間）' : ''}`, ...(lf.meta.title ? { track: String(lf.meta.title) } : {}), ...(lf.meta.artist ? { artist: String(lf.meta.artist) } : {}), ...(lf.meta.album ? { album: String(lf.meta.album) } : {}) } : { source: '自己貼上' });
    const before = song.lines, keepZh = holdTranslation();
    const c = cleanLyrics(parsed.lines, lf ? 'Lyricsfile ' : '貼上的歌詞');
    if (!c.zh) keepZh();   // 新的歌詞自己有附中文就用新的
    remapDictKeys(before, song.lines);
    markDirty();
    if (lf) {
      const n = song.lines.filter(l => LRC.wordsOk(l)).length;
      const msg = `已套用 Lyricsfile（${song.lines.length} 行${n ? `，其中 ${n} 行有逐字時間，演唱進度會照實際唱的時間一個字一個字亮` : '，沒有逐字時間，演唱進度用估計的'}）。${cleanNote(c)}`;
      setTimeout(() => notify(msg), 0);
    } else if (c.removed) setTimeout(() => notify(cleanNote(c)), 0);
    showTab(song.lines.length && song.lines[0].time === null ? 'sync' : 'view');
    if (song.lines.length && song.lines[0].time === null) App.emit('needTiming', 'paste');   // aialign.ts：可以自動用 AI 對時
  };
  $('#openFileBtn').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    $('#lrcText').value = LRC.decode(await f.arrayBuffer()); e.target.value = '';
    userPicked();   // 跟自己打字一樣：還在自動找的歌詞不要再蓋掉
  };
  $('#saveFileBtn').onclick = () => downloadText($('#lrcText').value, `${song.id || 'lyrics'}.lrc`);
  // 另存 Lyricsfile：用目前套用中的歌詞（含逐字時間），「歌詞時間微調」直接算進時間裡
  $('#saveLfBtn').onclick = () => {
    if (!song.lines.length || !song.lines.some(l => l.text)) return notify('還沒有歌詞可以匯出。');
    if (song.lines[0].time === null) return notify('這份歌詞沒有時間軸，請先用「打拍對時」加上時間。');
    const title = info.track || info.title || '';
    const text = Lyricsfile.stringify(song.lines, {
      title, artist: info.artist || '', album: info.album || '',
      durationSec: videoDuration() || info.lyricDur || 0, offsetSec: song.offset, language: 'ja',
    });
    // 檔名跟「另存 .lrc 檔」一樣用影片 ID（中文／日文檔名在下載時可能被換成「download」），存檔視窗裡可以再改名
    downloadText(text, `${song.id || 'lyrics'}.lyricsfile.yaml`, 'application/yaml');
  };
}
