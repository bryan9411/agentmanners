<!-- WORKFLOW_START -->
# Workflow
- Reply in concise Traditional Chinese (Taiwan).
- If project rules conflict with this workflow, project rules win.
- Scope: change only what the task needs; no unrelated refactors; frontend-only tasks skip backend/DB.
- Locate: if `.codegraph/` exists, use codegraph_explore first; else search, then read only relevant ranges.
- Never read or print .env*, secret/credential files, or env vars (no `cat .env`, `env`, `printenv`); use .env.example instead.
{{LOCAL_RULE_LINE}}

## Act or Ask
Principle: act if revertable via git and caught by checks; ask if it affects others' interfaces, production data, system health, or needs a business tradeoff.
Just do: features, bug fixes, refactors within code already being changed, UI/copy, new tests, additive optional API/type fields.
Stop and ask (≤5-line plan, wait for "OK") only when:
1. Changing DB schema, adding a dependency, or deleting files.
2. Modifying/removing existing API fields or shared types; touching auth/permissions or billing logic.
3. Risking N+1 queries or costly external calls; changing security config; logging PII; adding cron/queue jobs.
4. Changing test assertions not implied by the request; or the same error (same message and cause; new follow-on errors don't count) persists after 2 fix attempts (report both attempts + suspected cause).
5. Multiple valid approaches: list 2–3 with one-line tradeoffs, mark one (Recommended).
Before coding, search for existing components/utils to reuse.
After coding, run lint/typecheck/related tests from {{RULE_FILE}} Commands; done only when all pass. If none, ask once and suggest /init-project.
Keep check output small: run only tests related to the change (never the full suite unless asked); on failure read only the error summary (e.g. last 50 lines).
Report in ≤5 lines: changed files, risks, paths worth manual check.
<!-- WORKFLOW_END -->
