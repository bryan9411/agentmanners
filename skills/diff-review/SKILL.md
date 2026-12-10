---
name: diff-review
description: Review the current uncommitted changes before a commit for security, edge cases, and frontend/backend contract consistency. Use only when the user explicitly invokes /diff-review.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /diff-review

Talk to the user in Traditional Chinese (Taiwan).
Do not edit any files. This is a read-only review; report findings only.
Intended for a fresh conversation right before a commit: judge the change by the diff itself, not by earlier conversation context.
Never read or print `.env*`, secret/credential files, or env vars, even if they appear as changed or untracked.

## Step 1: Collect the change

1. Run `git diff HEAD` (covers both staged and unstaged changes).
2. Run `git status --porcelain` and read each untracked (`??`) file. Skip binaries, lockfiles, and generated output (new dependencies show up in the manifest diff, e.g. `package.json`, `requirements.txt`, `pyproject.toml`).
3. Do not read any other file in full. The only exception is the contract check in Step 3.

## Step 2: Review the diff

Check these four areas. Report only problems that affect correctness, security, or callers; skip style, naming, and formatting.

1. **Permissions and security**: missing auth/authorization checks, records fetched by a user-supplied ID without an ownership check (IDOR), injection (SQL, command, XSS), path traversal from user-supplied file paths, server-side requests to user-supplied URLs (SSRF), unsafe input handling, secrets in code, secrets or personal data written to logs, overly broad access, new dependencies that are unknown, unmaintained, or look-alike names.
2. **Edge cases**: null/empty/undefined, empty lists, boundaries and off-by-one, error and timeout paths, concurrency, missing validation.
3. **Frontend/backend contract consistency**: changed API routes, request/response shapes, types, and function signatures that callers may no longer match.
4. **Performance and external calls**: queries or API calls inside loops (N+1); queries or list endpoints without a limit or pagination; new filter/sort columns with no index (check the schema or migration files); nested loops over data that grows with users; outbound HTTP/SDK calls without a timeout.

## Step 3: Contract check (targeted caller search)

For each API, type, or function signature changed in the diff:

1. Find all call sites and list only `path:line` (cheap; do not open files yet). For functions and types, if `.codegraph/` exists, make one CodeGraph lookup per symbol (the `codegraph_explore` MCP tool, otherwise `codegraph explore "<query>"`); fall back to text search if it finds none. For API paths (literal strings like `/api/users`), use text search.
2. Read at most 5 call sites per changed API/type, at most 30 lines around each. Prefer call sites that cross the frontend/backend boundary.
3. Record coverage, e.g. "`getUser` 共 23 處呼叫，已檢查 5 處，建議人工確認其餘".

## Report

Write the report in Traditional Chinese (Taiwan):

- First line is the verdict: `可以 commit`, or `先修 N 項再 commit` (N = number of 高 findings).
- Sort findings by severity: 高 → 中 → 低.
- Each finding: `file:line`, the problem in one sentence, and a suggested fix.
- A 高 finding must name a concrete trigger (the input or state that breaks it, and what goes wrong). If you cannot name one, downgrade it to 中 or 低.
- End with a contract coverage section listing each changed API/type with its coverage line.
- If nothing is found in an area, say so in one line. Do not pad the report.
