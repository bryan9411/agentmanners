# status-bar

彩色狀態列：模型、git 分支、上下文用量（快滿時提醒開新對話）、方案用量、花費

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 依序顯示：模型與 effort、資料夾、git 分支（✓ 沒有未 commit 的修改、± 有）、上下文用量、方案 5 小時／7 天用量與重設倒數、對話花費。
- 上下文用量依多寡變綠、黃、紅；用到 70% 起多一段「⚠ 建議開新對話」，85% 起變紅。
- `settings.json` 已經設定 `statusLine` 時，不會蓋掉你自己的狀態列。

## 注意事項

畫面類 mod：只改終端機，桌面版畫面不變。配色說明見 README 的[配色](../../README.md#mod只支援-claude-code)。
