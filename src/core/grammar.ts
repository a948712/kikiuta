// 沒有 AI 也看得到的基本文法說明：照斷詞結果把句子拆成小段，再對照下面的句型表。
// 只認得表裡有的句型，看不出整句的語氣和省略；要更完整的解說就用 AI（ui/dictionary/grammar.ts）。
// JLPT 沒有公布官方的文法表，等級是常見教材的分法，僅供參考。
import { toHira } from './furigana.ts';
import type { Token } from './types.ts';

export interface GrammarPart { jp: string; kana: string; role: string }
/** here：這句裡符合的字 */
export interface GrammarPoint { pattern: string; jlpt: number; explain: string; here: string }
export interface Grammar { parts: GrammarPart[]; points: GrammarPoint[] }

// ---------- 句型 ----------
// 每個詞寫成 <字/原形/詞性/細分/活用形>，整句接起來用正規表示式比對：比一個一個詞寫 if 好讀，也看得出「前面接什麼」
const enc = (s: string) => (s || '*').replace(/[<>/]/g, '／');
const encode = (t: Token) => `<${enc(t.surface_form)}/${enc(t.basic_form)}/${enc(t.pos)}/${enc(t.pos_detail_1)}/${enc(t.conjugated_form)}>`;
const ANY = '[^/<>]*';
/** 一個詞：s 字、b 原形、p 詞性、d 細分、f 活用形；沒寫的都可以 */
const w = ({ s = ANY, b = ANY, p = ANY, d = ANY, f = ANY }: { s?: string; b?: string; p?: string; d?: string; f?: string }) => `<(?:${s})/(?:${b})/(?:${p})/(?:${d})/(?:${f})>`;
const V = w({ p: '動詞' }), TE = w({ s: 'て|で', p: '助詞', d: '接続助詞' }), NAI = w({ b: 'ない' });
const teAux = (b: string, short = '') => `${V}(?:${TE}${w({ b, p: '動詞' })}${short ? `|${w({ b: short, p: '動詞', d: '非自立' })}` : ''})`;
const after = (x: string) => `${V}${x}`;

