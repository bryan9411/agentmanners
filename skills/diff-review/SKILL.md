---
name: diff-review
description: Review uncommitted changes, or everything since a given branch or commit, for security, edge cases, performance, and callers that no longer match. Use only when the user explicitly invokes /diff-review.
disable-model-invocation: true
argument-hint: "[starting branch or commit]"
metadata:
  installed-by: agentmanners
---

# /diff-review

Talk to the user in Traditional Chinese (Taiwan).
Argument (optional): a starting point, i.e. a branch (`main`) or a commit (`abc123`, reviewed from the commit after it). Without it, review only uncommitted changes.
Do not edit any files. This is a read-only review; report findings only.
Intended for a fresh conversation: judge the change by the diff itself, not by earlier conversation context.
Never read or print `.env*` (except `.env.example`), secret/credential files, or env vars, even if they appear as changed or untracked.

## Step 1: Collect the change

1. Set `<base>`:
   - No argument: `HEAD`. If the repo has no commits yet, use `git diff --cached` in place of `git diff <base>` below.
   - With an argument: if `origin/<argument>` exists, use that, otherwise the argument itself; then `<base>` is the output of `git merge-base <that> HEAD`. Do not fetch. If it does not resolve, say so and stop; never guess another starting point.
2. List the files first, without content: `git diff --stat <base>` (committed since `<base>`, staged, and unstaged together) and `git status --porcelain -uall` (`??` = untracked; `-uall` lists the files inside new folders). With an argument, also run `git log --oneline <base>..HEAD`.
3. Leave out secret files, lockfiles, binaries, and generated output (new dependencies show up in the manifest diff, e.g. `package.json`, `requirements.txt`, `pyproject.toml`). A secret file that is tracked or about to be committed is itself a 高 finding: report its name only.
4. If nothing is left to review, say `沒有可審的改動`, with the reason (no changes, or only skipped files), and stop. When there was no argument, add that a starting point reviews committed work, e.g. `/diff-review main`.
5. Read the diff of the remaining files by naming them: `git diff <base> -- <files>`. Never run `git diff` without file names, because it would print the files you left out. For a large change, go through it in several calls until every file is read. Read the untracked files too.
6. Outside the diff, read only the ranges needed for Step 3 and for confirming a finding, never whole files.

## Step 2: Review the diff

Check these four areas. Report only problems that affect correctness, security, or callers; skip style, naming, and formatting.

1. **Permissions and security**: missing auth/authorization checks, records fetched by a user-supplied ID without an ownership check (IDOR), injection (SQL, command, XSS), path traversal from user-supplied file paths, server-side requests to user-supplied URLs (SSRF), unsafe input handling, secrets in code, secrets or personal data written to logs, overly broad access, new dependencies that are unknown, unmaintained, or look-alike names.
2. **Edge cases**, in front-end and back-end code alike. Go through each kind:
   - **Unknown is not none**: loading, no match, failed, or timed out, shown or returned as a definite result (`沒有外流`, `200` with an empty list); a permission or payment check that counts as passed when it fails
   - **Valid format, wrong content**: missing validation, well-formed but wrong input accepted without a hint, lost leading zeros
   - **Business rules and order**: an action the current status or totals do not allow, blocked only by a hidden button
   - **Repeated or simultaneous**: double submit, retry, two people changing the same record, check-then-write without a transaction or lock, a job that overlaps or runs twice
   - **Failure halfway**: some writes or batch items done and others not, an external call that timed out treated as failed, errors swallowed without a log
   - **Data size and state**: null/empty/undefined, empty lists, boundaries and off-by-one, very many rows, missing fields in old records, deleted in between
   - **Time and numbers**: time zones, day and month ends, 0, negative numbers, rounding, money in floating point, IDs too large for a JavaScript number
   - **Stale state**: expired login, an older response overwriting a newer one, permission or status changed since the page loaded, out-of-date cache or another user's cached data
   - **Mismatched versions**: a value the front end does not handle, a change that breaks older clients, 0 or an empty string treated as not sent
   - **Messages**: text that misleads, or an answer that confirms whether a person or account exists with no limit on repeated lookups
