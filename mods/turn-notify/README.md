# turn-notify

長任務做完、有失敗、或停下來問你時，發一則系統通知

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 什麼時候通知：一輪做超過 60 秒才完成、有指令最後仍失敗、做超過 60 秒後停下來問你問題。
- 通知長這樣：「✓ 完成: 幫我跑 release.sh 發 v1.9.0」「✗ 沒完成: 修正登入錯誤（測試 2 個失敗）」「❓ 在問你: 要用哪個資料庫？」。
- 有裝 `blast-radius` 時，它擋下指令等你按確認，也會立刻通知；有裝 `secret-guard` 時，它掃到金鑰跳出詢問，也會立刻通知。
- 不通知的情況：中途失敗但後來修好、按 Esc 中斷。權限詢問與閒置等待 Claude Code 本身就會通知，不重複發。

## 設定

- 跑 `--config` 選單可以調整通知門檻秒數，或關閉通知。
- 也可以手動在 `~/.config/agentmanners/notify.json` 寫 `{"seconds": 120}` 或 `{"enabled": false}`，改完重開對話或輸入 `/reload-plugins`。

## 注意事項

- 通知出不來時，到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知。
