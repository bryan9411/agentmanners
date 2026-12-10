# AgentManners

一套給 AI 寫程式用的「工作規則＋常用指令」，一行指令就能裝到 **Claude Code、Antigravity、Codex**。

適合每天用 AI 寫全端程式的工程師。

## 裝了有什麼差別

| 沒裝時常見的狀況 | 裝了之後 |
|---|---|
| AI 為了改一行，把整個專案讀一遍，Token 燒很快 | 只讀相關片段；有 CodeGraph 索引時先查索引 |
| 改 A 順手重構 B，diff 一大包 | 只改任務需要的地方 |
| 小事一直問，大事（改資料庫、刪檔案）卻直接做 | 一般修改直接做；有風險的先給計畫，等你回 `OK` |
| 說「好了」但其實沒跑測試 | 自己跑 lint、typecheck、相關測試，全過才算完成 |
| 回報落落長，還是英文 | 繁體中文、5 行內講完 |

## 快速開始

**1. 安裝**（macOS、Linux；Windows 請在 WSL 裡執行）

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash
```

想先看看會改哪些檔案，可以先預演（不會真的寫入）：

```bash
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --dry-run
```

**2. 開一個新對話**：裝好後要開新對話才會生效。

**3. 在專案裡跑 `/init-project`**：讓 AI 認識這個專案怎麼跑檢查（詳見[第一次在專案使用](#第一次在專案使用)）。

之後照平常的方式跟 AI 說要做什麼就好。

## 裝完會多什麼

| 項目 | 內容 | 支援的工具 |
|---|---|---|
| 全域規則 | 規範 AI 怎麼工作（見[AI 的工作規則](#ai-的工作規則)），每次對話自動生效 | 三種都支援 |
| Skills（指令） | `/init-project`、`/diff-review` 必裝；`/clarify`、`/locate`、`/quick-fix`、`/mvp-spec`、`/commit`、`/learn` 選用。只有你輸入才會執行 | 三種都支援 |
| mod | 選用。美化終端機畫面、三個守門功能、使用報表，以及可一併安裝的外部 mod | 只有 Claude Code |

安裝時會依序出現四個選單：要裝到哪些工具、選用 Skills、選用 mod、規則設定（已選好預設值，不改就直接按 Enter）。

| 按鍵 | 作用 |
|---|---|
| ↑ ↓ | 移動 |
| 空白鍵 | 勾選／取消；規則設定選單是選擇該組的這一項 |
| a | 全選／全部取消（Skills、mod 選單；最上面也有一列「全選」可以勾） |
| Enter | 確認；選用項目不需要的話直接按 Enter 跳過 |
| q | 取消安裝 |

完整選項請看 `bash setup.sh --help`。

## 第一次在專案使用

每個專案第一次用之前，先讓 AI 認識這個專案：怎麼跑檢查，以及看程式碼看不出來的注意事項（目錄結構 AI 會自己讀，不用寫）。

| 專案狀況 | 怎麼做 |
|---|---|
| 空資料夾，要開新專案 | 跑 `/mvp-spec 專案一句話介紹，技術棧`，回答幾個問題後回 `OK`。會產生 `SPEC.md`，並建好初始專案（官方範本加上 lint、typecheck、test）。接著 `git commit`，**開新對話**再跑 `/init-project` |
| 已有專案，沒有規則檔 | 跑 `/init-project`。它會找出專案的指令並實際試跑，給你預覽，回 `OK` 才寫入；團隊專案的規則檔只留在你的電腦，不進版控 |
| 已有專案，規則檔是你自己寫的 | 跑 `/init-project`，選「直接合併更新原檔」。原檔會先備份，只補上缺少的部分 |
| 公司專案，規則檔已在版控裡 | 跑 `/init-project`，選「不動原檔，另存本機補充檔」。補充內容寫進 `CLAUDE.local.md` 這類不進版控的檔案 |

- 規則檔指專案根目錄的 `CLAUDE.md`（Claude Code）、`GEMINI.md`（Antigravity）、`AGENTS.md`（Codex）。
- `/init-project` 只處理目前這個工具的規則檔，其他工具要各自再跑一次。
- 專案規則跟這套工作流衝突時，以專案規則為準。
- 以前跑過 `/init-project` 的專案，規則檔裡可能有描述目錄結構的 `## Architecture` 段落。再跑一次 `/init-project` 選「直接合併更新原檔」，預覽會標出「建議移除」，回 `OK` 才會刪；也可以自己手動刪掉。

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
| 做下一件事 | **開新對話**，最省 Token |

