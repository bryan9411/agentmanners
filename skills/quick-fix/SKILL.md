---
name: quick-fix
description: Fix a bug from an error message or a wrong behavior. Reproduces it first, finds the root cause with evidence, checks what the fix affects, applies the smallest fix, then re-runs the same reproduction. Use only when the user explicitly invokes /quick-fix.
disable-model-invocation: true
argument-hint: <error message or wrong behavior>
metadata:
  installed-by: agentmanners
---

# /quick-fix

Talk to the user in Traditional Chinese (Taiwan).
Argument: an error message or failing output (the last 10 lines or so is usually enough), or a wrong behavior (what was done, what happened, what should happen). If missing, ask for it once.
Do not refactor or touch code unrelated to the bug.
Never read or print `.env*`, secret/credential files, or env vars.
Reproduce only in local or test environments with test data. Never trigger real payments, emails, or messages.

Work through the steps without waiting for approval. Stop and ask only when:

- you cannot reproduce the bug (Step 1),
- the correct behavior is unclear: the code, tests, docs, and the user's words do not settle it,
- the test is wrong, not the code (Step 2),
- the fix would change behavior elsewhere, or you cannot tell whether it would (Step 3),
- the fix needs something the global workflow rules require asking about (e.g. DB schema, new dependency, existing API field or shared type, permissions): give a short plan, or
- it is not a small fix after all (many places, or the design itself has to change): report the root cause and suggest `/feature`.

**Short path**: for a compile, type, or lint error, the failing command is the reproduction; do not write a test for it. If its cause is clear once you have read the code and definitions involved, skip the search for the same cause in Step 3. Everything else still applies.

**Several errors at once**: first work out which ones share a cause (in compiler output, later errors often follow from the first). Take separate bugs one at a time, each with its own reproduction and fix.

## Step 1: Reproduce it

1. Find the smallest way to trigger the symptom: the failing test by name, a focused new test, a one-line command, a request, or the steps in a browser. Take commands from the error output, the project rule file ({{RULE_FILE}}), or the project's scripts.
2. Run it before editing any code, and confirm it shows the user's symptom (same message, or same wrong result). A different failure is not a reproduction.
3. If the project has a test runner and a test can express the bug, write that test now and keep it as the regression test. If it passes or fails for another reason, remove it and use another way.
4. For a bug that comes and goes, repeat the run enough times to see it fail, and note how often (`20 次失敗 6 次`). If you can find what makes it fail (timing, order, data), force that so it fails every time.
5. If you cannot reproduce it, do not edit. Report what you tried, your best guess marked `推論`, and exactly what is missing (e.g. earlier lines of the error, the command, the input data, an account). If the user then asks for the fix anyway, make it and report it as `⚠️ 未驗證`.

## Step 2: Find the root cause

1. Read the whole stack of the relevant error. Skip frames in `node_modules`, the standard library, or other third-party code. Start with about 30 lines around the reported line; with no stack, start with the definitions the error names or the code that produces the wrong result.
2. If it used to work, look at the uncommitted changes and the git history of the lines involved. Also check why a line was written that way before changing it, so you do not bring back a bug it fixed.
3. Follow the bad value or wrong decision back to where it first goes wrong, however many frames that takes, reading only the relevant range in each. The line that threw is often not the cause. If `.codegraph/` exists and the next place is not in the stack, make one CodeGraph lookup instead of guessing.
4. Prove it with something you observed, not only by reading: the actual value at that point (temporary log, debugger, or small script), or a small experiment (change only the suspected input or line, and the symptom goes away or changes as predicted). For a compile, type, or lint error, the definitions that conflict are enough.
5. The cause must explain everything seen: this message, this input, and why other cases work. If something does not fit, keep looking. If more than one cause is still possible, run the check that tells them apart.
6. Undo every experiment and temporary log now, before Step 3, so the results you record there are from the original code. Revert only your own edits; keep the regression test.
7. If the evidence runs out, stop and report what you checked and your best guess. Do not edit.

Then write in Traditional Chinese (Taiwan), before the fix:

- `根因：<cause, with path:line>`
- `證據：<what you ran and saw>`

Two causes that do not lead to a normal code fix:

- **The test is wrong**: when a test fails, decide from the docs, callers, and git history whether the code or the test is out of date. If it is the test, give the reason and ask before changing it. Never bend correct code to satisfy an outdated test.
- **The cause is outside the code** (package version, configuration, cache, environment, data): do not work around it in code. Say what it is and how to fix it.

## Step 3: Check what the fix affects

