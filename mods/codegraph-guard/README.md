# codegraph-guard

專案有 CodeGraph 索引時，AI 沒先查索引就全專案搜尋，先擋一次並提醒；再搜一次就放行

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 只在專案有 `.codegraph/codegraph.db` 時作用；擋一次提醒後，再搜一次就放行，不會卡住。
- 指令開頭是 `cd <資料夾> &&` 時，看的是那個資料夾所在專案的索引，不是目前對話的專案；`~`、`$HOME` 開頭的路徑會換成家目錄。
- 只搜套件、建置產物、點開頭的資料夾（`node_modules`、`.git`、`.husky`…）、設定檔或文件（`.json`、`.yml`、`.md`、`*.config.ts`…）時不擋，這些本來就不在索引裡。

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。
