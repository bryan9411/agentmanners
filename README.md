# my-ai-workflow

讓 AI 寫程式時少讀不相關的檔案、少問不必要的問題、回報更簡短。一行指令就能把同一套做法裝到 Claude Code、Antigravity、Codex。

適合每天用 AI 寫全端程式的工程師。

## 裝完會多什麼

| 項目 | 內容 | 支援的工具 |
|---|---|---|
| 全域規則 | 規範 AI 怎麼工作：用繁體中文回覆、只改需要的地方、有風險先問你、寫完自己跑檢查。每次對話自動生效 | 三種都支援 |
| Skills（指令） | 必裝 `/init-project`、`/diff-review`；選用 `/locate`、`/quick-fix`、`/mvp-spec`、`/commit`。只有你輸入才會執行 | 三種都支援 |
| mod（選用） | 美化終端機畫面，以及兩個守門功能 | 只有 Claude Code |

## 安裝

支援 macOS、Linux；Windows 請在 WSL 裡執行。

| 步驟 | 指令 |
|---|---|
| 1. 先預演，看會改哪些檔案（不會真的寫入） | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash -s -- --dry-run` |
| 2. 正式安裝 | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash` |
| 3. 開新對話 | 裝好後要開新對話才會生效 |

安裝時會依序出現三個選單：要裝到哪些工具、選用 Skills、選用 mod。

| 按鍵 | 作用 |
|---|---|
| ↑ ↓ | 移動 |
| 空白鍵 | 勾選／取消 |
| a | Skills、mod 選單全選／全部取消（最上面也有一列「全選」可以勾） |
| Enter | 確認（選用項目不需要的話直接按 Enter 跳過） |
| q | 取消安裝 |

完整選項請看 `bash setup.sh --help`。

## 第一次在專案使用

每個專案第一次使用前，要先讓 AI 認識這個專案（怎麼跑檢查、目錄怎麼分）。

| 專案狀況 | 怎麼做 |
|---|---|
| 空資料夾 | 跑 `/mvp-spec 專案一句話介紹，技術棧` → 回答幾個問題 → 回 `OK`。會產生 `SPEC.md` 並建好初始專案（官方範本＋lint、typecheck、test）。之後 `git commit`，**開新對話**跑 `/init-project` |
| 已有專案，沒有規則檔 | 跑 `/init-project`。會找出專案的指令並實際試跑，預覽後回 `OK` 才寫入；如果是團隊專案，規則檔只留在你的電腦，不進版控 |
| 已有專案，規則檔是你自己寫的 | 跑 `/init-project`，選「直接合併更新原檔」。原檔會先備份，只補上缺少的部分 |
| 公司專案，規則檔已在版控裡 | 跑 `/init-project`，選「不動原檔，另存本機補充檔」。補充內容寫進 `CLAUDE.local.md` 這類檔案，不進版控 |

- 規則檔是專案根目錄的 `CLAUDE.md`（Claude Code）、`GEMINI.md`（Antigravity）、`AGENTS.md`（Codex）。
- `/init-project` 只處理目前這個工具的規則檔，其他工具要各自再跑一次。
- 專案規則跟這套工作流衝突時，以專案規則為準。

## 每天怎麼用

| 情況 | 做法 |
|---|---|
| 知道要改哪個檔案 | 用 `@檔名` 指給 AI 看 |
| 不知道程式在哪裡 | `/locate 結帳按鈕沒反應` |
| 照規格做 | `實作 @SPEC.md Phase 1 的「Google 登入」，完成後把那一項勾起來`（AI 不會自己讀 `SPEC.md`，要用 `@` 指給它） |
| 有任務卡 | 說「請繼續實作」，AI 會照 `docs/PLAN.md` 做下一張卡 |
| 測試失敗 | `/quick-fix` 加上錯誤訊息 |
| 改完想多檢查一次 | 開新對話跑 `/diff-review` |
| 要 commit | `/commit`（或自己 `git commit`） |
| 做下一件事 | **開新對話**，最省 token |

AI 寫完會自己跑 lint、typecheck 和相關測試，全部通過才算完成，再用 5 行內回報。

## AI 什麼時候會先問你

