// 電腦版畫面的進入點：載入順序就是各功能開始的順序
import './app.ts';
import './study.ts';
import './extra.ts';
import './learn.ts';
import './aialign.ts';
import './layout.ts';
import './ui-v2.ts';   // 要在 layout 後面：換版面時劇院要先把元件放回原位
import './testing.ts';
