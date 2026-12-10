# blast-radius

危險的 Bash 指令（刪除、覆寫等）先攔下，列出會動到哪些檔案，你按確認才執行

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

| 會攔下等你確認 | 不會攔 |
|---|---|
| 遞迴刪除（`rm -r`、`rm -rf`）專案或家目錄裡的資料夾，例如 `rm -rf dist`、`rm -rf ~/tmp/x` | 刪單一檔案（`rm a.txt`）、`mv`、`git reset` 等其他指令 |
| 遞迴刪除時路徑用了變數或指令替換，例如 `rm -rf $DIR/x`、`` rm -rf `mktemp -d` ``（沒辦法預覽會刪到哪） | 遞迴刪除的目標全部在系統暫存資料夾底下、而且路徑寫死，例如 `rm -rf /tmp/build-123`、`cd /tmp/work && rm -rf out`（macOS 的 `/tmp`、`/private/tmp`、`/var/folders`，Linux 的 `/tmp`） |
| 刪暫存資料夾本身或可能跳出去的寫法：`rm -rf /tmp`、`/tmp/*`、`/tmp/../x`、結尾有斜線的 `/tmp/x/` | heredoc 裡要寫進檔案的文字，例如 `cat > a.md <<'EOF'` 到 `EOF` 之間出現的 `rm -rf` |
| `git push --force`、`-f` | 一般的 `git push` |
| 資料庫 migration（`prisma migrate`、`rails db:migrate`、`alembic upgrade` 等） | |
| 交給 shell 執行的 heredoc 裡有上面這些，例如 `bash <<EOF`、`ssh 主機 <<EOF` | |

- 等你確認的時間預設 60 秒，逾時就取消；指令裡的路徑用到變數時沒辦法預覽，會請你自己檢查。
- 移植自 hamzafer/claude-code-mods（MIT 授權）；暫存資料夾放行與 heredoc 判斷是本專案加的。

## 設定

在 Claude Code 輸入 `/plugin`，到 blast-radius 的設定調整「Auto-cancel after (seconds)」：等你確認的秒數，預設 60。

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。