| 直接做 | 先給 5 行內的計畫，等你回 `OK` |
|---|---|
| 一般功能、修 bug、改畫面、補測試 | 改資料庫結構、加套件、刪檔案 |
| 有好幾種做法但選錯不難回頭：直接選一個，回報時說明 | 有好幾種做法而且選錯難以回頭（架構、資料結構、對外介面）：列出 2 到 3 種讓你選 |
| 原本就壞掉、跟這次無關的測試：只回報不修 | 修改或刪除別人在用的 API 欄位、共用型別；動到登入、權限、金流計費 |
| | 可能拖慢效能、改資安設定、把個資寫進 log、新增排程或佇列工作 |
| | 要改既有測試的預期結果，或同一個錯誤修了 2 次還沒好 |

其他規則：

| 規則 | 內容 |
|---|---|
| 語言 | 一律用簡短的繁體中文（台灣）回覆 |
| 修改範圍 | 只改任務需要的地方，不順手重構 |
| 修 bug | 先看完整錯誤，追到根源再改，回報時用一行說明原因 |
| 找程式碼 | 只讀相關片段；專案有 `.codegraph/` 時，查邏輯、呼叫關係、依賴先用 CodeGraph；找錯誤訊息這類固定文字就直接搜尋 |
| 機密 | 不讀、不印出 `.env`、金鑰檔和環境變數 |

規則原文見 [`global-rules.en.md`](global-rules.en.md)（用英文寫，AI 遵守得比較準）。

## Skills

| Skill | 用途 | 範例 |
|---|---|---|
| `/init-project` | 找出專案的 dev、build、lint、typecheck、測試指令並試跑，寫進規則檔 | `/init-project` |
| `/diff-review` | commit 前檢查改動：資安漏洞、沒處理的邊界情況、前後端欄位對不上 | `/diff-review` |
| `/locate` | 在不熟的專案找程式碼，列出最多 5 個「檔案:行號」，不改任何東西 | `/locate 結帳按鈕沒反應` |
| `/quick-fix` | 貼上錯誤訊息最後約 10 行，找出原因並用最小改動修好 | `/quick-fix TypeError: ...` |
| `/mvp-spec` | 新專案規劃：產出 50 行內的 `SPEC.md`；空資料夾會建好初始專案；可拆成任務卡 | `/mvp-spec 團購記帳網站，Next.js + Supabase` |
| `/commit` | 照固定格式 commit：前綴、具體的標題、條列重點；不寫「調整 plan-1」這種空泛內容，不加 AI 署名；只 commit 不 push | `/commit` |

前兩個必裝，其他選用。Codex 請把 `/` 換成 `$`，例如 `$init-project`。

## mod（只支援 Claude Code）

有勾選 Claude Code、而且電腦上有 `claude` 指令，安裝時才會出現 mod 選單。

**畫面類：只改終端機，桌面版畫面不變**

