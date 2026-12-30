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
Before the user replies `OK` in Step 2, do not edit files. After it, keep going without asking, except where a step says to stop or the global workflow rules require asking about something the `OK` did not cover.
Never read or print `.env*`, secret/credential files, or env vars.

If the change has no behavior worth checking (copy, comments, formatting), say so in one line and just do it under the normal workflow rules, without the steps below.

## Rules for every step

Safety:

- Use only local or test environments and test data. Never trigger real payments, emails, or messages.
- Before the first command or request that could reach stored data or another service, confirm what the app is connected to, showing at most the host and database name, never a password. If you cannot tell, ask.
- Never change or delete local data that was already there. If the work has to (e.g. a migration), say in Step 2 how to restore it.
- Note `git status` first. Changes already there belong to the user: keep them, and leave them out when you compare or revert. If you must edit the same files, say so in Step 2.

What counts as evidence:

- Exercise the real thing the way its user would. Test tools and local settings can skip or fake a behavior; check that they do not here.
- A check counts only if it can fail. Compare it with a case that should give the opposite result (one is enough for places that share the same cause) or, if there is none, with the result before the change. If the opposite case gives the same result, the check proves nothing.
- Before calling something missing or broken, check whether another layer already handles it, and say in one line why the usual one does not apply.
- To show that a fix works, run the same check before and after it: as an automated test if the test runner can show the problem, otherwise by hand with both results reported.
- If you cannot get the evidence safely, say what is missing. Never use an exposed secret to prove that it works.

## Step 1: Find what it affects

Look past the files you will edit: the goal is to find the places the user did not think of.

1. Find the code that owns the data or behavior being changed. If `.codegraph/` exists, use one CodeGraph lookup for it and its callers; otherwise text-search.
2. From there, list every place that reads, shows, exports, caches, or copies the same data, or depends on the same behavior: other pages, APIs, search, feeds, notifications, background jobs, reports, permissions, existing records. Search for each kind that could exist in this project; read only the relevant ranges.
3. Find what is already handled for you. Read 2 or 3 sibling implementations (e.g. the neighboring routes, their controller, their tests) and the shared layers they go through (framework defaults, middleware groups, base classes, global handlers, database constraints). Note what the new code gets from them without extra code, confirmed from the project's effective configuration (e.g. the framework's route list with middleware expanded), not from memory of the framework.
4. Find how this project can be run and exercised: the project rule file ({{RULE_FILE}}, plus {{LOCAL_FILE}} if it exists), its scripts, existing e2e tests, seed data, and any project skill that explains how to run or verify it. Try it once now, without editing files, so Step 2 can say what cannot be checked here.

## Step 2: Agree on the acceptance criteria

Show this, then wait for `OK`. On requested changes, revise and show it again. Omit any part that would be empty.

- **⚠️ 現有嚴重漏洞**: always first. See "Severe problems in existing code" below.
- **影響範圍**: the affected places, each with `path:line`. Say which ones you will change and which only need checking.
- **驗收條件**: grouped as `必須通過` and `次要`, highest risk first. Each one is an observable result (`沒登入的人開草稿網址會看到 404`), not a task (`加上權限檢查`), followed by how you will check it. Mark each one you cannot check here with `⚠️ 目前測不了` and what is missing (e.g. a test account, a service, a browser tool), so the user can provide it or accept it before you start.
- **既有機制已處理**: what the framework or shared layers already cover for this change, each with where it is set up (`登入檢查：web middleware group，app/Http/Kernel.php:38`). No code and no new tests for these.
- **需要你決定**: only product decisions that change the criteria and that the code cannot answer, each with 2 or 3 options, the recommended one first and marked `（推薦）`. If a multiple-choice question tool is available (e.g. AskUserQuestion), use it. A plain `OK` accepts the recommended options. Answers alone are not the `OK`: show what they change in the list, then wait for it.
- **需要先同意**: anything the global workflow rules require asking about (e.g. DB schema, new dependency, existing API fields, permissions), with a short plan covering compatibility and rollback; and any check that needs an install, a login, or a paid call. The user's `OK` covers these too.

Rules for the criteria:

- There is no fixed number. Include one only if you can say who would hit what problem when it fails.
- Consider each of these, and skip what does not apply instead of padding: main flow, failure and invalid input, permissions and data leaking out, the same action repeated or done by two people at once, existing data and existing behavior, every other affected place from Step 1.
- For failure, invalid input, and repeated actions, go through these kinds on the front end and the back end separately. Each kind that can happen here becomes a criterion with the exact input or steps and what the user sees or the API returns:
  - **Unknown is not none**: still loading, no match, failed, or timed out must not read as a definite result (`打錯字號時顯示「查無符合的紀錄，請確認輸入」，不是「沒有外流」`); a permission or payment check that itself fails must not count as passed
  - **Valid format, wrong content**: well-formed but wrong input, extra spaces, full-width or rare characters, leading zeros
  - **Business rules and order**: an action the current status or totals do not allow, sent straight to the API as well (`已出貨的訂單不能取消`, a refund above the amount paid)
  - **Repeated or simultaneous**: sent twice, retried, two tabs, two people at once, Enter that only confirms an input-method choice, a job that overlaps or runs twice
  - **Failure halfway**: some steps or batch items done and others not, a refresh or lost connection, an external call that timed out with its result unknown, a failure nobody would notice
  - **Data size and state**: empty, one, very many, missing fields in old records, deleted in between
  - **Time and numbers**: time zones, day and month ends, 0, negative numbers, rounding, money in floating point
  - **Stale state**: expired login, an older response arriving after a newer one, permission or status changed since the page loaded, out-of-date cache or another user's cached data
  - **Mismatched versions**: a value the front end does not know, an older client still in use, not sent vs. null vs. empty vs. 0
  - **Messages**: says what to do next, neither misleads nor reveals whether a person or account exists, and repeated lookups are limited
- Add a performance criterion only when this change touches a query or list over data that keeps growing, a database or external call inside a loop, or something loaded on every page or by many users at once.
  - Prefer a count that does not depend on the machine (`列出 10 篇或 100 篇，查詢次數都一樣`). Add a time limit only with the data size it applies to (`10 萬篇文章時，搜尋在 1 秒內完成`), based on how fast similar pages are now, and measure it with test data of that size; never estimate a time from reading code.
  - Once the target is met, stop: no caching, indexes, or other tuning that no criterion needs.
- Merge criteria of the same kind into one (`列表、搜尋、RSS 都不會出現草稿`), but check every place it names.
- Leave out lint, typecheck, and "tests pass", which run anyway, and what 既有機制已處理 covers, unless this change could bypass or break it. What only this feature can know (e.g. whether this user may edit this record) is never covered by a framework default; keep it as a criterion.
- If the list is too long to review in one sitting, split the feature into phases (see "Working in phases"). Never drop criteria to make the list shorter.
- If the user changes the request after the `OK`, update the criteria first and show what changed; earlier evidence for the affected ones no longer counts. Wait for a new `OK` only if the scope grows or something needs their agreement.

If the sibling code has a problem that is not severe, never copy it silently and never fix the old code silently:

- The fix belongs in the new code itself: write the new code correctly, and list the old places in the report.
- The fix belongs in a shared layer (e.g. a check a whole route group should have): put it under 需要你決定 with the evidence, how many places it affects, and what turning it on could break. Options: fix the shared layer first as its own change `（推薦）`, protect only the new code for now, or leave it and record the risk.

Severe problems in existing code:

- Severe means someone who should not be able to can use it now to read or change data, take over an account, run code, or cause a financial loss.
- Report only the kinds you come across in Step 1; do not start a security audit for other kinds. For each kind, search the whole project, including its other common forms, before showing the list, so the user decides the scope once. Say what you searched for, and sort every hit:
  - `確定有問題`: proven as "What counts as evidence" requires; for something visible in the file itself (e.g. an exposed secret), its location is enough. Give `path:line`, who can trigger it and how, what they could get, and the evidence. Never print a secret's value.
  - `需要再確認`: not proven. Give `path:line` and what is missing. Not fixed unless the user picks it.
  - Safe: the count only.
- Let the user choose once: fix every `確定有問題` first as its own change, then build the feature `（推薦）`; fix only the ones they pick; or build the feature first. If there are too many to review in one change, propose batches by risk and do only the first.
- If this feature edits or reuses the vulnerable code, the fix is part of this feature; say so instead of offering to postpone it. If that code is only `需要再確認`, try to settle it now; if you cannot, put it under 需要你決定.
- When fixing first: fix the agreed places, show that each kind is fixed, and repeat the search to confirm only the places left out on purpose remain. Then stop so the user can review and commit before the feature starts.
- Found after Step 2: more of the same kind goes in the report, unless this change edits or uses that code; then fix it here. For a different kind, tell the user right away, once, with its search already done.

## Step 3: Implement

Before the first edit, record how things work now:

