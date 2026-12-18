# 第二大腦網頁

用手機、平板、電腦打開同一個網址，就能：

- **上傳**：檔案（Markdown、文字、PDF、圖片）、拍照或直接貼文字，整理成 Obsidian 筆記存進私有筆記庫 `second-brain`。
  PDF 會讀完整份，全文另存在 `_attachments/fulltext/<檔名> 全文.md`（每頁一個「### 第 N 頁」），對話會搜尋全文，出處顯示書名和頁碼。比較早上傳的 PDF 可以在「設定 → PDF 全文」補上。
  **從網址做筆記**：在上傳頁貼網址就會自動讀。網站允許別的網頁讀取時，直接存原文、圖片原檔（`_attachments`）；不允許時（大部分網站）由設定裡的 AI 讀網址再整理：Gemini 用 URL context，Claude 用 web fetch。影片只存連結，YouTube 用 Gemini 時會整理影片重點。
  讀不到的情況：要登入或付費的網頁、擋機器讀取的網站、Google 文件／雲端硬碟、影片與音樂檔的內容、本機或內部網路網址；沒設 AI 金鑰時只能讀允許直接讀取的網站，其他只存連結。
- **中文問英文資料**：開了 AI 時，中文問題會先請 AI 補上英文關鍵字再搜尋，英文手冊也找得到。只用搜尋模式（沒有 AI）時，要用英文關鍵字問。
- **看原圖**：照片和圖片都存原檔不壓縮。點筆記裡的圖片會全螢幕顯示原圖，可以兩指縮放、拖曳、雙擊切換「符合畫面 / 原始大小」，也能下載原檔。書庫裡的圖片檔點了直接看原圖。
- **對話**：像聊天一樣一問一答，可以接著追問，回答會一個字一個字出現，回答中可以按 ■ 停止。用問句找筆記，每個答案都列出出處（哪一篇筆記、哪一段），點出處可以直接打開原文。筆記的 `source` 是網址時，出處會標出「🌐 來自 某網站」。平板橫放和電腦（寬度 900px 以上）的原文會在畫面右側打開，左邊對話不會被蓋住；手機則是全螢幕打開。
  - **語音輸入**：按輸入框旁的 🎤 用說的（中文）。說完停一下（預設 1.5 秒）就會自動送出，送出前會倒數，可以按「取消」；說話中按 🎤 會立刻送出，開始打字就不會自動送出。到「設定 › 語音輸入」可以關掉自動送出（改成說完再按一次 🎤、確認後才送）、調整停頓秒數，或打開「免手持」讓它回答完自動再聽下一句。Chrome、Edge（電腦、Android）和 Safari（Mac、iPhone、iPad）可以用；Firefox 不支援。第一次用時瀏覽器會問能不能用麥克風，要按允許。手機也可以直接用鍵盤上的 🎤 聽寫。
  - **對話紀錄**：電腦和平板橫放時，過去的問答常駐在對話左側，點一下就打開那段對話；手機或右側開著原文、畫面不夠寬時，改成按「🕘 對話紀錄」打開。按「＋ 新對話」重新開始，每段可以單獨刪除。紀錄只存在這台裝置的瀏覽器裡，換手機或電腦看不到。電腦按 Enter 送出、Shift+Enter 換行；手機和平板按 ↑ 送出。
- **書庫**：像圖書館一樣逛筆記。分類就是資料夾（00_Inbox 收件匣、10_Projects 專案、20_Areas 領域、30_Resources 資源、40_Archive 封存），點進去會像檔案總管一樣列出子資料夾和筆記；也可以切到「依標籤」，或用書名（檔名）找。右上可以切換「圖示」或「詳細資料」（名稱、日期、類型、標籤、大小，點欄位標題排序）。有子類別的類別前面有 ▶，點了在原地展開子類別，可以一層層往下展開。
  - 類別可以新增（含子類別）、改名、刪除。改名會把資料夾裡的檔案一起搬過去，筆記裡用路徑寫的連結也會跟著改；一般的 `[[筆記名]]` 連結靠檔名，不受影響。刪除類別不會刪筆記，裡面的檔案會移到 00_Inbox 收件匣。
  - 每筆資料右邊的「⋯」可以**移動**或**刪除**（電腦也可以按右鍵）。按「☑ 選取」或在手機、平板上長按資料，可以一次選好幾份，再用下方的工具列移動或刪除。移動時檔名不變，其他筆記裡用路徑寫的連結和圖片會跟著改，白板也會記住新位置。刪除前會列出要刪的檔案、提醒有哪些筆記連到它，只被它用到的附件可以勾選一起刪；還有別的筆記用到的附件會留著。刪掉的檔案可以到 GitHub 上 second-brain repo 的 Commits 頁面找回原本的內容。
  - 五個預設類別的資料夾不能改名或刪除（上傳、白板和 AI 分類都靠它們），但可以改顯示名稱，存在筆記庫的 `.secondbrain/library.json`，每台裝置都看得到。