| mod | 效果 |
|---|---|
| `turn-cards` | 你的問題框成卡片，標示「你 #編號 · 時間」；太長的問題自動收合；AI 工作中，轉圈那一行即時顯示讀了幾個檔、搜了幾次、跑了幾個指令、改了幾個檔；每輪結尾一條分隔線，寫出花費秒數、查了幾次 CodeGraph（有裝 `codegraph-guard` 時也寫出擋下幾次全專案搜尋），以及這一輪用掉的 Token（↑送出 ↓輸出）和估計花費；用 `/resume` 回到舊對話時，編號和時間都還在；不是你打的訊息（背景任務完成、`/loop` 排程、子代理或其他對話傳來、手機遠端）上面加一行淡色小標說明來源，內容照原樣；斜線指令的多行輸出（如 `/reload-plugins`）加圓角框與指令名稱，一行的前面加指令名稱，出錯加紅框，`/context` 這類已經有顏色的照原樣 |
| `status-bar` | 彩色狀態列：模型與 effort、資料夾、git 分支（✓ 沒有未 commit 的修改、± 有）、上下文用量（綠、黃、紅；用到 70% 起多一段「⚠ 建議開新對話」，85% 起變紅）、方案 5 小時／7 天用量與重設倒數、對話花費 |
| `diff-view` | 改檔的 diff 預設收合成一行摘要，展開後有行號、淡色底、標出改了哪幾個字；指令改到的檔案也一樣，每個檔一行摘要；「Ran 1 shell command」這類指令群組也能單獨展開（展開後每個指令顯示說明、縮成一行的指令、前 6 行輸出與改到的檔案；改檔、讀檔、MCP 工具也各縮成一行加結果摘要；ctrl+o 才看完整內容；指令執行中只顯示說明、經過秒數和縮成一行的指令），而且行尾標出成功（✓，有測試結果時寫出幾個通過）或失敗（✗、exit code 和第一行原因）；收合的群組改寫成中文摘要（如「改 2 檔 +114 · 跑 1 指令」）；單獨一列的 Skill、子代理、MCP 工具、網路搜尋縮成一行標題，結果收合成一行摘要；子代理執行中顯示說明、經過秒數、讀了幾個檔、跑了幾個指令，下一行是它正在做的事；失敗的指令與其他工具加上紅框（自己拒絕的不算）；exit code 是 0 但測試其實失敗（如 `npm test \| tail`）也算失敗 |
| `code-frame` | 回答裡的程式碼區塊加上框，標出語言和行數，保留語法上色 |
| `reply-style` | 回答排版美化：標題加色條與細線、行內程式碼加底色、檔案路徑加底線、清單符號上色；「注意／警告／提示／建議」開頭的引用變成彩色框，表格加框，結尾的問句加亮。程式碼區塊不動，複製出來仍是原文 |
| `turn-notify` | 一輪做超過 60 秒才完成、有指令最後仍失敗、或做超過 60 秒後停下來問你問題時，發一則只講重點的系統通知，如「✓ 完成: 幫我跑 release.sh 發 v1.9.0」「✗ 沒完成: 修正登入錯誤（測試 2 個失敗）」「❓ 在問你: 要用哪個資料庫？」；有裝 Blast Radius mod 時，它擋下指令等你按確認也會立刻通知。中途失敗、後來修好的不算失敗；按 Esc 中斷的不通知；權限詢問與閒置等待，Claude Code 本身就會通知，不重複發 |

畫面類 mod 共用一套配色：深色終端機用 Catppuccin Mocha，淺色用 Latte（字色調深，淺底上也看得清楚）。預設跟著 Claude Code 的主題（`/theme`）自動選；Claude Code 選「auto」時改看終端機的背景色，看不出來就用深色。想固定一種，跑 `--config` 選單，或自己建立 `~/.config/my-ai-workflow/theme.json`，內容寫 `{"theme": "latte"}`（或 `"mocha"`、`"auto"`）。用 `/theme` 換主題時立刻套用；改 `theme.json` 則要重開對話或輸入 `/reload-plugins`。

**守門類：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效**

| mod | 效果 |
|---|---|
| `codegraph-guard` | 專案有 CodeGraph 索引（`.codegraph/codegraph.db`）時，AI 還沒用 CodeGraph 就全專案搜尋，先擋一次並提醒；再搜一次就放行，不會卡住 |
| `env-guard` | 擋下讀取 `.env` 類檔案和 `printenv`、`env` 這類指令；`.env.example` 照常可讀，`cp .env.example .env` 也照常 |

| 你可能想知道 | 說明 |
|---|---|
| 通知太多或太少 | 跑 `--config` 選單調整；或自己建立 `~/.config/my-ai-workflow/notify.json`，寫 `{"seconds": 120}` 改門檻秒數，寫 `{"enabled": false}` 關閉；通知出不來時，到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知 |
| 怎麼展開收合的內容 | 用滑鼠點 `[ 展開 ]`，只打開那一個，再點 `[ 收合 ]` 收回；ctrl+o 則一次展開整段對話 |
| 裝了守門 mod，全域規則還要嗎 | 要。Codex、Antigravity 和桌面版一般聊天不會載入 mod，守門 mod 只是規則的保險 |
| 我已經有自己的狀態列 | `settings.json` 已經設定 `statusLine` 時，`status-bar` 不會蓋掉它 |
| 在哪裡看已安裝的 mod | Claude Code 裡輸入 `/plugin`，名稱後面帶 `@my-ai-workflow` |
| 檔案放在哪裡 | `~/.config/my-ai-workflow/marketplace/`，不要手動刪除，要移除請用下面的移除指令 |
| Claude Code 改版後失效怎麼辦 | mod 用的功能還在早期階段；失效時畫面會回到原本的樣子，不影響使用。跑 `--doctor` 可以查出是哪個 mod 不相容，以及規則區塊、Skills、`theme.json`、`notify.json` 有沒有問題 |

