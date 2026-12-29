# Kikiuta 的架構

一份程式，三個產品：電腦版（Electron）、手機網頁版（PWA＋Cloudflare Worker）、瀏覽器擴充功能（Edge／Chrome／Firefox）。
全部用 TypeScript 寫在 `src/`，由 esbuild 建置。執行時沒有用任何前端框架。

這份文件寫三件事：程式怎麼分、為什麼這樣分、改的時候要守哪些規則。規則大多有測試守著（`test/architecture.test.js`），寫錯了 `npm test` 會說。

## 資料夾

```mermaid
flowchart TD
  desktop["desktop<br>Electron 主程式"]
  web["web<br>手機介面、離線快取"] --> ui["ui<br>畫面"]
  worker["worker<br>雲端小幫手"]
  extension["extension<br>擴充功能"]
  desktop --> ai["ai<br>Gemini、DeepSeek、Claude"]
  desktop --> shared
  worker --> ai
  worker --> shared
  extension --> ai
  extension --> shared
  web --> ai
  web --> shared
  ui --> shared["shared<br>YouTube、網頁、字典的解析"]
  ai --> core["core<br>純邏輯"]
  shared --> core
  ui --> core
```

箭頭是「可以 import」，只能往下。

| 資料夾 | 內容 | 規則 |
|---|---|---|
| `core` | 歌詞格式、找歌詞的排序、振假名、斷詞、間隔重複、對時、繁簡轉換 | 純函式：不連網路、不碰畫面、不碰硬碟。要連網路就由呼叫的人傳函式進來 |
| `ai` | 三家 AI 的請求、提示詞、解析、費用 | 只有這一份，三個產品共用。金鑰怎麼存由各產品決定 |
| `shared` | 解析 YouTube、翻譯文章、字典的回應 | 看得懂別人網站格式的程式集中在這裡，網站改版只要改一個地方 |
| `desktop` | 視窗、本機伺服器、資料檔、YouTube 登入 | 只有這裡能用 Node 和 Electron 的功能 |
| `ui` | 電腦版和手機版共用的畫面 | 不認識主程式，只透過 `base/api.ts` 問 |
| `web` | 手機的按鈕列和面板、把「問本機」轉成「問雲端」、離線快取 | |
| `worker` | 替手機轉送瀏覽器不能直接抓的網站 | |
| `extension` | 背景程式、影片頁、側邊欄 | |

## 畫面怎麼組起來（`src/ui`）

依功能分資料夾：`player` 播放器、`lyrics` 歌詞、`find` 找歌和找歌詞、`translate` 中文翻譯、`dictionary` 查字典、`vocab` 單字本、`dictation` 聽寫、`library` 歌曲清單和歌單、`practice` 預習生字、錄音跟唱、每日目標、`stats` 紀錄、`layouts` 三種版面、`settings`、`shell`（分頁、全螢幕、快捷鍵），共用的小工具在 `base`。

**每個檔案只有宣告，動作都在 `init…()` 裡。** 找元件、掛事件、讀設定都等到 `start.ts` 呼叫才做，所以檔案之間互相 import 不用管先後，順序只寫在 `start.ts` 一個地方。

**下層不認識上層，用事件通知。** 例如播放器不知道有「單首重播」「歌單」「打拍對時」這些功能：

- `App.emit('linesChange', lines)`：換了歌詞。誰要跟著變，自己在 init 裡 `App.on('linesChange', …)`。
- 所有事件和帶的資料列在 `base/bus.ts` 的 `Events`，名字打錯或資料不對，型別檢查就會說。
- 播完一首歌要做什麼，由 `onEnd(…)` 一個一個問：重複段落、打拍對時、單首重播、歌單，誰先接手就停。

**一個時鐘。** 跟著影片走的東西都接在 `base/clock.ts`：每一格先 `tick`（該不該停、要不要跳），再 `paint`（照現在的時間畫）。沒有東西在動就停下來，不耗電。

**狀態**放在各功能的 `state.ts`，或 `song.ts`（現在這首歌）。沒有全域變數。

## 資料

學習資料的格式寫在 `src/ui/base/saved.ts`：每個 key 存什麼、長什麼樣子，一張表。`store.get('vocab')` 拿到的型別、`` store.put(`zh:${id}`, …) `` 的 key 都照它檢查。

| 要做的事 | 用 |
|---|---|
| 只讀 | `store.peek`（不複製，不能改它） |
| 改一筆 | `store.put(key, id, 值)`（只送那一筆） |
| 讀出來改整份 | `store.get` 再 `store.set` |