// [句型, 等級, 說明, 比對]。長的、特別的排前面：裡面的詞用過了，後面的「〜ない」「〜て」就不再重複說
const RULES: [string, number, string, string][] = [
  ['〜なければならない／〜なくちゃ', 4, '必須、非做不可。口語常縮短成「〜なきゃ」「〜なくちゃ」，後面的「いけない」也常省略。',
    after(`(?:${w({ s: 'なきゃ', b: 'ない' })}|${w({ s: 'なけれ', b: 'ない' })}${w({ s: 'ば' })}(?=${w({ b: 'なる|いける|だめ|ダメ' })})|${w({ s: 'なく', b: 'ない' })}(?:${w({ s: 'ちゃ' })}|${w({ s: 'て' })}${w({ s: 'は' })}))(?:${w({ b: 'なる|いける' })}(?:${NAI}|${w({ b: 'ぬ|ん' })})|${w({ s: 'だめ|ダメ' })})?`)],
  ['〜てはいけない／〜ちゃだめ', 4, '不可以做，表示禁止。',
    after(`(?:${TE}${w({ s: 'は' })}|${w({ s: 'ちゃ|じゃ', p: '助詞' })})(?:${w({ b: 'いける|なる' })}${NAI}|${w({ s: 'だめ|ダメ' })})`)],
  ['〜てもいい', 5, '可以做、做了也沒關係。', after(`${TE}${w({ s: 'も' })}${w({ b: 'いい|良い|よい|構う|かまう' })}`)],
  ['〜かもしれない', 4, '也許、說不定。口語會只說「〜かも」。', `${w({ s: 'かも' })}(?:${w({ b: 'しれる|知れる' })}(?:${NAI}|${w({ b: 'ます' })}${w({ b: 'ん' })}))?|${w({ s: 'か' })}${w({ s: 'も' })}${w({ b: 'しれる|知れる' })}${NAI}`],
  ['〜（よ）うとする', 3, '正要做、試著去做。', after(`${w({ s: 'う|よう', p: '助動詞' })}(?:${w({ s: 'と' })}${w({ b: 'する' })}|${w({ s: 'として|とし' })})`)],
  ['〜ことができる', 5, '能夠做到，跟動詞可能形的意思一樣。', `${V}${w({ s: 'こと|事' })}${w({ s: 'が|も|は' })}${w({ b: 'できる|出来る' })}`],
  ['〜たことがある', 4, '曾經做過，表示經驗。', `${V}${w({ s: 'た|だ', b: 'た|だ' })}${w({ s: 'こと|事' })}${w({ s: 'が|も|は' })}${w({ b: 'ある|ない' })}`],
  ['〜てしまう／〜ちゃう', 4, '做完了，或不小心做了、覺得可惜。', teAux('しまう', 'ちゃう|じゃう|ちまう|じまう')],
  ['〜ている／〜てる', 5, '正在做，或做完之後的狀態一直持續。口語常省略「い」。', teAux('いる|おる', 'てる|でる')],
  ['〜てある', 4, '有人先做好了，結果還留著。', teAux('ある')],
  ['〜ていく／〜てゆく', 4, '往遠處去，或從現在起一直變化下去。', teAux('いく|ゆく|行く', 'てく|でく')],
  ['〜てくる', 4, '往這邊來，或從以前一直變化到現在。', teAux('くる|来る')],
  ['〜てみる', 4, '試試看。', teAux('みる')],
  ['〜ておく／〜とく', 4, '事先做好，或就讓它那樣放著。', teAux('おく', 'とく|どく')],
  ['〜てくれる', 4, '別人為我（或我這邊的人）做。', teAux('くれる')],
  ['〜てもらう', 4, '請別人幫我做、得到別人幫忙。', teAux('もらう|いただく')],
  ['〜てあげる', 4, '我為別人做。', teAux('あげる|やる')],
  ['〜てください', 5, '請做，有禮貌的請求。', teAux('くださる')],
  ['〜てほしい', 4, '希望別人做，或希望變成那樣。', after(`${TE}${w({ b: 'ほしい|欲しい' })}`)],
  ['〜ても', 4, '就算、即使做了也。', after(`${TE}${w({ s: 'も' })}`)],
  ['〜（さ）せられる', 4, '被迫做，不是自己想做的。', `${w({ p: '動詞', d: '自立' })}${w({ b: 'せる|させる', d: '接尾' })}${w({ b: 'られる', d: '接尾' })}`],
  ['〜（さ）せる', 4, '叫別人做，或讓別人做。', `${w({ p: '動詞', d: '自立' })}${w({ b: 'せる|させる', d: '接尾' })}`],
  ['〜（ら）れる', 4, '被動「被…」。接「〜られる」時也可能是「能夠」，看前後文分辨。', `${w({ p: '動詞', d: '自立' })}${w({ b: 'れる|られる', d: '接尾' })}`],
  ['〜たい', 5, '（我）想要做。', after(w({ b: 'たい', p: '助動詞' }))],
  ['〜すぎる', 4, '太過、過頭。', `<[^>]+>${w({ b: 'すぎる|過ぎる', d: '非自立|接尾' })}`],
  ['〜やすい／〜にくい', 4, '容易做／很難做。', after(w({ b: 'やすい|にくい|づらい', p: '形容詞' }))],
  ['〜そう（樣子）', 4, '看起來好像要、快要。', `<[^>]+>${w({ s: 'そう', d: '接尾' })}`],
  ['〜そうだ（聽說）', 4, '聽說、據說。', `<[^>]+>${w({ s: 'そう', d: '特殊' })}`],
  ['〜ように', 4, '像…一樣，或為了能夠…。放在句尾常表示祈求。', `<[^>]+>${w({ s: 'よう', d: '非自立' })}${w({ s: 'に' })}`],
  ['〜ような／〜ようだ', 4, '像…一樣的、好像是。', `<[^>]+>${w({ s: 'よう', d: '非自立' })}${w({ b: 'だ|です' })}?`],
  ['〜みたい', 4, '好像、像…一樣，比「〜ようだ」口語。', `<[^>]+>${w({ s: 'みたい' })}${w({ b: 'だ|です' })}?`],
  ['〜らしい', 4, '好像是（聽來的、推測的），或很有…的樣子。', `<[^>]+>${w({ b: 'らしい' })}`],
  ['〜はず', 4, '照理說應該。', `<[^>]+>${w({ s: 'はず|筈' })}`],
  ['〜べき', 3, '應該、理當。', after(w({ b: 'べし' }))],
  ['〜つもり', 4, '打算做，或自以為。', `<[^>]+>${w({ s: 'つもり' })}`],
  ['〜まま', 4, '保持那個樣子不變。', `<[^>]+>${w({ s: 'まま' })}`],
  ['〜ために', 4, '為了，或因為。', `<[^>]+>${w({ s: 'ため|為' })}${w({ s: 'に' })}?`],
  ['〜せいで', 3, '都怪、因為（不好的原因）。', `<[^>]+>${w({ s: 'せい' })}`],
  ['〜しか〜ない', 4, '只有。「しか」後面一定接否定。', `<[^>]+>${w({ s: 'しか', p: '助詞' })}(?=.*(?:${NAI}|${w({ b: 'ぬ|ん' })}))`],
  ['〜ばいい', 4, '只要…就好，或應該…才對。', after(`${w({ s: 'ば' })}${w({ b: 'いい|良い|よい' })}`)],
  ['〜ないで／〜ずに', 4, '不要做（請求），或在沒做的狀態下。', after(`(?:${w({ s: 'ない', f: '連用デ接続' })}${w({ s: 'で' })}|${w({ s: 'ず', b: 'ぬ' })}${w({ s: 'に' })}?)`)],
  ['〜ながら', 4, '一邊做…一邊，或雖然。', `<[^>]+>${w({ s: 'ながら' })}`],
  ['〜たり', 4, '舉例：做做這個、做做那個。', after(w({ s: 'たり|だり', p: '助詞' }))],
  ['〜たら', 4, '如果、要是，或做了之後。', `<[^>]+>${w({ s: 'たら|だら', f: '仮定形' })}`],
  ['〜なら', 4, '如果是…的話。', `<[^>]+>${w({ s: 'なら', b: 'だ' })}${w({ s: 'ば' })}?`],
  ['〜ば', 4, '如果…就。', `<[^>]+>${w({ s: 'ば', p: '助詞' })}`],
  ['〜と（條件）', 4, '一…就、每次…就。', `(?:${V}|${NAI})${w({ s: 'と', p: '助詞', d: '接続助詞' })}`],
  ['〜のに', 4, '明明、卻，帶有可惜或不滿。', `<[^>]+>${w({ s: 'のに' })}`],
  ['〜ので', 5, '因為，語氣比「から」客氣。', `<[^>]+>${w({ s: 'ので' })}`],
  ['〜から（原因）', 5, '因為、所以。', `<[^>]+>${w({ s: 'から', d: '接続助詞' })}`],
  ['〜けど／〜けれど', 5, '雖然、但是；也常用來帶出後面的話。', `<[^>]+>${w({ s: 'けど|けれど|けども|けれども', p: '助詞' })}`],
  ['〜し', 4, '列出理由：又…又。', `<[^>]+>${w({ s: 'し', d: '接続助詞' })}`],
  ['〜さえ', 3, '連…都；「〜さえ〜ば」是只要…就。', `<[^>]+>${w({ s: 'さえ', p: '助詞' })}`],
  ['〜こそ', 3, '正是、才是，加強前面的詞。', `<[^>]+>${w({ s: 'こそ', p: '助詞' })}`],
  ['〜ほど', 3, '到…的程度；接否定是「不像…那麼」。', `<[^>]+>${w({ s: 'ほど', p: '助詞' })}`],
  ['〜んだ／〜のだ', 4, '說明理由或加強語氣：是因為…、其實是…。', `<[^>]+>${w({ s: 'ん|の', d: '非自立' })}${w({ b: 'だ|です' })}`],
  ['〜（よ）う', 4, '一起做吧、我來做吧；也表示推測「大概」。', `<[^>]+>${w({ s: 'う|よう', p: '助動詞' })}`],
  ['〜な（禁止）', 4, '接在動詞原形後面是「不准、不要」；也可能只是感嘆的「啊」。', `${w({ p: '動詞', f: '基本形' })}${w({ s: 'な', d: '終助詞' })}`],
  ['命令形', 4, '直接命令：給我做。歌詞裡也常表示強烈的希望。', w({ p: '動詞', f: '命令.*' })],
  ['〜ぬ／〜ん', 1, '「〜ない」的文言說法。', after(w({ s: 'ぬ|ん|ね', b: 'ぬ|ん' }))],
  ['〜ない', 5, '否定：不、沒有。', `${V}${w({ b: 'ない', p: '助動詞' })}`],
  ['〜て', 5, '連接前後動作：做了之後、而且。放在句尾是輕輕的請求。', after(TE)],
  ['〜た', 5, '過去或已經完成：做了。', `<[^>]+>${w({ s: 'た|だ', b: 'た', p: '助動詞' })}`],
  ['〜ます', 5, '禮貌的說法，意思跟原形一樣。', after(w({ b: 'ます' }))],
];
const COMPILED = RULES.map(([pattern, jlpt, explain, re]) => ({ pattern, jlpt, explain, re: new RegExp(re, 'g') }));

