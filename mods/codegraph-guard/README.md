# codegraph-guard

專案有 CodeGraph 索引時，AI 沒先查索引就全專案搜尋，先擋一次並提醒；再搜一次就放行

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

- 只在專案有 `.codegraph/codegraph.db` 時作用；擋一次提醒後，再搜一次就放行，不會卡住。

## 注意事項

守門類 mod：改變 AI 的行為，終端機和桌面版的 Code 分頁都生效。
