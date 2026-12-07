# my-ai-workflow

讓 AI 寫程式時少讀不相關的檔案、少問不必要的問題、回報更簡短。一行指令就能把同一套做法裝到 Claude Code、Antigravity、Codex。

**適合誰**：每天用 AI 寫全端程式的工程師。

裝完會多這些東西：

- **一份全域規則**：告訴 AI 怎麼工作，例如用繁體中文回覆、只改需要的地方、有風險先問你、寫完自己跑檢查。每次對話都會自動生效。
- **6 個 Skills（指令）**：必裝 `/init-project`、`/diff-review`；選用 `/locate`、`/quick-fix`、`/mvp-spec`、`/commit`。只有你自己輸入才會執行，AI 不會自己跑。
- **選用 mod（只支援 Claude Code）**：美化終端機畫面（問題卡片、彩色狀態列、diff 收合、程式碼框），以及兩個守門功能（先用 codegraph 再搜尋、擋下讀取 `.env`）。

## 安裝

支援 macOS／Linux；Windows 請在 WSL 裡執行。建議先預演一次，看清楚會改哪些檔案（預演不會真的寫入）：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --dry-run
```

確認沒問題再正式安裝：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash
```

安裝時用方向鍵移動、空白鍵勾選、Enter 確認，選擇要裝到哪些工具、要裝哪些選用 Skills 和 mod。完整選項見 `bash setup.sh --help`。

裝好之後要**開新對話**才會生效。

## 第一次在專案使用

每個專案第一次用之前，要先讓 AI 認識這個專案：怎麼跑檢查、目錄怎麼分。依你的專案狀況選一種做法：

| 專案狀況 | 怎麼做 |
|---|---|
| 空資料夾，什麼都還沒有 | 跑 `/mvp-spec 專案一句話介紹，技術棧`。回答幾個問題、回 `OK` 後，會產生 `SPEC.md`（規格和任務清單），並建好初始專案（官方範本加上 lint、typecheck、test，不含任何功能）。最後會問要不要拆成任務卡（`docs/PLAN.md` 加上 `docs/tasks/`，一張卡做一個 commit；小功能可以不拆）。接著 `git commit`，**開新對話**跑 `/init-project`。 |
| 已有專案，還沒有規則檔 | 跑 `/init-project`。AI 會找出這個專案的指令並實際試跑，給你預覽，回 `OK` 才寫入。最後會問是不是團隊專案，是的話這個規則檔只留在你的電腦，不會進版控。 |
| 已有專案，規則檔是你自己寫的 | 跑 `/init-project`，選「直接合併更新原檔」。原檔會先備份，你原本寫的規則全部保留，只補上缺少的部分。 |
| 公司專案，規則檔已經放進版控 | 跑 `/init-project`，選「不動原檔，另存本機補充檔」。公司的規則檔一個字都不動，補充內容寫進 `CLAUDE.local.md` 這類本機檔，不會進版控，同事也看不到。 |

- 「規則檔」指的是專案根目錄的 `CLAUDE.md`（Claude Code）、`GEMINI.md`（Antigravity）、`AGENTS.md`（Codex）。
- `/init-project` 只處理**目前這個工具**的規則檔。同一個專案也用其他工具的話，要在那個工具裡再跑一次。
- 專案規則和這套工作流衝突時，以專案規則為準。

## 每天怎麼用

1. **告訴 AI 要做什麼**
   - 知道要改哪個檔案：用 `@檔名` 直接指給它看。
   - 不知道程式在哪裡：先用 `/locate`，例如 `/locate 結帳按鈕沒反應`。
   - 照 `SPEC.md` 做：例如 `實作 @SPEC.md Phase 1 的「Google 登入」，完成後把那一項勾起來`。AI 不會自己去讀 `SPEC.md`，要用 `@SPEC.md` 指給它看。
   - 有任務卡：直接說「請繼續實作」，AI 會照 `docs/PLAN.md` 做下一張卡，每張開新對話。
2. **AI 動手**：一般改動直接做；有風險的會先給你計畫，你回 `OK` 才做（見下一節）。
3. **AI 自己檢查**：寫完會跑 lint、typecheck 和相關測試，全部通過才算完成，再用 5 行內回報。測試失敗時，可以用 `/quick-fix` 貼上錯誤訊息。
4. **收尾**：想多一層檢查就開新對話跑 `/diff-review`，沒問題就 `git commit`，然後**開新對話**做下一件事。新對話不會帶著前面的內容，最省 Token。

## AI 什麼時候會停下來問你