電腦版一個 key 一個檔案（`%APPDATA%\jp-lyrics-player\data\`），先寫暫存檔再改名，斷電不會留下半個檔案；每天自動備份、留 7 天。手機版和擴充功能存在瀏覽器裡。每首歌一份的資料（翻譯、讀音）開程式之後才讀，歌再多也不會拖慢啟動。

### 同步

| 檔案 | 做什麼 |
|---|---|
| `core/synccode.ts` | 同步碼、從碼算出房間名字、通行碼和加密的鑰匙 |
| `core/syncmerge.ts` | 把資料拆成一筆一筆，拿「這台、雲端、上次」三份合併 |
| `ui/sync/engine.ts` | 什麼時候同步、寫進這台、通知畫面（`dataSynced`） |
| `worker/sync.ts` | 雲端存放處，只看得到亂碼；讀、寫、刪都要通行碼，一天能建立的組數有上限 |

- 加進 `BK_KEYS` 的 key 自動會同步。每台要分開的，寫進 `syncmerge.ts` 的 `LOCAL`。
- 每天累計的數字放在 `stats.days`，兩台會相加；放別的地方會變成二選一。
- 把設定讀進變數的，要聽 `dataSynced` 重新讀。

> 改格式時要能讀舊的資料：使用者的歌單和單字本是好幾年份的，沒辦法重來。

## 安全

- 本機伺服器只聽 127.0.0.1，每次啟動產生新的通行碼；別的程式、別的網頁拿不到資料，也不能借用 AI 金鑰。畫面送的每個請求都帶 `X-App`，所以只能從 `base/api.ts` 送。
- 主程式替畫面抓網頁時（翻譯文章），每次轉址都重新檢查，不能連到區域網路（`desktop/ssrf.ts`）。
- AI 金鑰：電腦版用作業系統的加密功能存；擴充功能只有背景程式讀得到；手機版存在手機裡，雲端小幫手用完就丟。
- 雲端小幫手的每個轉送功能都有次數限制（`worker/limit.ts`、`web/wrangler.toml`），新功能預設就會算進去。
- 從網路來的文字一律用 `textContent`，或先經過 `esc()`。

## 三個產品的不同

| | 電腦版 | 手機版 | 擴充功能 |
|---|---|---|---|
| 進入點 | `desktop/main.ts`、`ui/main.ts` | `web/main.ts` | `extension/background.ts` |
| 誰連網路 | 主程式 | 雲端小幫手，Google 翻譯和字典直接連 | 背景程式 |
| Claude | 官方套件（串流） | fetch | fetch |
| 斷詞 | 整理好的字典檔（啟動快） | kuromoji 的字典，存在離線快取 | kuromoji 的字典 |
| 建到 | `out/desktop` | `web/public` | `extension/dist` |

`web/shim.ts` 比畫面早載入，攔下「問本機程式」的請求改問雲端小幫手，所以畫面的程式不用分兩種。

## 指令

| 指令 | 做什麼 |
|---|---|
| `npm start` | 建置並打開電腦版 |
| `npm run dist` | 產生 Windows 安裝檔 |
| `npm run check` | 型別（TypeScript）和常見錯誤（Biome），約 1 秒 |
| `npm test` | 單元測試和架構規則，約 10 秒 |
| `npm run smoke` | 真的打開四種畫面操作一遍，約 1 分鐘；`npm run smoke -- mobile` 只跑一種 |
| `node scripts/build.js --bench`、`node test/perf/bench.js` | 量速度 |

需要 Node 22.18 以上（測試直接讀 `.ts`，不用先建置）。畫面測試另外要 `npm i --no-save playwright` 和 `npx playwright install chromium`。

推到 GitHub 後會自動跑上面全部，再到真的 Windows 上打包、安裝、打開、存一首歌、重開（`.github/workflows/test.yml`）。

### 測試怎麼分

- **單元測試**（`test/*.test.js`）：`core`、`ai`、`shared`、主程式和雲端小幫手的邏輯。
- **找歌詞的真實測試集**（`test/corpus/`）：錄下兩百多個 YouTube 標題的真實回應來重播。不能套錯歌、一個標題最多 6 個請求。改了算法、出現「有沒錄到的查詢」時不要放寬，先補錄：`node test/corpus/record.js algo src/core/lrclib.ts`，再 `node test/corpus/fixture.js`。看成績：`node test/corpus/evaluate.js all src/core/lrclib.ts all -v`。
- **畫面測試**（`test/smoke/`）：假的 YouTube 播放器和假的網路資料，其他都是真的。可以只跑名稱有某個字的：`node test/smoke/more.js 快捷鍵`（要先 `node scripts/build.js --test`）。每一頁也會用 axe-core 檢查無障礙（`a11y.js`，WCAG 2.1 AA）：按鈕要有名字、字和背景的對比要夠。

## 踩過的坑

- **點了有作用、但不是 `<button>` 的東西**（一行歌詞、一首歌）用 `base/dom.ts` 的 `pressable()`，鍵盤和螢幕報讀才用得到。
- **YouTube 播放器不能在 DOM 裡搬**，一搬就重新載入。換版面、換頁只用 CSS 改位置和大小，影片上面也不能蓋東西（YouTube 的規定）。
- **`await` 之後要重新確認**：等的時候使用者可能換了歌。先記下 `song.id`（或歌詞），回來再比對。
- **只有劇院用的 CSS** 要以 `html[data-layout]` 開頭，只有電腦版用的寫 `html:not(.m)`，不然會漏到別的版面。
- **換分頁**先發 `panelChange`（版面換好欄寬）再發 `tabChange`（畫內容），反過來清單會排兩次。
- **斷詞**（`core/fasttok.ts`）的結果要跟 kuromoji 一字不差；改整理好的字典檔格式時 `FORMAT` 要加 1。
- **雲端小幫手加新網址**要寫進 `worker/routes.ts`，離線快取才知道那不是畫面檔案。
