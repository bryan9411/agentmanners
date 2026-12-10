# turn-notify

長任務做完、有失敗、或停下來問你時，發一則系統通知

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 什麼時候通知：一輪做超過 60 秒才完成、有指令最後仍失敗、做超過 60 秒後停下來問你問題。
- 通知長這樣：「✅ 完成 · 2 檔 +40 −12: 幫我跑 release.sh 發 v1…」「❌ 沒完成 · 測試 2 個失敗: 修正登入錯誤」「❌ 沒完成 · git 指令失敗: 幫我發新版」「❓ 在問你: 要用哪個資料庫？」。
- 開頭用彩色 emoji 標狀態（✅ 完成、❌ 沒完成、⚠️ 出錯停下或等你按確認、❓ 在問你、🔐 secret-guard），原因緊接在後；任務只取你提問第一行的前 20 字，避免原因被擠出橫幅。
- 在 iTerm2 裡會改送 iTerm2 內建的豐富通知：標題是狀態與原因、副標是專案資料夾名稱、內文是任務，右側有彩色狀態圖（綠勾、紅叉、黃驚嘆號、藍問號），也沒有「Alert」與「Session … #N:」前綴。在 tmux 裡、其他終端機、或送不出去時，照 Claude Code 的通知設定送一般通知。
- 有裝 `blast-radius` 時，它擋下指令等你按確認，也會立刻通知；有裝 `secret-guard` 時，它掃到金鑰跳出詢問，也會立刻通知。
- 聲音：用 macOS 通知本身的提示音，mod 不另外播。要開關聲音，到系統設定 → 通知 → 你的終端機 App（如 iTerm2）調整；勿擾模式時橫幅和聲音都不會出現。
- 不通知的情況：中途失敗但後來修好、按 Esc 中斷。「沒完成」怎麼判斷：測試、lint、型別檢查、建置這類檢查失敗，要同一個指令重跑通過才算修好；其他指令（例如 rsync、grep）中途失敗，只要後面還有指令成功，就當作已經換個做法處理掉，不算沒完成。權限詢問與閒置等待 Claude Code 本身就會通知，不重複發。

## 設定

- 跑 `--config` 選單可以調整通知門檻秒數，或關閉通知。
- 也可以手動在 `~/.config/agentmanners/notify.json` 寫 `{"seconds": 120}`、`{"enabled": false}`，或用 `{"rich": false}` 關掉 iTerm2 豐富通知、改回一般通知，改完重開對話或輸入 `/reload-plugins`。

## 注意事項

- 一般通知（非豐富通知）時，iTerm2 會在通知前面加上分頁名稱（例如「Session ✳ 對話標題 (node) #10:」），這段 mod 改不了。想縮短：iTerm2 設定（⌘,）→ Profiles → General → Title，取消勾選 Job Name（`(node)` 那段）和其他用不到的項目。

- 通知出不來時，到 macOS 系統設定 → 通知，確認終端機 App（如 iTerm2）允許通知。
- 豐富通知不經過 Claude Code 的通知管道，所以不會觸發你在 Claude Code 設的 Notification hooks；Claude Code 的通知管道設成關閉或終端機鈴聲時，就不送豐富通知。
- 狀態圖會寫到 `~/.config/agentmanners/turn-notify/`。
