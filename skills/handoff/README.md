# /handoff

上下文太長、想 `/clear` 又怕 AI 忘了做到哪裡時，先存一份 session 摘要，清掉之後再從摘要接著做。

[← 回到 README](../../README.md#skills)

## 用途

1. **存摘要**（`/handoff [主題]`）：把目標、做完的部分、你做過的決定（包括否決的方案）、哪些檢查跑過和結果、下一步、要先讀的檔案、風險寫成一份摘要。也會記下當時的 git 分支、最後一個 commit 和還沒 commit 的檔案。
   - 寫多細由 AI 依任務大小決定：簡單版最多約 40 行，完整版最多約 120 行。任務跨好幾個階段、檔案很多，或有沒做完的計畫時，會用完整版。
   - `/handoff full` 強制寫完整版。
2. **接手**（`/handoff resume [主題]`）：讀摘要，列出目標和下一步，等你確認才動手。如果分支或 commit 跟存的時候不一樣，或摘要已經超過 7 天，會先提醒你。
3. **刪掉做完的**（`/handoff done [主題|all]`）：`all` 只刪目前這個專案的摘要，刪之前會列出檔名，等你確認。

## 什麼時候用

- 一個階段做完、AI 提出下一步建議，但上下文已經很長：先 `/handoff`，再 `/clear`，然後 `/handoff resume`。
- 同一個專案裡有好幾個任務並行或暫停，每個任務各存一份。

## 範例

```text
/handoff
/handoff 登入改版
/handoff full
/clear
/handoff resume
/handoff resume 登入
/handoff done all
```

## 注意事項

- 摘要存在 `~/.claude/handoffs/<專案路徑>/<主題>.md`，不放進專案，所以不用改 `.gitignore`。專案路徑會轉成資料夾名，例如 `/Users/a/my.app` 變成 `-Users-a-my-app`。Codex、Antigravity 也存在同一個地方。
- 主題沒指定時，由 AI 依任務取一個簡短的英文名稱（例如 `login-redesign`）。同一個主題再存一次會直接覆蓋。
- 每個專案最多留 5 份，超過時刪掉最久沒更新的那份，各專案分開算。`resume` 和 `done` 只會看到目前這個專案的摘要。
- 有好幾份摘要時，`resume`、`done` 會先列出清單讓你選。
- 摘要只寫檔案路徑和行號，不貼程式碼，也不寫金鑰、token 等機密。
- `/handoff` 是必裝的 Skill，全域規則會在上下文很長、工作還要繼續時，提醒你先 `/handoff` 再 `/clear`。AI 無法精確知道上下文用了多少，這個提醒是靠 AI 自己判斷的。
