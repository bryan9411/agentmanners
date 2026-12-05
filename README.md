# my-ai-workflow

一行指令，把同一套「低 Token、依風險才停下詢問」的全端開發工作流，安裝到 Claude Code、Antigravity、Codex。

**適合誰**：每天用 AI 寫全端程式、想讓 AI 少讀無關檔案、少來回確認、回報更精簡的工程師。

安裝內容：

- **全域規則**：約 20 行英文規則，寫進各工具的全域規則檔（只動 `<!-- WORKFLOW_START -->` 到 `<!-- WORKFLOW_END -->` 之間，其他內容不碰）。
- **5 個 Skills**：必裝 `/init-project`、`/diff-review`；選用 `/locate`、`/quick-fix`、`/mvp-spec`。全部只能手動叫用，AI 不會自己觸發。

## 支援平台

- macOS、Linux。
- Windows 請在 WSL 內執行。
- 需要 `bash`（macOS 內建的 3.2 即可）與 `curl`。

## 安裝

建議先預演，看清楚會寫入哪些檔案，再正式安裝：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --dry-run
```

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash
```

安裝時會出現選單：用方向鍵移動、空白鍵勾選、Enter 確認，選擇要安裝的工具與選用 Skills。不想看選單可以直接指定：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --yes --tools=claude,codex --skills=locate,quick-fix
```

### 安全試跑

想完全不碰真正的家目錄，可以把 `HOME` 指到暫存資料夾，所有寫入都會落在那裡：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | HOME=$(mktemp -d) bash
```

已經下載 `setup.sh` 的話：

```bash
HOME=$(mktemp -d) bash setup.sh
```

> 暫存家目錄裡沒有 `~/.claude` 等設定資料夾，如果你的電腦也沒有對應的 CLI 指令，會偵測不到任何工具；這時加上 `--force` 即可繼續試跑。

### 所有選項

| 選項 | 說明 |
|---|---|
| `--update` | 沿用上次的選擇，更新到這個版本 |
| `--uninstall` | 移除本工作流安裝的規則區塊與 Skills |
| `--dry-run` | 只列出將執行的動作，不寫入任何檔案（可與上面兩個搭配） |
| `--yes` | 不跳選單，全部取預設值（非互動模式） |
| `--force` | 沒偵測到任何 AI 工具時仍繼續安裝 |
| `--tools=a,b` | 指定工具：`claude`、`antigravity`、`codex` |
| `--skills=a,b` | 指定選用 Skills：`locate`、`quick-fix`、`mvp-spec` |
| `-h`, `--help` | 顯示說明 |

