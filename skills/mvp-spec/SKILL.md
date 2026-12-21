---
name: mvp-spec
description: Turn a one-line project idea plus tech stack into a concise SPEC.md (MVP scope, data model, pages and APIs, phased tasks) after asking a few key questions; in an empty repo, also create a starter project with lint, typecheck and test but no features; then optionally split the spec into task cards (docs/PLAN.md + docs/tasks/). Use only when the user explicitly invokes /mvp-spec.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /mvp-spec

Talk to the user in Traditional Chinese (Taiwan). Write `SPEC.md` content in English; keep the four section headings exactly as below.
Argument: a one-line project description plus the tech stack.
If the argument is missing the description or the stack, ask for it once before Step 1.
This command writes `SPEC.md`; in an empty repo it also creates the starter project (Step 4); if the user agrees, it also writes task cards (Step 6). Never implement any SPEC feature.
When talking to the user, call the starter project「初始專案」and task cards「任務卡」.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 0: Empty repo check

- List the repo root. Ignore `.git/`, `README*`, `LICENSE*`, `.gitignore`, `SPEC.md`, `docs/`, and AI rule files.
- If nothing else remains, this is starter mode: Step 4 will run. Otherwise skip Step 4 and write only `SPEC.md`.

## Step 1: Ask first

1. Ask 3 to 5 of the most critical business/architecture questions, numbered, in Traditional Chinese (Taiwan). Pick the ones whose answers change scope or data model, e.g. target users and roles, the one core flow, auth method, payments or third-party integrations, single vs. multi-tenant, hosting constraints.
2. Do not ask what the argument already answers. Do not ask more than 5.
3. Stop and wait for the answers. Do not draft anything yet.
4. If an answer is "you decide", pick the simplest option and mark it `(assumed)` in the spec.

## Step 2: Draft SPEC.md

At most 50 lines in total, exactly these four sections in this order:

```markdown
# <Project> MVP Spec

## 1. MVP Scope
- Goal: <who> can <do what> <measurable bar, e.g. within 3 minutes>
- In: <must-have features, one line each>
- Out: <explicitly deferred features>

## 2. Data Model
- <Entity>: <key fields>; <relations>

## 3. Pages & APIs
- Page `<route>`: <purpose>
- API `<path>`: <METHODs and purpose, one line per resource>

## 4. Phased Tasks
### Phase 1: <name>
- [ ] <feature-sized task>
```

- Goal is one line: the outcome the core user gets, not a feature list. Keep only what the MVP needs to reach it; push nice-to-haves into `Out`.
- Compress: one line per entity (fields inline), one line per API resource with all its methods, no blank lines inside a section.
- In starter mode, do not list project setup as a task; Step 4 does it.
- Phased Tasks: at most 4 phases, at most 5 tasks each. Tasks are feature-sized; commit-level breakdown happens later. Each phase ends in something runnable.
- If the draft exceeds 50 lines, cut scope (move features the Goal does not need to `Out`). Never squeeze lines or drop a section to fit.

## Step 3: Preview and write

1. Show the full draft and its line count. In starter mode, also show the starter plan in at most 5 lines: the scaffold command and every package to install. Wait for the user to reply `OK`; it approves both.
2. If the user asks for changes, revise and show the preview again. Still at most 50 lines.
3. If `SPEC.md` already exists at the repo root, say so in the preview and ask before overwriting.
4. After `OK`, write `SPEC.md` at the repo root.

## Step 4: Create the starter project (starter mode only)

1. Run the stack's official scaffold CLI non-interactively (e.g. `create-next-app`, `npm create vite`); if the stack has none, create its minimal standard layout.
2. If the CLI refuses a non-empty folder, scaffold into a temp subfolder with install and git init skipped, delete any `.git` it created, move everything to the repo root without overwriting `SPEC.md`, remove the temp subfolder, then install at the root.
3. Install only what the scaffold and lint/typecheck/test need. No feature libraries (DB, auth, payment SDKs); SPEC tasks add those. Anything not in the approved plan: stop and ask.
4. Make sure `lint`, `typecheck`, and `test` commands exist, and add one trivial passing test.
5. Do not create pages, APIs, DB schema, env files, or anything from Phased Tasks. Do not commit.
6. Run lint, typecheck, and test once each; read only the error summary (test: the last 50 lines; lint/typecheck: the first error). If one fails, fix once; if it still fails, report it.

## Step 5: Offer task cards

