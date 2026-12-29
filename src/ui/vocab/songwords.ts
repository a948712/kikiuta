// 單字本的「只看這首歌」：現在這首歌用到哪些詞、學會了幾成
import { App } from '../base/bus.ts';
import { $, panelOpen } from '../base/dom.ts';
import type { SongCard } from '../base/saved.ts';
import { wordsIn } from '../library/difficulty.ts';
import { tkReady, tokenizeMany } from '../lyrics/tokenizer.ts';
import { hasLyrics, song } from '../song.ts';
import { needJlpt, statusOf } from './familiarity.ts';

let on = false;
let words = new Map<string, number>(), madeFor: unknown = null;   // 這首歌的詞：原形 → JLPT 等級

/** 這張卡是不是這首歌的：從這首加的，或這首歌詞裡有這個詞（卡片只記得第一次是從哪首加的） */
const inSong = (c: SongCard) => (!!c.vid && c.vid === song.id) || (madeFor === song.lines && words.has(c.w));
/** 「只看這首歌」開著時挑卡片用的；沒開就是 undefined（全部） */
export const songOnly = () => (on && hasLyrics() ? inSong : undefined);
export function setSongOnly(v: boolean) { on = v; paint(); }

async function count() {
  const src = song.lines;
  if (madeFor === src || !hasLyrics() || !tkReady) return;
  const texts = [...new Set(src.map((l) => l.text).filter(Boolean))], got = await tokenizeMany(texts);
  if (!got || src !== song.lines) return;   // 算到一半換歌了
  words = wordsIn(texts.map((t) => got.get(t))); madeFor = src;
  paint(); App.emit('songWords');
}
function paint() {
  const has = hasLyrics(), ready = has && madeFor === song.lines && words.size > 0;
  $('#vSongRow').hidden = !has; $('#vSong').checked = on;
  const n = { known: 0, learning: 0, unknown: 0 };
  if (ready) for (const [b, jl] of words) n[statusOf(b, jl).st]++;
  const pct = (x: number) => (ready ? Math.round(x / words.size * 100) : 0);
  $('#vSongText').textContent = ready ? `這首歌 ${words.size} 個詞：已會 ${pct(n.known)}%（${n.known} 個）、學習中 ${n.learning} 個` : '';
  $('#vSongBar').hidden = !ready;
  $('#vSongBar').style.setProperty('--k', pct(n.known) + '%');
  $('#vSongBar').style.setProperty('--l', pct(n.known + n.learning) + '%');
}
const refresh = () => { if (!panelOpen('vocab')) return; needJlpt(); count(); paint(); };

export function initSongWords() {
  $('#vSong').onchange = (e) => { on = e.target.checked; App.emit('songWords'); };
  App.on('tabChange', (n) => { if (n === 'vocab') refresh(); });
  App.on('jlptReady', () => { madeFor = null; refresh(); });
  for (const ev of ['linesChange', 'tokenizerReady', 'vocabChange', 'wordStatus'] as const) App.on(ev, refresh);
}