一般功能、修 bug、改畫面、補測試，AI 會直接做。遇到下面這些情況，AI 會先給你 5 行內的計畫，等你回 `OK`：

- 改資料庫結構、加套件、刪檔案。
- 修改或刪除別人在用的 API 欄位、共用型別；動到登入、權限或金流計費。
- 可能拖慢效能（例如資料庫查詢次數暴增、呼叫昂貴的外部服務）、改資安設定、把個資寫進 log、新增排程或佇列工作。
- 要改既有測試的預期結果，或同一個錯誤修了 2 次還沒好。
- 有好幾種做法、而且選錯難以回頭時（架構、資料結構、對外介面），會列出 2 到 3 種讓你選，並標出推薦的那一種。

其他規則：

- 一律用簡短的繁體中文（台灣）回覆。
- 只改任務需要的地方，不順手重構。
- 有好幾種做法但選錯不難回頭時，直接選一個做，並在回報裡說明選了哪個。
- 修 bug 先看完整錯誤訊息，追到真正的根源再動手，回報時用一行說明原因。
- 跑檢查時，原本就壞掉、跟這次修改無關的測試或 lint 只回報、不去修。
- 找程式碼時只讀相關的片段；專案有 CodeGraph 索引（`.codegraph/`）時，查邏輯、呼叫關係、依賴一定先用它。已知檔案路徑、只改文件/設定/CSS、或找的是固定文字（錯誤訊息、i18n key）就直接搜尋。
- 不讀、不印出 `.env`、金鑰檔和環境變數。

規則原文見 [`global-rules.en.md`](global-rules.en.md)。規則用英文寫，AI 遵守得比較準。

## 6 個 Skills

| Skill | 做什麼 | 範例 |
|---|---|---|
| `/init-project` | 讓 AI 認識這個專案：找出 dev、build、lint、typecheck、測試指令並實際試跑，再寫進規則檔 | `/init-project` |
| `/diff-review` | commit 前檢查這次改了什麼：有沒有資安漏洞、邊界情況沒處理、前後端欄位對不上 | `/diff-review` |
| `/locate` | 在不熟的專案裡找程式碼，只列出最多 5 個「檔案:行號」，不改任何東西 | `/locate 結帳按鈕沒反應` |
| `/quick-fix` | 貼上錯誤訊息的最後約 10 行，找出原因，用最小的改動修好 | `/quick-fix TypeError: ...` |
| `/mvp-spec` | 新專案規劃：先問幾個關鍵問題，產出 50 行內的 `SPEC.md`；空資料夾還會建好初始專案；可選拆成任務卡 | `/mvp-spec 團購記帳網站，Next.js + Supabase` |
| `/commit` | 照固定格式 commit：前綴、標題加條列重點，寫出具體改了什麼（不寫「調整 plan-1」這種空泛內容），不加 AI 署名；只 commit 不 push | `/commit` |

> Codex 請把 `/` 換成 `$`，例如 `$init-project`。

## 選用 mod（只支援 Claude Code）

mod 是 Claude Code 的外掛。安裝時有勾選 Claude Code、而且電腦上有 `claude` 指令，才會出現 mod 選單。分成兩類：

**畫面類：只改終端機，桌面版畫面不變**

| mod | 效果 |
|---|---|
| `turn-cards` | 你的問題框成卡片，上面標示「你 #編號 · 時間」；太長的問題自動收合；每輪結尾加一條分隔線，寫出花了幾秒、改了哪些檔案；用 `/resume` 回到舊對話時編號和時間都還在 |
| `status-bar` | 彩色狀態列：模型與 effort、目前資料夾、git 分支（✓ 沒有未 commit 的修改、± 有）、上下文用量（綠、黃、紅表示離自動壓縮多近）、這次對話的花費 |
| `diff-view` | Claude 改檔時，diff 預設收合成一行摘要（加減幾行、改在第幾行），展開後是新樣式：每個檔案一張框、行號、淡色底、標出同一行裡改了哪幾個字。Claude Code 收成一行的指令群組（例如「Ran 1 shell command」）也加上展開按鈕 |
| `code-frame` | Claude 回答裡的程式碼區塊外面加一個淡色框，標頭寫語言和行數；框裡保留原本的語法上色 |

**守門類：改變 Claude 的行為，終端機與桌面版的 Code 分頁都生效**