## 更新

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --update
```

- 依照上次安裝的紀錄（`~/.config/my-ai-workflow/manifest`），只更新當初裝過的工具與 Skills。
- 規則檔只替換 WORKFLOW 區塊；如果你已經自己把區塊刪掉，更新不會再加回去。
- Skill 被你換成自己的版本（沒有本工作流標記）或整個刪掉時，更新會跳過它，不會覆蓋或重新安裝。

## 移除

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --uninstall --dry-run
```

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/ai-workflow/main/setup.sh | bash -s -- --uninstall
```

- 從規則檔拿掉 WORKFLOW 區塊，其他內容不變；檔案原本不存在的話直接刪除。
- 只刪除帶本工作流標記的 Skills，你自己的同名 Skill 不會動。
- 安裝時因撞名而備份的 Skill，會詢問是否搬回原位。

> ⚠️ **關於 `.bak.orig` 還原**：安裝前已存在的規則檔，第一次安裝時會備份成 `<規則檔>.bak.orig`。移除時如果拿掉區塊後與備份完全相同，會自動刪除備份；不同的話會詢問是否用備份還原。**還原會覆蓋安裝後你自己對該檔的所有修改**，不確定就選 N，備份會保留，之後再手動比對。

## 每日使用流程

1. **取得起點**（3 選 1）
   - 已知要改哪個檔案：直接 `@檔名`。
   - 不知道在哪：`/locate <線索>`，拿到最多 5 個路徑。
   - 全新專案：先用官方 CLI 建好專案殼，再 `/mvp-spec` 產出 `SPEC.md`，照 Phased Tasks 一塊一塊做。
   - 專案第一次用：先跑 `/init-project`，讓 AI 知道 lint、typecheck、測試指令。
2. **對齊**：不是每次都問。改錯能 `git revert` 而且驗證抓得到就直接做；會影響別人的介面、正式資料、系統體質，或需要業務取捨，AI 會先給 5 行內的計畫等你回 `OK`。有多種做法時會列 2～3 個並標示（Recommended），回 `OK` 或「用方案 N」即可。想先看計畫就說「先給計畫」。
3. **實作**：AI 先找可複用的元件，寫完跑 lint／typecheck／相關測試，5 行內回報。測試失敗時用 `/quick-fix` 貼報錯。
4. **驗收**：必要時開新對話跑 `/diff-review`，然後 `git commit`，**立刻開新對話**重置上下文（這是最省 Token 的一步）。

### Skills 用途與範例

| Skill | 類型 | 用途 | 範例 |
|---|---|---|---|
| `/init-project` | 必裝 | 掃描專案，產生或補齊專案規則檔（Commands + Architecture），寫入前會實際試跑指令 | `/init-project` |
| `/diff-review` | 必裝 | Commit 前只讀 `git diff HEAD` 與新檔，檢查資安、邊界條件、前後端契約 | `/diff-review` |
| `/locate` | 選用 | 在陌生專案中定位，只輸出最多 5 個「路徑:行號 — 用途」，不改程式碼 | `/locate 結帳按鈕沒反應` |
| `/quick-fix` | 選用 | 貼上最後約 10 行報錯，一句話指出根因並做最小修復 | `/quick-fix TypeError: Cannot read properties of undefined (reading 'id') ...` |
| `/mvp-spec` | 選用 | 先問 3～5 個關鍵問題，再產出 50 行內的 `SPEC.md` | `/mvp-spec 團購記帳網站，Next.js + Supabase` |

> Codex 請把 `/` 換成 `$`，例如 `$init-project`。

`/init-project` 產生的規則檔名依工具而定：Claude Code 是 `CLAUDE.md`、Antigravity 是 `GEMINI.md`、Codex 是 `AGENTS.md`。專案已有規則檔時可選擇：

- **選項 1 合併更新原檔**：先備份成 `<檔名>.bak.orig`，預覽確認後才寫入。適合個人專案。
- **選項 2 另存本機補充檔**：不動原檔，把缺少的內容存成 `<工具>.local.md`，並加入 `.git/info/exclude`。適合團隊已上版控的專案。

## 全域規則逐條翻譯

規則檔用英文撰寫（指令遵循較準確），以下是逐條對照：

| 英文原文 | 繁中翻譯 |
|---|---|
| # Workflow | 標題：工作流 |
| - Reply in concise Traditional Chinese (Taiwan). | 用精簡的繁體中文（台灣用語）回覆。 |
| - If project rules conflict with this workflow, project rules win. | 專案規則與本工作流衝突時，以專案規則為準。 |
| - Scope: change only what the task needs; no unrelated refactors; frontend-only tasks skip backend/DB. | 範圍：只改任務需要的部分；不做無關的重構；純前端任務略過後端與資料庫。 |
| - Locate: if `.codegraph/` exists, use codegraph_explore first; else search, then read only relevant ranges. | 定位：有 `.codegraph/` 就先用 codegraph_explore；沒有就先搜尋，再只讀相關範圍。 |
| - Never read or print .env*, secret/credential files, or env vars (no `cat .env`, `env`, `printenv`); use .env.example instead. | 絕不讀取或印出 .env*、機密／憑證檔或環境變數（不用 `cat .env`、`env`、`printenv`）；改讀 .env.example。 |
| {{LOCAL_RULE_LINE}} | 安裝時替換：Claude Code 整行刪除（它原生會載入 `CLAUDE.local.md`）；Antigravity、Codex 換成「每次對話開始時讀 repo 根目錄的 `GEMINI.local.md`／`AGENTS.local.md`（若存在），規劃或驗證前若內容已不在上下文就重讀」。 |
| ## Act or Ask | 標題：直接做或先問 |
| Principle: act if revertable via git and caught by checks; ask if it affects others' interfaces, production data, system health, or needs a business tradeoff. | 原則：能用 git 還原且驗證抓得到就直接做；會影響他人介面、正式資料、系統體質，或需要業務取捨就先問。 |
| Just do: features, bug fixes, refactors within code already being changed, UI/copy, new tests, additive optional API/type fields. | 直接做：功能、修 bug、重構本次會改到的程式碼、UI／文案、新增測試、API／型別只新增選填欄位。 |
| Stop and ask (≤5-line plan, wait for "OK") only when: | 只有以下情況才停下詢問（給 5 行內計畫，等「OK」）： |
| 1. Changing DB schema, adding a dependency, or deleting files. | 1. 變更 DB schema、新增相依套件或刪除檔案。 |
| 2. Modifying/removing existing API fields or shared types; touching auth/permissions or billing logic. | 2. 修改／刪除既有 API 欄位或共用型別；動到身分驗證／權限或帳務邏輯。 |
| 3. Risking N+1 queries or costly external calls; changing security config; logging PII; adding cron/queue jobs. | 3. 可能造成 N+1 查詢或高成本外部呼叫；變更資安設定；記錄個資（PII）；新增排程／佇列工作。 |
| 4. Changing test assertions not implied by the request; or the same error (same message and cause; new follow-on errors don't count) persists after 2 fix attempts (report both attempts + suspected cause). | 4. 修改需求未隱含的測試斷言；或同一錯誤（訊息與原因相同，修好後冒出的新錯誤不算）修 2 次仍在（回報兩次嘗試與疑似根因）。 |
| 5. Multiple valid approaches: list 2–3 with one-line tradeoffs, mark one (Recommended). | 5. 有多種合理做法：列出 2～3 個並各附一句取捨，標示其中一個（Recommended）。 |
| Before coding, search for existing components/utils to reuse. | 寫程式前，先找可複用的既有元件／工具函式。 |
| After coding, run lint/typecheck/related tests from {{RULE_FILE}} Commands; done only when all pass. If none, ask once and suggest /init-project. | 寫完後，跑專案規則檔（安裝時換成 `CLAUDE.md`／`GEMINI.md`／`AGENTS.md`）Commands 區塊的 lint／typecheck／相關測試；全部通過才算完成。沒有這些指令就問一次，並建議執行 /init-project。 |
| Keep check output small: run only tests related to the change (never the full suite unless asked); on failure read only the error summary (e.g. last 50 lines). | 驗證輸出要精簡：只跑與改動相關的測試（除非你要求，否則不跑全套）；失敗時只讀錯誤摘要（例如最後 50 行）。 |
| Report in ≤5 lines: changed files, risks, paths worth manual check. | 用 5 行內回報：異動檔案、風險、值得人工確認的路徑。 |

## 機密資訊防護（.env）

1. **第一層（三家通用，已內建）**：全域規則禁止 AI 讀取或印出 `.env*`、金鑰檔與環境變數，改讀 `.env.example`。這是軟性約束，靠 AI 遵守。
2. **第二層（僅 Claude Code，選用）**：自行把以下設定加入 `~/.claude/settings.json`，由 Claude Code 硬性擋下。`setup.sh` 不會自動修改這個檔案；已有 `permissions.deny` 的話，把這幾項合併進去即可。

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)", "Bash(cat .env*)", "Bash(printenv*)", "Bash(env)"]
  }
}
```

