# my-ai-workflow

一行指令，把同一套「低 Token、依風險才停下詢問」的全端開發工作流，安裝到 Claude Code、Antigravity、Codex。

**適合誰**：每天用 AI 寫全端程式、想讓 AI 少讀無關檔案、少來回確認、回報更精簡的工程師。

安裝內容：

- **全域規則**：約 20 行英文規則，寫進各工具的全域規則檔。只動 `<!-- WORKFLOW_START -->` 到 `<!-- WORKFLOW_END -->` 之間，區塊外的內容不會被動到。
- **5 個 Skills**：必裝 `/init-project`、`/diff-review`；選用 `/locate`、`/quick-fix`、`/mvp-spec`。全部只能手動叫用，AI 不會自己觸發。

## 安裝

支援 macOS／Linux；Windows 請在 WSL 內執行。建議先預演，看清楚會寫入哪些檔案，再正式安裝：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --dry-run
```

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash
```

安裝時用方向鍵移動、空白鍵勾選、Enter 確認，選擇要安裝的工具與選用 Skills。完整選項見 `bash setup.sh --help`。

想完全不碰真正的家目錄，可以先在暫存家目錄試跑：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | HOME=$(mktemp -d) bash
```

## 更新與移除

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --update
```

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --uninstall
```

- 更新只替換當初裝過的規則區塊與 Skills；你自己刪掉或換掉的不會被加回或覆蓋。
- 移除只拿掉 WORKFLOW 區塊與帶本工作流標記的 Skills，你自己的同名 Skill 不會動。

> ⚠️ 安裝前已存在的規則檔，第一次安裝時會備份成 `<規則檔>.bak.orig`。移除時如果詢問是否用備份還原，要注意**還原會覆蓋安裝後你對該檔的所有修改**；不確定就選 N，備份會保留。

## 每日使用流程

1. **取得起點**：已知檔案直接 `@檔名`；不知道在哪用 `/locate <線索>`；全新專案在空資料夾跑 `/mvp-spec`，回答問題後會產出 `SPEC.md` 並建好初始專案（官方範本加上 lint、typecheck、test，不做任何功能）。專案第一次用先跑 `/init-project`（空資料夾會被擋下，要先有初始專案）。
2. **對齊**：改錯能 `git revert` 而且驗證抓得到，AI 就直接做；會影響別人的介面、正式資料、系統體質，或需要業務取捨，AI 會先給 5 行內的計畫等你回 `OK`。
3. **實作**：AI 寫完會跑 lint／typecheck／相關測試，5 行內回報。測試失敗時用 `/quick-fix` 貼報錯。
4. **驗收**：必要時開新對話跑 `/diff-review`，然後 `git commit`，**立刻開新對話**重置上下文（這是最省 Token 的一步）。

| Skill | 用途 | 範例 |
|---|---|---|
| `/init-project` | 產生或補齊專案規則檔（Commands + Architecture），寫入前實際試跑指令 | `/init-project` |
| `/diff-review` | Commit 前只讀 diff，檢查資安、邊界條件、前後端契約 | `/diff-review` |
| `/locate` | 在陌生專案中定位，只輸出最多 5 個「路徑:行號」，不改程式碼 | `/locate 結帳按鈕沒反應` |
| `/quick-fix` | 貼上最後約 10 行報錯，指出根因並做最小修復 | `/quick-fix TypeError: ...` |
| `/mvp-spec` | 先問幾個關鍵問題，再產出 50 行內的 `SPEC.md`；空資料夾還會建好初始專案 | `/mvp-spec 團購記帳網站，Next.js + Supabase` |

> Codex 請把 `/` 換成 `$`，例如 `$init-project`。

## 全域規則重點

原文見 [`global-rules.en.md`](global-rules.en.md)（英文撰寫，指令遵循較準確）。重點如下：

- 一律用精簡的繁體中文（台灣）回覆；專案規則與本工作流衝突時，以專案規則為準。
- 只改任務需要的部分；有 `.codegraph/` 先用 CodeGraph，否則搜尋後只讀相關片段。
- 不讀取、不印出 `.env*`、金鑰檔與環境變數。
- 只有改 DB schema、加套件、刪檔、動既有 API 或權限帳務、效能資安紅線、同一錯誤修 2 次仍失敗、有多種做法時，才停下來問。
- 寫完只跑相關測試、失敗只讀錯誤摘要，5 行內回報。

## 機密資訊防護（.env）

全域規則已要求 AI 不讀 `.env*`，但這是軟性約束。Claude Code 使用者可以自行把以下設定加入 `~/.claude/settings.json` 硬性擋下（`setup.sh` 不會自動修改這個檔案）：

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)", "Bash(cat .env*)", "Bash(printenv*)", "Bash(env)"]
  }
}
```

- `.env.*` 也會擋到 `.env.example`（deny 優先於 allow，無法開例外）。
- Bash 規則只能擋常見寫法，是多一道關卡，不是絕對封鎖。

## 常見問題

### 各工具的檔案位置與叫用方式？

| 工具 | 全域規則檔 | Skills 位置 | 叫用方式 |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `/<name>` |
| Antigravity | `~/.gemini/GEMINI.md` | `~/.gemini/config/skills/` | `/<name>` |
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `$<name>`（或輸入 `/skills` 挑選） |

安裝或更新後要**開新對話**才會生效。

### `*.local.md` 在各工具有什麼差別？

`/init-project` 可以把專案補充內容存成不進版控的本機檔。Claude Code 的 `CLAUDE.local.md` 會原生自動載入；Antigravity 的 `GEMINI.local.md`、Codex 的 `AGENTS.local.md` 則靠全域規則提醒 AI 在對話開始時讀取，偶爾漏讀時提醒一句即可。

### 已經有同名的 Skill 怎麼辦？

互動模式會詢問要跳過（預設）或覆蓋；非互動模式（`--yes`）一律跳過。選覆蓋時，原資料夾會先備份到 `~/.config/my-ai-workflow/backup/<工具>/<name>/`，移除時會詢問是否搬回。
