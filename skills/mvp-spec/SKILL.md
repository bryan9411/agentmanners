---
name: mvp-spec
description: Turn a one-line project idea plus tech stack into a concise SPEC.md (MVP scope, data model, pages and APIs, phased tasks) after asking a few key questions. Use only when the user explicitly invokes /mvp-spec.
disable-model-invocation: true
metadata:
  installed-by: my-ai-workflow
---

# /mvp-spec

Talk to the user in Traditional Chinese (Taiwan). Write `SPEC.md` content in English; keep the four section headings exactly as below.
Argument: a one-line project description plus the tech stack.
If the argument is missing the description or the stack, ask for it once before Step 1.
Do not write any code, scaffold the project, or install dependencies. The only file this command writes is `SPEC.md`.
Never read or print `.env*`, secret/credential files, or env vars.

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
- Phased Tasks: at most 4 phases, at most 5 tasks each. Tasks are feature-sized; commit-level breakdown happens later. Each phase ends in something runnable.
- If the draft exceeds 50 lines, cut scope (move features to `Out`). Never squeeze lines or drop a section to fit.

## Step 3: Preview and write

1. Show the full draft and its line count. Wait for the user to reply `OK`.
2. If the user asks for changes, revise and show the preview again. Still at most 50 lines.
3. If `SPEC.md` already exists at the repo root, say so in the preview and ask before overwriting.
4. After `OK`, write `SPEC.md` at the repo root.

## Finish

Report in Traditional Chinese, at most 3 lines: the file written, its line count, and the first task of Phase 1 as the suggested next step.