注意事項：

- `.env.*` 也會擋到 `.env.example`（deny 優先於 allow，無法開例外）。這裡選擇安全優先，接受這個副作用。
- Bash 規則只能擋常見寫法，是「多一道關卡」，不是絕對封鎖。

## 常見問題

### 各工具的檔案位置與叫用方式？

| 工具 | 全域規則檔 | Skills 安裝位置 | 叫用方式 |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `/<name>` |
| Antigravity | `~/.gemini/GEMINI.md` | `~/.gemini/config/skills/` | `/<name>` |
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `$<name>`（或輸入 `/skills` 挑選） |

安裝或更新後要**開新對話**才會生效。Codex 不支援 `disable-model-invocation`，所以安裝時會在每個 Skill 資料夾另外產生 `agents/openai.yaml`，同樣禁止 AI 自行叫用。

### `*.local.md` 在各工具有什麼差別？

`/init-project` 的選項 2 會產生本機補充檔（不進版控）：

- **Claude Code**：`CLAUDE.local.md`，Claude Code 原生就會自動載入。
- **Antigravity**：`GEMINI.local.md`；**Codex**：`AGENTS.local.md`。這兩家不會自動載入，所以全域規則多了一行，要求 AI 在對話開始時讀它。這是軟性約束，偶爾漏讀時提醒 AI 一句即可。

### 已經有同名的 Skill 怎麼辦？

安裝時如果 Skills 資料夾已有同名 Skill，而且不是本工作流裝的：

- **互動模式**：詢問要跳過（預設）或覆蓋。選覆蓋時，原資料夾會先搬到備份位置。
- **非互動模式**（`--yes`，或沒有終端機可以詢問）：一律跳過，不覆蓋。

跳過的項目會列在安裝摘要裡。想改用本工作流的版本，把原資料夾移走後重新安裝即可。

### 備份放在哪裡？

| 備份 | 位置 | 何時產生 |
|---|---|---|
| 規則檔原始內容 | 規則檔旁的 `<規則檔>.bak.orig`，例如 `~/.claude/CLAUDE.md.bak.orig` | 第一次安裝、且原檔已存在時 |
| 撞名被覆蓋的 Skill | `~/.config/my-ai-workflow/backup/<工具>/<name>/` | 撞名時你選擇覆蓋 |
| 安裝紀錄 | `~/.config/my-ai-workflow/manifest` | 每次安裝或更新 |

Skill 備份刻意放在 Skills 資料夾外面，避免被工具當成重複的 Skill 載入。移除時會詢問是否搬回；沒搬回的備份會保留，並在摘要中列出位置。

### 可以手動修改規則檔嗎？

可以。WORKFLOW 區塊以外的內容，安裝、更新、移除都不會動。區塊內的內容在 `--update` 時會被新版覆蓋，想客製請寫在區塊外面。
