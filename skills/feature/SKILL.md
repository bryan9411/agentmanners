---
name: feature
description: Build a feature or behavior change and prove it works. Finds everything it affects, lists acceptance criteria for the user's OK, implements, then exercises the real thing and reports evidence per criterion. Use only when the user explicitly invokes /feature.
disable-model-invocation: true
argument-hint: <feature to build>
metadata:
  installed-by: agentmanners
---

# /feature

Talk to the user in Traditional Chinese (Taiwan).
Argument: the feature or behavior change, e.g. `部落格文章加上草稿功能`. If missing, ask for it once.
Before the user replies `OK` in Step 2, do not edit files.
Never read or print `.env*`, secret/credential files, or env vars.

If the change has no behavior worth checking (copy, comments, formatting), say so in one line and just do it under the normal workflow rules, without the steps below.

## Step 1: Find what it affects

Look past the files you will edit: the goal is to find the places the user did not think of.

1. Find the code that owns the data or behavior being changed. If `.codegraph/` exists, use one CodeGraph lookup for it and its callers; otherwise text-search.
2. From there, list every place that reads, shows, exports, caches, or copies the same data, or depends on the same behavior: other pages, APIs, search, feeds, notifications, background jobs, reports, permissions, existing records. Search for each kind that could exist in this project; read only the relevant ranges.
3. Find what is already handled for you. Read 2 or 3 sibling implementations (e.g. the neighboring routes, their controller, their tests) and the shared layers they go through (framework defaults, middleware groups, base classes, global handlers, database constraints). Note which protections and behaviors the new code gets from them without extra code. Confirm it applies here from the project's effective configuration (e.g. the framework's route list with middleware expanded), not from memory of the framework.
4. Find how this project can be run and exercised: the project rule file ({{RULE_FILE}}, plus {{LOCAL_FILE}} if it exists), its scripts, existing e2e tests, seed data, and any project skill that explains how to run or verify it. Try it once now, without editing files, so Step 2 can say what cannot be checked here.

## Step 2: Agree on the acceptance criteria

Show this, then wait for `OK`:

- **⚠️ 現有嚴重漏洞**: always first. Omit when there are none. See "Severe problems in existing code" below.
- **影響範圍**: the affected places, each with `path:line`. Say which ones you will change and which only need checking.
- **驗收條件**: grouped as `必須通過` and `次要`, highest risk first. Each one is an observable result (`沒登入的人開草稿網址會看到 404`), not a task (`加上權限檢查`), followed by how you will check it. Mark each one you cannot check here with `⚠️ 目前測不了` and what is missing (e.g. a test account, a service, a browser tool), so the user can provide it or accept it before you start.
- **既有機制已處理**: what the framework or shared layers already cover for this change, each with where it is set up (`CSRF：web middleware group，app/Http/Kernel.php:38`). No code and no new tests for these. Omit when there are none.
- **需要你決定**: only product decisions that change the criteria and that the code cannot answer, each with 2 or 3 options, the recommended one first and marked `（推薦）`. If a multiple-choice question tool is available (e.g. AskUserQuestion), use it. Omit when there are none.
- **需要先同意**: anything the global workflow rules require asking about (e.g. DB schema, new dependency, existing API fields, permissions), with a short plan covering compatibility and rollback; and any check that needs an install, a login, or a paid call. The user's `OK` covers these too. Omit when there are none.

Rules for the criteria:

- There is no fixed number. Include one only if you can say who would hit what problem when it fails.
- Consider each of these, and skip what does not apply instead of padding: main flow, failure and invalid input, permissions and data leaking out, existing data and existing behavior, every other affected place from Step 1.
- Add a performance criterion only when this change touches one of these: a query or list over data that keeps growing, a database or external call inside a loop, or something loaded on every page or by many users at once. Otherwise leave performance out.
  - Make it measurable: prefer a count that does not depend on the machine (`列出 10 篇或 100 篇，查詢次數都一樣`); add a time limit only with the data size it applies to (`10 萬篇文章時，搜尋在 1 秒內完成`). Base the limit on how fast similar pages are now, and say so; the user confirms it with `OK`.
  - Measure with local test data of that size. If that is not possible here, mark it `⚠️ 目前測不了`; never estimate a time from reading code.
  - If the target is met, stop there: no caching, indexes, or other tuning that no criterion needs.
- Merge criteria of the same kind into one (`列表、搜尋、RSS 都不會出現草稿`), but check every place it names.
- Leave out what 既有機制已處理 covers, unless this change could bypass or break it. What only this feature can know (e.g. whether this user may edit this record) is never covered by a framework default; keep it as a criterion.
- If the sibling code itself has a problem (a missing protection, an unsafe pattern), never copy it silently and never fix the old code silently. Which case it is depends on where the fix belongs:
  - In the new code itself (e.g. parameterized queries, checking that the user may edit this record): write the new code correctly, and list the old places with `path:line` in the report as a separate follow-up, unless they are severe (next section).
  - In a shared layer (e.g. CSRF or login middleware for the whole route group): list it under 需要你決定 with the evidence, how many existing places it affects, and what turning it on could break (e.g. existing callers that send no token). Options: fix the shared layer first as its own change `（推薦）`, protect only the new code for now, or leave it and record the risk.
