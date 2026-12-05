---
name: mvp-spec
description: Turn a one-line project idea plus tech stack into a concise SPEC.md (MVP scope, data model, pages and APIs, phased tasks) after asking a few key questions; in an empty repo, also create a starter project with lint, typecheck and test but no features. Use only when the user explicitly invokes /mvp-spec.
disable-model-invocation: true
metadata:
  installed-by: my-ai-workflow
---

# /mvp-spec

Talk to the user in Traditional Chinese (Taiwan). Write `SPEC.md` content in English; keep the four section headings exactly as below.
Argument: a one-line project description plus the tech stack.
If the argument is missing the description or the stack, ask for it once before Step 1.
This command writes `SPEC.md`; in an empty repo it also creates the starter project (Step 4). Never implement any SPEC feature.
When talking to the user, call the starter project「初始專案」.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 0: Empty repo check

- List the repo root. Ignore `.git/`, `README*`, `LICENSE*`, `.gitignore`, `SPEC.md`, `docs/`, and AI rule files.
- If nothing else remains, this is starter mode: Step 4 will run. Otherwise skip Step 4 and write only `SPEC.md`.

## Step 1: Ask first

1. Ask 3 to 5 of the most critical business/architecture questions, numbered, in Traditional Chinese. Pick the ones whose answers change scope or data model, e.g. target users and roles, the one core flow, auth method, payments or third-party integrations, single vs. multi-tenant, hosting constraints.
2. Do not ask what the argument already answers. Do not ask more than 5.
3. Stop and wait for the answers. Do not draft anything yet.
4. If an answer is "you decide", pick the simplest option and mark it `(assumed)` in the spec.

## Step 2: Draft SPEC.md

At most 50 lines in total, exactly these four sections in this order:

```markdown
# <Project> MVP Spec

## 1. MVP Scope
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

- Keep only what the MVP needs; push nice-to-haves into `Out`.
- Compress: one line per entity (fields inline), one line per API resource with all its methods, no blank lines inside a section.
- In starter mode, do not list project setup as a task; Step 4 does it.
- Phased Tasks: at most 4 phases, at most 5 tasks each. Tasks are feature-sized; commit-level breakdown happens later. Each phase ends in something runnable.
- If the draft exceeds 50 lines, cut scope (move features to `Out`). Never squeeze lines or drop a section to fit.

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
6. Run lint, typecheck, and test once each; read only the last 50 lines. If one fails, fix once; if it still fails, report it.

## Finish

Report in Traditional Chinese, at most 4 lines:
- `SPEC.md` written and its line count.
- Starter mode: 初始專案 created, with lint/typecheck/test results. Otherwise: 初始專案 skipped because the folder is not empty.
- Next: commit, then open a new conversation and run `/init-project`, then start the first task of Phase 1.
