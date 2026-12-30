# AgentManners

一套給 AI 寫程式用的「工作規則＋常用指令」，一行指令就能裝到 **Claude Code、Antigravity、Codex**。

適合每天用 AI 寫全端程式的工程師。

## 裝了有什麼差別

| 沒裝時常見的狀況 | 裝了之後 |
|---|---|
| AI 為了改一行，把整個專案讀一遍，Token 燒很快 | 只讀相關片段；不知道程式在哪、要查呼叫關係時，有 CodeGraph 索引就先查索引 |
| 改 A 順手重構 B，diff 一大包 | 只改任務需要的地方 |
| 小事一直問，大事（改資料庫、刪掉救不回來的檔案）卻直接做 | 一般修改直接做；有風險的先給計畫，等你回 `OK` |
| 說「好了」但其實沒跑測試 | 自己跑 lint、typecheck、相關測試，全過才算完成 |
| 回報落落長，還是英文 | 繁體中文，只講重點：改了什麼、檢查結果、風險 |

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
| Skills（指令） | `/init-project`、`/diff-review`、`/handoff` 必裝；`/clarify`、`/feature`、`/quick-fix`、`/idea`、`/mvp-spec`、`/commit`、`/learn` 選用。只有你輸入才會執行 | 三種都支援 |
| mod | 選用。美化終端機畫面、兩個守門功能、使用報表，以及可一併安裝的外部 mod | 只有 Claude Code |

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
| 照規格做 | `實作 @SPEC.md Phase 1 的「Google 登入」，完成後把那一項勾起來`（AI 不會自己讀 `SPEC.md`，要用 `@` 指給它） |
| 有任務卡 | 說「請繼續實作」，AI 會照 `docs/PLAN.md` 做下一張卡 |
| 新增功能或改變現有行為，會影響不只一處 | `/feature` 加上功能描述，先看驗收條件再回 `OK` |
| 本來該正常的壞了：測試失敗、程式出錯、結果不對 | `/quick-fix` 加上錯誤訊息；沒有錯誤訊息就寫做了什麼、看到什麼、應該要怎樣 |
| 改到 API、權限、金流這類重要的地方，想多檢查一次 | 開新對話跑 `/diff-review`；已經 commit 的，用 `/diff-review main` 檢查從 main 分岔後的全部改動 |
| 要 commit | `/commit`（或自己 `git commit`） |
| 做下一件事 | **開新對話**，最省 Token |

## Skills

點名稱看詳細說明。

| Skill | 用途 | 範例 |
|---|---|---|
| [`/init-project`](skills/init-project/README.md) | 找出專案的檢查指令並試跑，寫進規則檔 | `/init-project` |
| [`/diff-review`](skills/diff-review/README.md) | 檢查還沒 commit 的改動，或某個分支、commit 之後的全部改動：資安、邊界情況、所有呼叫端對不對得上、效能（N+1、沒分頁、缺索引）與外部呼叫逾時 | `/diff-review`、`/diff-review main` |
| [`/handoff`](skills/handoff/README.md) | 上下文太長時存 session 摘要，`/clear` 後用 `resume` 接著做；記下決定與限制、檢查結果、未驗證項目與 git 狀態，`list` 看有哪些主題，每個專案最多留 5 份 | `/handoff`、`/handoff list`、`/handoff resume` |
| [`/clarify`](skills/clarify/README.md) | 需求模糊時，只問缺的部分（最多 3 題），改寫成清楚的指令，回 `OK` 才執行 | `/clarify 幫我修登入閃退` |
| [`/feature`](skills/feature/README.md) | 新增功能或改變現有行為，並證明能用：找出影響範圍、列驗收條件（含前後端的邊界情況），回 `OK` 才實作，做完實際操作並逐條附證據 | `/feature 部落格文章加上草稿功能` |
| [`/quick-fix`](skills/quick-fix/README.md) | 修 bug：先重現、找到有證據的根因，再用最小改動修好，驗證並試過邊界情況；平常不用等你回 `OK`，重現不了或可能影響別處時才先問 | `/quick-fix TypeError: ...`、`/quick-fix 套用 9 折券後總額沒變` |
| [`/idea`](skills/idea/README.md) | 討論點子：每次問 1 到 2 題並附選項與建議，必談效能與資安，判斷可行性與台灣變現機率，產出給 `/mvp-spec` 用的簡報 | `/idea 團購記帳網站` |
| [`/mvp-spec`](skills/mvp-spec/README.md) | 規劃新專案：50 行內的 `SPEC.md`，空資料夾會建好初始專案，可拆成任務卡，並可選擇先寫驗收測試 | `/mvp-spec 團購記帳網站，Next.js + Supabase` |
| [`/commit`](skills/commit/README.md) | 照固定格式 commit，混了不相關的改動時先提議拆成多筆，不加 AI 署名，只 commit 不 push | `/commit` |
| [`/learn`](skills/learn/README.md) | 學任何主題：確認程度、上網查現況後規劃課程，建立家教式學習環境 | `/learn nodejs`、`/learn 如何買股` |

