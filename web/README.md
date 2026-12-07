# Kikiuta 聴き歌 網頁版（手機可用）

用手機瀏覽器打開就能用，也可以「加入主畫面」變成像 App 一樣的圖示。
畫面跟電腦版是**同一份程式**（`../src`），網頁版只多了這個資料夾：

| 檔案 | 用途 |
|---|---|
| `worker.js` | 雲端小幫手：轉送歌詞（LRCLIB）、字典（Jisho）、Google 翻譯、YouTube 搜尋、翻譯文章、AI。手機瀏覽器不能直接抓別的網站，所以要它 |
| `static/web.js` | 轉接層：把電腦版呼叫「本機伺服器」的地方改成呼叫雲端小幫手；長按歌詞＝右鍵查字典；iPhone 的全螢幕 |
| `static/mobile.css` | 手機版面（寬度 820px 以下才套用，電腦瀏覽器打開還是原本的樣子） |
| `static/manifest.webmanifest`、`static/sw.js`、圖示 | 加入主畫面（PWA） |
| `build.js` | 把以上組成 `public/` 資料夾 |

## 跟電腦版不一樣的地方

- **YouTube 登入**：網頁版不能在程式裡登入。播放器用的是手機瀏覽器本身的 YouTube 狀態。
- **不允許嵌入的影片**（錯誤 150 等）：電腦版會改用 YouTube 網頁播放，網頁版做不到，要換別的版本（官方 Topic 或別人上傳的）。
- **「找網路上的中文翻譯」通常找不到**：Bing、DuckDuckGo 等搜尋引擎會擋 Cloudflare 雲端的請求。可以改用 AI 翻譯、Google 翻譯、歌詞附的中文，或自己找好翻譯後用「自己貼上翻譯」。
- **右鍵查字典 → 長按歌詞**。點正在唱的那行的單字一樣可以查。
- **資料**（歌曲清單、單字本、聽寫成績、AI 金鑰）存在手機瀏覽器裡，跟電腦版是分開的。可以用 ⚙設定 →「匯出與備份」把電腦版的備份檔匯入手機。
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
