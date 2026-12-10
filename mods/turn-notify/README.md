# turn-notify

長任務做完、有失敗、或停下來問你時，發一則系統通知並播放提示音（`/notify-sound` 開關、換音效、調音量）

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 什麼時候通知：一輪做超過 60 秒才完成、有指令最後仍失敗、做超過 60 秒後停下來問你問題。
- 通知長這樣：「✓ 完成: 幫我跑 release.sh 發 v1.9.0」「✗ 沒完成: 修正登入錯誤（測試 2 個失敗）」「❓ 在問你: 要用哪個資料庫？」。
- 有裝 `blast-radius` 時，它擋下指令等你按確認，也會立刻通知；有裝 `secret-guard` 時，它掃到金鑰跳出詢問，也會立刻通知。
- 提示音：每則通知同時播放一個 macOS 系統音效（預設 Glass，用內建的 `afplay` 播放），可以換音效、調音量。Claude Code 的桌面通知本身沒有聲音，所以由 mod 自己播；其他系統沒有 `afplay`，只會有通知、沒有聲音。
- 不通知的情況：中途失敗但後來修好、按 Esc 中斷。權限詢問與閒置等待 Claude Code 本身就會通知，不重複發。

## 設定

- 提示音用 `/notify-sound` 設定，立刻生效，並記在 `notify.json`，之後開的對話也沿用：

  | 指令 | 作用 |
  |---|---|
  | `/notify-sound` | 開關切換 |
  | `/notify-sound on`、`/notify-sound off` | 開啟、關閉 |
  | `/notify-sound list` | 列出可選的音效，並標出目前用哪個 |
  | `/notify-sound Hero` | 換音效並立刻試聽（不分大小寫）；可選：Basso、Blow、Bottle、Frog、Funk、Glass、Hero、Morse、Ping、Pop、Purr、Sosumi、Submarine、Tink |
  | `/notify-sound volume 2` | 調音量並立刻試聽：大於 0、最大 10，1 是原音量 |

  換音效或調音量時，如果提示音是關的，會一併打開。
- 跑 `--config` 選單可以調整通知門檻秒數、關閉通知，也可以換提示音和音量（選的時候會試聽）。
- 也可以手動在 `~/.config/agentmanners/notify.json` 寫 `{"seconds": 120}`、`{"enabled": false}`、`{"sound": false}`、`{"soundName": "Hero"}` 或 `{"volume": 2}`，改完重開對話或輸入 `/reload-plugins`。

## 注意事項

- 通知出不來時，到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知。
