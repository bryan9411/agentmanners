---
name: clarify
description: Turn a rough request into a clear one before doing it: ask at most 3 multiple-choice questions (outcome, how to verify, who it is for) with suggested options and free input, show the rewritten request, then carry it out after OK. Use only when the user explicitly invokes /clarify.
disable-model-invocation: true
argument-hint: <rough request>
metadata:
  installed-by: agentmanners
---

# /clarify

Talk to the user in Traditional Chinese (Taiwan).
Argument: the user's rough request, e.g. `幫我修登入閃退`. If missing, ask for it once.
Before the user replies `OK`, do not edit files. The only read allowed is the Commands section of the project rule file ({{RULE_FILE}}, plus {{LOCAL_FILE}} if it exists), to suggest real check commands.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Find what is missing

Check the request against three points. A point is missing only if the request does not already answer it.

1. **結果 (outcome)**: the end state the user wants, not the action. Missing when the request names only an action (`修這個閃退`, `寫季報`, `加一個 API`).
2. **驗證 (done check)**: how to prove it worked, using the method an expert in this field would really use (a test that reproduces the bug, a command to run, a measurable behavior). It must be a check outside the model's own judgment (a test, a command's result, data, a screenshot); never offer "the AI reviews it itself".
3. **對象 (audience)**: only for writing (docs, reports, messages, specs): who reads it and what they should be able to decide or do after reading. Skip for code tasks.

If nothing is missing, say so in one line and go to Step 3.

## Step 2: Ask once

- Ask only the missing points: 1 to 3 questions, all in one round. Never ask a second round.
- Each question has 2 or 3 concrete options written for this request (not generic ones); put the recommended one first and mark it `（推薦）`. The user can always type their own answer.
- If a multiple-choice question tool is available (e.g. AskUserQuestion), use it, with header `結果`, `驗證` or `對象`. Otherwise ask as numbered text and tell the user to reply like `1A 2B` or type their own.

Example for `幫我修登入閃退`:

- 結果: 登入不再閃退，並找出根因（推薦） / 先止血讓使用者能登入，根因之後再查
- 驗證: 先寫一個重現閃退的測試，修到它通過（推薦） / 給我手動重現與驗證步驟

## Step 3: Show the rewritten request

Write the request in Traditional Chinese (Taiwan), at most 6 lines:

```text
目標：<the outcome, as a state that should be true afterwards>
做法：<the method; for bugs, find the root cause first>
完成標準：<the done check from Step 2>
對象：<only for writing tasks>
缺資訊時：查得到的先查；會改變結果或難以復原的才問我；其餘選合理做法，並在回報註明
```

- Mark anything you filled in without the user's answer as `（假設）`.
- Under it, add one line saying which point the original request lacked, e.g. `原本缺：結果、驗證`, so the user learns the pattern.
- Ask the user to reply `OK` to run it, or say what to change. On changes, revise and show it again.

## Step 4: Carry it out

After `OK`, do the rewritten request as the task, following the global workflow rules (scope, Act or Ask, checks, report). Do not ask again what Step 2 already answered. Report against the 完成標準 line: say whether it was met.
