---
name: learn
description: Plan and set up a self-study course for any topic (programming, tech, or non-programming topics such as investing or languages) with Claude as tutor; or upgrade an existing learning folder that has .learning/RULES.md. Use only when the user explicitly invokes /learn.
disable-model-invocation: true
argument-hint: <topic to learn>
metadata:
  installed-by: agentmanners
---

# /learn

Talk to the user in Traditional Chinese (Taiwan). Instruction files you generate for the agent (`RULES.md`, `unit`, `stage`, `setup.sh`) are written in English; files the user reads (`LEARN-PLAN.md` sections 1–3, `ROADMAP.md`, `PROGRESS.md`, `HANDBOOK.md`, `SETUP.md`) are written in Traditional Chinese (Taiwan).
Argument: the topic. If missing, ask for it once.
Current template version: `learn-version: 1`.
Never read or print `.env*`, secret/credential files, or env vars.
<!-- TOOL:codex -->
Codex sandbox: in the default `workspace-write` mode shell commands have no network, so `git clone`/`pull`/`push` and package installs fail; `.git/` and `.agents/` are read-only, so `git commit` and `.learning/setup.sh` (writes `.agents/skills/`) are blocked too. Before the first one, tell the user to set `[sandbox_workspace_write] network_access = true` in `~/.codex/config.toml` or approve the command when asked; never skip a push silently. Web search defaults to cached results; for current versions and rules, suggest `web_search = "live"` in the same file.
<!-- /TOOL -->

## Step 0: Pick the mode

1. `.learning/RULES.md` exists in the current folder → **upgrade mode**: go to "Upgrade mode" and skip Steps 1–6.
2. Otherwise classify the topic:
   - The main output is code or runnable software → **project mode**
   - Anything else (investing, languages, theory, job skills…) → **course mode**
   - Unclear (data analysis, Excel, photo editing) → ask in Step 1
3. Pick the delivery:
   - Current folder is empty (ignore `.git`, `README*`, `LICENSE*`, `.gitignore`) → **build here**: after the plan is confirmed, run its setup steps in this folder
   - Otherwise → **write a file**: ask which new folder to use (default `~/Documents/<short-english-topic-name>/`), create it, and save `LEARN-PLAN.md` there

## Step 1: Ask first

Ask once, at most 4 questions, skip what is already known:

1. Background: related experience, familiar fields, current level in this topic
2. Goal: job hunting (ask target role) / for work / own product or finances / hobby
3. Environment: one or two computers, OS
4. Project mode → project preference (or you propose); course mode → learning style (theory / case studies / hands-on)

Do not ask weekly hours: every unit is sized to 60–90 minutes.

**Level check**: then give 3–5 short questions from easy to hard to verify the real level, not just self-assessment. If the user says 跳過, skip it. Use the result to pick where stage 1 starts.

## Step 2: Research (not from memory)

Run 5–10 web searches and record the check date:

- Project mode: current stable versions, mainstream tools, officially recommended patterns, common architectures
- Course mode: current rules, fees, regulations and official resources (for local topics, Taiwan regulators and official sites first), accepted learning order
- Both: common learner mistakes; for job goals, skills listed in job posts

Source priority: official docs or regulators > standards > well-known professional communities > blogs. Versions, tools and numbers come from research, not memory.

## Step 3: Design the course

- **Backbone**: project mode → one project whose requirements naturally force every skill; course mode → one running practical task (e.g. simulated portfolio with a trade journal, personal budget system, a portfolio of work) that each stage extends. Offer 3–5 options, recommend one (user can judge quality, materials are easy to get, matches the goal), with a requirement → skill table.
- **Stages**: project 5–12, course 4–10, each ~2–5 weeks. Stage 1 starts from the level-check result; foundations before advanced; every stage ends with something showable or checkable.
- **Milestones**: job goal → 🎯 interview checkpoints (stage reached, roles to apply for, what the resume can say); otherwise → 🎯 milestones (what the user can actually do).
- **Deliberately skip**: common things not worth time now, with reasons.
- **Tech choices** (project): one-line reason each; avoid learning two languages at once.
- **Intuition traps**: 2–4 places where the user's existing experience will mislead them.
- **Risk questions** (project): four design-doc risk questions, default permissions / concurrency / scale / failure; swap for the topic's 4 most common failure areas if those do not fit.
- **High-risk topic** (investing/finance, medical/health, legal): keep the `[high-risk]` blocks.

## Step 4: Write LEARN-PLAN.md

Fill the "LEARN-PLAN outline" below, then append the "File templates" as appendices A–F (wrap each in a four-backtick fence). While filling:

- `[project]…[/project]` keep only in project mode; `[course]…[/course]` only in course mode; `[high-risk]…[/high-risk]` only for high-risk topics. Remove the markers.
- Replace every `{…}` with real content. No braces left.
- No database or Docker yet: keep those setup steps (they are conditional). Cannot "deploy" (library, CLI): use the topic's way to show it (package registry, downloadable binary).
<!-- TOOL:claude -->
- Local rules file: `{{LOCAL_FILE}}`. If it is `CLAUDE.local.md`, it contains `@.learning/RULES.md` and setup copies `.learning/skills/*` to `.claude/skills/`. Otherwise it contains: `Read .learning/RULES.md at session start. When I type /unit or /stage, read .learning/skills/<name>/SKILL.md and follow it.` and nothing is copied.
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
- Local rules file: `{{LOCAL_FILE}}`; course mode uses `{{RULE_FILE}}` instead (the folder is not a repo, so the tool loads it natively), and that name replaces `{{LOCAL_FILE}}` everywhere below. It contains: `Read .learning/RULES.md at session start. When I type /unit or /stage, read .learning/skills/<name>/SKILL.md and follow it.` Setup copies `.learning/skills/*` to `.agents/skills/`.
<!-- /TOOL -->

## Step 5: Self-check

- [ ] No `{` `}` placeholders or block markers left
- [ ] Requirement → skill table covers every stage
- [ ] Every stage is concrete enough to split into 60–90 minute units
- [ ] Milestones match the goal
- [ ] Versions, tools and numbers come from research, with a check date
- [ ] Appendix A starts with `learn-version: 1` and is at most 100 lines
- [ ] High-risk topic → RULES has the "Safety limits" section

## Step 6: Deliver

- **Build here**: show the recommended project/task, stage names and plan highlights; after the user confirms, run the plan's setup steps in this folder.
- **Write a file**: reply only with
  1. The recommended project/task with one reason, then stage names (one per line)
  2. How to start:
     - Project mode: create two empty GitHub repos (main project, can be public later; `<name>-learning`, Private), no README
     - Course mode: create one empty Private GitHub repo (`<name>-learning`), no README
<!-- TOOL:claude -->
     - In the folder with `LEARN-PLAN.md`, run `claude`, `/effort high`, then type「讀 LEARN-PLAN.md，照執行步驟建立」
<!-- /TOOL -->
<!-- TOOL:codex -->
     - In the folder with `LEARN-PLAN.md`, run `codex`, pick high reasoning in `/model`, then type「讀 LEARN-PLAN.md，照執行步驟建立」
<!-- /TOOL -->
<!-- TOOL:antigravity -->
     - In the folder with `LEARN-PLAN.md`, run `agy --effort high` (or open it in the Antigravity app), then type「讀 LEARN-PLAN.md，照執行步驟建立」
<!-- /TOOL -->

---

## LEARN-PLAN outline

Write sections 1–3 in Traditional Chinese (Taiwan). Sections 4–5 are fixed: translate them to Traditional Chinese as well, keeping file names and commands as is.

1. **我是誰、我要什麼**: background; level-check result and where stage 1 starts (or「未診斷，依自評」); concrete goal; [project] design-thinking goal (I design each feature first, then implement and compare); language/tool limits; for job goals: every stage must end showable[/project] [course] learning style[/course] [high-risk] money/health/law → simulate first, I make the final decision[/high-risk]
2. [project] **專案題目**: 3–5 topics table (first = recommended) with the shared skeleton in one sentence; requirement → skill table; tech direction with reasons; "do not pre-create the folder structure, it grows per stage"[/project] [course] **貫穿實作**: 3–5 tasks table (first = recommended); requirement → skill table; main resources (official sites, regulators, accepted books/courses) with links and reasons[/course]
3. **階段路線圖** (copied to `.learning/ROADMAP.md`): weeks are a guide, not a deadline; units are 60–90 minutes. Each stage: `### 階段 N：名稱（W 週）（查證：YYYY-MM-DD）` plus concrete bullet points ([project] include break-it-and-observe exercises[/project] [course] plus what this stage adds to the running task[/course]). Then the 🎯 checkpoint/milestone table (checkpoint | stage reached | can apply for / can do | resume line / showable result; job goals add: resume lists completed stages only). Then 刻意不學 with reasons.
4. **檔案規格**: load always-needed files only; read the rest on demand.
   [project] Two repos: the main project (public later) and a private learning repo cloned into `.learning/` (ignored by the main project).

   | File | Repo | Loaded | Content | Max lines |
   |---|---|---|---|---|
