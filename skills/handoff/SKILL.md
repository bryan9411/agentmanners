---
name: handoff
description: Save a summary of the current session so work can continue after /clear, list saved topics, resume from one, or delete finished ones. Use only when the user explicitly invokes /handoff.
disable-model-invocation: true
argument-hint: "[resume|list|done|full] [topic]"
metadata:
  installed-by: agentmanners
---

# /handoff

Talk to the user in Traditional Chinese (Taiwan).
Never read or print `.env*`, secret/credential files, or env vars, and never write secrets (keys, tokens, passwords, connection strings) into a summary.

## Arguments

- `/handoff [topic]`: save (Mode: save). Depth is your choice, see "Depth".
- `/handoff full [topic]`: save, always the full version.
- `/handoff list`: show this project's saved summaries (Mode: list).
- `/handoff resume [topic]`: continue from a summary (Mode: resume).
- `/handoff done [topic|all]`: delete finished summaries (Mode: done).

## Where summaries live

- Project root: `git rev-parse --show-toplevel`, or the current directory outside git.
- Folder: `~/.claude/handoffs/<key>/`, where `<key>` is the project root's absolute path with every character other than letters and digits replaced by `-` (e.g. `/Users/a/my.app` → `-Users-a-my-app`).
- One file per topic: `<topic>.md`. Topic: the user's argument if given, otherwise a short English kebab-case name you pick for the task (e.g. `login-redesign`). Turn a user's topic into kebab-case too; keep non-ASCII words as they are.
- Get everything in one shell call, e.g.:
  `root=$(git rev-parse --show-toplevel 2>/dev/null || pwd); dir="$HOME/.claude/handoffs/$(printf '%s' "$root" | sed 's/[^A-Za-z0-9]/-/g')"; echo "$dir"; ls -t "$dir" 2>/dev/null; date '+%Y-%m-%d %H:%M'; git branch --show-current 2>/dev/null; git log -1 --format='%h %s' 2>/dev/null; git status --short 2>/dev/null | head -30; git rev-list --count '@{u}..HEAD' 2>/dev/null`
- `list`, `resume`, `done` and `full` as the first word are commands, not topics.

## Mode: save

1. Run the one shell call above.
2. Pick the depth (see "Depth") and write `<dir>/<topic>.md` with the template below. If the file exists, overwrite it (same topic = same task, newer state).
3. Keep at most 5 summaries per project: if the folder now has more than 5 `.md` files, delete the oldest by modification time until 5 remain, and name the deleted files in the reply.
4. Reply briefly, covering only: the saved path, simple or full, any summaries deleted in step 3, and the next command: `/clear`, then `/handoff resume <topic>`.

### Depth

- Simple (at most ~40 lines): one clear task, few files, few open decisions.
- Full (at most ~120 lines): any of: the task spans several stages or many files, there are unfinished plan steps, the user made decisions that are easy to lose, there are known risks or failing checks, or there are suggestions the user has not accepted yet. `full` in the argument forces it.
- Write file paths as `path:line`; never paste code blocks. Leave out sections that would be empty.
- Never point to session-only temporary files (scratchpad, `/tmp`): they may be gone after `/clear` or a reboot. Put the conclusion in the summary instead, or move a file that must be reused into the project or `~`.

### Template

```markdown
# <topic>
Saved: <date time> · Depth: simple|full
Git: <branch> @ <short hash> <subject> · Uncommitted: <files, or none>

## Goal
<the end state the user wants, 1–3 lines>

## Done
- <what is finished, with path:line>

## Decisions
- <what the user chose or rejected, and why> (do not re-ask these)
- Constraint: <what the user said not to do yet, or to wait for, e.g. "commit only when asked">

## Checks
- Verified: `<command>` → pass|fail (for fail: the error in one line)
- Not verified: <what still needs checking>

## In flight
- <state outside the working tree: unpushed commits, open PR, CI running, background processes, a release not yet made>

## Open questions
- <what only the user can answer; keep it out of Next>

## Next
1. <the very next step, concrete enough to start without re-reading the conversation>

## Read first
- <the few files/ranges to read before continuing>

## Risks
- <known problems, assumptions, things to watch>
```

Full depth adds, where useful, these sections after Next: `## Plan` (the remaining stages, numbered), `## Suggestions` (improvements the user has not accepted yet; never treat them as decisions).

## Mode: list

1. Run the one shell call above, plus one call that prints, for each `.md` file in `<dir>`, its first two lines and the first line under `## Next`, e.g.:
   `for f in "$dir"/*.md; do [ -f "$f" ] || continue; echo "== $f"; head -2 "$f"; awk '/^## Next/{n=1;next} n&&NF{print;exit}' "$f"; done`
2. Reply with one row per summary, newest first: topic, saved time, simple or full, and the first line of Next. Mark summaries saved more than 7 days ago as possibly out of date. No files: say so.
3. End with the commands: `/handoff resume <topic>`, `/handoff done <topic>`. Do not open or change anything else.

## Mode: resume

1. Run the one shell call above.
2. Pick the file: with a topic, the file whose name contains it; with no topic and one file, that file; with several files, show them as in Mode: list and ask which one, then stop until the user answers. No files: say so and stop.
3. Read only that file. Then, without further lookups, compare:
   - Git: branch or last commit differs, or uncommitted files differ from the summary → warn in one line what changed.
   - Age: saved more than 7 days ago → warn that it may be out of date.
4. Reply briefly in this order; leave out parts that are empty, and give the summary's path if you left out details:
   1. Goal, one line.
   2. Warnings (git, age).
   3. Checks: every `fail` and every "Not verified" item, as written.
   4. In flight, as written.
   5. Open questions for the user.
   6. Decisions and constraints, one line each, marked as settled.
   7. Suggestions not yet accepted, one line, marked as suggestions.
   8. Done, in one sentence.
   9. Next steps, then Risks.
   Ask the user to confirm before doing anything; do not start editing.
5. After the user confirms, read the "Read first" files as needed and continue. Treat Decisions and constraints as settled.
6. When the task in a summary is finished, remind the user once that `/handoff done <topic>` deletes it.

## Mode: done

1. Run the one shell call above.
2. With a topic: delete the file whose name contains it. With no topic and one file: delete it. With several files: show them as in Mode: list and ask which; stop until the user answers.
3. `all`: list every file in this project's folder and ask for confirmation, then delete only those files. Never touch other projects' folders.
4. Reply with the deleted file names.