/** 這句用到的句型，照出現的順序；最多 max 個（先留長的、比較特別的） */
function findPoints(tokens: Token[], heads: number[], max = 8): GrammarPoint[] {
  const starts: number[] = [];
  let text = '';
  for (const t of tokens) { starts.push(text.length); text += encode(t); }
  const used = new Set<number>(), found: (GrammarPoint & { at: number })[] = [];
  for (const { pattern, jlpt, explain, re } of COMPILED) {
    let seen = false;
    for (const m of text.matchAll(re)) {
      const a = starts.indexOf(m.index), end = m.index + m[0].length;
      let b = a;
      while (b < tokens.length && starts[b]! < end) b++;
      // 第一個詞是「接在誰後面」，句型本身是後面那些；都被更長的句型用過了就不再說一次
      const own = Array.from({ length: b - a }, (_, i) => a + i).slice(b - a > 1 ? 1 : 0);
      if (own.every((i) => used.has(i))) continue;
      own.forEach((i) => { used.add(i); });
      if (seen) continue;   // 同一個句型一句只列一次
      seen = true;
      found.push({ pattern, jlpt, explain, here: tokens.slice(heads[a], b).map((t) => t.surface_form).join(''), at: a });
    }
  }
  return found.slice(0, max).sort((x, y) => x.at - y.at).map(({ at: _, ...p }) => p);
}

