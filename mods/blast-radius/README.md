# blast-radius

執行後救不回來的操作，先問你；救得回來的不問

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

它會先看檔案和 git 的實際狀況，不是看到 `rm -rf` 就問。同一個指令，會不會問取決於東西救不救得回來：

| 會先問你 | 不會問 |
|---|---|
| 刪掉 git 沒追蹤、被忽略（例如 `.env`）或改過還沒 commit 的檔案；刪掉不在 git 裡的檔案 | 刪已經 commit 的檔案；刪 `node_modules`、`dist`、快取、log、lockfile 這類能重新產生的 |
| 刪家目錄、系統資料夾、目前的專案、`.git`、還有提交沒推上去的專案 | 系統暫存資料夾（`/tmp`、`$TMPDIR`、`mktemp`）；不存在或空的檔案；都推上遠端的專案 |
| 路徑看不出來：`rm -rf "$DIR/"`（變數是空的會刪錯地方）、`cat list \| xargs rm` | 路徑算得出來：`D=/tmp/x; rm -rf $D/out`、`for f in a b; do rm $f; done` |
| `git reset --hard`、`checkout -- 檔案`、`restore`、`clean -f`、`switch -f`，而且真的有東西會丟 | 同樣的指令，但沒有未 commit 的修改；切換分支；先 `git stash` 再 `reset` |
| `git stash drop`、`stash clear`、`reflog expire`、`gc --prune=now` | `git branch -D`、`git tag -d`（git 會印出編號，還找得回來） |
| `git push --force`、刪遠端分支，而且遠端有提交會消失 | 沒有提交會消失的強推；`--force-with-lease`；刪已合併的遠端分支 |
| 資料庫：`DROP TABLE`、`TRUNCATE`、沒有 `WHERE` 的 `DELETE`／`UPDATE`、`prisma migrate reset`、`supabase db reset`、`FLUSHALL`；MCP 資料庫工具也一樣 | 查詢、一般的 migration；名稱有 `test`、`ci` 的測試資料庫；最後 `ROLLBACK` 的 |
| 雲端與服務：`terraform destroy`、`aws … delete-*`、`s3 rm`、`kubectl delete ns`／`pvc`、`docker volume rm`、`compose down -v`、`gh repo delete`、`curl -X DELETE` 外部網站 | `terraform plan`、`--dry-run`、刪 pod 或容器、連 localhost |
| 磁碟與系統：`mkfs`、`dd of=/dev/…`、`diskutil erase…`、`crontab -r` | |

包在 `sudo`、`bash -c`、heredoc、`find -exec`、`xargs`、`ssh`、`docker exec`、`python -c` 裡的也會檢查；只是文字（`echo`、`grep`、commit 訊息）不會問。

詢問時的選項：

| 選項 | 效果 |
|---|---|
| 擋下 | 不執行；直接按 Enter、關掉視窗、自己打字回答，或沒有畫面可以問（例如 `claude -p`）也一樣 |
| 允許一次 | 照常執行這一次 |
| 這次對話都允許 | 一模一樣的指令在同一個資料夾不再問；最嚴重的操作（紅色）沒有這個選項 |

- 詢問視窗上方有一張資訊卡，列出會失去什麼、哪些檔案、為什麼救不回來：紅色是影響整個專案、遠端、資料庫或磁碟，黃色是個別檔案。
- 資訊卡最下面用程式碼區塊顯示指令，有語法上色。指令很長時自動挑出會動手的那幾行（附行號），中間用 `…` 省略，最多 5 行；想看完整指令，選「擋下」再請 AI 貼出來。
- AI 這次對話自己建立、之後沒人改過的檔案，刪掉時不問（內容還在對話紀錄裡）；一次刪超過 5 個，或用 `git clean` 清掉時照樣問。
- 強推前會用 `git ls-remote` 問遠端現在的狀態，能發現別人剛推上去的提交。
- 詢問預設會一直等你回答。如果你在 Claude Code 的 `/config` 開了詢問逾時自動繼續，逾時會當成擋下。
- 最早移植自 hamzafer/claude-code-mods（MIT 授權），0.4.0 起判斷與詢問重寫；指令清單參考 [cc-safety-net](https://github.com/kenryu42/cc-safety-net) 和 [destructive_command_guard](https://github.com/Dicklesworthstone/destructive_command_guard)，沒有使用它們的程式碼。

## 設定

跑 `bash setup.sh --config`，到「blast-radius 設定」那一區調整；也可以在 Claude Code 輸入 `/plugin`，到 blast-radius 的設定調整。改完重開 Claude Code 對話生效：

| 設定 | 預設 | 說明 |
|---|---|---|
| Also ask before installing packages | 關 | 裝指定名稱的套件（`npm install zod`）、下載腳本直接執行（`curl … \| bash`）前也先問，並到 npm、PyPI 查套件，標出找不到、剛發佈、很少人用的。這些操作救得回來，所以預設不問 |

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

它防的是不小心，不是沙盒，這些情況攔不到：

- 腳本檔自己做的事（`npm run clean`、`python3 cleanup.py`、`make`），或刻意混淆的指令。
- 用 `>`、`cp`、`mv` 蓋掉既有的檔案：太常見，每次都問會很煩。
- 清單裡沒有的雲端工具，以及從網頁後台或 MCP 工具直接刪除。

改程式後的測試：`claude plugin test mods/blast-radius`（流程與視窗），以及 `bun mods/blast-radius/tests/real-git.ts`（用真的 git 專案驗收該問與不該問的清單；只檢查，不執行那些指令）。