## 更新與移除

| 要做什麼 | 指令 |
|---|---|
| 更新 | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash -s -- --update` |
| 健康檢查（只讀，不改任何檔案） | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash -s -- --doctor` |
| 改 mod 設定（配色、通知門檻、啟用或停用 mod） | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash -s -- --config` |
| 新增選用 Skill 或 mod | 再跑一次一般安裝，在選單勾選；已裝的不會重複安裝 |
| 移除 | `curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh \| bash -s -- --uninstall` |

| 項目 | 更新 | 移除 |
|---|---|---|
| 這套工作流裝的規則、Skills、mod | 換成新版 | 全部拿掉 |
| 你自己寫的規則、同名 Skill | 不動 | 不動 |
| 你自己刪掉或改掉的項目 | 不會加回來或蓋掉 | 不動 |
| 新版本多出的選用項目 | 更新完列出來，不會自動安裝 | — |

> ⚠️ 第一次安裝時，原本就有的規則檔會備份成 `<規則檔>.bak.orig`。移除時如果問要不要用備份還原：**還原會蓋掉安裝後你對這個檔案的所有修改**。不確定就選 N，備份會保留。

## 機密資訊防護（.env）

全域規則已經要求 AI 不讀 `.env*`，但這只是提醒。要確實擋下，有兩種做法：

| 做法 | 優點 | 缺點 |
|---|---|---|
| 安裝 `env-guard` mod（建議） | 直接擋下；`.env.example` 照常可讀 | 只支援 Claude Code |
| 自己在 `~/.claude/settings.json` 加設定（如下） | 不用裝 mod | 會連 `.env.example` 一起擋；只能擋常見寫法 |

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)", "Bash(cat .env*)", "Bash(printenv*)", "Bash(env)"]
  }
}
```

`setup.sh` 不會自動修改 `settings.json`。

## 常見問題

**會不會動到我原本的全域規則？**
不會。這套規則只寫在 `<!-- WORKFLOW_START -->` 到 `<!-- WORKFLOW_END -->` 之間，區塊外的內容完全不動。第一次安裝時會先備份成 `.bak.orig`。

**各工具的檔案放在哪裡？**

| 工具 | 全域規則檔 | Skills 位置 | 叫用方式 |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `/<名稱>` |
| Antigravity | `~/.gemini/GEMINI.md` | `~/.gemini/config/skills/` | `/<名稱>` |
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `$<名稱>`（或輸入 `/skills` 挑選） |

**本機補充檔（`*.local.md`）在各工具有差別嗎？**
Claude Code 會自動讀 `CLAUDE.local.md`。Antigravity 的 `GEMINI.local.md`、Codex 的 `AGENTS.local.md` 是靠全域規則提醒 AI 去讀，偶爾會漏讀，提醒它一句就好。

**已經有同名的 Skill 怎麼辦？**
安裝時會問要跳過（預設）還是覆蓋；加 `--yes` 安裝時一律跳過。選覆蓋的話，原本的資料夾會先備份到 `~/.config/my-ai-workflow/backup/<工具>/<名稱>/`，移除時會問要不要搬回來。

## 發佈新版（維護者）

```bash
bash scripts/release.sh
```

選單會讓你選小修正（patch）、新功能（minor）、大改版（major）或自己輸入版本號。

| 步驟 | 內容 |
|---|---|
| 1. 檢查 | 在 main、改動都已 commit、跟 GitHub 同步、預演安裝全部項目、mod 測試 |
| 2. 確認 | 列出版本變化和這次包含的 commit，回 `y` 才發佈 |
| 3. 發佈 | 改 `VERSION`、commit、打 tag，main 和 tag 一起 push |
| 4. 驗證 | 等 GitHub 自動檢查的結果 |

任何檢查沒過就停下，什麼都不改。
