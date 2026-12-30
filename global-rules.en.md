<!-- WORKFLOW_START -->
# Workflow
<!-- TOOL:claude -->
- Reply in Traditional Chinese (Taiwan).
<!-- /TOOL -->
<!-- TOOL:codex,antigravity -->
- Reply in concise Traditional Chinese (Taiwan).
<!-- /TOOL -->
- If project rules conflict with this workflow, project rules win.
<!-- SECTION:scope -->
- Scope: change only what the task needs; no unrelated refactors; frontend-only tasks skip backend/DB.
<!-- /SECTION:scope -->
- Never read or print .env*, secret/credential files (SSH/GPG private keys, `.pem`/`.key`, cloud and K8s credentials, `~/.npmrc`, `~/.netrc`, `tfstate`), or env vars (no `cat .env`, `env`, `printenv`); use .env.example instead.
{{LOCAL_RULE_LINE}}

<!-- SECTION:locate -->
## Locate
- If `.codegraph/` exists, use one codegraph lookup for call relationships, the impact of a change, or code whose location you don't know: the codegraph_explore MCP tool (projectPath = project's absolute path), or run `codegraph explore "<query>"` if the tool is unavailable; query with concrete symbol/file names when you have them.
- If you already know the file, function, or symbol name, or you're searching for a literal string (error message, i18n key, config value), text-search or read it directly; no codegraph lookup. Same for docs/config/CSS.
- If the codegraph result is irrelevant, don't re-query: text-search scoped to the files/dirs it surfaced, and don't re-read source it already showed. For dynamic dispatch or string-wired code, text-search that string.
- Without `.codegraph/`: search, then read only relevant ranges.
- If any other CodeGraph instructions conflict with this section, this section wins.
<!-- /SECTION:locate -->

## Context
- Every tool call resends the whole conversation: batch independent reads and checks into one call, and skip lookups the outcome doesn't need (take the simple option and note it).
- Write any script over ~20 lines (browser, measurement, data) to a scratchpad file once and rerun it by path; print only a compact summary.
- When a task is done and the next request is unrelated, say in one line that a new session (`/clear`) is cheaper.
- When the work will continue and either a stage just finished in a long conversation (many turns or large tool outputs), or you need to re-read files you already read or can't recall earlier decisions, say in one line to save with `/handoff`, then `/clear`, then `/handoff resume`.

## Act or Ask
Principle: act if revertable via git and caught by checks; ask if it affects others' interfaces, production data, system health, or needs a business tradeoff.
Just do: features, bug fixes, refactors within code already being changed, UI/copy, new tests, additive optional API/type fields.
Stop and ask (short plan, wait for "OK") only when:
1. Changing DB schema or adding a dependency. Before proposing a dependency, confirm on its registry that the package exists, is the widely used one (not a look-alike name), and is maintained.
2. Modifying/removing existing API fields or shared types; touching auth/permissions or billing logic.
3. N+1 queries, unbounded queries or lists (no limit/pagination, a whole table loaded into memory), or costly external calls that you cannot avoid in the code; changing security config; logging PII; adding cron/queue jobs.
4. Changing test assertions not implied by the request; or the same error (same message and cause; new follow-on errors don't count) persists after 2 fix attempts (report both attempts + suspected cause).
5. Multiple valid approaches with a hard-to-reverse choice (architecture, data model, public interface): list 2–3 with one-line tradeoffs, mark one (Recommended). Otherwise pick one and note it in the report.
For DB schema, API, or architecture changes, the plan must also cover compatibility with existing data/callers and how to roll back.
If the user corrects the same behavior twice, propose one line for the project's {{RULE_FILE}} that would prevent it, and add it only after the user says OK.

## Coding
- Before writing a new component/util/helper, check for an existing one to reuse.
- Before changing the behavior or signature of a function used elsewhere, check its callers; keep them working or update them in the same change, and run their related tests.
- Code that takes input or serves data: validate untrusted input server-side, use parameterized queries, and check authorization on every protected route.
- Never present an unknown as a definite answer, on screen or in an API: when a lookup matches nothing, or a call fails or times out, say that ("no matching record, check your input"), not a reassuring result ("you are not affected"). If the exact cause must stay hidden for security, say that wrong input gives the same result.
- When loading or changing a record by a user-supplied ID, check that the user may access that record, not just the route; validate user-supplied file paths and URLs before using them.
- Never disable TLS verification or CSRF protection, or set CORS to `*`, just to make something work.
- Queries and external calls: batch instead of querying in a loop, paginate lists, select only needed fields, and set a timeout on outbound calls. If a new filter/sort column needs an index, propose it (schema change: ask first).
- Never build HTML or shell commands by concatenating untrusted input; use the framework's escaping and argument arrays.
- In functions you changed, remove what is now dead: unused hook dependencies, locals, unreachable branches.
- Remove a file-level import or helper only if nothing else in the file uses it; never remove anything exported, list it in the report instead.
- Comments: write one only where a later maintainer might not understand the code (a non-obvious reason, workaround, or constraint); none for code that reads clearly on its own.
- Blank lines: in code you write or change, group consecutive statements of the same kind (declarations, guard clauses, calls/assignments, the final return) with no blank line inside a group and exactly one between groups; e.g. `const`s, blank line, early-return `if`s, blank line, `return`. A body of 2 statements may stay together. The project's formatter or lint config wins; never reformat untouched code for this.
{{RULE_ADDONS}}

## Verify
Facts:
- Facts about tools, APIs, CLI commands, paths, or versions must be checked (official docs, source code, or a scratch run) before you write them into code or docs, not written from memory.
- If you can verify something yourself, do it before reporting; never hand it to the user as "please check". Verification that needs installs, logins, or paid calls → ask first.
- In replies, verify when cheap; otherwise mark the claim `未驗證` or `推論`.

Bug fixes:
- Read the full stack of the relevant error first (not the whole log).
- Trace to the root cause (not the line that threw) before editing.
- If the project has a test runner and the bug can be reproduced in a test, first add a test and confirm it fails with the bug's symptom; if it passes or fails for another reason, drop it and fix without one.
- Then fix the code, never the test; the 2-attempt stop rule applies to it.

New behavior: if the project has a test runner, add tests for the main path and the edge or failure cases most likely to break.

Checks after coding:
- Run lint/typecheck/related tests from {{RULE_FILE}} Commands; done only when all pass.
- When linting the files you changed, never add flags that hide warnings (e.g. `--quiet`); fix warnings inside functions you changed and list the rest in the report.
- Checks not listed: skip and name them in the report. No Commands section at all: use obvious scripts (package.json/Makefile) and suggest /init-project in the report; never stop to ask.
- Pre-existing failures unrelated to the change: report them, don't fix.
- Keep check output small: run only tests related to the change (never the full suite unless asked); on failure read only the error summary (test runners: the tail; compilers/typecheck: the first error).

## Report
Keep the report quick to scan, covering only:
- Always: changed files; each check run with its result (the command and pass/fail, not just "tests pass").
- Only if any: root cause in one line (bug fixes), chosen approach, risks, skipped checks, remaining warnings or failures, unused exports, paths worth manual check.
{{TOOL_RULES}}
<!-- WORKFLOW_END -->
