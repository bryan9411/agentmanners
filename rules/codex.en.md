
## Guardrails
This tool has no guard hooks, so these rules are the only safeguard:
- Secrets: before writing a file, committing or pushing, check the change for secrets (API keys, tokens, private keys, passwords, connection strings); if any is found, stop and ask. If command output shows a secret value, never repeat it; refer to it masked (e.g. `sk-…abcd`).
- Risky commands: before running any of these, say in one line what it will touch and wait for "OK": recursive delete (`rm -r`, `rm -rf`) unless every target is a hard-coded path under the system temp folder; a variable or command substitution in a recursive delete path; `git push --force`/`-f`; database migrations; installing a named package (`npm install <pkg>`, `pnpm add`, `pip install <pkg>`, `uv add`, `cargo add`, `go get`…; lockfile installs such as `npm ci` or `pip install -r requirements.txt` are fine); piping a downloaded script into a shell (`curl … | bash`).
- Checks: in every turn that edited files, run the typecheck and lint from {{RULE_FILE}} Commands before replying; if your edit introduced new errors, fix them first, and after 3 failed tries reply that the checks still fail.