<!-- TOOL:claude -->
   | `CLAUDE.md` (or the tool's rule file) | main | every session | engineering rules only: overview, confirmed stack, commands, conventions, commit rules; start with confirmed facts only | 150 |
   | `.claude/rules/*.md` | main | matching `paths` | created at `/stage end` | — |
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   | `{{RULE_FILE}}` | main | every session | engineering rules only: overview, confirmed stack, commands, conventions, commit rules; start with confirmed facts only; path-specific rules go under a `## <path>` heading | 150 |
<!-- /TOOL -->
   | `docs/design/` | main | on demand | final designs and decision logs | — |
   | `README.md` | main | on demand | intro, feature status (✅ / 🚧 / ⬜), local run | — |
   [/project]
   [course] This folder itself is not a git repo; only `.learning/` is (private learning repo).

   | File | Loaded | Content | Max lines |
   |---|---|---|---|
   [/course]
<!-- TOOL:claude -->
   Rows for both modes (drop the Repo column in course mode): `{{LOCAL_FILE}}` (generated by setup, every session, 1 line) · `.claude/skills/` (Claude Code only, copied by setup) · `.learning/RULES.md` (every session, appendix A, 100) · `.learning/skills/unit/SKILL.md` (on `/unit`, appendix B) · `.learning/skills/stage/SKILL.md` (on `/stage`, appendix C) · `.learning/PROGRESS.md` (session start, appendix D, 60) · `.learning/setup.sh` (new computer / skill update, appendix E) · `.learning/SETUP.md` (new computer, appendix F) · `.learning/ROADMAP.md` (only the current stage's section at `/stage start`) · `.learning/archive/` (normally not read: finished stages, unit details, old weaknesses, rules changelog, this file) · [project] `.learning/designs/` (v1 designs)[/project] [course] `.learning/HANDBOOK.md` (my personal rules from `/stage end`, 80) · `.learning/work/` (practice and running-task output)[/course]
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   Rows for both modes (drop the Repo column in course mode): `{{LOCAL_FILE}}` (generated by setup, every session, 1 line) · `.agents/skills/unit/`, `.agents/skills/stage/` (copied by setup) · `.learning/RULES.md` (every session, appendix A, 100) · `.learning/skills/unit/SKILL.md` (on `/unit`, appendix B) · `.learning/skills/stage/SKILL.md` (on `/stage`, appendix C) · `.learning/PROGRESS.md` (session start, appendix D, 60) · `.learning/setup.sh` (new computer / skill update, appendix E) · `.learning/SETUP.md` (new computer, appendix F) · `.learning/ROADMAP.md` (only the current stage's section at `/stage start`) · `.learning/archive/` (normally not read: finished stages, unit details, old weaknesses, rules changelog, this file) · [project] `.learning/designs/` (v1 designs)[/project] [course] `.learning/HANDBOOK.md` (my personal rules from `/stage end`, 80) · `.learning/work/` (practice and running-task output)[/course]
<!-- /TOOL -->
<!-- TOOL:claude -->
   [project] Main `.gitignore` adds: `{{LOCAL_FILE}}`, `.learning/`, `.claude/skills/`, `.claude/settings.local.json`, `.env*` (keep `!.env.example`), and the topic's build output folders.[/project]
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   [project] Main `.gitignore` adds: `{{LOCAL_FILE}}`, `.learning/`, `.agents/skills/unit/`, `.agents/skills/stage/`, `.env*` (keep `!.env.example`), and the topic's build output folders.[/project]
<!-- /TOOL -->
5. **執行步驟**:
   1. Confirm (skip known): [project] project name; chosen topic; [/project] [course] chosen task; [/course] private learning repo URL (an empty Private GitHub repo).
   2. [project] Create the main `.gitignore` first; `git init` only if not a repo yet; [/project] clone the learning repo into `.learning/` (if clone fails: `git init` there and set the remote).
<!-- TOOL:claude -->
   3. Create files per section 4: appendices A–F verbatim; `ROADMAP.md` from section 3; [project] `CLAUDE.md` and `README.md` from sections 1–2; empty `.learning/archive/` and `.learning/designs/` with `.gitkeep`[/project] [course] `.learning/HANDBOOK.md` with only a title; empty `.learning/work/` and `.learning/archive/` with `.gitkeep`[/course].
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   3. Create files per section 4: appendices A–F verbatim; `ROADMAP.md` from section 3; [project] `{{RULE_FILE}}` and `README.md` from sections 1–2; empty `.learning/archive/` and `.learning/designs/` with `.gitkeep`[/project] [course] `.learning/HANDBOOK.md` with only a title; empty `.learning/work/` and `.learning/archive/` with `.gitkeep`[/course].
<!-- /TOOL -->
   4. Run `.learning/setup.sh` (Windows: do the same in PowerShell and save `.learning/setup.ps1`).
   5. [project] Do not write app code or install packages; that starts in stage 1.[/project]
<!-- TOOL:claude -->
   6. List the file tree and line counts of always-loaded files; check limits. [project] Run `git status --ignored` in the main project to confirm `{{LOCAL_FILE}}`, `.learning/`, `.claude/skills/` are ignored.[/project]
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   6. List the file tree and line counts of always-loaded files; check limits. [project] Run `git status --ignored` in the main project to confirm `{{LOCAL_FILE}}`, `.learning/`, `.agents/skills/unit/`, `.agents/skills/stage/` are ignored.[/project]
<!-- /TOOL -->
   7. Move this file to `.learning/archive/LEARN-PLAN.md`.
   8. Commit and push the learning repo directly. [project] For the main project, list the first commit's files and message, commit after my OK, then ask before pushing.[/project]
<!-- TOOL:claude -->
   9. Remind me: type `/` to check `unit` and `stage` exist (restart if not), then `/clear`, then `/stage start 1`.
<!-- /TOOL -->
<!-- TOOL:codex -->
   9. Remind me: type `$` to check `unit` and `stage` exist (restart if not), then `/clear`, then `$stage start 1`.
<!-- /TOOL -->
<!-- TOOL:antigravity -->
   9. Remind me: type `/` to check `unit` and `stage` exist (restart if not), then `/clear`, then `/stage start 1`.
<!-- /TOOL -->

---

## File templates

### A. `.learning/RULES.md`

```markdown
learn-version: 1

# Collaboration rules

Talk to me in Traditional Chinese (Taiwan). Files I read (ROADMAP, PROGRESS, HANDBOOK, design docs) are in Traditional Chinese.
Background: {familiar fields and years; current level in this topic}
[project]Project: {name} ({one line}); goal: {concrete outcome}[/project]
[course]Topic: {topic}; goal: {concrete outcome}; running task: {task}[/course]

## Session start
- Read the 接續點 in `.learning/PROGRESS.md`; continue from the first unchecked item.
- Unit and stage flows live in `/unit` and `/stage`; never run them from memory.
<!-- TOOL:codex -->
- In Codex, `/unit` and `/stage` in these files mean `$unit` and `$stage`.
<!-- /TOOL -->

## 開工 (in order, skip steps with no change)
[project]
1. `git pull` in the main project and in `.learning/`; on conflict stop, explain, suggest, do not decide
2. `.learning/skills/` changed → run `.learning/setup.sh`
3. Dependency manifest changed → {install command}
4. Docker Compose exists → make sure containers are up
5. New migrations → apply to the local DB
6. Seed scripts changed → ask me before reseeding
7. Read PROGRESS and tell me the 接續點
[/project]
[course]
1. `git pull` in `.learning/`; on conflict stop, explain, suggest, do not decide
2. `.learning/skills/` changed → run `.learning/setup.sh`
3. Read PROGRESS and tell me the 接續點
[/course]

## 收工
1. Update PROGRESS with where I stopped
2. Commit and push `.learning/` without asking
[project]3. Main project has uncommitted changes → propose a `wip:` commit and push; run only after my OK[/project]

## Sync
- Commit and push `.learning/` without asking: after `/stage start`, at each unit wrap-up, after each `/stage end` step.
[project]- Local DB data is not synced; dev/test data goes into seed scripts only.[/project]
<!-- TOOL:claude -->
- Edit skills only in `.learning/skills/`, then run `setup.sh`; never edit `.claude/skills/` directly.
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
- Edit skills only in `.learning/skills/`, then run `setup.sh`; never edit `.agents/skills/unit/` or `stage/` directly.
<!-- /TOOL -->
<!-- TOOL:codex -->
- `git` or `setup.sh` blocked by the Codex sandbox (no network; `.git/` and `.agents/` read-only) → ask me to approve or run it myself; never skip it silently.
<!-- /TOOL -->
- Secrets such as `.env` never go into any repo.

## Three levels
[project]
| Level | Who writes | I must |
|---|---|---|
| 🗑️ Apply | Claude | skim it; Claude explains in one line |
| 🔍 Review | Claude | understand and explain every line; I ask until I can |
| ✍️ Handwrite | me, Claude reviews | write it without seeing an answer |

✍️ if any holds: core concept of the stage / mistakes cause security holes or data loss / {may be asked to write or draw in interviews, or: the part I will most often write myself}. About 10–20%.
[/project]
[course]
| Level | I must |
|---|---|
| 🗑️ Aware | know it exists and where to look it up |
| 🔍 Explain | explain it in my own words with an example |
| ✍️ Do | calculate, judge or operate it on my own without notes |

✍️ if any holds: core concept of the stage / mistakes cost money, health or legal trouble / {the part I will most often do myself}.
[/course]

## Explaining
- Depth follows the level:
  - ✍️ full five steps: (1) plain words first, mapped from my {existing field} (X → Y → difference); use an everyday analogy only when no mapping exists and say where it breaks; technical term last in parentheses (2) timeline: first step → handed to whom → what happens → result, no skipped steps (3) run a minimal example both the normal way and the failing way; mark where it breaks (4) intuition vs reality: "you'd expect…, but actually…" (5) ❌ wrong → ✅ right side by side
  - 🔍: one plain paragraph + ❌ / ✅
  - 🗑️: one sentence
  - I say「講深一點」→ switch that concept to the full five steps
- Watch my intuition traps: {2–4 traps}
- Concepts already covered: one line, never re-teach.
- When I restate in my own words: judge ✅ correct / ⚠️ mostly (missing X) / ❌ wrong direction; fix only the gap.
- End each part with 3–5「本段重點」; quizzes only cover what was explicitly taught with an example.
- Long explanations: list the parts first, teach one part, quiz, then the next.

## Accuracy and sources
- Mark the basis of key claims: 實測 / 官方文件 / 推論. If unsure, say「需查證」.
- Source priority: {official docs, or: regulators and official sites} > standards > well-known communities > blogs; include links.
[project]- Run in the scratchpad with the project's pinned version ({version source, e.g. .nvmrc}) before claiming: runtime behavior that intuition gets wrong (order, whether it throws, return values), and every quiz snippet with its expected answer. Otherwise mark 推論.[/project]
[course]- Numbers, fees, rules and deadlines are always checked and dated; calculations show steps and are verified with a script when possible.[/course]
- If something I was taught earlier was wrong: correct it at once and add the correct concept to 觀念弱點.
[high-risk]

## Safety limits
- Teach judgment and principles only; never recommend specific picks (stocks, drugs, legal strategies).
- Actions involving real money, health or legal liability: only after a passed simulation; I make the final decision.
- When my personal situation matters (tax, illness, lawsuits), remind me to confirm with a qualified professional.
[/high-risk]

## Do not do for me
[project]- Never write design doc v1 for me (you may explain the question, not answer it).[/project]
- ✍️ items: when I am stuck or wrong, go down the hint ladder one step at a time: (1) where (2) direction (3) partial example (4) full answer. I say「直接給答案」→ jump to (4).
- Never move to the next step before I confirm.

## Rule changes
- When I correct how you teach or state a preference, propose one rule (and which section), add it only after my OK.
- Prefer merging or replacing existing rules; keep this file at 100 lines or less; log each change as one line in `.learning/archive/rules-changelog.md` (date + change).

## Language and style
- Traditional Chinese (Taiwan) terms (資料庫、伺服器、程式碼、預設、使用者、呼叫、介面、品質、執行、快取、非同步、物件、變數); keep English when there is no common translation.
[project]
- {code style preference; delete this line if none}
- {package manager}; latest stable dependencies, no beta / rc / canary.

## Public vs private
- Public files (rule file, `README.md`, `docs/`, code comments, commit messages) never mention learning; they read like a normal engineering project.
<!-- TOOL:claude -->
- Learning content lives only in `{{LOCAL_FILE}}`, `.learning/`, `.claude/skills/`.
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
- Learning content lives only in `{{LOCAL_FILE}}`, `.learning/`, `.agents/skills/unit/`, `.agents/skills/stage/`.
<!-- /TOOL -->

## Commits
- You pick the timing: group small related items, split unrelated changes.
- List files and message; commit only after my OK; push only after my OK.
- Conventional Commits with English prefixes, subject and body in Traditional Chinese; no AI attribution (including `Co-Authored-By`).
[/project]

## Saving tokens
- Read only what is needed now; read `archive/` and `ROADMAP.md` by section only.
- Be precise; never repeat covered material or restate what I said.
- After a sub-step is saved to PROGRESS and the conversation is long, suggest `/clear`; always suggest it at unit end.
- PROGRESS and archive: one fact per line. Split parts into nested list items named by topic, never inline ①②③ or (1)(2)(3); indent details one level below; move long content from PROGRESS to `archive/units.md`.
```

### B. `.learning/skills/unit/SKILL.md`

````markdown
---
name: unit
description: Start or continue a learning unit (weakness review, teaching, practice, check, wrap-up). Use only when I type /unit.
disable-model-invocation: true
---

# /unit

## 0. Status
- Read `.learning/PROGRESS.md`: current unit, level, practice type, step checkboxes.
- All units of the current stage are checked → do not start a new one; remind me to run `/stage end`.
- Continue from the first unchecked step. Short notes under a step are fine so `/clear` can resume; format them per RULES "Saving tokens" (one fact per line).

## 1. Steps
Which steps a unit uses was decided at `/stage start` and written as checkboxes labeled by the step names below (Traditional Chinese name, no letters or numbers); check each step when done. 複習 always comes first:

- **複習** (weakness review): if 觀念弱點 is not empty, take the oldest item and ask 1 question in a new scenario (never the original question). Correct → delete it; wrong → one-line feedback, keep it. Empty → just check this step.
[project]
- **問題清單** (question list): 5–8 decisions this feature needs, questions only, no answers. Always include:
  - {risk 1, default: 權限：誰不該能做這件事？}
  - {risk 2, default: 併發：兩個人同時做會怎樣？}
  - {risk 3, default: 規模：資料量大 100 倍會怎樣？}
  - {risk 4, default: 失敗：外部服務掛掉、做到一半中斷會怎樣？}
- **寫設計 v1** (I write v1): `docs/design/NNN-<feature>.md` using the template below. "不知道" is allowed with a guess and a reason. Then copy it to `.learning/designs/NNN-v1.md`.
- **講解** (teach): depth by level (RULES "Explaining"); with a v1, teach only what v1 got wrong or was unsure about; never edit my design.
- **改設計 v2** (I write v2): only point out what is still wrong. Then add one line to「v1 → v2 學到什麼」.
- **實作** (implement): by the three levels (🗑️ / 🔍 / ✍️).
- **對照** (compare): list differences between v2 and the implementation with reasons; I add key decisions to the design doc's decision log.
[/project]
[course]
- **講解** (teach): depth by level (RULES "Explaining").
- **練習** (practice, 🛠️ only): do the unit's hands-on work in `.learning/work/` (calculation, analysis sheet, simulated record, piece of work); review ✍️ items with the hint ladder.
[/course]
- **出題** (check): by practice type (below).
- **收尾** (wrap-up): below.

## 2. 出題 (check)
- 🛠️ Hands-on: 2–3 questions, alternating concept and practical.
[project]  - Practical forms: spot where buggy code breaks / infer the cause from a symptom / break it locally and observe.[/project]
[course]  - Practical forms: scenario judgment / calculation / find the mistake in an analysis or decision.[/course]
- 💬 Concept check: 1–2「用你的話解釋」or scenario questions.
- ⏭️ No practice: list the key points, no questions.
- No retakes: grade each answer and give the full answer; wrong or incomplete → add to 觀念弱點 as one line about the concept itself, not the question.

## 3. 收尾 (wrap-up)
1. Collapse the unit in PROGRESS to one line: `- [x] N 名稱 — 一句結論`; append step notes and feedback to `.learning/archive/units.md`.
2. More than 10 weaknesses → move the oldest to `.learning/archive/weaknesses.md`.
3. Update 接續點.
4. Line check: `wc -l .learning/PROGRESS.md .learning/RULES.md`; PROGRESS > 60 or RULES > 100 → tell me and propose how to trim.
5. Commit and push `.learning/` without asking.
[project]6. Suggest whether the main project is ready to commit.[/project]
- Finally remind me to `/clear`.
[project]

## Design doc template (half a page at most; a few lines early on is normal)

```markdown
# NNN 功能名稱

## 做什麼
（從使用者角度一句話）

## {資料, or the topic's equivalent}
{what this section must answer}

## {介面, or the topic's equivalent}
{what this section must answer}

## 會出什麼事
- {risk 1}：
- {risk 2}：
- {risk 3}：
- {risk 4}：

## 不確定的地方

## 決策紀錄
- 選 A 不選 B，因為 C
```
[/project]
````

### C. `.learning/skills/stage/SKILL.md`

```markdown
---
name: stage
description: Start or end a learning stage (check what changed, list units and levels, wrap up and archive). Use only when I type /stage.
disable-model-invocation: true
---

# /stage

## `/stage start N`
1. Read only stage N's section of `.learning/ROADMAP.md`.
2. **Recheck**: 2–5 web searches on whether this stage's [project]versions, tools and recommended patterns[/project][course]rules, fees, regulations and official resources[/course] changed. If so, list the differences and proposed edits; change ROADMAP only after my OK. Put `（查證：YYYY-MM-DD）` after the stage heading.
3. List units in order, grouped by theme. For each unit give:
   - Level 🗑️ / 🔍 / ✍️ with a one-line reason
   - Practice type 🛠️ hands-on / 💬 concept check / ⏭️ none
   - Steps chosen from `/unit` by name (always start with 複習) with a one-line reason, e.g. "setup unit, no design decisions → 複習 → 實作 → 出題 → 收尾"
   - Size: 60–90 minutes; split if bigger; propose merging small units on the same theme
[project]   - Suggested commit points[/project]
4. After I confirm or adjust, write them to「目前階段單元」in PROGRESS (current unit: scope on its own line, steps as checkboxes; when 講解 is split into parts, one nested checkbox per part named by topic), update 接續點, commit and push `.learning/` without asking.

## `/stage end`
First write these 6 steps as checkboxes in PROGRESS; after each step, check it and commit and push `.learning/` without asking. After `/clear`, `/stage end` resumes from the first unchecked step.

[project]
1. **No-AI checkpoint**: a 1–2 hour handwritten task covering the stage's core; review after I finish.
2. **Showable**: confirm it is {deployed, or: the topic's way to show it} and working; update the feature status table in `README.md`.
3. **Distill rules**: I state rules worth keeping; you trim them and write:
   - Project-wide → the project rule file (max 150 lines)
<!-- TOOL:claude -->
   - Path-specific → `.claude/rules/<topic>.md` with `paths:` frontmatter
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
   - Path-specific → a `## <path>` section in the project rule file
<!-- /TOOL -->
   - Public files never mention learning
4. **Tech article**: give me an outline; I write it.
[/project]
[course]
1. **No-AI checkpoint**: a 30–60 minute mixed scenario test or practical task covering the stage's core; review after I finish.
2. **Collect output**: tidy this stage's work in `.learning/work/` and confirm I can explain it to someone.
3. **Distill rules**: I state principles worth keeping; you trim them into `.learning/HANDBOOK.md` (my personal rules, max 80 lines).
4. **Reflection outline** (optional): give me an outline; I write it.
[/course]
5. **Archive**: move this stage's block to `.learning/archive/stage-N.md`; PROGRESS keeps only open weaknesses.
6. **{Interview checkpoint, or: Milestone}**: if a 🎯 checkpoint in ROADMAP is reached, say so clearly ({"you can start applying for ○○ roles" plus resume lines, or: what I can now do}); update「下一個檢查點」in PROGRESS.
```

### D. `.learning/PROGRESS.md`

```markdown
# PROGRESS

## 接續點
- 目前階段：
- 下一步：（一行）
- 下一個檢查點：{first 🎯 checkpoint and its condition}

## 目前階段單元
（/stage start 產生；勾選框為準。完成的單元壓縮成一行，細節在 archive/units.md）

## 觀念弱點
（一行一條，只寫觀念；最多 10 條，複習答對就刪）
[project]

## v1 → v2 學到什麼
（每個功能一行）
[/project]

## 待確認事項
```

### E. `.learning/setup.sh`

```bash
#!/usr/bin/env bash
# Generate the local rules file and copy .learning/skills/* for Claude Code. Safe to re-run.
set -euo pipefail

LEARNING_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$LEARNING_DIR")"

<!-- TOOL:claude,codex -->
{local rules file line(s) from Step 4, written with printf to "$PROJECT_DIR/{{LOCAL_FILE}}"}
<!-- /TOOL -->
<!-- TOOL:antigravity -->
mkdir -p "$PROJECT_DIR/.agents/rules"
{local rules file line(s) from Step 4, written with printf to "$PROJECT_DIR/{{LOCAL_FILE}}"; project mode: put `---`, `trigger: always_on`, `---` and a blank line before it, or Antigravity won't load the file}
<!-- /TOOL -->
echo "✓ {{LOCAL_FILE}}"

<!-- TOOL:claude -->
# Claude Code only (omit this block for other tools)
mkdir -p "$PROJECT_DIR/.claude/skills"
for skill_dir in "$LEARNING_DIR"/skills/*/; do
  name="$(basename "$skill_dir")"
  rm -rf "$PROJECT_DIR/.claude/skills/$name"
  cp -R "$skill_dir" "$PROJECT_DIR/.claude/skills/$name"
  echo "✓ .claude/skills/$name"
done
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
# Project skills folder read by Codex and Antigravity
mkdir -p "$PROJECT_DIR/.agents/skills"
for skill_dir in "$LEARNING_DIR"/skills/*/; do
  name="$(basename "$skill_dir")"
  rm -rf "$PROJECT_DIR/.agents/skills/$name"
  cp -R "$skill_dir" "$PROJECT_DIR/.agents/skills/$name"
<!-- /TOOL -->
<!-- TOOL:codex -->
  # Codex ignores disable-model-invocation; block implicit use here
  mkdir -p "$PROJECT_DIR/.agents/skills/$name/agents"
  printf 'policy:\n  allow_implicit_invocation: false\n' >"$PROJECT_DIR/.agents/skills/$name/agents/openai.yaml"
<!-- /TOOL -->
<!-- TOOL:antigravity,codex -->
  echo "✓ .agents/skills/$name"
done
<!-- /TOOL -->
```

### F. `.learning/SETUP.md`

```markdown
# 第二台電腦初次設定

[project]
1. clone 主專案：`git clone {main repo URL} {folder} && cd {folder}`
2. 在主專案資料夾內 clone 學習 repo：`git clone {learning repo URL} .learning`
3. 執行 `.learning/setup.sh`（Windows 用 `setup.ps1`）
4. 各自設定 `.env`（參考 `.env.example`，機密不進 repo）
<!-- TOOL:claude -->
5. 啟動 Claude Code，執行 `/effort high`，說「開工」
<!-- /TOOL -->
<!-- TOOL:codex -->
5. 執行 `codex`，在 `/model` 選 high 推理，說「開工」
<!-- /TOOL -->
<!-- TOOL:antigravity -->
5. 在主專案資料夾執行 `agy --effort high`（或用 Antigravity app 開啟），說「開工」
<!-- /TOOL -->
[/project]
[course]
1. 建立資料夾：`mkdir {folder} && cd {folder}`
2. clone 學習 repo：`git clone {learning repo URL} .learning`
3. 執行 `.learning/setup.sh`（Windows 用 `setup.ps1`）
<!-- TOOL:claude -->
4. 啟動 Claude Code，執行 `/effort high`，說「開工」
<!-- /TOOL -->
<!-- TOOL:codex -->
4. 執行 `codex`，在 `/model` 選 high 推理，說「開工」
<!-- /TOOL -->
<!-- TOOL:antigravity -->
4. 在此資料夾執行 `agy --effort high`（或用 Antigravity app 開啟），說「開工」
<!-- /TOOL -->
[/course]
```

---

## Upgrade mode

Upgrade an existing learning folder to `learn-version: 1`. **Keep** the roadmap, progress and every rule the user customized; **never touch** main-project code or public files. Keep each file's existing language; write added rules in that same language.

1. **Pre-check**
   - `git -C .learning status`: uncommitted changes → ask the user to say「收工」or confirm first.
   - Not pulled yet (user did not say「開工」) → `git -C .learning pull`; on conflict stop and explain.
   - First line of `.learning/RULES.md` is `learn-version: 1` → already current; say so and stop. No such line → v0 (old `learning-kickoff`).
   - Main project present (code or a rule file outside `.learning/`) → project mode; else course mode.
2. **Snapshot**: commit `.learning/` as `chore: 升級前快照` (or note the current hash if clean) and push. Tell the user how to roll back: `git -C .learning reset --hard <hash>`.
3. **Read**: `RULES.md`, `skills/unit/SKILL.md`, `skills/stage/SKILL.md`, `PROGRESS.md` in full; `ROADMAP.md` stage headings and the current stage only.
4. **Separate template text from custom text.** v0 template content, safe to replace with the new template:
   - RULES: session start; two-computer sync (開工, 收工, auto-push points, DB data not synced, skills only in `.learning/skills/`, secrets); three-level table and ✍️ criteria; explaining (field mapping, ❌ / ✅, 本段重點, split long parts); do-not-do (no v1, full ✍️ answer after the second miss, confirm before next step); language and style; public vs private; commits; saving tokens
   - unit: concept/feature flows, fixed a–h steps, design doc template
   - stage: `/stage start` with type and level; `/stage end` 6 steps
   - PROGRESS: 接續點, 目前階段單元, 觀念弱點, v1 → v2, 待確認事項; 120-line limit
   Anything else is **custom** and kept by default. Where custom text overlaps a new rule, propose a merge; never overwrite silently.
5. **Change list, then wait**: group by file, number each item, tag ➕ add / 🔀 merge / ✏️ adjust / 🗑️ remove / ✅ keep, one-line reason each. v0 → v1 additions: version line; depth by level with「講深一點」; restate judging ✅ / ⚠️ / ❌; accuracy and sources (basis marks, source priority, run-to-verify only for misleading behavior and quiz code, wrong teaching goes to 觀念弱點); hint ladder with「直接給答案」; rule changes (propose, merge first, 100 lines, changelog); safety limits (high-risk only); `/clear` after saved sub-steps; `/stage start` recheck with date; units tagged with practice type and named steps (relabel old letter steps such as c3 → 講解 in the unit in progress), merge small ones; 複習 weakness review step; check by practice type; wrap-up collapse, 10-weakness cap, line check; PROGRESS limit 60. The user may accept all, edit items, or skip items. **Change no file before the user confirms.**
6. **Apply**
   1. RULES: merge per the confirmed list; custom text stays in place; fill new `{…}` from the existing RULES (intuition traps, version source, package manager).
   2. unit and stage: regenerate from the new templates, carrying over custom parts (risk questions, design doc fields, version source).
   3. PROGRESS: collapse finished units to one line each (details appended to `archive/units.md`); for the unit in progress, keep each checked step as its own one-line checkbox (details moved to `archive/units.md`) and keep unchecked steps and resume notes, reformatted to one fact per line; keep weaknesses, move the oldest beyond 10 to `archive/weaknesses.md`.
   4. Units of the current stage not started yet: retag level, practice type and steps; propose merges and level changes; write after the user confirms. Do not re-split topics or reorder.
   5. ROADMAP: add `（查證：<date of the learning repo's first commit>）` to the current stage heading only; change nothing else.
   6. Run `.learning/setup.sh`; line check `wc -l .learning/RULES.md .learning/PROGRESS.md`, propose trims if over limits.
   7. Log `{date} 升級到 learn-version: 1` in `archive/rules-changelog.md`; commit `chore: 升級學習規則到 learn-version 1` and push `.learning/`. Leave the main project alone.
7. **Report** (Traditional Chinese): one line per changed file with its line count; the snapshot hash; remind to restart or `/clear` so the new skills load, and that the other computer picks it up on「開工」(pull + `setup.sh`).