- 前三個必裝，其他選用。Codex 請把 `/` 換成 `$`，例如 `$init-project`。
- `/feature` 和 `/quick-fix` 怎麼選：本來就該正常、現在壞了，用 `/quick-fix`；現在沒有這個行為，或想改成別的，用 `/feature`。不確定就先用 `/quick-fix`，它會先找出原因，需要大改時會建議你換。[更多例子](skills/quick-fix/README.md#和-feature-怎麼選)
- Claude Code 也有類似的內建指令（`/code-review`、`/init`、Plan mode、`/verify`），兩邊可以並用，差別寫在 `/diff-review`、`/init-project`、`/clarify`、`/feature` 的說明裡。`/simplify`（整理程式碼）沒有對應的 Skill，直接用內建的就好。

## AI 的工作規則

**直接做，做完回報：**

- 一般功能、修 bug、改畫面、補測試
- 有好幾種做法，但選錯不難回頭：直接選一個，回報時說明
- 原本就壞掉、跟這次無關的測試：只回報，不修

**先給簡短的計畫，等你回 `OK`：**

- 改資料庫結構、加套件（先到套件註冊站確認套件存在、是大家常用的那個、有人維護，避免裝到名稱相近的仿冒套件）
- 修改或刪除別人在用的 API 欄位、共用型別；動到登入、權限、金流計費
- 寫法上避不掉的效能風險（N+1、沒有 limit 或分頁的查詢、整張表讀進記憶體、昂貴的外部呼叫）、改資安設定、把個資寫進 log、新增排程或佇列工作
- 要改既有測試的預期結果，或同一個錯誤修了 2 次還沒好
- 有好幾種做法，而且選錯難以回頭（架構、資料結構、對外介面）：列出 2 到 3 種讓你選

改資料庫結構、API 或架構時，計畫還要寫明跟現有資料、呼叫端相不相容，以及怎麼回復。

**其他：**

| 規則 | 內容 |
|---|---|
| 語言 | 一律用繁體中文（台灣）回覆；Codex、Antigravity 另外要求簡短 |
| 修改範圍 | 只改任務需要的地方，不順手重構；只需要改前端就能完成的任務，不會順手動後端、資料庫，有需要時照樣會改；改到的函式裡已經沒用的東西（多餘的 hook 依賴、變數、不會執行的分支）要清掉，檔案層級的 import、helper 只有整個檔案都沒用到才刪，export 出去的一律不刪、列在回報裡 |
| 改共用函式 | 改行為或簽名（參數、回傳值）前，先查有哪些地方呼叫；確保它們照常運作，或在同一次改動裡一起更新，並跑相關測試 |
| 修 bug | 先看完整錯誤，追到根源再改，回報時用一行說明原因；專案有測試且能重現時，先寫一個測試確認它因這個 bug 失敗，再改程式讓它通過（不改測試；修 2 次沒好就停下來問） |
| 新功能 | 專案有測試工具時，補上主要流程和最容易出錯的情況的測試 |
| 找程式碼 | 只讀相關片段；專案有 `.codegraph/` 時，查呼叫關係、改動影響範圍，或不知道程式在哪，用 CodeGraph；已經知道檔名、函式名，或找錯誤訊息這類固定文字，就直接搜尋、讀檔 |
| 省 token | 每次工具呼叫都會重送整段對話：彼此無關的讀檔、檢查合併成一次；跟結果無關的支線不查，選簡單的做法並註明；超過約 20 行的腳本（瀏覽器、量測）寫成暫存檔重複執行，只印精簡摘要；任務做完、下個需求無關時，用一行提醒開新對話（`/clear`）比較省；一個階段做完而對話已經很長，或發現要重讀讀過的檔案、想不起先前的決定，會提醒先 `/handoff` 存摘要再 `/clear`（什麼時候該存見[常見問題](#常見問題)） |
| 查證 | 工具、API、指令、路徑、版本這類事實，寫進程式碼或文件前要先查官方文件、看原始碼或實跑，不憑記憶；自己能驗證的就自己驗證，不丟給你確認（需要安裝、登入或付費才問你）；對話回答能便宜查到就查，查不到就標「未驗證」或「推論」 |
| 完成標準 | 自己跑 lint、typecheck 和相關測試，全部通過才算完成，再簡短回報：改了哪些檔、跑了哪些檢查和結果一定會寫，根因、風險、跳過的檢查有才寫；對改過的檔案跑 lint 時不加 `--quiet` 這類藏掉 warning 的參數，改到的函式裡的 warning 要修，其他的列在回報裡 |
| 同一件事糾正兩次 | 提議一行規則加進專案規則檔，你回 `OK` 才加 |
| 機密 | 不讀、不印出 `.env`、金鑰檔和環境變數 |
| 資安預設 | 處理輸入或提供資料的程式：在伺服器端驗證輸入、用參數化查詢、每個受保護的路由都檢查權限；用使用者給的 ID 讀寫資料時，確認對方有權存取那一筆；使用者給的檔案路徑和網址先驗證再用；不會為了讓程式能跑就關掉 TLS 驗證、CSRF 防護，或把 CORS 設成 `*`；不用字串拼接不可信的輸入來產生 HTML 或 shell 指令 |
| 效能預設 | 用批次查詢取代迴圈裡查詢、列表要分頁、只取需要的欄位、對外呼叫設 timeout；新的篩選或排序欄位需要索引時先提議（改 schema 要先問） |
| 註解 | 只在接手的人可能看不懂的地方寫註解（不明顯的原因、繞過問題的寫法、限制），一看就懂的程式碼不寫 |
| 空行 | 新寫或改到的程式碼，同種類的語句放在一起，不同種類之間空一行（宣告、提早返回的 `if`、呼叫或賦值、最後的 `return`）；只有兩句的可以不空。專案的排版或 lint 設定優先，不會為了空行去動沒改到的程式碼 |

**可以調整的地方**：安裝時的「規則設定」可以改，之後跑 `--update` 會沿用。安裝完想改，跑 [`--config`](#更新設定與移除) 選單，或加上參數再跑一次 `--update`；改完開新對話生效。

| 設定 | 選項 | 參數 |
|---|---|---|
| 規則範圍 | 完整（預設）：上面全部規則，包含「修改範圍」和「找程式碼」／核心：不含這兩條，其他都一樣 | `--rules=full`、`--rules=core` |
| 可選規則：UI 邏輯與畫面分開 | 預設不加。return／template 只描述畫面：預設值、呼叫一次函式、一個簡單條件可以留在原地，多個條件組合或串好幾步的運算先存成有名字的變數；條件顯示的畫面（`&&` 或三元）任一分支達 3 行（含）以上，或三元運算巢狀，就抽出去，可能不顯示的命名 `maybeRenderX`，一定顯示的命名 `renderX`，框架習慣子元件就拆子元件；一般變數也不寫巢狀三元，情況多就改成小函式提早返回（例如 `getHref()`）或用物件對照表；這條優先於專案程式碼裡的既有習慣，只有專案規則檔或 lint 設定明確要求不同寫法時才照專案的 | `--rule-addons=ui-render`、`--rule-addons=none` |

- 例如：`bash setup.sh --update --rules=core`、`bash setup.sh --update --rule-addons=ui-render`。

**各 AI 的差別**：三個 AI 共用同一份基礎規則；Antigravity、Codex 沒有 mod 可以守門，另外加一段補充規則，Claude Code 則交給守門類 mod 擋下或提醒。

| 補充規則 | 對應 Claude Code 的 mod |
|---|---|
| 把機密上傳、複製或打包到其他檔案，以及寫檔、commit、push 帶到機密前，先停下來問；輸出裡看到金鑰不重複印出 | [`secret-guard`](mods/secret-guard/README.md) |
| 執行後救不回來的指令（刪 git 找不回來的檔案、丟掉未 commit 的修改、強推蓋掉遠端提交、清資料庫、刪雲端資源）執行前，先說會失去什麼，等你回 `OK`；救得回來的不問 | [`blast-radius`](mods/blast-radius/README.md) |
| 改前端或後端程式時要檢查的 10 類邊界情況（Claude Code 的全域規則只有「不確定不能說成肯定答案」這一條，三個 AI 都有） | [`edge-guard`](mods/edge-guard/README.md) |

Skill 也一樣：同一個 Skill 會依你選的 AI 各裝一份適合的版本（例如 `/learn` 給 Claude Code 用 `.claude/skills/`，給 Codex 用 `AGENTS.local.md`），不用另外選。

規則原文見 [`global-rules.en.md`](global-rules.en.md)（共用）和 [`rules/`](rules)（各 AI 的補充）；用英文寫，AI 遵守得比較準；`{{...}}` 是安裝時依設定替換的位置。

## mod（只支援 Claude Code）

安裝時有勾選 Claude Code，而且電腦上有 `claude` 指令，才會出現 mod 選單。

點名稱看詳細效果和設定。

**畫面類**：只改終端機，桌面版畫面不變。

| mod | 一句話 |
|---|---|
| [`turn-cards`](mods/turn-cards/README.md) | 你的問題變成卡片，工作中即時顯示進度，每輪結尾寫出用量、快取省下的 token 與估計花費 |
| [`status-bar`](mods/status-bar/README.md) | 彩色狀態列：模型、git 分支、上下文用量（用到自動壓縮視窗 60% 或 200k 提醒先 `/handoff` 再開新對話）、方案用量、花費 |
| [`diff-view`](mods/diff-view/README.md) | 改檔的 diff 和指令群組預設收合成一行中文摘要，點一下單獨展開，成功失敗一眼看出 |
| [`code-frame`](mods/code-frame/README.md) | 回答裡的程式碼區塊加框，標出語言和行數 |
| [`reply-style`](mods/reply-style/README.md) | 回答排版美化：標題、清單、行內程式碼上色，「注意／警告」變成彩色框，建議 `/handoff` 再 `/clear` 的那一行改黃色 |
| [`turn-notify`](mods/turn-notify/README.md) | 長任務做完、有失敗、或停下來問你時，發一則系統通知 |
| [`skill-args`](mods/skill-args/README.md) | 打完 `/handoff`、`/stage`、`/am-report` 加空格，像內建的 `/mcp` 一樣列出子指令給你選；不花 Token |

**守門類**：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

| mod | 一句話 |
|---|---|
| [`secret-guard`](mods/secret-guard/README.md) | 機密檔、環境變數、金鑰要進入對話或送到外部前先問你（讀取、上傳、寫檔、commit、push、自己貼的訊息）；其他輸出裡的金鑰自動遮掉 |
| [`blast-radius`](mods/blast-radius/README.md) | 執行後救不回來的操作先問你：刪掉 git 沒追蹤的檔案、丟掉未 commit 的修改、強推蓋掉遠端、清資料庫、刪雲端資源；`node_modules`、`dist`、git 找得回來的不問 |
| [`context-guard`](mods/context-guard/README.md) | 省 Token：AI 整份讀大檔前先給大小和大綱，讓它只讀需要的段落；長 log 只留第一個錯誤、結尾和開頭，全文存檔可以補看；失敗的指令、刻意讀檔不縮；AI 要批次啟動其他 AI（例如跑測試）時先問你 |
| [`auto-check`](mods/auto-check/README.md) | 省 Token：AI 改完程式、回答結束後，自動在背景排版、修 lint、跑專案的 lint 和測試；全過不打擾 AI，修不掉才把檔案、行號、原因交給它修 |
| [`edge-guard`](mods/edge-guard/README.md) | AI 第一次改到前端或後端程式時，提醒它檢查邊界情況：查無資料卻顯示成沒事、違反業務規則、重複送出、做到一半失敗、狀態過期等；只提醒，不擋操作 |

**報表類**：

| mod | 一句話 |
|---|---|
| [`am-report`](mods/am-report/README.md) | 輸入 `/am-report` 看報表：Token、花費、改了檔案有沒有跑檢查、守門 mod 擋了什麼；在本機計算，不花 Token |

**外部 mod**：不在本專案，勾選後從 [hamzafer/claude-code-mods](https://github.com/hamzafer/claude-code-mods) 安裝，跟著原作者的最新版；`--update` 會一起更新。

| mod | 一句話 |
|---|---|
| `md-preview` | 在旁邊面板預覽 AI 改的 Markdown，前後對照（`/md`） |
| `browser-lanes` | 管理 Playwright 瀏覽器，避免多個 agent 搶同一個；`/browser clean` 關掉殘留的瀏覽器 |

**配色**：畫面類 mod 共用一套配色，深色終端機用 Catppuccin Mocha，淺色用 Latte。預設跟著 Claude Code 的 `/theme` 自動選；Claude Code 選「auto」時改看終端機的背景色，看不出來就用深色。想固定一種，跑 [`--config`](#更新設定與移除) 選單。

| 你可能想知道 | 說明 |
|---|---|
| 怎麼展開收合的內容 | 用滑鼠點 `[ 展開 ]` 只打開那一個，再點 `[ 收合 ]` 收回；ctrl+o 一次展開整段對話 |
| 通知太多、太少，或想關掉 | 跑 `--config` 選單調整門檻秒數或關閉 |
| 報告想留久一點或短一點 | 跑 `--config` 選單改 am-report 的報告保留天數 |
| 想改 blast-radius、secret-guard、context-guard、auto-check 的細項 | 跑 `--config` 選單，或在 Claude Code 輸入 `/plugin` |
| 通知出不來 | 到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知 |
| 裝了守門 mod，全域規則還要嗎 | 要。Codex、Antigravity 和桌面版一般聊天不會載入 mod，守門 mod 只是規則的保險 |
| 在哪裡看已安裝的 mod | Claude Code 裡輸入 `/plugin`；本專案的名稱後面帶 `@agentmanners`，外部 mod 帶 `@claude-code-mods` |
| 只想移除某一個 mod | `claude plugin uninstall <mod>@agentmanners`（外部 mod 用 `@claude-code-mods`）；只想暫時關掉用 `claude plugin disable` |
| Claude Code 改版後畫面怪怪的 | mod 用的功能還在早期階段，失效時畫面會回到原本的樣子，不影響使用。跑 `--doctor` 可以查出是哪個 mod 不相容 |

## 更新、設定與移除

每個指令都是在安裝指令最後加上參數：

```bash
# 更新到最新版（沿用上次的選擇；新版本新增的必裝 Skill 會一併裝上）
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --update

# 設定選單：規則範圍、可選規則、配色、通知門檻、報告保留天數、守門 mod 的細項、啟用或停用 mod
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --config

# 健康檢查：規則、Skills、mod、設定檔有沒有問題（只讀，不改任何檔案）
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --doctor

# 移除：選單選「全部移除」，或「只刪部分」勾選要刪的 Skill、mod（a 全選，全域規則不動）
curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --uninstall
```

想加裝選用的 Skill 或 mod：再跑一次一般安裝，在選單勾選；已裝的不會重複安裝。

只刪部分不想用選單，可以直接指定：`--uninstall --skills=quick-fix,commit --mods=turn-notify`（非互動又沒指定時會全部移除）。舊的 `--delete` 還能用，效果等於只刪部分。Skill 會從所有裝過的工具一起刪掉；刪掉的項目之後 `--update` 也不會加回來，想裝回來就再跑一次一般安裝並勾選。

| 項目 | 更新時 | 移除時 |
|---|---|---|
| 這套工作流裝的規則、Skills、mod | 換成新版 | 全部拿掉 |
| 你自己寫的規則、同名 Skill | 不動 | 不動 |
| 你自己刪掉或改掉的項目 | 不會加回來或蓋掉 | 不動 |
| 新版本多出的選用項目 | 更新完列出來，不會自動安裝 | — |

> ⚠️ 第一次安裝時，原本就有的規則檔會備份成 `<規則檔>.bak.orig`。移除時如果問要不要用備份還原：**還原會蓋掉安裝後你對這個檔案的所有修改**。不確定就選 N，備份會保留。

## 機密資訊防護（.env）

全域規則已經要求 AI 不讀 `.env*`，但這只是提醒。要確實防護，有兩種做法：

| 做法 | 優點 | 缺點 |
|---|---|---|
| 安裝 `secret-guard` mod（建議） | 外流前先問你，可以選擋下、只給遮蔽版或允許；除了 `.env` 也涵蓋 SSH、雲端、K8s 等機密檔；`.env.example` 照常可讀 | 只支援 Claude Code；刻意繞過的寫法不保證攔到 |
| 自己在 `~/.claude/settings.json` 加設定（如下） | 不用裝 mod | 只能擋常見寫法；只管啟動時所在的資料夾和底下的子資料夾；`cat .env.example` 也會被擋（AI 用讀檔工具讀則可以） |

```json
{
  "permissions": {
    "deny": [
      "Read(.env)",
      "Read(.env.*)",
      "Read(!.env.example)",
      "Bash(cat .env*)",
      "Bash(printenv*)",
      "Bash(env)"
    ]
  }
}
```

`Read(!.env.example)` 是排除，要放在 `Read(.env.*)` 後面才有效（[官方說明](https://code.claude.com/docs/en/permissions)）。

這兩種做法都不是沙盒：腳本或套件自己去讀檔時攔不到。要更嚴格，在 Claude Code 輸入 `/sandbox` 開啟沙盒。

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

**什麼時候該 `/handoff`？各 AI 怎麼看上下文用量？**
用量過半、剛好做完一個階段時最好；最晚 60%，因為自動壓縮可能在 73% 左右就發生，存摘要本身也要用掉一些上下文。快做完的小任務就直接做完。不管用量多少，AI 開始重讀讀過的檔案、想不起先前的決定，或同一個錯誤一直修不好時，也該存了。AI 自己看不到用量數字，要靠你看：

| 工具 | 怎麼看上下文用量 |
|---|---|
| Claude Code | 裝 [`status-bar`](mods/status-bar/README.md)，用到自動壓縮視窗 60% 或 200k 起會提醒；或輸入 `/context` |
| Codex | 輸入 `/status`；或用 `/statusline` 把 `context-remaining` 固定在底部（0.171 版起） |
| Antigravity | 桌面版到 Settings → Appearance → Advanced Settings 打開上下文用量指示（預設關閉）；CLI 輸入 `/context`；網頁版目前沒有 |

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
| 1. 檢查 | 在 main、改動都已 commit、跟 GitHub 同步、說明文件檢查、`--config` 設定選單測試、安裝測試、預演安裝全部項目、mod 測試（比較慢的檢查在你選版本時就同時在背景跑） |
| 2. 確認 | 列出版本變化和這次包含的 commit，回 `y` 才發佈 |
| 3. 發佈 | 改 `VERSION`、commit、打 tag，main 和 tag 一起 push |
| 4. 驗證 | 等 GitHub 自動檢查的結果 |

任何檢查沒過就停下，什麼都不改。
