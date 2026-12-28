// 快捷鍵說明（按 ?）
import { App } from '../base/bus.ts';
import { askDialog } from '../base/dialog.ts';
import { showToast } from '../base/dom.ts';
import { keyTaken } from '../base/keys.ts';
import { store } from '../base/store.ts';

const SHORTCUTS = [
  '全部頁面：空白鍵 播放／暫停、← → 倒退／快轉 5 秒、F 全螢幕、? 這個說明',
  '歌詞：點漢字、右鍵點詞 查字典（目前這行的字都可以點）、右鍵點詞以外 AI 文法解說',
  '每行暫停停住時：空白鍵 繼續、R 重聽這一行',
  '聽寫：空白鍵／R 重播這句、Enter 對答案、Backspace 退回一格、← → 上一句／下一句',
  '單字本複習：空白鍵／Enter 看答案、1～4 評分或選意思、R 唸單字、P 聽例句',
  '錄音跟唱：空白鍵 錄音／停止、← → 換行、R 聽原唱、P 聽自己的',
  '打拍對時：空白鍵／↓ 這一行開始、Backspace 退一行、← 倒退 3 秒',
  '點行對時、字典、文法：Esc 關閉',
];

export function initShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.key !== '?' || keyTaken(e)) return;
    e.preventDefault();
    askDialog('快捷鍵\n\n' + SHORTCUTS.map(x => '• ' + x).join('\n'), ['知道了']);
  });
  App.on('linesChange', (ls) => {
    if (!ls || !ls.length || store.get('hintShown', false)) return;
    if (document.documentElement.classList.contains('m')) return;   // 手機網頁版有自己的「長按」提示
    store.set('hintShown', true);
    setTimeout(() => showToast('點歌詞的漢字可以查字典，按右鍵可以看文法；按 ? 看快捷鍵。'), 1500);
  });
}
