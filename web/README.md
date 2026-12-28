# Kikiuta 聴き歌 網頁版（手機可用）

用手機瀏覽器打開就能用，也可以「加入主畫面」變成像 App 一樣的圖示。
畫面跟電腦版是**同一份程式**（`../src/ui`），網頁版多了這些：（整體架構見 [docs/architecture.md](../docs/architecture.md)）

| 檔案 | 用途 |
|---|---|
| `../src/worker/` | 雲端小幫手：轉送歌詞（LRCLIB、YouTube Music）、字典（Jisho）、Google 翻譯、YouTube 搜尋、翻譯文章、AI。手機瀏覽器不能直接抓別的網站，所以要它 |
| `../src/web/shim.ts` | 轉接層：把電腦版呼叫「本機伺服器」的地方改成呼叫雲端小幫手；長按歌詞＝右鍵查字典；iPhone 的全螢幕 |
| `../src/web/mobile.css`、`mobile.ts` | 手機版面與操作（只在手機上啟用，電腦瀏覽器打開還是原本的樣子）：影片下方大按鈕列、底部分頁、歌曲清單與「更多」改成從下方拉出的面板、手機專用全螢幕 |
| `../src/web/sw.ts`、`static/`（manifest、圖示） | 加入主畫面（PWA）；開過一次之後，沒網路也能打開看存好的歌詞（影片、找歌詞、AI 還是要網路） |
| `build.js` | 把以上組成 `public/` 資料夾 |

## 手機上的操作

- **影片下方按鈕列**：上一行、播放、下一行、重複這一行、翻譯、全螢幕、更多（速度、跟唱、時間微調、點行對時、重複一段或整首）。
- **底部分頁**：歌詞、找歌詞、學習、設定。右上角是歌曲清單（儲存、刪除也在裡面）。
- **全螢幕**：點一下畫面叫出控制列（4 秒後自動藏起來，暫停時一直顯示），左上 ✕ 離開，下方有進度條可以拖。直拿時字幕排在影片下面；Android 會自動轉橫向。長按字幕一樣可以查字典。
- **打拍對時**：畫面上有大大的「現在開始唱」按鈕，不用鍵盤。

## AI 對時（手機也能用）

「更多 → AI 對時」：請 Gemini 直接聽這部 YouTube 影片，找出每一行開始唱的時間，先列出來給你檢查，按「套用」才會改（可以復原）。選好沒有時間軸的歌詞時會自動開始。

- 要先在「設定 → AI 翻譯服務」填 **Gemini** 金鑰。
- 一首歌通常要 1～3 分鐘。**等的時候請讓畫面開著**（網頁會請手機不要自動關螢幕）：切到別的 App 或關螢幕，手機會切斷連線，結果就收不到，要重做一次。
- 小幫手的 `/ai/align` 會先開始回應、每 10 秒送一個空白，iPhone 才不會因為一分鐘沒收到資料就斷線；按「取消」會連對 Gemini 的請求一起停掉。

## AI 自動認歌名、歌手（有設定 AI 金鑰才會用）

載入影片時，先請 AI 從影片標題和頻道名稱認出正式的歌名、歌手，再跟規則從標題拆出來的歌名一起比分，採用找到的歌詞最好的那一個。
做法和給 AI 的指示都跟電腦版一樣（見上一層的 README）。
每部影片只問 AI 一次（結果會記住）。可以在 設定 → AI 裡關掉「載入影片時用 AI 認出歌名、歌手再找歌詞」。電腦版也有這個功能。

## 跟電腦版不一樣的地方

- **YouTube Music**：網址、專輯／播放清單匯入、YouTube Music 歌詞都跟電腦版一樣（雲端小幫手的 `/ytm` 只轉送，資料在手機上解析）。
  如果 YouTube 擋 Cloudflare 雲端的請求，就只會少了 YouTube Music 的結果，LRCLIB 照常可以用。
