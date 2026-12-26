// 給畫面測試用的入口（window.__test）。出貨的版本 __TEST__ 是 false，整段會被拿掉
import * as app from './app.ts';
import * as study from './study.ts';
import * as LRC from '../core/lrc.ts';
if (__TEST__) Object.assign(globalThis, { __test: { app, study, LRC } });
