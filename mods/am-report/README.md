# am-report

輸入 `/am-report` 看報表：Token、花費、改了檔案有沒有跑檢查、守門 mod 擋了什麼；在本機計算，不花 Token

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 用法：`/am-report`（最近 7 天）、`today`、`yesterday`、`2026-12-05`（某一天）、`30d`、`month`；加 `here` 只看目前這個專案，加 `save` 另存成 Markdown（例如 `/am-report today here save`）；`/am-report clean` 刪掉存過的報告；`/am-report forget <專案>` 刪掉某個專案的統計，`/am-report forget all` 全部清掉重新計算。
- 內容：對話數與輪數、Token、花費（和前一段期間比較）、改了檔案的對話有幾個跑了 lint／typecheck／test（沒跑的列出標題）、守門 mod 各擋了幾次（secret-guard、blast-radius、context-guard；context-guard 另外列出縮了幾次輸出、約省多少 KB；裝了 auto-check 會多列自動檢查幾次、修好幾個檔案，它跑過的檢查也算有跑）；看全部專案時多一塊「各專案」，依花費列出前 5 個專案；單日報表多列出每個對話與它的專案。
- 分專案：所有統計都照專案（對話開始時的資料夾）分開記。專案資料夾刪掉後統計還在，名稱旁標「（已刪除）」；搬家或改名會當成新專案，舊的統計留在舊名稱底下，跟其他資料一樣超過一年合併成每月一筆。
- 刪掉某個專案的統計：`/am-report forget <專案名稱>` 會列出要刪什麼，並跳出「刪除／取消」對話框，按「刪除」才真的刪。沒有畫面（例如 `claude -p`）或對話框被關掉時不會刪，改成告訴你要再輸入 `/am-report forget <專案名稱> confirm`。名稱用報表「各專案」裡的名稱，或填完整路徑；同名的專案要填完整路徑。會刪掉記帳資料和用 `here save` 存的報告；Claude Code 的對話紀錄不會動，只是刪除前的對話不再算進報表。之後在這個專案開的新對話照常統計。
- 全部清掉、重新計算（例如換了新環境）：`/am-report forget all`，一樣先列出會刪什麼並跳出對話框確認（沒有畫面時改輸入 `/am-report forget all confirm`）。會刪掉所有專案的記帳資料和所有存過的報告，現在以前的對話都不再算進報表，從現在開始重新統計。真的有專案叫 `all` 時，刪它請填完整路徑。
- 有沒有跑檢查：比對專案 `CLAUDE.md`、`CLAUDE.local.md` 的 Commands 區塊列出的指令；沒有這個區塊的專案用關鍵字推測，報表會標「推測」。
- 花費是 Claude Code 自己算的金額（跟 `/cost` 同一個來源），裝了 am-report 之後每輪結束記一次，之前的對話只有 Token。這是換算成 API 價格的估計，訂閱方案不會另外收費。
- 報表只顯示給你看，不會送給 AI，也不會呼叫模型。最下面有一行提示列出還能用的參數，存檔的報告不含這行。
- 資料跟 AgentManners 的設定放在一起，在 `~/.config/agentmanners/data/`：記帳檔 `stats.json` 每天、每個專案、每個 mod 一筆次數（不記指令或檔案內容），超過一年合併成每月一筆，一年大約幾十到幾百 KB；存檔的報告在 `reports/`，超過 90 天自動刪除（天數可在 `--config` 改）。
- Claude Code 的對話紀錄預設約 30 天後清掉；每次產生報表會把每天的總數存進記帳檔，舊的日子仍看得到總數，只是沒有逐筆對話。
- 沒裝 am-report 時，守門 mod 不會記帳。`--uninstall`（全部移除或只刪部分）移除 am-report 時，會問要不要一起刪掉記帳資料與報告，預設保留。

## 設定

- 跑 `--config` 選單可以改存檔報告的保留天數（預設 90 天）。

## 注意事項

報表類 mod：只顯示給你看，不送給 AI。
