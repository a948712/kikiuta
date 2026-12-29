// 把查到的字加進單字本：字典視窗、預習生字都用這份
import type { SongCard } from '../base/saved.ts';
import type { Word } from '../base/bus.ts';
import { store } from '../base/store.ts';
import { logDay } from '../stats/record.ts';
import { vocabKeyFor } from '../vocab/cards.ts';
import { hira } from './lookup.ts';
import { pickSense, readingFor } from './sense.ts';

/** 查了一個字：字、哪一句、字典的結果 */
export interface Looked { word: Word; lookWord?: string; cardKey?: string; line?: string; vid?: string | null; t?: number | null; end?: number | null; title?: string; [more: string]: any }

export function meaningOf(res) {
  if (!res) return '';
  if (res.ai && res.ai.meaning) return res.ai.meaning;
  if (res.zh && res.zh.dict && res.zh.dict.length) return res.zh.dict.slice(0, 2).map(d => d.terms.slice(0, 4).join('、')).join('；');
  const data = res.jisho;
  if (!Array.isArray(data) || !data.length) return res.zh && res.zh.text || '';
  const zs = res.zhSenses;
  return (data[0].senses || []).slice(0, 3).map((s, k) => (zs && zs['0:' + k]) || (s.english_definitions || []).join('; ')).join(' / ');
}
/** 對應到單字本的哪張卡：從單字本點開的就是那張；否則依原形＋讀音算（可能形存成原形、同形異音加【讀音】） */
export function cardKeyOf(ctx: Looked, voc) {
  if (ctx.cardKey && voc[ctx.cardKey]) return ctx.cardKey;
  const base = ctx.lookWord || ctx.word.basic, key = vocabKeyFor(voc, base, readingFor(ctx));
  // 寂しい（さびしい／さみしい）這種同一筆字典的不同唸法是同一個詞：已經有卡就用那張
  const old = voc[base], ent = !voc[key] && old && Array.isArray(ctx.jisho) && ctx.jisho[pickSense(ctx).i];
  return ent && (ent.japanese || []).some(j => j.word === base && hira(j.reading) === hira(old.r)) ? base : key;
}
/** 加進單字本，已經有就更新。note 是 null＝筆記不動。加完要自己發 vocabChange、practice（一次加很多個時只發一次） */
export function addCard(ctx: Looked, note: string | null = null): string {
  const w = ctx.word, voc = store.peek('vocab', {});   // 只讀：要改的那張是另外複製的
  const base = ctx.lookWord || w.basic;   // 可能形會存成原形（踊れる → 踊る）
  const key = cardKeyOf(ctx, voc), old = voc[key];
  const card: SongCard = old ? { ...old } : {
    w: base, added: Date.now(), due: Date.now(), ivl: 0, ease: 2.5, reps: 0, lapses: 0,
  };
  if (key !== base) card.k = key;
  card.r = card.r || readingFor(ctx);
  card.m = old && /[一-鿿]/.test(old.m || '') ? old.m : (meaningOf(ctx) || card.m || '');
  card.pos = card.pos || w.pos || '';
  card.note = note ?? card.note ?? '';
  card.upd = Date.now();
  if (!card.line && ctx.line) Object.assign(card, { line: ctx.line, vid: ctx.vid, t: ctx.t, end: ctx.end, title: ctx.title });
  store.put('vocab', key, card);
  if (!old) logDay('words');
  return key;
}