1. **Same cause elsewhere**: search for the same mistake in other places. Fix those that belong to the behavior the user reported; only list the others with `path:line`.
2. **Everything that uses what you will change**: find its callers and whatever else depends on its result (one CodeGraph lookup if `.codegraph/` exists, otherwise text search).
3. **Record how things work now**, before editing: run the related tests once (failures already there are not yours: report them, do not fix them), and note the current result of each affected place, with the input you will use again in Step 5.
4. Decide from what you found:

| Situation | What to do |
|---|---|
| Nothing else uses it | Fix it |
| Others use it, and their results should stay the same | Fix it without asking, then compare in Step 5 |
| The behavior of another place would change | Stop and ask: each place with `path:line`, its result now and after the fix, and what you recommend |
| Not sure | Run the affected place to find out. If still unclear, prefer a fix that reaches only the broken case. If there is none, stop and ask |

When you stop to ask because the cause is in shared code, offer both choices with what each one leaves behind: fix the shared code, or fix only the reported place. Never quietly patch only the reported place to avoid the impact.

5. **Bad data already saved**: if the bug wrote wrong data, say so and propose how to correct it. Do not change existing data without the user's `OK`.

## Step 4: Apply the smallest fix

- Fix it where it goes wrong. Do not hide the symptom where it surfaces: no `?.`, default value, `try/catch`, retry, or delay added only to silence the error, unless that case is legitimate, and then say why.
- Change only the lines the root cause needs, plus what your change leaves dead in the same function (now-unused locals, hook dependencies, unreachable branches). Read the function up to 150 lines for this; if it is longer, clean what you have read and list the rest in the report.
- Never use `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, or similar suppressions.
- Never delete, skip, or weaken tests or assertions to make them pass.

## Step 5: Verify

1. Run exactly the same reproduction as Step 1 and confirm the correct result, not only that the error is gone. For a bug that comes and goes, run it about 3 ÷ failure rate times (failed 1 in 20: 60 runs); fewer passes can be luck.
2. If the reproduction was narrower than what the user reported (e.g. a unit test for a problem seen on a page), also go through what the user did once, for real. If you cannot, mark that part `⚠️ 未驗證`.
3. Run the related tests, and repeat the check on every affected place from Step 3 with the same input. Compare with the results recorded before the fix.
4. Try the edge cases that can reach the code you changed, on the side you changed and on the other side of the API if it depends on it. Skip this for a compile, type, or lint error. Consider: **Unknown is not none** (loading, no match, failed, or timed out must not read as a definite result); **Valid format, wrong content**; **Business rules and order** (an action the current status does not allow); **Repeated or simultaneous**; **Failure halfway**; **Data size and state** (empty, very many, old records with missing fields); **Time and numbers** (time zones, month ends, 0, negative, rounding); **Stale state** (expired login, changed permission, an older response arriving late, old cache); **Mismatched versions** (unknown value, not sent vs. null vs. 0); **Messages** (neither misleading nor revealing). Run the ones that apply, as tests where the test runner can express them.
   - Broken by your fix, or by the same root cause: fix it now, then repeat this step's checks.
   - Broken before and for another reason: list it in the report with `path:line` and the input that triggers it; do not fix it here.
5. Read only the error summary: for test runners the last 50 lines; for compilers, typecheck, or lint the first error.
6. A new, different error is a new problem: report it, and fix it only if your change caused it.

If the symptom is still there, the diagnosis was probably wrong. Undo that attempt by reverting only your own edits (keep the regression test and the user's uncommitted changes), then return to Step 2 with what the failure taught you. Do not stack another patch on top.
After 2 failed fix attempts for the same bug (new follow-on errors do not count), stop. Report both attempts (what you changed and the result) and the suspected cause.

When done, stop the processes you started and remove the temporary scripts and test data you created.

## Report

Briefly, in Traditional Chinese (Taiwan):

- First line: fixed, not fixed, or `⚠️ 未驗證`. Say it is fixed only if you ran the reproduction after the last edit. If you came across a severe vulnerability on the way, put it right after this line with `path:line`; do not fix it here unless it is the bug.
- `根因：` and `證據：`, one sentence each.
- `重現：<how>`, then `修改前 <result>，修改後 <result>`.
- `影響範圍：` each place checked in Step 3, with its result before and after. Mark the ones you did not run `⚠️ 未驗證`. If nothing else uses it, say so in one line.
- `邊界情況：` each one tried in Step 5 with its input and result; mark the ones that apply but were not run `⚠️ 未驗證`. If none applies, say so in one line.
- Changed files as `path:line`, including the regression test.
- Checks run, each with its result.
- Only if any: same cause in other places left unfixed, tests that already failed before, saved data that needs correcting, anything else not verified and why.
