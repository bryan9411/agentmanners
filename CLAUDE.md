# AgentManners

## Commands
- Lint: `bash -n setup.sh`
- Docs check: `bash scripts/check-docs.sh`
- Shared copies check (run when changing a file duplicated across mods, or `rules/<tool>.en.md`): `bash scripts/check-shared.sh`
- Install test (run when changing setup.sh install/update/uninstall, `global-rules.en.md`, `rules/*.en.md`, or `<!-- TOOL:… -->` sections in skills): `bash scripts/test-install.sh`
- Config menu test (run when changing `--config`, menus, or rule rendering in setup.sh): `bash scripts/test-config.sh`

## Gotchas
- Rules = `global-rules.en.md` (shared by all AIs) + `rules/<tool>.en.md` (only for tools in `TOOLS_WITH_RULES`, inserted at `{{TOOL_RULES}}`). Claude Code has no supplement because guard mods enforce those behaviors; put a rule there only if Claude Code's mods cover it. Optional rules (off by default) = `rules/addons/<name>.en.md`, listed in `ALL_RULE_ADDONS`, inserted at `{{RULE_ADDONS}}`; add its label in `rule_addon_label` and its summary in `rule_scope_details`. Per-AI differences inside a skill use `<!-- TOOL:a,b -->` … `<!-- /TOOL -->`.
- `skills/*/README.md` and `mods/*/README.md` are Traditional Chinese (Taiwan) docs for users only; setup.sh never installs them, so no AI tool reads them. When you change a skill's `SKILL.md` or a mod's behavior or settings, update the `README.md` in the same folder and its one-line row in the main `README.md`.
- A new skill or mod needs its own `README.md`, linked from the main `README.md`. `scripts/check-docs.sh` checks only that it exists, is linked, and has valid links and anchors. Suggested sections: 用途, 什麼時候用, 範例, 注意事項; mods: 效果, 設定 (omit if it has no settings), 注意事項.