- **白板**：用手指、觸控筆或滑鼠手寫筆記，存成圖片和一篇筆記，之後可以再打開繼續寫。存檔時可以選放在哪個類別或子類別（也能當場新增子類別），並自訂檔名；同名時會先問要不要覆蓋。改檔名或換類別時，白板圖片和其他筆記裡的連結會跟著更新。

網址：<https://geraldwang-spec.github.io/second-brain-app/>

## 第一次使用

1. 在 GitHub 建一個 **Fine-grained token**：
   Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token。
   - Repository access：Only select repositories → 只選 `second-brain`
   - Permissions → Repository permissions → **Contents：Read and write**
   - 設定到期日
2. 打開網頁的「設定」，GitHub 帳號填 `geraldwang-spec`，貼上 token，按「儲存並測試連線」。
3. （選填）選一個 AI 並貼上金鑰。有金鑰時，對話會由 AI 整理成答案，並把「筆記裡寫的」和「一般知識補充」分開；上傳時也能自動產生標題、三行摘要和標籤，白板可以把手寫轉成文字。沒有金鑰也能用：對話會列出最相關的筆記段落和出處。
   - **Gemini（免費額度）：** 到 Google AI Studio 按「Get API key」建立金鑰。免費方案有每分鐘和每天的次數上限，而且送出的內容（問題和搜尋到的筆記段落）可能被 Google 用來改進產品。
   - **Claude（付費）：** 到 platform.claude.com 建立金鑰，用量由 Anthropic 收費。
4. 手機或平板想要像 App 一樣打開：在瀏覽器選「加入主畫面」。

每台裝置都要各自貼一次 token。

## 隱私與安全

- 這個 repo 是公開的，只放網頁程式碼，**不含任何筆記、token 或金鑰**。筆記都在私有的 `second-brain`。
- token 和金鑰只存在你那台裝置的瀏覽器（localStorage），網頁直接連到 `api.github.com`、`api.anthropic.com` 和 `generativelanguage.googleapis.com`，不經過其他伺服器。
- 網頁設了 Content Security Policy，只允許連到上面這些網址，也只執行這個 repo 自己的程式。
- 在公用電腦用完，到「設定」按「清除這台裝置的設定」。

## 運作方式

- 純靜態網頁，沒有後端、沒有建置步驟，GitHub Pages 直接提供。
- 打開時用 GitHub API 讀取筆記庫的檔案清單，筆記內容依檔案的 sha 快取在瀏覽器（IndexedDB），之後只下載有變動的筆記。
- 搜尋在瀏覽器裡做：依標題切段，用 BM25 排序，中文用單字加雙字切詞，標題、標籤與段落標題加權。
- 存檔用 Git Data API，一次存檔就是一個 commit；如果 Obsidian 那邊剛好也推了東西，會自動重抓再試。
- 新筆記放 `00_Inbox/`，檔名 `YYYY-MM-DD 標題.md`，帶 type/status/tags 屬性和三行摘要，相關筆記用 `[[連結]]`。
- 白板存成 `_attachments/whiteboards/<id>.png`（給 Obsidian 看）和 `<id>.json`（給網頁再編輯），筆記嵌入那張圖。

| 檔案 | 用途 |
|---|---|
| `index.html`、`css/app.css` | 版面，手機是底部選單，寬螢幕是左側選單，支援深色模式 |
| `js/app.js` | 分頁切換、狀態列、離線快取註冊 |
| `js/github.js` | GitHub API：讀檔、一次 commit 多個檔案 |
| `js/vault.js` | 筆記庫快取與搜尋索引 |
| `js/search.js` | 切段與 BM25 搜尋 |
| `js/notes.js` | 筆記格式、屬性、檔名 |
| `js/ai.js`、`js/gemini.js` | Claude 或 Gemini（回答、整理筆記、手寫轉文字） |
| `js/categories.js` | 類別（資料夾）新增、改名、刪除要改哪些檔案 |
| `js/fileops.js` | 書庫移動、刪除資料要改哪些檔案（連結改寫、附件是否還被用到） |
| `js/chat.js`、`js/library.js`、`js/upload.js`、`js/whiteboard.js`、`js/settings.js` | 五個分頁 |
| `sw.js`、`manifest.webmanifest` | 加入主畫面與離線開啟 |
| `vendor/` | marked、DOMPurify、pdf.js、Anthropic SDK（授權見 `vendor/THIRD_PARTY_NOTICES.md`） |

## 開發

```
npm test
```

在本機預覽：在這個資料夾執行 `python3 -m http.server`，打開 <http://localhost:8000>。
