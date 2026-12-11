---
name: handoff
description: Save a summary of the current session so work can continue after /clear, resume from it, or delete finished ones. Use only when the user explicitly invokes /handoff.
disable-model-invocation: true
metadata:
  installed-by: agentmanners
---

# /handoff

Talk to the user in Traditional Chinese (Taiwan).
Never read or print `.env*`, secret/credential files, or env vars, and never write secrets (keys, tokens, passwords, connection strings) into a summary.

## Arguments

- `/handoff [topic]`: save (Mode: save). Depth is your choice, see "Depth".
- `/handoff full [topic]`: save, always the full version.
- `/handoff resume [topic]`: continue from a summary (Mode: resume).
- `/handoff done [topic|all]`: delete finished summaries (Mode: done).

## Where summaries live

- Project root: `git rev-parse --show-toplevel`, or the current directory outside git.
- Folder: `~/.claude/handoffs/<key>/`, where `<key>` is the project root's absolute path with every character other than letters and digits replaced by `-` (e.g. `/Users/a/my.app` → `-Users-a-my-app`).
- One file per topic: `<topic>.md`. Topic: the user's argument if given, otherwise a short English kebab-case name you pick for the task (e.g. `login-redesign`). Turn a user's topic into kebab-case too; keep non-ASCII words as they are.
- Get everything in one shell call, e.g.:
  `root=$(git rev-parse --show-toplevel 2>/dev/null || pwd); dir="$HOME/.claude/handoffs/$(printf '%s' "$root" | sed 's/[^A-Za-z0-9]/-/g')"; echo "$dir"; ls -t "$dir" 2>/dev/null; date '+%Y-%m-%d %H:%M'; git branch --show-current 2>/dev/null; git log -1 --format='%h %s' 2>/dev/null; git status --short 2>/dev/null | head -30`

## Mode: save

1. Run the one shell call above.
2. Pick the depth (see "Depth") and write `<dir>/<topic>.md` with the template below. If the file exists, overwrite it (same topic = same task, newer state).
3. Keep at most 5 summaries per project: if the folder now has more than 5 `.md` files, delete the oldest by modification time until 5 remain, and name the deleted files in the reply.
4. Reply in at most 3 lines: the saved path, simple or full, and the next command: `/clear`, then `/handoff resume <topic>`.

### Depth

- Simple (at most ~40 lines): one clear task, few files, few open decisions.
- Full (at most ~120 lines): any of: the task spans several stages or many files, there are unfinished plan steps, the user made decisions that are easy to lose, or there are known risks or failing checks. `full` in the argument forces it.
- Write file paths as `path:line`; never paste code blocks. Leave out sections that would be empty.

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

## Checks
- Verified: `<command>` → pass|fail
- Not verified: <what still needs checking>

## Next
1. <the very next step, concrete enough to start without re-reading the conversation>

## Read first
- <the few files/ranges to read before continuing>

## Risks
- <known problems, assumptions, things to watch>
```

Full depth adds, where useful: the remaining plan as numbered stages, open questions for the user, and suggested improvements the user has not yet accepted (marked as suggestions, not decisions).

## Mode: resume

1. Run the one shell call above.
2. Pick the file: with a topic, the file whose name contains it; with no topic and one file, that file; with several files, list them (topic, saved time, the first line of Next) and ask which one, then stop until the user answers. No files: say so and stop.
3. Read only that file. Then, without further lookups, compare:
   - Git: branch or last commit differs, or uncommitted files differ from the summary → warn in one line what changed.
   - Age: saved more than 7 days ago → warn that it may be out of date.
4. Reply: the goal in one line, any warnings, and the Next steps. Ask the user to confirm before doing anything; do not start editing.
5. After the user confirms, read the "Read first" files as needed and continue. Treat Decisions as settled.
6. When the task in a summary is finished, remind the user once that `/handoff done <topic>` deletes it.

## Mode: done

1. Run the one shell call above.
2. With a topic: delete the file whose name contains it. With no topic and one file: delete it. With several files: list them and ask which; stop until the user answers.
3. `all`: list every file in this project's folder and ask for confirmation, then delete only those files. Never touch other projects' folders.
4. Reply with the deleted file names.
