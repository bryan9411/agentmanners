# context-guard

大檔案、長輸出不整包塞進 AI 的上下文，省 Token，又不讓 AI 看漏重點

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

兩個功能，可以分開開關：

**讀檔守門**：AI 要整份讀一個大檔（預設超過 16 KB）時，先擋一次，告訴它：

- 檔案多大、幾行
- 大綱：函式、類別、Markdown 標題在第幾行，讓它直接讀需要的那段
- 替代做法：Read 加範圍、`rg` 搜尋；專案有 `.codegraph/` 時建議 `codegraph_explore`
- lockfile、`.min.js`、source map 只建議搜尋，不給大綱

| 會擋 | 不會擋 |
|---|---|
| 沒指定範圍的 Read | Read 有 offset／limit |
| `cat 大檔`、`less`、`bat`、`jq . 大檔.json` | `cat 大檔 \| grep x`、`head -n 50`、`sed -n '1,80p'`、`jq .items` |
| | CLAUDE.md、AGENTS.md、SKILL.md、規則、記憶檔；圖片、PDF、notebook |
| | 你這一輪訊息裡點名的檔案（例如「幫我看 notes.md 整份」） |
| | 同一個檔案 AI 再要一次（確定要整份就讓它讀，不會卡住） |

**輸出縮減**：指令輸出超過門檻（預設 8 KB）時：

1. 先做不丟資訊的整理：拿掉色碼、進度列，連續重複的行收成「重複 N 次」。整理完放得下就整段給。
2. 還是太長，就把全文存到這次對話的暫存資料夾（scratchpad），AI 只看到重點：
   - 第一個錯誤，連同 stack trace
   - 結尾（測試總結通常在這）和開頭
   - 其他錯誤行、和這次工作有關的行
   - 省略的地方標出行號（例如 `[… lines 21-340 omitted …]`），行號對得上存檔，AI 可以用 `sed -n` 或 `rg` 補看
3. 不同的輸出用不同的摘要：
   - JSON：給結構（有哪些欄位、陣列多長），提示用 `jq` 查
   - `grep`／`rg`：先列每個檔案幾筆，避免 AI 以為只有看到的那幾處
   - `git diff`／`git show`：32 KB 以內不縮；超過就列出每個檔案的增減行數，放得下的檔案整段給

Claude Code 自己會把超長輸出另存，只給 AI 開頭 2 KB 預覽，錯誤常常不在裡面。這種輸出也會改從全文挑重點。

這些不縮，照原樣給 AI：

- 失敗的指令（除錯需要完整輸出）
- AI 刻意讀檔案內容：`cat`、`sed -n`、`awk`、迴圈裡讀檔、`git show 版本:檔案`（太大的單一檔案交給讀檔守門）。同一行裡還跑了別的程式（例如 `cat build.sh; ./build.sh`）就照常縮減
- 已經用 `head`、`tail`、`wc` 收尾的指令
- 背景執行、被中斷的指令
- 同一個指令在同一個資料夾再跑一次：第二次給全文，避免 AI 一直重跑
- 存檔失敗時（避免 AI 去找不存在的檔案）

MCP 工具只縮設定裡列的（預設 Playwright、Chrome DevTools、GitHub）。Playwright 的頁面快照會優先保留有 `[ref=…]` 的元素，AI 還能點擊、填寫。CodeGraph 一律不縮，它的輸出本身就有上限，而且是要拿來改程式的原始碼。

不加任何工具，也不加系統提示，開著不會增加每次對話固定的 Token。有裝 [`am-report`](../am-report/README.md) 的話，報表的「守門」段會顯示擋下幾次整份讀檔、縮了幾次輸出、大約省下多少 KB。

## 設定

跑 `bash setup.sh --config`，到「context-guard 設定」那一區調整；也可以在 Claude Code 輸入 `/plugin`，到 context-guard 的設定調整。改完重開 Claude Code 對話生效：

| 設定 | 預設 | 說明 |
|---|---|---|
| Stop whole-file reads of large files | 開 | 讀檔守門 |
| Read size limit (KB) | 16 | 超過這個大小的檔案，整份讀取時擋一次 |
| Trim long command output | 開 | 輸出縮減 |
| Output limit (KB) | 8 | 輸出超過這個大小才縮；`git diff`／`git show` 至少 32 |
| MCP servers to trim | `playwright,chrome-devtools,github` | 要縮的 MCP 伺服器，用逗號分隔，比對名稱的一部分 |

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

- 省多少看你的工作方式。用作者 235 個對話的紀錄重播：整份讀超過 16 KB 的檔案有 47 次（約 1.2 MB）會被擋下；輸出縮減在排除「刻意讀檔」後，只有少數長 log 會被縮，那些輸出約省 61%，第一個錯誤 100% 保留。
- 被擋下的大檔，AI 改用範圍讀取，實際省多少要看它讀了幾段。
- 存下來的全文在這次對話的 scratchpad，跟著對話一起清掉；沒有 scratchpad 時放系統暫存資料夾。
- 輸出縮減只看到 AI 這邊的結果，終端機畫面上的工具輸出照常顯示。
- 改程式後的測試：`claude plugin test mods/context-guard`。