// ---------- 拆解 ----------
const PARTICLE: Record<string, string> = {
  は: '主題：說到…', が: '主詞，或「喜歡、想要」的對象', を: '受詞：動作的對象，或經過的地方', に: '時間、地點、對象或目的', で: '在哪裡做、用什麼做',
  へ: '方向：往…', と: '和、跟；或引用說的話', も: '也、都', の: '的', から: '從…', まで: '到…為止', より: '比…', や: '…和…等等', か: '疑問，或不確定',
  ね: '語氣：對吧', よ: '語氣：提醒、強調', な: '語氣：感嘆', なあ: '語氣：感嘆', ぞ: '語氣：強調', ぜ: '語氣：強調', さ: '語氣：輕鬆的斷定', わ: '語氣：感嘆', って: '引用：說是…；或「說到…」',
  だけ: '只有', しか: '只有（後面接否定）', ばかり: '光是、淨是', くらい: '大約、程度', ぐらい: '大約、程度', ほど: '程度', さえ: '連…都', こそ: '正是', でも: '就算是，或舉例', など: '等等', ずつ: '每次各…',
  ながら: '一邊…一邊', けど: '雖然、但是', けれど: '雖然、但是', のに: '明明、卻', ので: '因為', し: '又…又', として: '作為', かも: '也許',
};
const POS: Record<string, string> = { 名詞: '名詞', 動詞: '動詞', 形容詞: 'い形容詞', 副詞: '副詞', 連体詞: '連體詞（修飾後面的名詞）', 接続詞: '接續詞', 感動詞: '感嘆詞', 接頭詞: '接頭詞' };
export const kanaOf = (t: Token) => toHira(t.reading && t.reading !== '*' ? t.reading : t.surface_form);
const predicate = (t: Token) => t.pos === '動詞' || t.pos === '形容詞';

