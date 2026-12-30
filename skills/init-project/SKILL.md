---
name: init-project
description: Initialize or complete this project's AI rule file ({{RULE_FILE}}) with verified Commands and only what the code itself doesn't show. Use only when the user explicitly invokes /init-project.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /init-project

Talk to the user in Traditional Chinese (Taiwan). Write the rule file content in English.
Target rule file: `{{RULE_FILE}}` at the repo root. Local supplement file: `{{LOCAL_FILE}}`.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 0: Empty project check

- List the repo root. Ignore `.git/`, `README*`, `LICENSE*`, `.gitignore`, `SPEC.md`, `docs/`, and AI rule files.
- If nothing else remains (no project config and no source files), stop: write nothing, change no exclude file.
- Tell the user in Traditional Chinese (Taiwan) that there is nothing to detect commands from yet, then check whether `{{SKILLS_DIR}}/mvp-spec/SKILL.md` exists:
  - Exists: create the 初始專案 first with `/mvp-spec` (it writes `SPEC.md` and creates the project), then run `/init-project` again.
  - Missing: offer two ways and let the user pick:
    1. Install `/mvp-spec`: re-run the AgentManners install command (`curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash`), tick `mvp-spec` in the optional Skills menu, open a new conversation, run `/mvp-spec`, then `/init-project`.
    2. Create the project yourself: use the stack's official scaffold command (e.g. `npm create vite@latest`), make sure lint, typecheck, and test commands exist, then run `/init-project` again.
<!-- TOOL:codex -->
- Write these commands with `$` instead of `/` (e.g. `$mvp-spec`).
<!-- /TOOL -->

## Step 1: Scan

- Read project config only (e.g. `package.json`, lockfiles, `tsconfig.json`, `pyproject.toml`, `go.mod`, `Makefile`, CI config) and list top-level directories.
- Detect the package manager from the lockfile.
- Draft these sections; leave out any that would be empty:
  - `## Commands`: dev, build, typecheck, lint, and test commands (the global workflow runs these after coding). Write each as a list item with a label and the command in backticks, e.g. ``- Typecheck: `pnpm tsc --noEmit` `` (the auto-check and am-report mods read them). Write tests as two items: `Test (all)` with the project's full test command (the auto-check mod runs it in the background), and `Test (single file)` with `<file>` as a literal placeholder, never a real path. Keep these two labels exactly; auto-check skips lines with words like "only" or "when". Never add flags that hide warnings (e.g. `--quiet`) to the single-file lint command; a project-wide lint script may keep its own. List only commands whose tool is configured; never invent one. Name missing checks in the report and offer setup as a separate step (adding a dependency needs OK).
  - `## Gotchas`: only what the agent can't learn by reading the repo. Ask the user once, in Traditional Chinese (Taiwan), with examples: places where the code misleads (an old pattern new code must not copy, a folder that looks unused but isn't), team decisions not written in the repo, and things they have had to correct the AI on twice. One line per item, with the reason when there is one (e.g. `Use the auth helper in API routes, because it refreshes expired tokens`), so the agent can tell where the rule does not apply. If the user gives a rule without a reason, ask for the reasons together, once; never invent one. If the user skips, leave the section out.
  - Never describe architecture or directory layout; the agent reads the repo itself.
  - `## Plan` (only if `docs/PLAN.md` exists): one line — `When asked to continue, follow the "How to continue" line at the top of docs/PLAN.md.`

## Step 2: Dry-run Commands (before writing, in Case A and Case B)

- Run typecheck, lint, and one single-file test once each to confirm the command works (package manager, path, flags).
- Do not run dev or build; only confirm the matching script exists (e.g. in `package.json` scripts).
- Do not run the full test command either, because it may be slow; confirm the script exists and does not start watch mode. If it does, write the tool's run-once form instead (e.g. `vitest run`).
- Read only the output summary (last 50 lines).
- If a command fails to run, try fixing it once (e.g. npm → pnpm). If it still fails, mark it `⚠️ 未驗證` in the preview and ask the user to confirm. Never write an unverified command as confirmed.
- A command that runs but whose tests fail is not a command error; report the test failure as-is.

## Step 3: Case A — `{{RULE_FILE}}` does not exist

1. Show the full preview: English, 30 lines max, Commands (+ Gotchas, Plan) only.
2. Wait for the user to reply `OK`, then write `{{RULE_FILE}}`.
3. Ask whether this is a team project. If yes, add `{{RULE_FILE}}` to the local git exclude file (see "Git exclude").

## Step 3: Case B — `{{RULE_FILE}}` already exists

Read the existing file, find what Commands/Gotchas/Plan content is missing, and any section that only describes architecture or directory layout (e.g. `## Architecture` from an earlier `/init-project`), then present both options in Traditional Chinese (Taiwan) and let the user choose:

- **選項 1：直接合併更新原檔** — for personal projects, or when preparing a PR to add commands for the team.
  1. Back up the original to `{{RULE_FILE}}.bak.orig` and add that backup to the git exclude file.
  2. Keep every existing business rule and red line; only add the missing Commands/Gotchas/Plan. Mark any architecture/directory-layout section `建議移除` in the preview (reason: the agent reads the repo itself); move lines in it that state something the code doesn't show into Gotchas, and remove the rest only with the user's OK.
  3. Show the merged preview and wait for `OK` before writing. If the user is not satisfied, cancel and suggest option 2.
- **選項 2：不動原檔，另存本機補充檔** — for team files already under version control that should not be changed.
  1. Do not touch `{{RULE_FILE}}`.
  2. Write only the missing Commands/Gotchas/Plan to `{{LOCAL_FILE}}` at the repo root, with zero content duplicated from `{{RULE_FILE}}`. Show the preview and wait for `OK` before writing.
<!-- TOOL:claude,codex -->
  3. Add `*.local.md` to the git exclude file.
<!-- /TOOL -->
<!-- TOOL:antigravity -->
  3. Create `.agents/rules/` if missing. The file must start with this frontmatter, or Antigravity won't load it: `---`, `trigger: always_on`, `---`, then a blank line. Add `{{LOCAL_FILE}}` to the git exclude file.
<!-- /TOOL -->
  4. After writing, list the project rules you currently see (from both `{{RULE_FILE}}` and `{{LOCAL_FILE}}`) so the user can confirm the local file is being read.

## Git exclude

1. Run `git rev-parse --is-inside-work-tree`. If this is not a git repo, skip the exclude step and tell the user.
2. Get the real path with `git rev-parse --git-path info/exclude` (works in git worktrees, where `.git` is a file).
3. Before appending, check whether the exact line already exists; never add duplicates. Create the parent directory if missing.

## Finish

Report briefly in Traditional Chinese (Taiwan), covering only: files written, commands verified vs. `⚠️ 未驗證`, lines added to the exclude file, and (option 2 only) any architecture/directory-layout section left in `{{RULE_FILE}}` that the team may want to remove.
