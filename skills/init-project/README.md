# /init-project

找出專案的 dev、build、lint、typecheck、測試指令並實際試跑，寫進專案規則檔，讓 AI 改完程式知道要跑哪些檢查。

[← 回到 README](../../README.md#skills)

## 用途

1. **掃描**：只讀專案設定檔（`package.json`、lockfile、`tsconfig.json`、`pyproject.toml`、`go.mod`、`Makefile`、CI 設定等），從 lockfile 判斷套件管理工具。
2. **試跑**：typecheck、lint 和一個單檔測試各跑一次，確認指令真的能用。dev、build 和完整測試不跑，只確認腳本存在；完整測試另外確認不是 watch 模式。跑不起來會修正一次（例如 npm 換 pnpm），還是不行就標「⚠️ 未驗證」請你確認，不會把沒驗證的指令當成確定的寫進去。
3. **寫入**：只寫這三段，用英文寫（AI 遵守得比較準）：
   - `## Commands`：檢查指令，格式讓 [`auto-check`](../../mods/auto-check/README.md) 和 [`am-report`](../../mods/am-report/README.md) 讀得到。測試寫兩條：`Test (all)` 是完整測試，給 auto-check 在背景跑；`Test (single file)` 是單檔測試，給 AI 開發時跑。只列專案真的有設定的工具，不會自己編。單檔 lint 指令不會加 `--quiet` 這類藏掉 warning 的參數（專案原本的全專案 lint 腳本有加就照舊）。
   - `## Gotchas`：看程式碼看不出來的事，會問你一次，例如容易誤導的舊寫法、看起來沒用其實有用的資料夾、團隊決定、糾正過 AI 兩次的事。每條會附上原因，讓 AI 判斷什麼情況不適用；你沒說原因時會一起問一次，不會自己編。整段都可以跳過。
   - `## Plan`：有 `docs/PLAN.md` 時才加，讓你說「請繼續實作」就能照任務卡做。
4. 不寫架構和目錄結構，AI 會自己讀程式碼。

| 專案狀況 | 會怎麼做 |
|---|---|
| 空資料夾 | 什麼都不寫，請你先用 `/mvp-spec` 建好初始專案（沒裝的話告訴你怎麼裝，或自己用官方範本建立） |
| 沒有規則檔 | 給你預覽（30 行內），回 `OK` 才寫入；會問是不是團隊專案，是的話把規則檔加進本機的 git exclude，不進版控 |
| 已有規則檔 | 讓你選：**選項 1 直接合併更新原檔**（先備份成 `.bak.orig`，保留原有規則，只補缺的）或**選項 2 不動原檔，另存本機補充檔**（只寫缺的部分，加進 git exclude） |

選項 2 的本機補充檔檔名依工具不同，見 README 的[常見問題](../../README.md#常見問題)。

## 什麼時候用

- 每個專案第一次用 AI 之前跑一次，或專案的指令改了之後再跑一次。
- 和 Claude Code 內建 `/init` 的差別（內建指令的說明依 [Claude Code 官方文件](https://code.claude.com/docs/en/commands)）：`/init` 會分析專案產生 `CLAUDE.md`，包含建置、測試指令和專案慣例。`/init-project` 寫入前會先試跑檢查指令（完整測試只確認腳本存在）、不寫目錄結構、團隊專案可以只留在本機，而且 Commands 的格式讓 `auto-check` 和 `am-report` 讀得到。有裝這兩個 mod 或是團隊專案，用 `/init-project`；只想快速產生一份草稿，用 `/init`。

## 範例

```text
/init-project
```

## 注意事項

- 只處理目前這個工具的規則檔，其他工具要各自再跑一次。
- 以前跑過的專案如果有描述目錄結構的 `## Architecture` 段落，選「直接合併更新原檔」時預覽會標出「建議移除」，回 `OK` 才會刪。
- 以前跑過的專案如果 Commands 只有單檔測試，auto-check 不會跑完整測試。手動加一行 ``- Test (all): `pnpm test` ``（換成專案自己的指令），或再跑一次 `/init-project`。標籤不要加 only、when 這類字，auto-check 會當成有條件的指令而跳過。
- 缺少的檢查工具（例如沒有 lint）只會列出來，要不要加另外問你，因為加套件需要你同意。
