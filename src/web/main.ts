// 手機網頁版畫面的進入點：電腦版的畫面＋手機專用的操作（shim.ts 另外在最前面載入）
import { start } from '../ui/start.ts';
import '../ui/testing.ts';
import { initMobile } from './mobile.ts';
import { initRemind } from './remind.ts';

start(initMobile);
initRemind();
