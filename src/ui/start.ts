// 把畫面的每個功能接起來。每個檔案只有宣告，真正動到畫面、開始監聽事件的都在自己的 init…() 裡，
// 所以檔案之間互相 import 不用管先後；要照順序的只有這裡（同一個事件，先 init 的先收到）。
import { initAiConfig } from './ai/config.ts';
import { initAiCost } from './ai/cost.ts';
import { initAiSettings } from './ai/settings.ts';
import { initErrorReports } from './base/errors.ts';
import { initKeys } from './base/keys.ts';
import { initDictation } from './dictation/dictation.ts';
import { initAiExplain } from './dictation/explain.ts';
import { initAiDict } from './dictionary/ai.ts';
import { initGrammar } from './dictionary/grammar.ts';
import { initKanji } from './dictionary/kanji.ts';
import { initLookup } from './dictionary/lookup.ts';
import { initDictClicks } from './dictionary/clicks.ts';
import { initDictFix } from './dictionary/fix.ts';
import { initDictPopup } from './dictionary/popup.ts';
import { initAccount } from './find/account.ts';
import { initAiName } from './find/ainame.ts';
import { initFinder } from './find/finder.ts';
import { initLoadBox } from './find/load.ts';
import { initSearch } from './find/search.ts';
import { initKaraokeLayout } from './layouts/karaoke.ts';
import { initLayoutSwitch } from './layouts/switch.ts';
import { initTheaterLayout } from './layouts/theater.ts';
import { initDifficulty } from './library/difficulty.ts';
import { initHome } from './library/home.ts';
import { initLibrary } from './library/library.ts';
import { initPlaylists } from './library/playlists.ts';
import { initAiAlign } from './lyrics/aialign.ts';
import { initEditor } from './lyrics/editor.ts';
import { initLineAdjust } from './lyrics/lineadjust.ts';
import { initLook } from './lyrics/look.ts';
import { initOffset } from './lyrics/offset.ts';
import { initProgress } from './lyrics/progress.ts';
import { initReadings } from './lyrics/readings.ts';
import { initRomaji } from './lyrics/romaji.ts';
import { initSing } from './lyrics/sing.ts';
import { initSubtitle } from './lyrics/subtitle.ts';
import { initTapLine } from './lyrics/tapline.ts';
import { initTapSync } from './lyrics/tapsync.ts';
import { initTapWords } from './lyrics/tapwords.ts';
import { initFurigana } from './lyrics/text.ts';
import { initTokenizer } from './lyrics/tokenizer.ts';
import { initLyricsView, setLines } from './lyrics/view.ts';
import { initAutoPause } from './player/autopause.ts';
import { initHotkeys } from './player/hotkeys.ts';
import { initRepeat } from './player/repeat.ts';
import { initSegment } from './player/segment.ts';
import { initSpeed } from './player/speed.ts';
import { initYoutube } from './player/youtube.ts';
import { initBackup } from './settings/backup.ts';
import { initTheme } from './settings/theme.ts';
import { initVersion } from './settings/version.ts';
import { initFullscreen } from './shell/fullscreen.ts';
import { initShortcuts } from './shell/shortcuts.ts';
import { initTabs } from './shell/tabs.ts';
import { initGoal } from './practice/goal.ts';
import { initPrep } from './practice/prep.ts';
import { initRecord } from './practice/record.ts';
import { initStatsPage } from './stats/page.ts';
import { initStatsRecord } from './stats/record.ts';
import { initStatsTotals } from './stats/totals.ts';
import { initTranslation } from './translate/control.ts';
import { initTransSources } from './translate/sources.ts';
import { initSync } from './sync/engine.ts';
import { initSyncPanel } from './sync/panel.ts';
import { initAnki } from './vocab/anki.ts';
import { initDueBadge } from './vocab/badge.ts';
import { initFamiliarity } from './vocab/familiarity.ts';
import { initJlpt } from './vocab/jlpt.ts';
import { initVocabList } from './vocab/list.ts';
import { initSongWords } from './vocab/songwords.ts';
import { initReview } from './vocab/review.ts';
import { initSpeak } from './vocab/speak.ts';

/** mobile：手機網頁版自己的操作介面（src/web/mobile.ts） */
export function start(mobile?: () => void) {
  // 外觀、錯誤回報
  initTheme();
  initLayoutSwitch();
  initKeys();
  initErrorReports();

  // 播放器和歌詞
  initYoutube();
  initSegment();
  initLyricsView();
  initProgress();
  initReadings();
  initFurigana();
  initTokenizer();
  initOffset();
  initLook();
  initSubtitle();

  // 分頁、搜尋、找歌詞、歌曲清單
  initFullscreen();
  initShortcuts();
  initTabs();
  initLoadBox();
  initSearch();
  initAccount();
  initEditor();
  initFinder();
  initTapSync();
  initTapWords();
  initLibrary();
  setLines([]);   // 還沒有歌詞的畫面

  // 學習：聽寫、重複播放、查字典、單字本、學習紀錄
  initDictation();
  initSpeed();
  initRepeat();
  initHotkeys();
  initSing();
  initDictPopup();
  initDictFix();
  initDictClicks();
  initDueBadge();
  initSongWords();
  initVocabList();
  initReview();
  initSpeak();
  initStatsRecord();
  initStatsTotals();
  initStatsPage();

  // 中文翻譯和 AI
  initTranslation();
  initLookup();
  initKanji();
  initAiSettings();
  initAiCost();
  initAiConfig();
  initTransSources();
  initAiName();
  initAiDict();

  // 歌詞時間、JLPT、文法、歌單、備份
  initTapLine();
  initJlpt();
  initAnki();
  initGrammar();
  initLineAdjust();
  initPlaylists();
  initBackup();
  initHome();
  initGoal();
  initPrep();
  initRecord();
  initVersion();

  mobile?.();   // 手機版自己的按鈕、全螢幕

  // 單字熟悉度、難度、每行暫停、羅馬拼音
  initFamiliarity();
  initDifficulty();
  initAutoPause();
  initRomaji();
  initAiExplain();
  initAiAlign();

  // 版面：劇院要在卡拉 OK 前面（換版面時要先把元件放回原位）
  initTheaterLayout();
  initKaraokeLayout();

  // 同步：全部接好之後，才能把別台的修改放進來
  initSyncPanel();
  initSync();
}
