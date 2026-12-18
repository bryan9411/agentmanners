---
name: quick-fix
description: Debug fast from the last 10 lines of an error message, state the root cause in one sentence, and apply the smallest possible fix. Use only when the user explicitly invokes /quick-fix.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /quick-fix

Talk to the user in Traditional Chinese (Taiwan).
Argument: the last 10 lines of an error message or failing output (a guideline, not a hard limit).
If the argument has no error message or no `path:line` (e.g. only framework frames or a test summary), ask the user once to paste the earlier lines or tell you the command to re-run. Do not guess.
Do not read whole files. Do not refactor or touch code unrelated to the error.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Find the root cause

1. Extract the file paths and line numbers from the error. Skip frames inside `node_modules`, the standard library, or other third-party code.
2. Start with about 30 lines around the reported line. Widen only where the evidence points: where the bad value is assigned, what produces it, or a definition the error names. If your fix would leave something in that function unused (e.g. it removes a variable's last use), you may read the whole function, at most 150 lines; if it is longer, clean only what you have read and list the rest in the report.
3. If the bad value comes from elsewhere, follow the stack trace upward to where it comes from, however many frames that takes. Jump to the frame that produces or passes the bad value, and read only the relevant range in each.
4. No stack trace (compile, type, or lint errors): start with the definitions of the types or functions named in the error, and widen the same way.
5. If `.codegraph/` exists and what you need is not in the stack trace (e.g. the caller that passes the bad value, or a definition the error names), make one CodeGraph lookup instead of guessing which files to read.
6. Before editing, check that the root cause explains the actual error message; if it does not, keep looking.
7. If the evidence runs out and the cause is still unclear, stop and report what you read and your best guess. Do not edit.

## Step 2: State the root cause

Before editing, write one sentence in Traditional Chinese (Taiwan): `根因：<cause>`.

## Step 3: Apply the smallest fix

- Change only the lines needed to fix the root cause, plus what your change leaves dead in the same function (now-unused locals, hook dependencies, unreachable branches).
- Never use `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, or similar suppressions.
- Never delete, skip, or weaken tests or assertions to make them pass.
- If the fix changes the behavior or signature of a function used elsewhere, check its callers first (one CodeGraph lookup if `.codegraph/` exists, otherwise text search). Keep them working, or fix them as part of this change.
- If the fix needs a DB schema change, a new dependency, or changing an existing API field or shared type, stop and ask with a short plan instead.

## Step 4: Verify

1. Re-run the failing check, narrowed to the failing test file or test name when possible; run the original full command only if it can't be narrowed. If the command is not known from the error output or the project rule file's Commands section (e.g. a runtime error), propose the smallest way to reproduce it (a focused test or a one-line command) and ask the user once to confirm it or give theirs. If Step 3 affected or changed callers, also run their related tests.
2. Read only the error summary: for test runners the last 50 lines; for compilers, typecheck, or lint the first error.
3. A new, different error is a new problem: report it, and fix it only if it is directly caused by your change.

## Stop rule

If the same error (same message and same cause; new follow-on errors do not count) still occurs after 2 fix attempts, stop. Do not try a third time.
Report both attempts (what you changed and the result) and the suspected root cause.

## Report

Briefly, in Traditional Chinese (Taiwan), covering only:

- `根因：` one sentence.
- Changed files as `path:line`.
- The verification command and whether it passed.