// 只幫前面的話變成名詞、本身沒什麼意思的「非自立」名詞
const BOUND: Record<string, string> = {
  よう: '像…一樣、樣子', こと: '…這件事', 事: '…這件事', もの: '…的東西、人之常情', の: '…的（那個）', ん: '說明的語氣', まま: '保持那樣', ため: '為了、因為', はず: '應該', つもり: '打算',
  とき: '…的時候', 時: '…的時候', ところ: '…的地方、正要…', うち: '趁著、…之中', ほう: '…那邊、比較…', だけ: '只有', わけ: '道理、理由',
};

/** 這個詞接在前一段後面（活用的一部分），不要自己一段 */
function joins(t: Token, head: Token, prev: Token) {
  if (t.pos === '助動詞') return true;
  if (t.pos === '動詞' && t.pos_detail_1 === '接尾') return true;
  if (predicate(t) && t.pos_detail_1 === '非自立') return predicate(head) && /^(て|で|ちゃ|じゃ)$/.test(prev.surface_form) || predicate(prev);
  if (t.pos === '助詞' && t.pos_detail_1 === '接続助詞') return predicate(head) && /^(て|で|ば|ちゃ|じゃ)$/.test(t.surface_form);
  if (t.surface_form === 'に' && prev.basic_form === 'ぬ') return true;   // 知らずに
  if (t.pos === '名詞' && t.pos_detail_1 === '接尾') return head.pos === '名詞' || predicate(head);
  if (head.pos === '接頭詞' && prev === head) return true;
  return false;
}
function roleOf(head: Token, all: Token[], prev?: Token) {
  const rest = all.slice(1).map((t) => t.basic_form), be = rest.includes('だ') || rest.includes('です') ? '＋だ（是）' : '';
  if (head.pos === '助詞' && rest.includes('ない')) return '否定：不是…';
  if (head.surface_form === 'と' && head.pos_detail_1 === '接続助詞') return '助詞（一…就）';
  if (head.surface_form === 'な' && prev && prev.pos === '動詞' && prev.conjugated_form === '基本形') return '助詞（不要…；也可能是感嘆）';
  if (head.pos === '助詞') return PARTICLE[head.surface_form] ? `助詞（${PARTICLE[head.surface_form]}）` : '助詞';
  if (head.pos === '助動詞') return '助動詞（接在前面的詞）';
  if (head.pos === '名詞') {
    if (head.pos_detail_1 === '形容動詞語幹') return 'な形容詞';
    if (rest.includes('ない')) return 'い形容詞';   // 仕方ない
    if (head.pos_detail_1 === '非自立' && BOUND[head.surface_form]) return BOUND[head.surface_form]!;
    if (head.pos_detail_1 === '代名詞') return '代名詞' + be;
    if (head.pos_detail_1 === '数') return '數字' + be;
    return '名詞' + be;
  }
  const pos = POS[head.pos] || '';
  if (!predicate(head)) return pos;
  const base = head.basic_form && head.basic_form !== '*' ? head.basic_form : head.surface_form;
  return base === all.map((t) => t.surface_form).join('') ? pos : `${pos}（原形 ${base}）`;
}
/** 分段；heads：每個詞所在那一段的第一個詞 */
function group(tokens: Token[]) {
  const groups: Token[][] = [], heads: number[] = [];
  let cur: Token[] | null = null;
  tokens.forEach((t, i) => {
    heads.push(i);
    if (t.pos === '記号' || !t.surface_form.trim()) { cur = null; return; }
    if (cur && joins(t, cur[0]!, cur[cur.length - 1]!)) { cur.push(t); heads[i] = heads[i - 1]!; } else groups.push(cur = [t]);
  });
  return { groups, heads };
}

/** tokens：這一句的斷詞結果；kana：一個詞怎麼唸（使用者自己改過讀音的，照改過的） */
export function explainLine(tokens: Token[], kana: (t: Token) => string = kanaOf): Grammar {
  const { groups, heads } = group(tokens);
  return {
    parts: groups.map((g, i) => ({ jp: g.map((t) => t.surface_form).join(''), kana: g.map(kana).join(''), role: roleOf(g[0]!, g, groups[i - 1]?.at(-1)) })),
    points: findPoints(tokens, heads),
  };
}
