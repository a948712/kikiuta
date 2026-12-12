# Kikiuta 聴き歌 瀏覽器擴充功能

在 **YouTube／YouTube Music 網頁上直接學日文歌**：影片上疊同步歌詞（振假名、中文），側邊欄看整首歌詞、點單字查字典、存單字本。
因為就在你自己的瀏覽器裡，YouTube Premium、登入、播放清單都照常可用。**不擋廣告**，廣告播放時字幕會先藏起來。

支援：Microsoft Edge（主要）、Google Chrome、Firefox 128 以上。

## 功能（0.1 版）

| 功能 | 說明 |
| --- | --- |
| 影片字幕 | 日文＋振假名疊在影片上，可選顯示中文翻譯、JLPT 顏色；左邊 ⇕ 拖曳調高度；全螢幕也看得到 |
| 側邊欄歌詞串 | 目前這行高亮並自動捲動；點一行跳到那裡播放 |
| 自動找歌詞 | 先看 YouTube Music 有沒有這首的時間軸歌詞，再找 LRCLIB；跟桌面版同一套搜尋與排序 |
| 對時 | ±0.1／±0.5 秒；「⏱ 對時」在某一行開始唱時點它，整首對準；純文字歌詞可以一行一行打拍 |
| 查字典 | 點字幕或歌詞裡的單字（Jisho／Jotoba＋Google 中文），可暫停影片 |
| 單字本 | 加入單字（含例句、出處），「▶ 聽這句」回到那句；匯出 Anki 用的 CSV |
| 中文翻譯 | 歌詞附帶的中文優先，沒有就用 Google 翻譯整首（僅供參考） |
| AI（選用） | 在設定填 Gemini／DeepSeek／Claude 金鑰後：AI 從影片標題認歌名歌手、AI 翻譯整首、查字典時 AI 依照歌詞校驗、每行「文」按鈕的 AI 文法解說 |
| 其他 | 播放速度、設定、備份／還原全部資料 |

每首歌套用的歌詞、時間調整、翻譯都存在瀏覽器裡；**學過的歌下次就算沒開側邊欄，影片上也會直接出現字幕**。

## 在 Edge 安裝（未封裝擴充功能）

1. 開 `edge://extensions`
2. 打開左邊（或下方）的「**開發人員模式**」
3. 按「**載入解壓縮**」，選 `lyrics-player\extension\dist\edge` 資料夾
4. 工具列的拼圖圖示 → 把「Kikiuta 聴き歌」釘選出來
5. 打開 YouTube 的歌曲影片 → 按 Kikiuta 圖示，右邊會打開側邊欄，歌詞自動出現

改了程式碼後：執行 `build.bat`（或 `node build.js`），再到 `edge://extensions` 按擴充功能上的「重新載入」↻，並重新整理 YouTube 頁面。

## Chrome

`chrome://extensions` → 開「開發人員模式」→「載入未封裝項目」→ 選 `dist\chrome`。其餘同 Edge。

## Firefox

1. 開 `about:debugging#/runtime/this-firefox`
2. 「載入暫用附加元件」→ 選 `dist\firefox\manifest.json`
3. Firefox 的擴充功能預設不會自動取得網站權限：到 `about:addons` → Kikiuta → 「權限」把 youtube.com 等網站都打開
4. 按工具列圖示開關側邊欄（Firefox 的側邊欄在左邊）

暫用附加元件在關閉 Firefox 後會移除；要長期使用需要上架到 Firefox Add-ons（AMO）簽章。

## 架構

```
extension/
  src/background.js   背景程式：所有連網（LRCLIB、YouTube Music、Jisho、Google 翻譯）
  src/api.js          找歌詞流程、字典、翻譯（沿用桌面版 app.js／study.js／web.js 的做法）
  src/content.js      在 YouTube 頁面上：讀播放時間、疊字幕、字幕上的字典小視窗
  src/panel.*         側邊欄（Edge／Chrome 的 Side Panel；Firefox 的 sidebar）
  src/dictview.js     字典、AI 校驗、文法解說的畫面（側邊欄與影片上共用）
  （建置產生）lib/ai.js  從 ../web/worker.js 的 AI 段落複製，跟網頁版同一套 AI 程式
  build.js            產生 dist/edge、dist/chrome、dist/firefox
```

共用桌面版 `../src` 的 `lrc.js`、`lrclib.js`、`lyricclean.js`、`furigana.js`、`jlpt.js` 與 `../ytparse.js`（建置時複製，不修改），以及 kuromoji 振假名字典。

- 側邊欄是「大腦」：找歌詞、斷詞、振假名都在這裡做，做好的字幕存到 `storage.local` 的 `ov:<影片ID>`，影片頁的 content.js 讀它顯示。
- YouTube Music 的內部介面會檢查 Origin：background.js 用 declarativeNetRequest 只替擴充功能自己送出的請求補上 `Origin: https://music.youtube.com`（不影響你瀏覽的分頁）。
- AI 金鑰存在 `storage.local` 的 `aiCfg`，只有背景程式讀得到；畫面只看得到末四碼。Claude API 需要的 `anthropic-dangerous-direct-browser-access` 標頭也由 declarativeNetRequest 只加在擴充功能自己的請求上。
- 測試用：`panel.html?tab=<分頁ID>` 可以把側邊欄頁面固定連到某個分頁。

## 之後可以加

聽寫方塊、影片字幕上的 AI 文法按鈕、和桌面版互相匯入匯出單字本、上架 Edge 附加元件商店／Chrome 線上應用程式商店／Firefox Add-ons。