3. **Contract consistency**: changed API routes, request/response shapes, types, function signatures, and the meaning of existing values that callers may no longer match (Step 3).
4. **Performance and external calls**: queries or API calls inside loops (N+1); queries or list endpoints without a limit or pagination; new filter/sort columns with no index (check the schema or migration files); nested loops over data that grows with users; outbound HTTP/SDK calls without a timeout.

Before reporting a 高 finding, confirm it in the code: read the lines around it and the shared layer that may already handle it (e.g. the route's middleware for a missing login check). Drop it if it is handled. A login check does not cover ownership: whether this user may access this record still has to be checked somewhere.

## Step 3: Check every caller

Do this for each API, type, field, or function whose callers could break:

- renamed, removed, or a changed type, parameter, or route
- same name and type but a different meaning: unit (元 → 分), may now be null or empty, sort order, default value, errors thrown, side effects

Skip purely additive changes, such as a new optional field that no existing caller has to handle.

1. Find all callers. For something renamed or removed, search the **old** name. For functions and types, if `.codegraph/` exists, make one CodeGraph lookup per symbol (the `codegraph_explore` MCP tool, otherwise `codegraph explore "<query>"`); fall back to text search if it finds none or the symbol no longer exists. For API paths and fields, use text search; when a field name is common (`total`, `name`), limit it to files that use that API or type.
2. Check all of them in this review. Let the search print about 3 lines of context around each match, and open the file only where that is not enough to tell. When there are many, go in batches until all are checked; never leave the rest for the user or another conversation.
3. If one change has more than about 100 callers, still check them, and say in the report that keeping the old field or behavior alongside the new one may be safer.
4. What the repo cannot show goes under `需要你確認`: callers outside this repo (mobile app, other services, webhooks) and paths or names built at runtime. Say exactly what to check.
<!-- TOOL:antigravity,codex -->

## Step 4: Extra checks (this tool has no guard hooks)

- If a type or signature changed, run the typecheck command from Commands in {{RULE_FILE}} (or {{LOCAL_FILE}}) once, and report only errors related to this change. Skip it if none is listed or it would write build output, and say so.
- With a starting point, look for keys that were added and later removed, because they stay in the history: `git log --oneline -G'AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{36}|sk-[A-Za-z0-9_-]{20}' <base>..HEAD`. Report a real one as 高 with the commit hash only, never the value; the fix is to revoke the key first.
<!-- /TOOL -->

## Report

Write the report in Traditional Chinese (Taiwan):

- First line is the verdict (N = number of 高 findings):
  - No argument: `可以 commit`, or `先修 N 項再 commit`.
  - With a starting point: `可以合併或 push`, or `先修 N 項再合併或 push`.
- Second line is the scope: the starting point, number of commits, number of files, and how many of those files have uncommitted changes. With a starting point, list the commit titles below it (at most 10, then the count) so a wrong starting point is easy to spot. If the starting point was a commit and the range contains a merge commit, say that changes merged from other branches are included, and suggest the main branch as the starting point.
- Sort findings by severity: 高 → 中 → 低.
- Each finding: `file:line`, the problem in one sentence, and a suggested fix.
- An edge-case finding of any severity must name the input or steps that trigger it and what the user then sees or what data ends up wrong; if you cannot, leave it out.
- A 高 finding must name a concrete trigger (the input or state that breaks it, and what goes wrong). If you cannot name one, downgrade it to 中 or 低.
- End with a contract coverage section: each API/type/function checked in Step 3 with its number of callers, e.g. "`order.total`：23 處呼叫，全部檢查完，2 處有問題", then `需要你確認` if there is anything.
- If nothing is found in an area, say so in one line. Do not pad the report.
