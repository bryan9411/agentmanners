# secret-guard

機密要進入 AI 對話或離開這台電腦前，先問你；日常操作不問，其他輸出裡的金鑰自動遮掉

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

| 會先問你 | 不會問 |
|---|---|
| 讀機密檔：`cat .env`、`Read ~/.ssh/id_rsa`、`git show HEAD:.env`、`ssh 主機 "cat .env"` | 列檔名、檢查存在、改權限；讀 `.env.example`、公開金鑰、公開憑證 |
| 印出環境變數或 token：`env`、`echo $API_KEY`、`gh auth token`、`kubectl get secret -o yaml` | 只看名稱或數量：`cut -d= -f1 .env`、`grep -c`；`echo $PATH` |
| 送到外部：`curl -F file=@.env`、`scp .env 主機:`、`tar … .env \| nc`；MCP 工具帶到機密檔或金鑰 | 程式自己載入：`source .env && npm start`、`--env-file .env`、`ssh -i key.pem`；連 localhost |
| 用機密變數登入外部網站：`curl -H "Authorization: Bearer $TOKEN"`（同一個變數和網站可以選這次對話都允許） | 一般 `curl`；`gh`、`aws`、`psql` 等工具用自己的登入 |
| 複製到沒保護的檔案：`cp .env /tmp/x.txt`、`tar czf out.tgz .env` | 備份成同類檔案：`cp .env .env.local`；寫入或修改 `.env` |
| 寫檔新增金鑰、commit 或 push 帶到金鑰、第一次 commit 機密檔 | 寫到 git 忽略或不在 git 裡的檔案（只通知）；檔案裡本來就有的金鑰 |
| 你自己的訊息貼了金鑰，或用 `@` 附上機密檔 | 一般訊息 |

機密檔包含：`.env` 類、`.envrc`、`.dev.vars`；SSH、GPG 私鑰；`.pem`、`.key`、`.p12`、`.jks` 等憑證私鑰；AWS、GCP、Azure、K8s、Docker、Terraform（`tfstate`、`tfvars`）；家目錄的 `.npmrc`、`.pypirc`、`.netrc`、`.git-credentials`、`.pgpass`、`gh` 登入檔；`credentials.json`、`service-account*.json`、`secrets.yaml`；shell 歷史紀錄。

詢問時的選項：

| 選項 | 效果 |
|---|---|
| 擋下 | 不執行；直接按 Enter、關掉視窗、自己打字回答，或沒有畫面可以問（例如 `claude -p`）也一樣 |
| 只給遮蔽版 | AI 只看得到變數名稱，值全部遮掉；同一個檔案這次對話不再問 |
| 允許一次 | 允許這一次，AI 會看到原文或送出去 |
| 這次對話都允許 | 只在登入外部網站時出現：同一個變數和網站，這次對話不再問 |
| 不是機密 | 誤判時用：同一個值這次對話不再問也不再遮 |

- 你自己的訊息被問時，選項是「不要送出」（文字留在輸入框）、「遮蔽後送出」、「照原文送出」。
- 詢問視窗上方有一張資訊卡，列出內容、方式與去向：紅色是會離開這台電腦，黃色是 AI 會看到，藍色是寫進檔案或 git。
- 執行指令時，資訊卡最下面用程式碼區塊顯示指令：自動挑出碰到機密或對外連線的那幾行（附行號），最多 5 行。寫在指令裡的金鑰和密碼會先換成 `••••`；形式太特別的密碼可能認不出來，分享畫面前還是看一眼。讀檔、寫檔、自己貼的訊息沒有指令，不會顯示。
- 詢問預設會一直等你回答。如果你在 Claude Code 的 `/config` 開了詢問逾時自動繼續，逾時會當成擋下。
- 其他工具輸出裡的金鑰（40 多種格式，加上 JSON、YAML、ini 裡像隨機字串的密碼欄位）直接遮掉，不用問。有裝 [gitleaks](https://github.com/gitleaks/gitleaks) 會再加上它的規則，只在本機執行。
- 在 Claude Code 輸入 `/secret-guard` 可以看這次對話遮掉、詢問了什麼。
- 移植自 hamzafer/claude-code-mods 的 secret-guard（MIT 授權）；機密檔與指令清單參考 EnvShield（Rouhaiseki/claude-safety-suite，MIT 授權）與 gitleaks。舊版的 `env-guard` 跑 `--update` 時會自動換成 `secret-guard`。

## 設定

跑 `bash setup.sh --config`，到「secret-guard 設定」那一區調整；也可以在 Claude Code 輸入 `/plugin`，到 secret-guard 的設定調整。改完重開 Claude Code 對話生效：

| 設定 | 預設 | 說明 |
|---|---|---|
| Hide secrets in tool output | 開 | 其他工具輸出裡的金鑰先遮掉才給 AI 看 |
| Use gitleaks | 開 | 有裝 gitleaks 時加上它的偵測規則 |
| Check your own messages | 開 | 你的訊息帶到金鑰或機密檔時，送出前先問 |
| Files never to ask about | 空白 | 不含真機密的檔案，用逗號分開，例如 `.env.test, certs/dev.pem` |

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。

它防的是不小心外流，不是沙盒，這些情況攔不到：

- 腳本檔自己讀機密再送出去（`python3 upload.py`、`npm run deploy`），或刻意混淆的指令、先存到剪貼簿或別的檔案再送。
- 一般檔案裡看起來不像隨機字串的密碼（例如 `config.json` 的 `"password": "summer"`）；沒有固定格式、也沒有欄位名稱的金鑰。
- 圖片、PDF 裡的機密。

更完整的 `.env` 防護做法比較，見 README 的[機密資訊防護](../../README.md#機密資訊防護env)。
