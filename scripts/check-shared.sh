#!/usr/bin/env bash
# 檢查共用檔案：每個 mod 是分開安裝的，共用的程式只能各放一份副本；改一份就要全部一起改。
# 用法：bash scripts/check-shared.sh（在 repo 任何位置執行都可以）；有不一致時列出並以 1 結束。
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

FAILED=0
# same <說明> <正本> <副本…>：每份副本都要跟正本相同
same() {
  local label=$1 main=$2 f bad=0
  shift 2
  for f in "$@"; do
    if ! cmp -s "$main" "$f"; then
      printf '✗ %s：%s 和 %s 不一樣\n' "$label" "$f" "$main"
      bad=1
    fi
  done
  if [ "$bad" = 0 ]; then printf '✓ %s每份都相同\n' "$label"; else FAILED=1; fi
}

same "共用配色檔 theme.ts " mods/diff-view/hooks/theme.ts mods/*/hooks/theme.ts
same "共用記帳檔 stats.ts " mods/am-report/hooks/stats.ts mods/*/hooks/stats.ts
same "共用的指令顯示檔 snippet.ts " mods/blast-radius/hooks/snippet.ts mods/*/hooks/snippet.ts
same "共用的 Commands 讀取檔 commands.ts " mods/am-report/hooks/commands.ts mods/*/hooks/commands.ts
# secret-guard 的 shell.ts 是另一個版本（差別寫在 blast-radius 那份的開頭），不比對
same "共用的指令解析檔 shell.ts " mods/blast-radius/hooks/shell.ts mods/context-guard/hooks/shell.ts
same "沒有 mod 守門的工具補充規則 " rules/codex.en.md rules/antigravity.en.md

exit "$FAILED"
