---
name: locate
description: Quickly locate where a keyword, URL, or on-screen text lives in an unfamiliar codebase and list at most 5 file:line entries. Use only when the user explicitly invokes /locate.
disable-model-invocation: true
metadata:
  installed-by: my-ai-workflow
---

# /locate

Talk to the user in Traditional Chinese (Taiwan).
Argument: a keyword, a URL, or text seen on screen.
Do not read whole files. Do not edit any files.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Turn the argument into search terms

- Keyword: use it as-is, plus obvious variants (camelCase, snake_case, kebab-case).
- URL: drop the host and query string; search the path and its segments (e.g. `/orders/:id` → route definitions, `orders`).
- On-screen text: search the exact string first; if not found, search i18n/locale files for it and then search the matching key.

## Step 2: Search

1. If a `.codegraph/` directory exists at the repo root, use CodeGraph first: the `codegraph_explore` MCP tool when available, otherwise run `codegraph explore "<query>"`.
2. Otherwise, use the search tools (Grep/Glob or `grep -rn`), listing only `path:line` matches.
3. Skip `node_modules`, build output, lockfiles, and generated files.
4. To confirm a match, read at most 10 lines around it.

## Output

Output only the list below, nothing else: at most 5 lines, most relevant first.
Each line: `path:line` — one sentence in Traditional Chinese (Taiwan) describing what that code does.

Example:

```text
src/routes/orders.ts:42 — 定義 GET /orders/:id 路由並呼叫訂單查詢服務
src/services/orderService.ts:88 — 依訂單 ID 查詢資料庫並組合回傳格式
src/pages/OrderDetail.tsx:15 — 訂單明細頁面元件，呼叫 /orders/:id 取得資料
```

If nothing is found, output one line: `找不到符合「<argument>」的位置`, plus one suggested alternative search term.
