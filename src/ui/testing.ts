// 給畫面測試用的入口（window.__test）。出貨的版本 __TEST__ 是 false，整段會被拿掉。
// 各檔案匯出的東西合在一起，測試用名字拿：__test.app.setLines(…)、__test.app.player
import * as LRC from '../core/lrc.ts';
import * as aiConfig from './ai/config.ts';
import * as aiCost from './ai/cost.ts';
import * as baseBus from './base/bus.ts';
import * as baseDialog from './base/dialog.ts';
import * as baseStore from './base/store.ts';
import * as dictationDictation from './dictation/dictation.ts';
import * as dictationScores from './dictation/scores.ts';
import * as dictionaryLookup from './dictionary/lookup.ts';
import * as dictionaryPick from './dictionary/pick.ts';
import * as dictionaryPopup from './dictionary/popup.ts';
import * as findState from './find/state.ts';
import * as libraryLibrary from './library/library.ts';
import * as libraryPick from './library/pick.ts';
import * as lyricsClean from './lyrics/clean.ts';
import * as lyricsOffset from './lyrics/offset.ts';
import * as lyricsProgress from './lyrics/progress.ts';
import * as lyricsReadings from './lyrics/readings.ts';
import * as lyricsTapsync from './lyrics/tapsync.ts';
import * as lyricsTokenizer from './lyrics/tokenizer.ts';
import * as lyricsView from './lyrics/view.ts';
import * as playerInfo from './player/info.ts';
import * as playerRepeat from './player/repeat.ts';
import * as playerYoutube from './player/youtube.ts';
import * as shellTabs from './shell/tabs.ts';
import * as song from './song.ts';
import * as statsRecord from './stats/record.ts';
import * as syncEngine from './sync/engine.ts';
import * as translateAi from './translate/ai.ts';
import * as translateApply from './translate/apply.ts';
import * as translateControl from './translate/control.ts';
import * as translateDisplay from './translate/display.ts';
import * as translateSources from './translate/sources.ts';
import * as translateState from './translate/state.ts';
import * as vocabBadge from './vocab/badge.ts';
import * as vocabCards from './vocab/cards.ts';
import * as vocabJlpt from './vocab/jlpt.ts';
import * as vocabList from './vocab/list.ts';
import * as vocabReview from './vocab/review.ts';
import * as vocabSpeak from './vocab/speak.ts';

if (__TEST__) {
  const modules: Record<string, unknown>[] = [
    { get lines() { return song.song.lines; }, get videoId() { return song.song.id; }, get offset() { return song.song.offset; } },
    aiConfig, aiCost, baseBus, baseDialog, baseStore, dictationDictation, dictationScores, dictionaryLookup, dictionaryPick, dictionaryPopup,
    findState, libraryLibrary, libraryPick, lyricsClean, lyricsOffset, lyricsProgress, lyricsReadings, lyricsTapsync, lyricsTokenizer,
    lyricsView, playerInfo, playerRepeat, playerYoutube, shellTabs, song, statsRecord, syncEngine, translateAi, translateApply,
    translateControl, translateDisplay, translateSources, translateState, vocabBadge, vocabCards, vocabJlpt, vocabList, vocabReview, vocabSpeak,
  ];
  const app = new Proxy({}, { get: (_, name) => modules.find((m) => name in m)?.[name as string] });
  Object.assign(globalThis, { App: baseBus.App, __test: { app, study: app, LRC } });
}
