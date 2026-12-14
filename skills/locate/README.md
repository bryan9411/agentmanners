# /locate

在不熟的專案裡找程式碼在哪，列出最多 5 個「檔案:行號」，不改任何東西。

[← 回到 README](../../README.md#skills)

## 用途

可以給四種線索，AI 會換成適合的搜尋方式：

| 線索 | 例子 | 怎麼找 |
|---|---|---|
| 畫面上的文字、錯誤訊息 | `付款失敗，請稍後再試` | 直接搜尋原文；找不到就去翻譯檔（i18n）找對應的 key 再搜 |
| 網址 | `https://shop.com/orders/123?tab=items` | 拿掉網域和參數，搜尋路徑，例如路由定義、`orders` |
| 函式、元件、類別、檔名 | `CheckoutButton` | 直接搜，也會試 camelCase、snake_case、kebab-case 等寫法 |
| 行為描述 | `結帳按鈕沒反應` | 轉成可能的程式用詞，例如 `checkout`、`CheckoutButton`、`onClick` |

專案有 `.codegraph/` 時，行為描述會先用 CodeGraph 查；已經知道函式或檔名就直接搜尋。會略過 `node_modules`、建置產物、lockfile 和自動產生的檔案。

## 什麼時候用

不知道某個功能、畫面文字或網址對應的程式在哪裡，想先找到位置再決定要怎麼改。

## 範例

```text
/locate 結帳按鈕沒反應
```

輸出長這樣，最相關的排最前面：

```text
src/routes/orders.ts:42 — 定義 GET /orders/:id 路由並呼叫訂單查詢服務
src/services/orderService.ts:88 — 依訂單 ID 查詢資料庫並組合回傳格式
src/pages/OrderDetail.tsx:15 — 訂單明細頁面元件，呼叫 /orders/:id 取得資料
```

找不到時會回「找不到符合「…」的位置」，並建議另一個搜尋詞。

## 注意事項

- 不讀整個檔案，確認時只看搜尋結果附近 10 行；不改任何檔案。
- 輸出只有清單，沒有其他說明。
