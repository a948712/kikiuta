// 單字本匯出到 Anki
// 存成 Anki 能直接匯入的文字檔（Tab 分隔）。正面：單字＋歌詞例句；背面：讀音、意思、筆記、出處。
import { askDialog } from '../base/dialog.ts';
import { $ } from '../base/dom.ts';
import { download, esc, stamp } from '../base/format.ts';
import { store } from '../base/store.ts';
import { cardMatches, locateWord, vocabAll } from './cards.ts';
import { ensureJlpt, jlptOfWord } from './jlpt.ts';

async function exportAnki(q) {
  await ensureJlpt();   // 等級標籤要用
  let cards = Object.values(vocabAll()).sort((a, b) => a.added - b.added);
  if (q) cards = cards.filter(c => cardMatches(c, q));
  if (!cards.length) { askDialog(q ? '搜尋到的單字是空的。' : '單字本還是空的。在歌詞上按右鍵查字典，就能加入。', ['知道了']); return 0; }
  const clean = (s) => esc(String(s || '').replace(/[\t\r\n]+/g, ' ').trim());
  const rows = cards.map(c => {
    let ex = '';
    if (c.line) {
      const hit = locateWord(c.line, c.w);   // 歌詞裡常是活用形（踊っている），也要能加粗
      ex = hit ? clean(c.line.slice(0, hit.k)) + '<b>' + clean(c.line.slice(hit.k, hit.k + hit.len)) + '</b>' + clean(c.line.slice(hit.k + hit.len)) : clean(c.line);
    }
    // Anki 用第一欄（正面）判斷是不是同一張卡：同形異音的卡（辛い／辛い【つらい】）加一段看不見的讀音，
    // 才不會被當成同一張而互相覆蓋。例句只在第一次加入單字本時記下，之後不會變，重匯不會變成重複卡。
    const hid = c.k && c.k !== c.w ? `<span style="display:none">${clean(c.k.slice(c.w.length))}</span>` : '';
    const front = `<div style="font-size:1.8em">${clean(c.w)}${hid}</div>` + (ex ? `<div style="margin-top:8px;color:#888">${ex}</div>` : '');
    const back = [
      c.r && c.r !== c.w ? `<div style="font-size:1.3em">${clean(c.r)}</div>` : '',
      c.m ? `<div>${clean(c.m)}</div>` : '',
      c.note ? `<div style="color:#c60">${clean(c.note)}</div>` : '',
      c.title ? `<div style="color:#888;font-size:.85em">出自：${clean(c.title)}</div>` : '',
    ].join('');
    const n = jlptOfWord(c.w);
    const tags = ['日文歌詞', n ? 'JLPT_N' + n : ''].filter(Boolean).join(' ');
    return [front, back, tags].join('\t');
  });
  const head = ['#separator:tab', '#html:true', '#tags column:3', '#deck:日文歌詞單字', '#notetype:Basic'];
  download(`anki-jp-lyrics-${stamp()}.txt`, head.join('\n') + '\n' + rows.join('\n') + '\n');
  setTimeout(() => askDialog(`已匯出 ${cards.length} 個單字。\n\n在 Anki 選「檔案 → 匯入」，打開這個 .txt 檔，筆記類型選「基本型（Basic）」。\n重複匯入會更新原本的卡，不會重複。`, ['知道了']), 300);
  store.set('lastAnki', { at: Date.now(), n: cards.length });
  paintAnkiState();
  return cards.length;
}
function paintAnkiState() {
  const n = Object.keys(vocabAll()).length, last = store.get('lastAnki', null);
  $('#setAnkiState').textContent = `單字本 ${n} 個` + (last ? `，上次匯出 ${new Date(last.at).toLocaleDateString()}（${last.n} 個）` : '');
}

export function initAnki() {
  $('#vAnki').onclick = (e) => { e.target.blur(); exportAnki($('#vFilter').value.trim()); };
  $('#setAnki').onclick = (e) => { e.target.blur(); exportAnki(''); };
  $('#setTab').addEventListener('click', paintAnkiState);
  paintAnkiState();
}