- Leave out lint, typecheck, and "tests pass"; those run anyway.
- If the list is too long to review in one sitting, the feature is too big: propose splitting it into phases that each work on their own, and do only the first after `OK`. Never drop criteria to make the list shorter.

Severe problems in existing code:

- Severe means someone who should not be able to can use it now to read or change data, take over an account, run code, or cause a financial loss (e.g. SQL injection, a missing login or ownership check, an exposed secret). Everything else waits for the report.
- Report only the kinds of problem you come across in Step 1; do not start a security audit for other kinds.
- When you come across one, search the whole project for the same kind before showing the list, including its other common forms (for SQL injection: every raw-query call that takes a variable, not only the exact line you saw). Read enough of each hit to sort it: `確定有問題`, `需要再確認`, or safe (count only). Show them all at once, with what you searched for, so the user decides the scope once.
- For each `確定有問題` give: `path:line`, who can trigger it and how, what they could get, and whether you confirmed it by running it in a local or test environment or only read the code (`推論`). Never print a secret's value.
- Let the user choose once: fix all of them first as their own change, then build the feature `（推薦）`; fix only the ones they pick; or build the feature first and fix them later. If there are too many to review in one change, propose batches by risk and do only the first; the rest go in the report. If this feature edits or reuses the vulnerable code, the fix is part of this feature; say so instead of offering to postpone it.
- If the user chooses to fix first: write tests that fail because of the problem, fix the agreed places, and run the same search again to confirm only the places left out on purpose remain. Then stop once so the user can review and commit before the feature starts.
- More of the same kind found after Step 2 goes in the report; do not ask again or widen the change. Only if it is in code this change edits or uses, fix it as part of this change.
- A different kind of severe problem found after Step 2: tell the user right away, once, with its own search already done.
- Repeat everything postponed or left unfixed at the top of the report.

On requested changes, revise and show it again.

## Step 3: Implement

Before the first edit, record how things work now:

- Run the related existing tests once. Failures that are already there are not yours: report them, do not fix them.
- For each criterion that says something stays the same, do now exactly what you will do in Step 4, with the same input and data, and note the result (e.g. status code, row count and order, key fields, a screenshot). Keep these notes outside the project.
- If something already behaves differently from what a criterion assumes, tell the user before editing.

Then implement:

- Follow the global workflow rules (scope, coding, checks).
- If the project has a test runner, cover the `必須通過` criteria with automated tests where it can express them, so they stay true later. Do not add a test tool without asking.
- Write it the way the siblings are written, except for problems found in them in Step 2. Do not add a layer that 既有機制已處理 already provides.
- Test this feature's behavior, not the framework's. A test that must switch off or fake the framework's test mode to see a result is a sign that it tests the framework.
- Before Step 4, compare your diff with the siblings. For anything they do not have (extra middleware, checks, wrappers, options, test helpers), name the criterion that needs it; if there is none, remove it.
- If you find an affected place that Step 1 missed, add a criterion for it and mark it `（新增）` in the report. If it changes the scope or needs a product decision, stop and ask.

## Step 4: Exercise the real thing

Check every criterion by running the changed software the way its user would:

| Kind | How |
|---|---|
| Web page | Drive a browser through the flow; reload to confirm data was saved |
| API | Send real requests, including unauthorized and invalid ones |
| CLI or script | Run it with real arguments and check output, exit code, and files |
| Library | Call the public interface from a test or a short script |
| Job, queue, or other background work | Trigger it once and check the resulting data |

- Use only local or test environments and test data. Never use production data or services, and never trigger real payments, emails, or messages.
- When a result is stored, check the stored data too, not only the screen.
- On failure, fix the cause, then re-check that criterion and every criterion the fix could affect; earlier evidence for those no longer counts. If the same failure remains after 2 fix attempts, stop and report both.
- Never weaken, reword, or drop a criterion to make it pass. If one turns out to be wrong, ask the user.
- When done, stop the processes you started and remove the test data you created.

## Stopping partway

Whenever you stop for the user while work remains (a vulnerability fix to commit, the end of a phase), end with one line: to continue in a new conversation, run `/handoff <topic>`, then `/clear`, then `/handoff resume <topic>`.
<!-- TOOL:codex -->
Write `$handoff` instead of `/handoff`.
<!-- /TOOL -->

If the user saves a handoff during this task, make sure the summary holds what cannot be recovered later: every agreed criterion word for word with its current status, the results recorded before the change, the user's choices, and anything postponed. Under "Read first", list `{{SKILLS_DIR}}/feature/SKILL.md` and the step to continue from.

## Report

In Traditional Chinese (Taiwan), start with one line: how many criteria passed, failed, and were not verified. Then list every criterion from Step 2, `必須通過` first:

- `✅ <criterion> → <what you did and the actual result>`. If it failed first, add what was fixed.
- For a criterion that says something stays the same, give both results: `改之前 <result>，改之後 <result>`. Without a result from before the change it is `⚠️ 未驗證`.
- `❌ <criterion> → <actual result and suspected cause>`
- `⚠️ 未驗證 <criterion> → <why, and what is needed to check it>`

Use `✅` only for something you actually ran after the last change that could affect it. A conclusion from reading code is `⚠️ 未驗證`. While any `必須通過` item is `❌` or `⚠️`, do not say the feature is done.

Then the items the global workflow rules require (changed files, checks run with results, risks).
