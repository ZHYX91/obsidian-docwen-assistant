# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant 將 Obsidian 連接到本機安裝的 [DocWen · 博文簡記](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.zh-TW.md)。需要 Windows 或 Linux、Obsidian 1.12.7 以上及 DocWen 0.23.0 (Windows) / 0.17.0 (Linux) 或更新的穩定版本。

> **必須安裝 DocWen 本體。** 請從 [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) 安裝相容版本，或完整解壓縮 [DocWen Releases](https://github.com/ZHYX91/docwen/releases) 提供的 ZIP 可攜版。

## 使用要求與相容性

需要 Windows 或 Linux 桌面版 Obsidian 1.12.7 以上版本。Linux 上的所有匯出都需要 x64，以及能安全建立結果的檔案系統；只匯出一份 Word 或 Excel 檔案也一樣。

Windows 商店版可透過 `docwen.exe` 別名自動偵測。手動連線時，可選擇解壓縮後的資料夾或執行檔：Windows 選 `DocWen.exe` / `DocWenCLI.exe` 其中之一，Linux 選 `DocWen` / `DocWenCLI` 其中之一。連線檢查若提示升級，請更新 DocWen 後重試。仍可單獨開啟 DocWen 桌面程式。

**將 Markdown 匯出為 Word 需要支援 Machine 2.1 的博文簡記。** 即使通過連線檢查，仍可能需要更新。看到提示後，請更新博文簡記再試。

## 安裝

### 安裝 DocWen 與外掛

1. Windows 可從 [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) 安裝相容的 DocWen 0.23.0 或更新版本，或從 [DocWen Releases](https://github.com/ZHYX91/docwen/releases) 下載並完整解壓縮 Windows 可攜版。Linux x64 請從同一頁面下載並解壓縮 Linux 套件。
2. 在 Obsidian 設定中開啟**第三方外掛程式 → 瀏覽**，搜尋 DocWen Assistant 並按下**安裝**。手動安裝時，從[外掛發行頁](https://github.com/ZHYX91/obsidian-docwen-assistant/releases)下載 `docwen-assistant-x.y.z.zip`，將 `main.js`、`manifest.json`、`styles.css` 複製到 `<Vault>/.obsidian/plugins/docwen-assistant/`。
3. 手動安裝後重新啟動 Obsidian，然後在**第三方外掛程式**中啟用 DocWen Assistant。
4. Windows 商店版可自動偵測。Windows 可攜版與 Linux 使用者請開啟 **設定 → DocWen Assistant → 一般**，選擇**手動選擇安裝位置**，再選取解壓縮後的資料夾或執行檔。

**試著匯出一份 Word 文件** 開啟一篇 Markdown 筆記，再開啟助手側欄。按下**匯出為 Word**，選好儲存資料夾，確認匯出。到該資料夾開啟 DOCX 即可，原筆記會保留。

### 更新時保留設定

手動更新時只替換 `main.js`、`manifest.json` 和 `styles.css`。保留 `data.json` 才能保留設定；只有想重設設定時才刪除。外掛資料夾名稱保持為 `docwen-assistant`。

啟動時不會改寫設定。首次儲存舊版設定的變更前，助手會在本機為目前的儲存庫保留並驗證復原副本。若無法儲存，請保留原檔並依照[復原步驟](../architecture.zh-CN.md#设置升级与恢复)處理。

## 功能

- 在博文簡記中開啟目前檔案，或切換至已開啟的視窗。
- 匯出 Word、Excel、Markdown，並明確選擇輸出資料夾；
- 新增或移除 Markdown 標題編號；
- 在 Obsidian 側邊欄校對 Markdown；
- 檢查 DocWen 連線及使用檔案右鍵選單命令。

## 使用

**先確認目前檔案支援哪些操作。** 匯出命令由檔案內容和本機 DocWen 提供的功能決定是否顯示；匯出會在指定目錄儲存獨立輸出，校對不會改動筆記。**新增／移除標題編號會修改 Markdown 原文**，寫入前會核對目前編輯器或已儲存檔案的內容；同一路徑有多個無法唯一判定的編輯器時會停止。

點擊左側圖示，或執行「開啟 DocWen Assistant 側欄」命令，即可開啟或聚焦助手側欄。未開啟檔案或尚未設定 DocWen 時也可開啟。

側欄在同一頁中將操作放在上方、校對放在下方：

- **操作**會列出可用的匯出格式，並提供**開啟博文簡記**和**在博文簡記中開啟**。寬側欄顯示兩欄按鈕，窄側欄顯示一欄。沒有本機檔案時，仍可開啟博文簡記。
- **校對**：跟隨目前的 Markdown 筆記。按下**開始校對**或**重新校對**執行檢查；執行時同一位置提供取消按鈕，排序按鈕位於旁邊。其他檔案類型不能校對。

切換筆記只更新顯示，不會自動開始校對。目前正文（包括尚未儲存的編輯）與已知校對設定仍一致時，側欄會還原已有結果；否則提示尚未校對或需要重新校對。另一篇筆記延遲傳回的結果不會覆蓋目前筆記的顯示。

最近結果保存在目前 Vault 有容量限制的記憶體快取中。關閉並重新開啟側欄可以還原；重新載入插件或重新啟動 Obsidian 後清空，不寫入筆記或 `data.json`。關閉側欄會取消它正在執行的校對。如果在 Assistant 外部修改 DocWen 的詞庫或設定，請按下**重新校對**；這些變化不一定能自動偵測。

在檔案上按右鍵，開啟 **DocWen** 子選單，即可查看這個檔案可用的匯出、校對和標題編號功能。若要檢查連線，請在命令面板選「檢查 DocWen 連線」。也可以選擇「啟動 DocWen · 博文簡記」單獨開啟桌面應用程式。

若出現範本或轉換預設選項，先完成選擇，再指定輸出目錄。確認來源檔案、格式、儲存位置和本次選項後，按下**匯出**。確認視窗使用本次工作已取得的設定，取消不會開始轉換。DocWen 傳回單一 DOCX 或 XLSX 時，直接儲存在所選目錄；Markdown 和組合輸出仍使用獨立結果資料夾，保留圖片與附件。完成後可在通知中選擇**開啟結果資料夾**，既有檔案與資料夾不會被覆寫；此操作會開啟輸出所在的資料夾。

在檔案清單中選取多篇 Markdown 筆記，按右鍵選擇「**將選取的筆記合併匯出為 Word**」，再選擇範本和輸出資料夾。單篇和合併匯出都會先由博文簡記分析原文，列出範本需要的圖片和連結。助手核對引用後，請檢查合併順序、外部圖片數量和匯出警告。確認後，博文簡記會產生一個 DOCX 檔案。

合併順序由 Obsidian 提供。如需調整，請取消後重新選取筆記。範本欄位只取自第一篇筆記。如需保留各篇筆記的欄位，請分別匯出。

## 螢幕截圖

桌面介面範例。校對範例使用合成筆記。

### 校對側邊欄

依行或規則檢查問題，並跳回對應的來源範圍，不改寫筆記。

![DocWen 校對側邊欄](../assets/docwen-assistant-proofread-en.png)

### 校對設定

在圖示的**校對**分頁中選擇檢查項目。DocWen 安裝選擇與連線檢查位於獨立的**一般**分頁。

![校對設定](../assets/docwen-assistant-settings-en.png)

### 匯出檔案

選擇輸出格式、確認本次設定，再指定結果的儲存位置。

![DocWen Assistant 匯出檔案](../assets/docwen-assistant-export-en.png)

## 設定

匯出 Word 前，請在 **DocWen → 設定 → 解析 Markdown**啟用需要的**輸入擴充**。新安裝時預設關閉，也可選擇輸入方向的 **使用 Obsidian 擴充預設**。

| 筆記內容或操作 | DocWen 對應設定 |
| --- | --- |
| Structural Tables 合併儲存格 | Structural Tables 輸入擴充 |
| Number Suite 題註與交互參照 | 題註與交互參照輸入擴充 |
| H7–H9 標題／類型化尾註 | 相應的標題／尾註輸入擴充 |
| Word 轉回擴充 Markdown | **設定 → 產生 Markdown**: 相應的輸出擴充 |

即使未安裝 Number Suite，Word 匯出也能讀取 Markdown 中的相關語法。輸出編號由 DocWen 選項決定，不直接複製 Number Suite 的純顯示編號。獨立的「新增／移除標題編號」命令會修改來源筆記，匯出不會。

設定分為四頁：一般、轉為 Markdown、轉為 Word、校對。每頁都有相關說明，分頁也可水平捲動。介面語言預設「跟隨 Obsidian」，也可以在「一般」頁手動選擇。Windows 的 Microsoft Store 版可自動偵測；Linux 與 Windows 可攜版需要手動選擇安裝位置。可用方向鍵及 Home/End 切換分頁。

介面語言只改變 Assistant 本身的文字與版面。轉換語言、範本與 OCR 由工作選項及 DocWen 設定控制。

更新 DocWen 後若找不到預期格式，先在命令面板執行「檢查 DocWen 連線」，再在側欄的「操作」區域選擇「重新整理可用匯出格式」，重新載入目前檔案可用的格式。

## 限制

- 將 Markdown 匯出為 Word 時，可使用 PNG、JPEG、GIF、BMP 和 WebP 圖片。嵌入 SVG 或 ICO 會中止匯出。圖片合計上限為 6 MB（6,000,000 位元組），重複引用同一張圖片只計算一次。
- 若檔案在處理期間變更，請先檢查目前的檔案再重新操作。若通知顯示無法確認是否已寫入，請先到所選的輸出資料夾查看檔案是否已經產生，再決定是否重試。

Word 往返轉換有保真範圍：可轉回受支援的可見內容，但不能視為 Markdown 原文的精確備份。未支援的語法、嵌入筆記展開與部分版式可能無法保留；請保留來源筆記並檢查轉回的文件。

## 隱私與安全性

文件留在你的電腦上。匯出、校對和標題編號時，外掛會將所選檔案的暫存副本交給本機 DocWen。若筆記只在一個對應的編輯器中開啟，副本也會包含尚未儲存的文字。只處理筆記明確引用的圖片，不會掃描 Vault 尋找無關檔案，也不會上傳文件。

查詢可用的匯出格式時，外掛會檢查已儲存檔案的暫存副本。選擇**在博文簡記中開啟**時，外掛會將原始檔案的本機路徑交給桌面應用程式。

匯出寫入你選擇的目錄，校對不修改筆記。標題編號只有在原筆記仍位於原路徑且正文未變時才寫回；處理期間若重新命名或替換了筆記，請對目前筆記重新執行。外掛設定不儲存商店套件安裝路徑。開發者可參閱[整合說明](../cli-integration.md)。

## 搭配其他外掛

<details>
<summary>哪些操作會更動我的筆記？</summary>

| 專案與用法 | 顯示、原文修改與輸出 |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.zh-TW.md) | 產生轉換後的檔案。輸入擴充解讀原文語法，匯出設定控制輸出及其編號。 |
| [DocWen Assistant](../product-requirements.zh-CN.md) | 匯出會儲存獨立輸出，校對僅讀取內容；明確執行標題編號操作時會修改原始 Markdown。 |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.zh-TW.md) | 日曆與任務檢視讀取索引。勾選任務或調整日期會更新原始 Markdown，建立操作會新增筆記。 |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.zh-TW.md) | 候選設定改變選單。重排或移動值會修改相關 YAML 清單，也可能把非文字值轉成字串。 |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.zh-TW.md) | 規則篩選分析結果，或改變參與分析的圖連線；不會重寫筆記中的連結。 |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.zh-TW.md) | 檢視顯示節點結構。建立、移動、重新命名、合併和刪除操作會改動筆記、資料夾或結構屬性。 |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.zh-TW.md) | 虛擬編號改變顯示。單篇筆記的設定會儲存屬性；寫入、移除或重新編號會修改標題文字。 |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.zh-TW.md) | 查看表格和外觀範例不修改筆記。編輯表格會寫入 Markdown，轉換為 Base 會建立記錄檔案。 |

</details>

## 開發

使用 Node.js 24.19.0 與 npm 11.17.0。執行 `npm ci`、`npm run check` 和 `npm run release`。執行時原始碼位於 `src/`，測試位於 `tests/`；產生的 `dist/` 與 `release/` 不是原始碼。

穩定文件：[產品需求](../product-requirements.md) · [UX 規格](../ux-spec.md) · [架構](../architecture.md) · [測試策略](../testing-strategy.md)

儲存庫治理：[變更記錄](../../CHANGELOG.md) · [貢獻指南](../../CONTRIBUTING.md) · [安全性](../../SECURITY.md)

## 支援

在 Obsidian 內需要協助時，開啟**一般 → 說明**，選擇**使用指南**或**回報問題**。

- 使用疑問、錯誤回報和建議請提交至 [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose)。
- Obsidian 以外的轉換、OCR、校對或 CLI 行為請提交到 [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues)。
- 漏洞和敏感安全問題僅透過 [GitHub 私密漏洞回報表單](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new)提交。
- 僅儲存庫擁有者和受邀協作者可提交提取要求（PR）。

公開發布前請移除私人文件內容、檔案和 Vault 路徑、CLI 記錄、執行檔位置及認證資訊。

## 授權

MIT © ZhengYX
