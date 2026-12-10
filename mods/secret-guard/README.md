# secret-guard

擋下讀取 `.env` 和印出環境變數；工具輸出裡的金鑰先遮掉才給 AI 看；寫檔、commit、push 帶到金鑰時先問你

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- `.env.example` 照常可讀，`cp .env.example .env` 也照常。
- 金鑰偵測用內建規則；有裝 [gitleaks](https://github.com/gitleaks/gitleaks) 會再加上它的規則，只在本機執行。
- 在 Claude Code 輸入 `/secret-guard` 可以看這次對話遮掉、擋下了什麼。
- 金鑰偵測移植自 hamzafer/claude-code-mods 的 secret-guard（MIT 授權）。舊版的 `env-guard` 跑 `--update` 時會自動換成 `secret-guard`。

## 設定

在 Claude Code 輸入 `/plugin`，到 secret-guard 的設定調整：

| 設定 | 預設 | 說明 |
|---|---|---|
| Hide secrets in tool output | 開 | 工具輸出裡的金鑰先遮掉才給 AI 看 |
| Use gitleaks | 開 | 有裝 gitleaks 時加上它的偵測規則 |

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

更完整的 `.env` 防護做法比較，見 README 的[機密資訊防護](../../README.md#機密資訊防護env)。