## Skills

| Skill | 用途 | 範例 |
|---|---|---|
| `/init-project` | 找出專案的 dev、build、lint、typecheck、測試指令並試跑，寫進規則檔 | `/init-project` |
| `/diff-review` | commit 前檢查改動：資安漏洞、沒處理的邊界情況、前後端欄位對不上、N+1 查詢與外部呼叫沒設 timeout | `/diff-review` |
| `/clarify` | 需求還模糊時用：只針對缺的部分（要的結果、怎麼驗證、給誰看）出最多 3 題選單，附建議也能自己輸入；顯示改寫好的指令，回 `OK` 才執行 | `/clarify 幫我修登入閃退` |
| `/locate` | 在不熟的專案找程式碼，列出最多 5 個「檔案:行號」，不改任何東西 | `/locate 結帳按鈕沒反應` |
| `/quick-fix` | 貼上錯誤訊息最後約 10 行，找出原因並用最小改動修好 | `/quick-fix TypeError: ...` |
| `/mvp-spec` | 規劃新專案：產出 50 行內的 `SPEC.md`；空資料夾會建好初始專案；可拆成任務卡 | `/mvp-spec 團購記帳網站，Next.js + Supabase` |
| `/commit` | 照固定格式 commit：前綴、具體的標題、條列重點；不加 AI 署名；只 commit 不 push | `/commit` |
| `/learn` | 學任何主題（程式或非程式）：問背景、小測驗確認程度、上網查現況後規劃課程，建立含 `/unit`、`/stage`、開工／收工與兩台電腦同步的學習環境；在已有 `.learning/` 的資料夾執行則升級規則 | `/learn nodejs`、`/learn 如何買股` |

前兩個必裝，其他選用。Codex 請把 `/` 換成 `$`，例如 `$init-project`。

### 和 Claude Code 內建指令的差別