| mod | 效果 |
|---|---|
| `codegraph-guard` | 專案有 `.codegraph/` 時，Claude 這一輪還沒用 codegraph 就要全專案搜尋程式碼，先擋一次並提醒它用 codegraph。再搜一次就放行，所以找錯誤訊息這類字面文字、或 codegraph 查不到時不會卡住 |
| `env-guard` | 擋下讀取 `.env`、`.env.local` 等檔案，以及 `printenv`、`env` 這類印出環境變數的指令；`.env.example` 照常可讀，用範本建立 `.env`（`cp .env.example .env`）也照常 |

- **全域規則還是要留著**：Codex、Antigravity 和桌面版的一般聊天不會載入 mod；守門 mod 只是規則的保險，不是取代。
- **你自己設定的狀態列優先**：`settings.json` 已經有 `statusLine` 時，`status-bar` 不會蓋掉它。
- **怎麼展開**：收合的地方（長問題、diff、指令群組）最後都有 `[ 展開 ]` 按鈕，用滑鼠點一下只打開那一個，再點 `[ 收合 ]` 收回；想一次打開整段對話的所有細節，照舊按 ctrl+o。
- mod 用 Claude Code 的 plugin 機制安裝，可以在 `/plugin` 裡看到，名稱後面會帶 `@my-ai-workflow`。檔案放在 `~/.config/my-ai-workflow/marketplace/`，不要手動刪除，要移除請用下面的移除指令。
- mod 用的 Claude Code 功能還在早期階段，Claude Code 改版後如果失效，畫面會回到原本的樣子，不會影響使用。

## 更新與移除

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --update
```

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --uninstall
```

- 更新只會換掉當初裝的規則、Skills 和 mod；你自己刪掉或改掉的，不會被加回來或蓋掉。新版本如果多了選用的 Skill 或 mod，更新完會列出來，想裝的話再跑一次一般安裝。
- 移除只會拿掉這套工作流加進去的東西；你自己寫的規則和同名 Skill 不會動。

> ⚠️ 第一次安裝時，原本就存在的規則檔會備份成 `<規則檔>.bak.orig`。移除時如果問你要不要用備份還原，要注意：**還原會蓋掉安裝後你對這個檔案的所有修改**。不確定就選 N，備份會保留下來。

## 機密資訊防護（.env）

全域規則已經要求 AI 不讀 `.env*`，但這只是叮嚀，AI 還是有可能讀到。Claude Code 使用者建議安裝 `env-guard` mod（見上一節），它會直接擋下，而且 `.env.example` 照常可讀。

不想裝 mod 的話，也可以自己把下面的設定加進 `~/.claude/settings.json`（`setup.sh` 不會自動改這個檔案）：

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)", "Bash(cat .env*)", "Bash(printenv*)", "Bash(env)"]
  }
}
```

- `.env.*` 也會擋到 `.env.example`，而且沒辦法開例外。
- Bash 規則只能擋常見的寫法，算是多一道關卡，不是完全封鎖。

## 常見問題

### 會不會動到我原本的全域規則？

不會。這套規則只寫在 `<!-- WORKFLOW_START -->` 到 `<!-- WORKFLOW_END -->` 之間，區塊外的內容一個字都不動。原本已經有內容的話，第一次安裝會先備份成 `.bak.orig`。

### 各工具的檔案放在哪裡？怎麼叫用 Skill？

| 工具 | 全域規則檔 | Skills 位置 | 叫用方式 |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `/<name>` |
| Antigravity | `~/.gemini/GEMINI.md` | `~/.gemini/config/skills/` | `/<name>` |
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `$<name>`（或輸入 `/skills` 挑選） |

### 本機補充檔（`*.local.md`）在各工具有什麼差別？

Claude Code 會自動讀 `CLAUDE.local.md`。Antigravity 的 `GEMINI.local.md`、Codex 的 `AGENTS.local.md` 則是靠全域規則提醒 AI 在對話開始時去讀，偶爾會漏讀，這時提醒它一句就好。

### 已經有同名的 Skill 怎麼辦？

安裝時會問你要跳過（預設）還是覆蓋；用 `--yes` 安裝時一律跳過。選覆蓋的話，原本的資料夾會先備份到 `~/.config/my-ai-workflow/backup/<工具>/<name>/`，移除時會問你要不要搬回來。

## 發佈新版（維護者）

在專案根目錄執行，選單會讓你選小修正（patch）、新功能（minor）、大改版（major）或自己輸入版本號：

```bash
bash scripts/release.sh
```

它會先檢查（在 main、改動都已 commit、跟 GitHub 同步、預演安裝全部項目、mod 測試），列出這次包含的 commit 讓你確認，再自動改 `VERSION`、commit、打 tag、把 main 和 tag 一起 push，最後等 GitHub 的自動檢查結果。任何檢查沒過就停下，什麼都不改。
