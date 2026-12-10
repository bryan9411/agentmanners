# AgentManners

## Commands
- Lint: `bash -n setup.sh`
- Docs check: `bash scripts/check-docs.sh`
- Config menu test (run when changing `--config`, menus, or rule rendering in setup.sh): `bash scripts/test-config.sh`

## Gotchas
- `skills/*/README.md` and `mods/*/README.md` are Traditional Chinese (Taiwan) docs for users only; setup.sh never installs them, so no AI tool reads them. When you change a skill's `SKILL.md` or a mod's behavior or settings, update the `README.md` in the same folder and its one-line row in the main `README.md`.
- A new skill or mod needs its own `README.md` (sections: 用途, 什麼時候用, 範例, 注意事項; mods: 效果, 設定, 注意事項) linked from the main `README.md`; `scripts/check-docs.sh` fails otherwise.