- **影片的字幕**：跟電腦版一樣，人工上傳的日文字幕直接當歌詞、中文字幕當翻譯。要雲端小幫手轉送，YouTube 有時會要求登入驗證而不給，那時就只用 YouTube Music 和 LRCLIB。
- **小幫手的執行地點**：`wrangler.toml` 的 `[placement]` 設在台灣。Cloudflare 沒設定時常把台灣的連線分到新加坡，YouTube Music 在那裡很多日文歌會回「歌詞無法顯示」。
- **YouTube 登入**：網頁版不能在程式裡登入。播放器用的是手機瀏覽器本身的 YouTube 狀態。
- **不允許嵌入的影片**（錯誤 150 等）：電腦版會改用 YouTube 網頁播放，網頁版做不到，要換別的版本（官方 Topic 或別人上傳的）。
- **「找網路上的中文翻譯」通常找不到**：Bing、DuckDuckGo 等搜尋引擎會擋 Cloudflare 雲端的請求。可以改用 AI 翻譯、Google 翻譯、歌詞附的中文，或自己找好翻譯後用「自己貼上翻譯」。
- **右鍵查字典 → 長按歌詞**。點漢字、點正在唱的那行的單字一樣可以查。
- **資料**（歌曲清單、單字本、聽寫成績、AI 金鑰）存在手機瀏覽器裡，跟電腦版是分開的。可以用 設定 →「匯出與備份」把電腦版的備份檔匯入手機。
- **提醒備份**：手機可能清掉瀏覽器裡的資料。存了歌或單字 3 天還沒備份，或上次備份超過 14 天而且之後又改過，打開時上面會提醒。按「過幾天再說」一個星期內不再出現。iPhone 會開分享選單，選「儲存到檔案」。
- **AI 金鑰**只存在手機的瀏覽器；使用時經過你自己的雲端小幫手轉送給 AI 服務，小幫手不保存任何東西。

## 部署（放上網路，一次就好）

需要一個 **Cloudflare 免費帳號**（https://dash.cloudflare.com/sign-up）。免費方案每天 10 萬次請求，一個人用綽綽有餘。

### 方法一：在 Cloudflare 網站上連結 GitHub（推薦，不用打指令，之後改程式會自動更新）

1. 登入 Cloudflare → 左邊選單 **Compute (Workers) → Workers & Pages** → **Create** → **Import a repository**（匯入存放庫）。
2. 連結 GitHub 帳號，選 `a948712/kikiuta`。
3. 設定：
   - **Project name（Worker 名稱）**：`kikiuta`（要跟 `wrangler.toml` 裡的 `name` 一樣）
   - **Root directory / Path（根目錄）**：`web`
   - **Build command**：`npm run build`
   - **Deploy command**：`npx wrangler deploy`
   - 分支：放網頁版的分支（合併後就是 `main`）。建好後可以在 Worker 的 Settings → Builds → Production branch 改。
4. 按 **Deploy**。完成後網址是 `https://kikiuta.<你的帳號名>.workers.dev`。

### 方法二：從電腦上傳（Windows）

1. 電腦上要有 Node.js（電腦版已經裝過了）。
2. 打開 `web` 資料夾，點兩下 `deploy.bat`。
3. 第一次會跳出瀏覽器要你登入 Cloudflare、按「Allow」允許。
4. 跑完畫面會顯示網址 `https://kikiuta.<你的帳號名>.workers.dev`。

以後電腦版程式有改，再點一次 `deploy.bat` 就會更新網頁版。

### 建議：加一條「速率限制」防止被濫用（免費）

網頁版的轉送網址（歌詞、字典、翻譯、網頁抓取）只認自己網頁送來的請求，但懂程式的人可以假裝成你的網頁。
如果網址被別人知道、拿來大量使用，會用掉你 Cloudflare 的免費額度。建議加一條速率限制：

1. 需要先把 Worker 綁在**自己的網域**上（Worker → Settings → Domains & Routes → Add → Custom domain）。
   只用 `*.workers.dev` 網址的話無法加規則，額度用完時 Cloudflare 只會暫停服務、不會收費。
2. 進該網域 → **Security → Security rules（WAF）→ Rate limiting rules → Create rule**。
3. 條件選 **URI Path**，用「starts with」填 `/raw`、`/lrclib/`、`/jisho`、`/zh`、`/ytm`、`/ai/`（用 Or 連起來）。
4. 同一個 IP 每 10 秒超過 30 次就 **Block** 10 秒（免費方案可設一條規則）。

一個人正常使用遠遠不會碰到這個限制。

## 在手機上「加入主畫面」

- **iPhone（Safari）**：打開網址 → 下方「分享」按鈕 → **加入主畫面**。
- **Android（Chrome）**：打開網址 → 右上角 ⋮ → **加到主畫面**／**安裝應用程式**。

## 自己在電腦上測試

```
cd web
npm install
npm run dev
```
然後開 http://127.0.0.1:8787 （用瀏覽器的手機模式看手機版面）。