Claude Code 本身也有類似的指令，兩邊可以並用。差別如下（內建指令的說明依 [Claude Code 官方文件](https://code.claude.com/docs/en/commands)）：

| 想做的事 | Claude Code 內建 | AgentManners | 什麼時候用哪個 |
|---|---|---|---|
| commit 前審查改動 | `/code-review`：找正確性 bug；可以調審查強度、加 `--fix` 直接修、加 `--comment` 發到 PR；在背景的子代理執行。`/security-review` 專看資安，比對的是目前分支和遠端預設分支的差異 | `/diff-review`：只讀不改；固定看資安、邊界情況、前後端契約、N+1 和外部呼叫逾時；會實際找出改到的 API、型別被誰呼叫，列出檢查了幾處；第一行直接說能不能 commit | 想要更深入的審查或自動修 → `/code-review`；改到 API、型別，要確認前後端還對得上，或在 Codex、Antigravity → `/diff-review` |
| 產生專案規則檔 | `/init`：分析專案產生 `CLAUDE.md`，包含建置、測試指令和專案慣例；檔案已存在時提出修改建議 | `/init-project`：寫入前先試跑每個檢查指令；只寫看程式看不出來的事（踩過的雷、團隊決定），不寫目錄結構；團隊專案可以只存在本機、不進版控；Commands 的格式讓 `check-gate`、`am-report` 讀得到 | 有裝 `check-gate` 或 `am-report`、或是團隊專案 → `/init-project`；只想快速產生一份草稿 → `/init` |
| 動手前先想清楚 | Plan mode（`/plan` 或按 `Shift+Tab`）：Claude 先讀檔、提出做法，你核准後才動手 | `/clarify`：先問你 1 到 3 題（要的結果、怎樣算完成、給誰看），改寫成清楚的指令，回 `OK` 才執行 | Plan mode 釐清「怎麼做」，`/clarify` 釐清「要什麼、怎樣算完成」。大任務可以串用：先 `/clarify`，再進 Plan mode |

- AgentManners 的 Skills 在 Claude Code、Antigravity、Codex 三種工具裡行為一樣；內建指令只有 Claude Code 有，其他兩種工具各有自己的指令。
- `/simplify`（整理程式碼）、`/verify`（實際跑起 app 確認改動）在 AgentManners 沒有對應的 Skill，直接用內建的就好。

## AI 的工作規則

**直接做，做完回報：**

- 一般功能、修 bug、改畫面、補測試
- 有好幾種做法，但選錯不難回頭：直接選一個，回報時說明
- 原本就壞掉、跟這次無關的測試：只回報，不修

**先給 5 行內的計畫，等你回 `OK`：**

- 改資料庫結構、加套件、刪檔案
- 修改或刪除別人在用的 API 欄位、共用型別；動到登入、權限、金流計費
- 可能拖慢效能、改資安設定、把個資寫進 log、新增排程或佇列工作
- 要改既有測試的預期結果，或同一個錯誤修了 2 次還沒好
- 有好幾種做法，而且選錯難以回頭（架構、資料結構、對外介面）：列出 2 到 3 種讓你選

**其他：**

| 規則 | 內容 |
|---|---|
| 語言 | 一律用簡短的繁體中文（台灣）回覆 |
| 修改範圍 | 只改任務需要的地方，不順手重構 |
| 修 bug | 先看完整錯誤，追到根源再改，回報時用一行說明原因；專案有測試且能重現時，先寫一個測試確認它因這個 bug 失敗，再改程式讓它通過（不改測試；修 2 次沒好就停下來問） |
| 找程式碼 | 只讀相關片段；專案有 `.codegraph/` 時，查邏輯、呼叫關係、依賴先用 CodeGraph；找錯誤訊息這類固定文字就直接搜尋 |
| 查證 | 工具、API、指令、路徑、版本這類事實，寫進程式碼或文件前要先查官方文件、看原始碼或實跑，不憑記憶；自己能驗證的就自己驗證，不丟給你確認（需要安裝、登入或付費才問你）；對話回答能便宜查到就查，查不到就標「未驗證」或「推論」 |
| 完成標準 | 自己跑 lint、typecheck 和相關測試，全部通過才算完成，再用 5 行內回報，附上跑了哪些檢查和結果 |
| 同一件事糾正兩次 | 提議一行規則加進專案規則檔，你回 `OK` 才加 |
| 機密 | 不讀、不印出 `.env`、金鑰檔和環境變數 |

**可以調整的地方**：安裝時的「規則設定」可以改，之後跑 `--update` 會沿用；想改設定就加上參數再跑一次 `--update`。

| 設定 | 選項 | 參數 |
|---|---|---|
| 回報長度 | 5 行內（預設）／不限行數 | `--report=short`、`--report=full` |
| 規則範圍 | 完整（預設）／核心：拿掉「修改範圍」和「找程式碼」兩條，其他保留 | `--rules=full`、`--rules=core` |

- 例如：`bash setup.sh --update --report=full --rules=core`。

規則原文見 [`global-rules.en.md`](global-rules.en.md)（用英文寫，AI 遵守得比較準；`{{...}}` 是安裝時依設定替換的位置）。

## mod（只支援 Claude Code）

安裝時有勾選 Claude Code，而且電腦上有 `claude` 指令，才會出現 mod 選單。

**畫面類**：只改終端機，桌面版畫面不變。

| mod | 一句話 |
|---|---|
| `turn-cards` | 你的問題變成卡片，工作中即時顯示進度，每輪結尾寫出花費時間與 Token |
| `status-bar` | 彩色狀態列：模型、git 分支、上下文用量（快滿時提醒開新對話）、方案用量、花費 |
| `diff-view` | 改檔的 diff 和指令群組預設收合成一行中文摘要，點一下單獨展開，成功失敗一眼看出 |
| `code-frame` | 回答裡的程式碼區塊加框，標出語言和行數 |
| `reply-style` | 回答排版美化：標題、清單、行內程式碼上色，「注意／警告」變成彩色框 |
| `turn-notify` | 長任務做完、有失敗、或停下來問你時，發一則系統通知 |

**守門類**：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

| mod | 一句話 |
|---|---|
| `codegraph-guard` | 專案有 CodeGraph 索引時，AI 沒先查索引就全專案搜尋，先擋一次並提醒；再搜一次就放行 |
| `secret-guard` | 擋下讀取 `.env` 和印出環境變數；工具輸出裡的金鑰先遮掉才給 AI 看；寫檔、commit、push 帶到金鑰時先問你 |
| `blast-radius` | 危險的 Bash 指令（刪除、覆寫等）先攔下，列出會動到哪些檔案，你按確認才執行 |
| `check-gate` | AI 改完檔準備結束時，自動跑專案的 typecheck、lint；改出新錯誤就退回去修，最多 3 次 |

**報表類**：

| mod | 一句話 |
|---|---|
| `am-report` | 輸入 `/am-report` 看報表：Token、花費、改了檔案有沒有跑檢查、守門 mod 擋了什麼；在本機計算，不花 Token |

**外部 mod**：不在本專案，勾選後從 [hamzafer/claude-code-mods](https://github.com/hamzafer/claude-code-mods) 安裝，跟著原作者的最新版；`--update` 會一起更新。

| mod | 一句話 |
|---|---|
| `where-am-i` | 輸入框上方顯示這次的目標、正在做什麼、下一步；每輪會多呼叫一次模型寫摘要 |
| `md-preview` | 在旁邊面板預覽 AI 改的 Markdown，前後對照（`/md`） |
| `browser-lanes` | 管理 Playwright 瀏覽器，避免多個 agent 搶同一個；`/browser clean` 關掉殘留的瀏覽器 |
| `now-playing` | 輸入框上方顯示 Spotify 正在播的歌與歌詞（只支援 macOS） |

<details>
<summary>各 mod 的詳細效果</summary>

**turn-cards**
- 你的問題框成卡片，標示「你 #編號 · 時間」；太長的問題自動收合。用 `/resume` 回到舊對話時，編號和時間都還在。
- AI 工作中，轉圈那一行即時顯示讀了幾個檔、搜了幾次、跑了幾個指令、改了幾個檔。
- 每輪結尾一條分隔線：花費秒數、查了幾次 CodeGraph（有裝 `codegraph-guard` 時也寫出擋下幾次全專案搜尋）、這一輪的 Token（↑送出 ↓輸出）和估計花費。
- 不是你打的訊息（背景任務完成、`/loop` 排程、子代理或其他對話傳來、手機遠端），上面加一行淡色小標說明來源。
- 斜線指令的多行輸出（如 `/reload-plugins`）加圓角框與指令名稱，出錯加紅框；`/context` 這類已經有顏色的照原樣。

**status-bar**
- 依序顯示：模型與 effort、資料夾、git 分支（✓ 沒有未 commit 的修改、± 有）、上下文用量、方案 5 小時／7 天用量與重設倒數、對話花費。
- 上下文用量依多寡變綠、黃、紅；用到 70% 起多一段「⚠ 建議開新對話」，85% 起變紅。
- `settings.json` 已經設定 `statusLine` 時，不會蓋掉你自己的狀態列。

**diff-view**
- 改檔的 diff 預設收合成一行摘要；展開後有行號、淡色底，並標出改了哪幾個字。指令改到的檔案也一樣，每個檔一行。
- 指令群組（如「Ran 1 shell command」）改寫成中文摘要（如「改 2 檔 +114 · 跑 1 指令」），可以單獨展開。展開後每個指令顯示說明、縮成一行的指令、前 6 行輸出與改到的檔案；ctrl+o 才看完整內容。
- 行尾標出成功（✓，有測試結果時寫出幾個通過）或失敗（✗、exit code 和第一行原因）。exit code 是 0 但測試其實失敗（如 `npm test | tail`）也算失敗。
- 失敗的指令與其他工具加紅框（你自己拒絕的不算）。
- 單獨一列的 Skill、子代理、MCP 工具、網路搜尋縮成一行；子代理執行中顯示經過秒數、讀了幾個檔、跑了幾個指令，以及它正在做的事。

**code-frame**
- 回答裡的程式碼區塊加框，標出語言和行數，保留語法上色。

**reply-style**
- 標題加色條與細線、行內程式碼加底色、檔案路徑加底線、清單符號上色。
- 「注意／警告／提示／建議」開頭的引用變成彩色框，表格加框，結尾的問句加亮。
- 程式碼區塊不動，複製出來仍是原文。

**turn-notify**
- 什麼時候通知：一輪做超過 60 秒才完成、有指令最後仍失敗、做超過 60 秒後停下來問你問題。
- 通知長這樣：「✓ 完成: 幫我跑 release.sh 發 v1.9.0」「✗ 沒完成: 修正登入錯誤（測試 2 個失敗）」「❓ 在問你: 要用哪個資料庫？」。
- 有裝 `blast-radius` 時，它擋下指令等你按確認，也會立刻通知；有裝 `secret-guard` 時，它掃到金鑰跳出詢問，也會立刻通知。
- 不通知的情況：中途失敗但後來修好、按 Esc 中斷。權限詢問與閒置等待 Claude Code 本身就會通知，不重複發。

**codegraph-guard**
- 只在專案有 `.codegraph/codegraph.db` 時作用；擋一次提醒後，再搜一次就放行，不會卡住。

**secret-guard**
- `.env.example` 照常可讀，`cp .env.example .env` 也照常。
- 金鑰偵測用內建規則；有裝 [gitleaks](https://github.com/gitleaks/gitleaks) 會再加上它的規則，只在本機執行。
- 在 Claude Code 輸入 `/secret-guard` 可以看這次對話遮掉、擋下了什麼。
- 金鑰偵測移植自 hamzafer/claude-code-mods 的 secret-guard（MIT 授權）。舊版的 `env-guard` 跑 `--update` 時會自動換成 `secret-guard`。

**blast-radius**

| 會攔下等你確認 | 不會攔 |
|---|---|
| 遞迴刪除（`rm -r`、`rm -rf`）專案或家目錄裡的資料夾，例如 `rm -rf dist`、`rm -rf ~/tmp/x` | 刪單一檔案（`rm a.txt`）、`mv`、`git reset` 等其他指令 |
| 遞迴刪除時路徑用了變數或指令替換，例如 `rm -rf $DIR/x`、`` rm -rf `mktemp -d` ``（沒辦法預覽會刪到哪） | 遞迴刪除的目標全部在系統暫存資料夾底下、而且路徑寫死，例如 `rm -rf /tmp/build-123`、`cd /tmp/work && rm -rf out`（macOS 的 `/tmp`、`/private/tmp`、`/var/folders`，Linux 的 `/tmp`） |
| 刪暫存資料夾本身或可能跳出去的寫法：`rm -rf /tmp`、`/tmp/*`、`/tmp/../x`、結尾有斜線的 `/tmp/x/` | heredoc 裡要寫進檔案的文字，例如 `cat > a.md <<'EOF'` 到 `EOF` 之間出現的 `rm -rf` |
| `git push --force`、`-f` | 一般的 `git push` |
| 資料庫 migration（`prisma migrate`、`rails db:migrate`、`alembic upgrade` 等） | |
| 交給 shell 執行的 heredoc 裡有上面這些，例如 `bash <<EOF`、`ssh 主機 <<EOF` | |

- 等你確認的時間預設 60 秒，逾時就取消；指令裡的路徑用到變數時沒辦法預覽，會請你自己檢查。
- 移植自 hamzafer/claude-code-mods（MIT 授權）；暫存資料夾放行與 heredoc 判斷是本專案加的。

**check-gate**
- 檢查指令來自專案規則檔（`CLAUDE.md`、`CLAUDE.local.md`）的 Commands 區塊，也就是 `/init-project` 寫入的內容。還沒有這個區塊時不會擋，每個專案只提示一次去跑 `/init-project`。
- 預設只跑 typecheck 和 lint；要連測試一起跑，到 `/plugin` 的設定打開「Also run tests」。帶 `--fix`、`--write` 這類會改檔的指令，以及範例路徑（`path/to/file`）的指令一律不跑。
- 只擋這次改出來的錯誤：對話開始時會在背景先跑一次當基準，原本就有的錯誤不擋。
- 同一回合最多退回 3 次，還沒過就放行並告訴你「檢查仍未通過」；每個指令超過 120 秒就略過（可在設定調整）。
- 不重複跑：Claude 改完檔後自己跑過同一個檢查指令而且通過，就不再跑一次；之後又改檔才會重新檢查。指令後面接了 `|`、`;`、`||` 的不算，因為看不出檢查本身有沒有過。
- 只在純問答以外、有改檔的回合執行；只支援 Claude Code。

**am-report**
- 用法：`/am-report`（最近 7 天）、`today`、`yesterday`、`2026-12-05`（某一天）、`30d`、`month`；加 `here` 只看目前這個專案，加 `save` 另存成 Markdown（例如 `/am-report today here save`）；`/am-report clean` 刪掉存過的報告；`/am-report forget <專案>` 刪掉某個專案的統計，`/am-report forget all` 全部清掉重新計算。
- 內容：對話數與輪數、Token、花費（和前一段期間比較）、改了檔案的對話有幾個跑了 lint／typecheck／test（沒跑的列出標題）、三個守門 mod 各擋了幾次；看全部專案時多一塊「各專案」，依花費列出前 5 個專案；單日報表多列出每個對話與它的專案。
- 分專案：所有統計都照專案（對話開始時的資料夾）分開記。專案資料夾刪掉後統計還在，名稱旁標「（已刪除）」；搬家或改名會當成新專案，舊的統計留在舊名稱底下，跟其他資料一樣超過一年合併成每月一筆。
- 刪掉某個專案的統計：`/am-report forget <專案名稱>` 會列出要刪什麼，並跳出「刪除／取消」對話框，按「刪除」才真的刪。沒有畫面（例如 `claude -p`）或對話框被關掉時不會刪，改成告訴你要再輸入 `/am-report forget <專案名稱> confirm`。名稱用報表「各專案」裡的名稱，或填完整路徑；同名的專案要填完整路徑。會刪掉記帳資料和用 `here save` 存的報告；Claude Code 的對話紀錄不會動，只是刪除前的對話不再算進報表。之後在這個專案開的新對話照常統計。
- 全部清掉、重新計算（例如換了新環境）：`/am-report forget all`，一樣先列出會刪什麼並跳出對話框確認（沒有畫面時改輸入 `/am-report forget all confirm`）。會刪掉所有專案的記帳資料和所有存過的報告，現在以前的對話都不再算進報表，從現在開始重新統計。真的有專案叫 `all` 時，刪它請填完整路徑。
- 有沒有跑檢查：比對專案 `CLAUDE.md`、`CLAUDE.local.md` 的 Commands 區塊列出的指令；沒有這個區塊的專案用關鍵字推測，報表會標「推測」。
- 花費是 Claude Code 自己算的金額（跟 `/cost` 同一個來源），裝了 am-report 之後每輪結束記一次，之前的對話只有 Token。這是換算成 API 價格的估計，訂閱方案不會另外收費。
- 報表只顯示給你看，不會送給 AI，也不會呼叫模型。最下面有一行提示列出還能用的參數，存檔的報告不含這行。
- 資料跟 AgentManners 的設定放在一起，在 `~/.config/agentmanners/data/`：記帳檔 `stats.json` 每天、每個專案、每個 mod 一筆次數（不記指令或檔案內容），超過一年合併成每月一筆，一年大約幾十到幾百 KB；存檔的報告在 `reports/`，超過 90 天自動刪除（天數可在 `--config` 改）。
- Claude Code 的對話紀錄預設約 30 天後清掉；每次產生報表會把每天的總數存進記帳檔，舊的日子仍看得到總數，只是沒有逐筆對話。
- 沒裝 am-report 時，守門 mod 不會記帳。`--uninstall` 或 `--delete` 移除 am-report 時，會問要不要一起刪掉記帳資料與報告，預設保留。

</details>

**配色**：畫面類 mod 共用一套配色，深色終端機用 Catppuccin Mocha，淺色用 Latte。預設跟著 Claude Code 的 `/theme` 自動選；Claude Code 選「auto」時改看終端機的背景色，看不出來就用深色。想固定一種，跑 [`--config`](#更新設定與移除) 選單。

| 你可能想知道 | 說明 |
|---|---|
| 怎麼展開收合的內容 | 用滑鼠點 `[ 展開 ]` 只打開那一個，再點 `[ 收合 ]` 收回；ctrl+o 一次展開整段對話 |
| 通知太多、太少，或想關掉 | 跑 `--config` 選單調整門檻秒數或關閉 |
| 報告想留久一點或短一點 | 跑 `--config` 選單改 am-report 的報告保留天數 |
| 通知出不來 | 到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知 |
| 裝了守門 mod，全域規則還要嗎 | 要。Codex、Antigravity 和桌面版一般聊天不會載入 mod，守門 mod 只是規則的保險 |
| 在哪裡看已安裝的 mod | Claude Code 裡輸入 `/plugin`；本專案的名稱後面帶 `@agentmanners`，外部 mod 帶 `@claude-code-mods` |
| 只想移除某一個 mod | `claude plugin uninstall <mod>@agentmanners`（外部 mod 用 `@claude-code-mods`）；只想暫時關掉用 `claude plugin disable` |
| Claude Code 改版後畫面怪怪的 | mod 用的功能還在早期階段，失效時畫面會回到原本的樣子，不影響使用。跑 `--doctor` 可以查出是哪個 mod 不相容 |

## 更新、設定與移除

每個指令都是在安裝指令最後加上參數：

```bash
# 更新到最新版（沿用上次的選擇）
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --update

# 改 mod 設定：配色、通知門檻、報告保留天數、啟用或停用 mod
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --config

# 健康檢查：規則、Skills、mod、設定檔有沒有問題（只讀，不改任何檔案）
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --doctor

# 只刪掉某幾個 Skill 或 mod：勾選要刪的項目（a 全選），全域規則不動
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --delete

# 全部移除
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --uninstall
```

想加裝選用的 Skill 或 mod：再跑一次一般安裝，在選單勾選；已裝的不會重複安裝。

`--delete` 不想用選單，可以直接指定：`--delete --skills=locate,commit --mods=now-playing`。Skill 會從所有裝過的工具一起刪掉；刪掉的項目之後 `--update` 也不會加回來，想裝回來就再跑一次一般安裝並勾選。

| 項目 | 更新時 | 移除時 |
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
| 安裝 `secret-guard` mod（建議） | 直接擋下；`.env.example` 照常可讀；其他檔案或輸出裡的金鑰也會遮掉 | 只支援 Claude Code |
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

mod 與設定檔放在 `~/.config/agentmanners/`，不要手動刪除，要移除請用 `--uninstall`。

**本機補充檔（`*.local.md`）在各工具有差別嗎？**
Claude Code 會自動讀 `CLAUDE.local.md`，Antigravity 會自動讀 `.agents/rules/local.md`（檔頭要有 `trigger: always_on`，`/init-project`、`/learn` 會自動加上）。Codex 沒有原生的本機補充檔，`AGENTS.local.md` 是靠全域規則提醒 AI 去讀，偶爾會漏讀，提醒它一句就好。

**已經有同名的 Skill 怎麼辦？**
安裝時會問要跳過（預設）還是覆蓋；加 `--yes` 安裝時一律跳過。選覆蓋的話，原本的資料夾會先備份到 `~/.config/agentmanners/backup/<工具>/<名稱>/`，移除時會問要不要搬回來。

**不想用選單，可以手動改設定嗎？**
可以。在 `~/.config/agentmanners/` 建立：

| 檔案 | 內容範例 | 說明 |
|---|---|---|
| `theme.json` | `{"theme": "latte"}` | `"mocha"` 深色、`"latte"` 淺色、`"auto"` 自動 |
| `notify.json` | `{"seconds": 120}` 或 `{"enabled": false}` | 通知門檻秒數，或關閉通知 |

改完要重開對話，或在對話裡輸入 `/reload-plugins`。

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
