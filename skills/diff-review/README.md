# /diff-review

檢查還沒 commit 的改動，或從某個分支、commit 之後的全部改動：資安、邊界情況、呼叫端對不對得上、效能（N+1、沒分頁、缺索引）和外部呼叫逾時。只讀不改。

[← 回到 README](../../README.md#skills)

## 用途

1. 先列出改了哪些檔案，再讀內容。範圍由你決定：

   | 指令 | 範圍 |
   |---|---|
   | `/diff-review` | 還沒 commit 的改動和新檔案 |
   | `/diff-review main` | 從 main 分岔之後的全部改動，含還沒 commit 的 |
   | `/diff-review origin/dev` | 還沒 push 到 dev 的 commit，加上還沒 commit 的改動 |
   | `/diff-review abc123` | `abc123` **之後**的全部改動（不含 `abc123` 本身），含還沒 commit 的 |

   機密檔和 lockfile 不看內容；新加的套件從 `package.json`、`requirements.txt` 這類檔案的改動判斷。
2. 檢查四個面向，只報會影響正確性、安全或呼叫端的問題，不管風格和命名：

   | 面向 | 看什麼 |
   |---|---|
   | 權限與資安 | 缺少登入或權限檢查、改網址裡的 ID 就能看別人的資料（IDOR）、SQL／指令／XSS 注入、使用者給的檔案路徑跳出資料夾（path traversal）、伺服器去抓使用者給的網址（SSRF）、輸入沒處理好、程式碼裡有金鑰、把金鑰或個資寫進 log、權限開太大、新加的套件來路不明、沒人維護或名稱是仿冒的 |
   | 邊界情況 | 前端和後端都看：null、空陣列、邊界值差一、錯誤和逾時路徑、缺少驗證；查無、失敗或逾時卻顯示或回傳成確定的結果；違反業務規則或順序；重複送出、併發；做到一半失敗；登入過期、舊回應蓋掉新的、快取過期；前後端或新舊版本不一致；時區、月底、捨入；訊息誤導或洩漏（[完整 10 類](../../mods/edge-guard/README.md#效果)） |
   | 呼叫端 | 改到的 API 路徑、請求和回應格式、型別、函式簽名，或名稱沒變但意思變了（例如金額從元改成分），呼叫端還對不對得上 |
   | 效能與外部呼叫 | 迴圈裡查資料庫或呼叫 API（N+1）、查詢或列表 API 沒有 limit 或分頁、新的篩選或排序欄位沒加索引、資料量會隨使用者成長的雙層迴圈、對外 HTTP／SDK 呼叫沒設 timeout |

3. 呼叫端檢查：改到的東西可能影響別處時，找出所有呼叫的位置，**在同一次審查裡全部查完**，例如「`order.total`：23 處呼叫，全部檢查完，2 處有問題」。只是新增選填欄位就略過。從程式碼看不到的（手機 App、外部系統、執行時才組出來的路徑）列在「需要你確認」。
4. 標為「高」之前，會先看相關程式碼確認，例如登入檢查是不是已經寫在共用的 middleware，減少誤報。

報告的第一行直接寫結論，例如「可以 commit」或「先修 N 項再 commit」，第二行寫這次審查的範圍。問題依嚴重程度排序，每項附 `檔案:行號`、一句話說明和修法；標為「高」的一定要寫出會出問題的具體輸入或狀態，寫不出來就降級。邊界情況的問題不論高低，都要寫出怎麼觸發，寫不出來就不列。

### 各工具的差別

| 檢查 | Claude Code | Codex、Antigravity |
|---|---|---|
| 型別檢查 | 不在這裡跑，交給 [`auto-check`](../../mods/auto-check/README.md) | 改到型別或函式簽名時，跑一次規則檔 Commands 裡的 typecheck |
| 曾經 commit、後來刪掉的金鑰 | 不在這裡查，交給 [`secret-guard`](../../mods/secret-guard/README.md) | 有給起點時，掃描這段 commit 歷史 |

## 什麼時候用

- 改到 API、共用函式、權限、金流或資料庫，準備 commit 之前。小改動不必每次都跑。
- dev 要合進 main 之前，跑 `/diff-review main`；功能分成好幾筆 commit 時，用起點把整個功能一起看。
- 建議**開新對話**再跑，讓 AI 只看 diff 判斷，不受前面對話影響。
- 和 Claude Code 內建指令的差別（內建指令的說明依 [Claude Code 官方文件](https://code.claude.com/docs/en/commands)）：

  | 指令 | 特色 | 適合 |
  |---|---|---|
  | `/code-review`（內建） | 找正確性 bug；可以調審查強度、加 `--fix` 直接修、加 `--comment` 發到 PR；在背景的子代理執行 | 想要更深入的審查或自動修 |
  | `/security-review`（內建） | 專看資安，比對目前分支和遠端預設分支的差異 | 只想看資安 |
  | `/diff-review` | 固定看上面四個面向；會找出改到的 API、型別被誰呼叫，全部查完 | 改到 API、型別，要確認前後端還對得上；或在 Codex、Antigravity 裡用 |

## 範例

```text
/diff-review
/diff-review main
/diff-review abc123
```

`order.total` 從「元」改成「分」，型別都是數字，型別檢查會過，報告會像這樣：

```text
先修 1 項再合併或 push
範圍：從 main 分岔後 3 筆 commit，5 個檔案（其中 2 個還沒 commit）

高  src/pages/Checkout.tsx:42
    total 已改為「分」，這裡仍直接顯示：100 元的訂單會顯示 10000 元。
    建議：顯示前除以 100。

呼叫端檢查
    order.total：23 處呼叫，全部檢查完，1 處有問題
需要你確認
    手機 App 若有讀 order.total，也要一起改
```

## 注意事項

- 只讀不改，發現問題要修的話，另外跟 AI 說。
- 不會讀或印出 `.env*` 和金鑰檔，即使它們出現在改動清單裡。
- 不會先 `git fetch`，用的是本機目前記得的 `origin/main`。
- 用 commit 當起點時，中間如果合併過其他分支，別人的改動也會算進來；這時改用 `/diff-review main` 比較準。
- 改到很多地方都在用的 API 或函式時，查完全部呼叫端會多花一些 Token。
- Claude Code 沒裝 `auto-check`、`secret-guard` 的話，上表那兩項只剩全域規則提醒 AI 自己做。