- Run the related existing tests once. Failures that are already there are not yours: report them, do not fix them.
- For each criterion that says something stays the same, do now exactly what you will do in Step 4, with the same input and data, and note the result (e.g. status code, row count and order, key fields, a screenshot). Keep these notes outside the project.
- If something already behaves differently from what a criterion assumes, stop and ask before editing.

Then implement:

- If the project has a test runner, cover the `必須通過` criteria with automated tests where it can express them, so they stay true later. Do not add a test tool without asking. Test this feature's behavior, not the framework's: having to switch off or fake the framework's test mode is a sign of the latter.
- Write it the way the siblings are written, except for problems found in them in Step 2.
- Before Step 4, compare your own edits with the siblings. For anything they do not have (extra middleware, checks, wrappers, options, test helpers), name the criterion that needs it; if there is none, remove it.
- If you find an affected place that Step 1 missed, add a criterion for it and mark it `（新增）` in the report. Get its result from before the change only if the original version is easy to run without touching the user's changes. If it changes the scope or needs a product decision, stop and ask.

## Step 4: Exercise the real thing

Check every criterion by running the changed software:

| Kind | How |
|---|---|
| Web page | Drive a browser through the flow; reload to confirm data was saved |
| API | Send real requests, including unauthorized and invalid ones |
| CLI or script | Run it with real arguments and check output, exit code, and files |
| Library | Call the public interface from a test or a short script |
| Job, queue, or other background work | Trigger it once and check the resulting data |

- When a result is stored, check the stored data too, not only the screen.
- On failure, fix the cause, then re-check that criterion and every criterion the fix could affect; earlier evidence for those no longer counts. If the same failure remains after 2 fix attempts, stop and report both.
- Never weaken, reword, or drop a criterion to make it pass. If one turns out to be wrong, stop and ask.
- When done, stop the processes you started and remove only the test data you created.

## Working in phases

- In Step 2, list every phase in order, each with one line on what works when it is done, and write detailed criteria only for the current one. The `OK` covers only the current phase and the decisions below.
- Before the first phase, list the decisions that later phases depend on and that are hard to change afterwards (e.g. tables, public APIs), check each against what every phase needs, and agree on them in the first Step 2. Build only the part the current phase needs. If a later phase shows that one was wrong, stop and ask.
- Each phase must be safe to release on its own: users cannot reach unfinished parts, and existing behavior keeps working. Finish it with Step 4 and the report, name the phases that remain, then stop so the user can review and commit.
- Start the next phase again from Step 1, looking only at its own scope and what earlier phases changed. Update the phase list if needed, show the new criteria, and wait for a new `OK`. Its criteria include the `必須通過` ones from earlier phases that it could affect.
- At the end of the last phase, also go through the whole feature once from start to finish, across all phases.

## Stopping partway

Whenever you stop for the user while work remains (a vulnerability fix to commit, the end of a phase), end with one line: to continue in a new conversation, run `/handoff <topic>`, then `/clear`, then `/handoff resume <topic>`.
<!-- TOOL:codex -->
Write `$handoff` instead of `/handoff`.
<!-- /TOOL -->

If the user saves a handoff during this task, make sure the summary holds what cannot be recovered later: every agreed criterion word for word with its current status, the phase list and which phases are done, the results recorded before the change, the user's choices, which uncommitted changes were there before you started, and anything postponed. Under "Read first", list `{{SKILLS_DIR}}/feature/SKILL.md` and the step to continue from.

## Report

In Traditional Chinese (Taiwan), start with one line: how many criteria passed, failed, and were not verified. Right after it, list any severe problems left unfixed, `確定有問題` before `需要再確認`, each with `path:line`. Then list every criterion from Step 2, `必須通過` first:

- `✅ <criterion> → <what you did and the actual result>`. If it failed first, add what was fixed.
- For a criterion that says something stays the same, give both results: `改之前 <result>，改之後 <result>`. Without a result from before the change it is `⚠️ 未驗證`.
- `❌ <criterion> → <actual result and suspected cause>`
- `⚠️ 未驗證 <criterion> → <why, and what is needed to check it>`

Use `✅` only for something you actually ran after the last change that could affect it. A conclusion from reading code is `⚠️ 未驗證`. While any `必須通過` item is `❌` or `⚠️`, do not say the feature is done.

Then, only if any: `上線要做的事` (what must happen outside the code for this to work elsewhere, in order, e.g. migrations, new settings, filling in old data, restarting workers), and other problems found in existing code with `path:line`.

Last, the items the global workflow rules require (changed files, checks run with results, risks).
