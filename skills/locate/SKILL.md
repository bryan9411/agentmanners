---
name: locate
description: Quickly locate where a keyword, URL, on-screen text, or described behavior lives in an unfamiliar codebase and list at most 5 file:line entries. Use only when the user explicitly invokes /locate.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /locate

Talk to the user in Traditional Chinese (Taiwan).
Argument: a keyword, a URL, text seen on screen, or a description of a behavior.
Do not read whole files. Do not edit any files.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Classify the argument and pick search terms

- On-screen text or error message (literal string): search the exact string; if not found, search i18n/locale files for it and then search the matching key.
- URL (literal string): drop the host and query string; search the path and its segments (e.g. `/orders/:id` → route definitions, `orders`).
- Identifier (function, component, class, file name): use it as-is, plus obvious variants (camelCase, snake_case, kebab-case).
- Behavior or feature description (e.g. `結帳按鈕沒反應`): turn it into likely code terms (e.g. `checkout`, `CheckoutButton`, `onClick`).

## Step 2: Search

1. Literal strings (on-screen text, URLs, error messages): use text search (Grep/Glob or `grep -rn`), listing only `path:line` matches.
2. Identifiers: use text search. Behavior or feature descriptions: if a `.codegraph/` directory exists, make one CodeGraph lookup first: the `codegraph_explore` MCP tool when available, otherwise run `codegraph explore "<query>"`. Without `.codegraph/`, use text search.
3. If the CodeGraph result is irrelevant, don't re-query: use text search, scoped to the files/dirs it surfaced if any.
4. Skip `node_modules`, build output, lockfiles, and generated files.
5. To confirm a text-search match, read at most 10 lines around it. Don't re-read code CodeGraph already showed.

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
