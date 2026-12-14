# check-gate

AI 改完檔準備結束時，自動跑專案的 typecheck、lint；改出新錯誤就退回去修，最多 3 次

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 檢查指令來自專案規則檔（`CLAUDE.md`、`CLAUDE.local.md`）的 Commands 區塊，也就是 `/init-project` 寫入的內容。還沒有這個區塊時不會擋，每個專案只提示一次去跑 `/init-project`。
- 預設只跑 typecheck 和 lint；要連測試一起跑，到 `/plugin` 的設定打開「Also run tests」。帶 `--fix`、`--write` 這類會改檔的指令，以及範例路徑（`path/to/file`）的指令一律不跑。
- 只擋這次改出來的錯誤：對話開始時會在背景先跑一次當基準，原本就有的錯誤不擋。原本就有的 tsc 錯誤，底下縮排的說明行文字變了（例如 union 型別的順序）也不算新錯誤。
- 同一回合最多退回 3 次，還沒過就放行並告訴你「檢查仍未通過」；每個指令超過 120 秒就略過（可在設定調整）。
- 退回時會提醒 Claude：同一個錯誤修 2 次還在，就停下來問你，不要再試；3 次是不同錯誤合計的上限。
- 不重複跑：Claude 改完檔後自己跑過同一個檢查指令而且通過，就不再跑一次；之後又改檔才會重新檢查。指令後面接了 `|`、`;`、`||` 的不算，因為看不出檢查本身有沒有過。
- 只在純問答以外、有改檔的回合執行；只支援 Claude Code。

## 設定

在 Claude Code 輸入 `/plugin`，到 check-gate 的設定調整：

| 設定 | 預設 | 說明 |
|---|---|---|
| Run checks before Claude finishes | 開 | 關掉就不檢查 |
| Also run tests | 關 | 連 Commands 裡的測試指令一起跑，比較慢 |
| Time limit per command (seconds) | 120 | 超過就停掉並略過這個指令 |

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

檢查指令來自 [`/init-project`](../../skills/init-project/README.md) 寫入的 Commands 區塊。