1. Ask in Traditional Chinese (Taiwan) whether to split `SPEC.md` into 任務卡, with a one-line recommendation: skip when the SPEC has 5 or fewer tasks and no unproven technical assumption; otherwise split.
2. In the same message, ask whether to add 驗收測試 to the cards: tests for the core flow, written first and reviewed by the user before any feature is built. One-line recommendation: add them when a mistake in the core flow would be costly or hard to notice (payments, permissions, data migration); otherwise skip.
3. Wait for the answers. If the user declines 任務卡, go to Finish (驗收測試 need the cards). If they accept without mentioning 驗收測試, leave those out.

## Step 6: Write task cards (only if the user agreed)

Goal: each later session reads only `docs/PLAN.md` and one card, implements that card, and can verify it on its own.

- One card = one session = one commit: about one module plus its tests, at most 8 files. Each SPEC task becomes 1 to 3 cards; no commit-level steps inside a card.
- Order by risk, then dependencies. If the SPEC relies on an unproven assumption (third-party access, platform limits, performance, memory), add `Phase 0: Foundation + risk spikes` with one spike card `(S)` per assumption, before anything is built on it. A spike keeps its code as the module's first version and records results in Findings.
- Put a shared-contracts card (types, API/message shapes, storage) in Phase 0 when 2 or more later cards share them.
- Add a scaffold card only if Step 4 did not run and the project has no lint/typecheck/test commands.
- Later phases follow the SPEC phases and still end in something runnable. Do not edit `SPEC.md`.
- List in `Uses:` the files the card must read, from dep cards or the current codebase (e.g. types from a dep card); omit if none.
- Keep pure logic in its own testable modules so "Done when" can name a single test file.
- Only if the user agreed to 驗收測試: add one acceptance card `(A)` right before the first feature card of Phase 1.
  - It writes tests only, at most 5, for the SPEC Goal and what could look fine and still be wrong. They go in `tests/acceptance/`, or the folder the test runner requires.
  - Tests go through real flows from the outside (HTTP, UI, CLI) and never import modules that don't exist yet, so lint and typecheck still pass.
  - Its "Done when": each test fails because the feature is missing, not because of a setup error; the user has reviewed the tests and replied `OK`.
  - Name each acceptance test in the "Done when" of the card that should make it pass. Other cards don't have to make it pass.
  - If it needs a new test tool (e.g. Playwright), mark the card `⚠`.
- Mark `⚠` on a card that adds a dependency or needs a product decision, saying which; the implementer asks before coding.
- "Done when" must be measurable: a test file, a command, or an observable behavior, with numbers where possible.

Leave the `(A)` line out of `docs/PLAN.md` when there is no acceptance card.

1. Preview only `docs/PLAN.md` and the card count; wait for `OK`. On requested changes, revise and preview again.
2. If `docs/PLAN.md` or `docs/tasks/` already exists, say so in the preview and ask before overwriting.
3. After `OK`, write `docs/PLAN.md` and one `docs/tasks/T<NN>-<slug>.md` per card, at most 25 lines each.

`docs/PLAN.md`, one line per card:

```markdown
# <Project> Build Plan

How to continue: take the first unchecked card whose deps are ticked; read only that card and the files it names; implement only that card; do not commit (the user commits); run its "Done when"; tick it here and record decisions in its Findings. If a spike (S) disproves an assumption, stop and propose a SPEC/PLAN change.
(A) = acceptance tests: write only the tests, show them and why each fails, then stop; tick only after the user replies OK. Later cards must not edit, skip, or weaken these tests; if one looks wrong, stop and ask.
⚠ = ask the user before coding (new dependency or product decision).

## Phase 0: Foundation + risk spikes
- [ ] T01 <title> (dep: —) ⚠deps
```

Card:

```markdown
# T<NN> <title>
Phase <n> · Deps: <cards or —> · Uses: <files to read; omit if none> · ⚠ <what needs OK; omit if none>

## Goal
<1-2 lines; for a spike use "## Why a spike" and name the assumption>

## Do
- `<file path>`: <what to build>

## Done when
- <measurable check>

## Findings
-
```

## Finish

Report briefly in Traditional Chinese (Taiwan), covering only:
- `SPEC.md` written and its line count.
- Starter mode: 初始專案 created, with lint/typecheck/test results. Otherwise: 初始專案 skipped because the folder is not empty.
- 任務卡: `docs/PLAN.md` and N cards written, or skipped.
- 驗收測試 (only if added): which card writes them, and that the user reviews them before any feature is built.
<!-- TOOL:claude -->
  Also mention that, once those tests are committed, the user can add `Edit(/tests/acceptance/**)` (use the actual folder) to `permissions.deny` in the project's `.claude/settings.json` so Claude's edit tools can't change them; scripts and shell commands still might. Do not add it yourself.
<!-- /TOOL -->
- Next: commit, then open a new conversation and run `/init-project`; then start the first task of Phase 1, or with 任務卡 just say「請繼續實作」.
