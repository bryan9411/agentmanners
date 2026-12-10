# blast-radius

危險的 Bash 指令（刪除、覆寫、裝新套件、下載腳本直接執行）先攔下，列出會動到什麼，你按確認才執行

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

| 會攔下等你確認 | 不會攔 |
|---|---|
| 遞迴刪除（`rm -r`、`rm -rf`）專案或家目錄裡的資料夾，例如 `rm -rf dist`、`rm -rf ~/tmp/x` | 刪單一檔案（`rm a.txt`）、`mv`、`git reset` 等其他指令 |
| 遞迴刪除時路徑用了變數或指令替換，例如 `rm -rf $DIR/x`、`` rm -rf `mktemp -d` ``（沒辦法預覽會刪到哪） | 遞迴刪除的目標全部在系統暫存資料夾底下、而且路徑寫死，例如 `rm -rf /tmp/build-123`、`cd /tmp/work && rm -rf out`（macOS 的 `/tmp`、`/private/tmp`、`/var/folders`，Linux 的 `/tmp`） |
| 刪暫存資料夾本身或可能跳出去的寫法：`rm -rf /tmp`、`/tmp/*`、`/tmp/../x`、結尾有斜線的 `/tmp/x/` | heredoc 裡要寫進檔案的文字，例如 `cat > a.md <<'EOF'` 到 `EOF` 之間出現的 `rm -rf` |
| `git push --force`、`-f` | 一般的 `git push` |
| 資料庫 migration（`prisma migrate`、`rails db:migrate`、`alembic upgrade` 等） | |
| 裝指定名稱的套件：`npm install zod`、`pnpm add`、`yarn add`、`bun add`、`pip install requests`、`uv add`、`poetry add`、`cargo add`、`gem install`、`go get` 等 | 照 lockfile 安裝：`npm install`、`npm ci`、`pip install -r requirements.txt`；裝本機路徑：`npm i ./packages/ui`、`pip install -e .` |
| 下載腳本直接交給 shell：`curl … \| bash`、`wget -qO- … \| sh`、`bash <(curl …)` | 只下載不執行：`curl -o install.sh …`、`curl … \| jq` |
| 交給 shell 執行的 heredoc 裡有上面這些，例如 `bash <<EOF`、`ssh 主機 <<EOF` | |

- 裝套件時會先到套件註冊站查（npm 用專案自己的 npm 設定，私有 registry 也能查；PyPI 用公開 API），每個套件列出版本、第一次發佈日期、最近更新日期，npm 另外列出每週下載量。註冊站上找不到、發佈不到 30 天、每週下載少於 1000 的會標 ⚠，用來發現 AI 編出來的套件名稱或仿冒套件。一次最多查 5 個；cargo、gem、go 這類只列出名稱，不查。
- 查套件會把套件名稱送到 npm、PyPI 的伺服器（跟實際安裝時一樣）；連不上時寫「could not check」，照樣讓你確認。
- 下載腳本直接執行時會列出腳本網址，建議先打開看過內容再按確認。
- 沒有畫面可以按確認時（例如 `claude -p` 自動化），攔下的指令直接取消；裝套件、下載腳本的查詢結果會一併告訴 AI，讓它知道是哪個套件有問題。
- 按 `y` 放行、`n` 取消；預設停在取消上，直接按 Enter 也是取消。
- 等你確認的時間預設 300 秒（5 分鐘），逾時就取消；指令裡的路徑用到變數時沒辦法預覽，會請你自己檢查。
- 移植自 hamzafer/claude-code-mods（MIT 授權）；暫存資料夾放行與 heredoc 判斷是本專案加的。

## 設定

在 Claude Code 輸入 `/plugin`，到 blast-radius 的設定調整「Auto-cancel after (seconds)」：等你確認的秒數，預設 300（5 分鐘）。

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。
