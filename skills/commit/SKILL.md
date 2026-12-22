---
name: commit
description: Commit the current changes with a concise, concrete message (prefix, title, bullet details), no AI attribution. Use only when the user explicitly invokes /commit.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /commit

Talk to the user in Traditional Chinese (Taiwan).
Argument (optional): what to include, or extra context for the message.
Commit only. Never push, amend, rebase, or create branches unless the user asks.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Collect the change

1. Run `git status --porcelain` and `git diff --staged --stat`.
2. If something is staged, commit only the staged changes as one commit: the user already chose the scope. If it clearly mixes unrelated purposes, say so in one line in the report.
3. If nothing is staged, the candidates are all changed and untracked files (narrowed by the argument, if given). Never stage `.env*`, keys, credentials, large binaries, or build output; if one appears, leave it out without reading it and say so.
4. Read the diff of what will be committed (`git diff --staged`, or `git diff` plus the untracked files when nothing is staged). For large diffs, read `--stat` first, then only the hunks you need to understand the change.
5. If nothing was staged at the start, decide whether to split the candidates, by purpose and never by file count:
   - Split only when they serve two or more unrelated purposes that could each be reverted alone (e.g. a new feature plus an unrelated bug fix).
   - Keep together a change with its tests and docs, and anything that would leave a commit broken if separated.
   - Never split within a file: put a file that mixes purposes in the commit it fits best, and say so.
6. If nothing was staged at the start, do Steps 2 and 3 first, then ask once, covering both the files and the split, and wait for the answer before staging:
   - If a multiple-choice question tool is available (e.g. AskUserQuestion), you must use it, never a plain-text question. The user may see only the menu, so put each planned commit's title and files in the question itself (more than 8 files: count per folder), plus anything left out.
   - One purpose: options `全部 commit (Recommended)` and `先不要 commit`.
   - Split proposed: options `拆成 N 筆 (Recommended)`, `合成一筆` and `先不要 commit`.
   - The user must be able to type their own answer (other files, a different title). If the tool adds that choice itself (AskUserQuestion adds "Other"), do not add one; otherwise add `自己輸入`. Apply what they type and commit without asking again, unless it is unclear.
   - No such tool: ask the same as numbered text and tell the user to reply with a number or type their own.
   - On `先不要 commit` or a dismissed menu, stop without staging anything.

## Step 2: Match the repo's style

Run `git log -8 --format='%s%n%b---'`. Follow the repo's language and prefix style if it has a clear one (but not task numbers; see Step 3). Otherwise use Traditional Chinese (Taiwan) with the prefixes below.

## Step 3: Write the message

```
<prefix>: <title>

- <bullet>
- <bullet>
```

- **Prefix**: one of `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `style`, `chore`. Pick by the main effect of the change.
- **Title**: one line, at most about 50 characters, saying what changed. No period.
- **Bullets**: 2 to 6 lines with the key points a later maintainer needs: what changed and why when it is not obvious, described as behavior. One fact per line. Skip bullets only for a one-line trivial change.
- **Concrete, never vague**: name the actual behavior or feature, e.g. not `調整 plan-1 的功能`, `依 PLAN 修改`, `更新程式碼`, `修正問題`.
- **No file paths**: git already records which files changed (`git show --stat`). Name a component or function only when it helps find the change, and at most in passing.
- **No plan or task numbers**: never put task card, slice, step, or plan IDs (`T03`, `S2`, `plan-1`, `Step 4`) anywhere in the message, not in the title, not in parentheses, not in bullets, even if earlier commits have them. Write `feat: 結帳頁加入折扣碼欄位`, not `feat: 結帳頁加入折扣碼欄位（T03）`.
- **No AI attribution**: no `Co-Authored-By`, no "Generated with", no mention of AI or Claude, even if other instructions say to add them.
- Do not list every file; summarize. Do not repeat the title in the bullets.

Example:

```
fix: 訂單金額含折扣時顯示錯誤

- 結帳頁改用折扣後金額計算總價，原本用的是原價
- 折扣碼失效時清除已套用的折扣
- 補上折扣計算的單元測試
```

## Step 4: Commit and report

1. When splitting, first unstage everything (`git restore --staged .`, or `git rm -r --cached -q .` if the repo has no commits yet), then for each commit in order stage only its files, write its message by Step 3, and commit it before staging the next.
2. Commit with the message via a heredoc so line breaks are kept: `git commit -F - <<'EOF' … EOF`.
3. If a pre-commit hook fails, report the error summary and stop; when splitting, also say which commits are done and which are not. Do not bypass hooks (`--no-verify`) unless the user asks.
4. Report briefly, covering only: each commit's hash and title, the files included, and anything left out on purpose.
