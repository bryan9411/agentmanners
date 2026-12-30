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

# 邊界情況清單：規則檔每一條的前端、後端文字，都要能在 edge-guard 的 edges.ts 找到，條數也要一樣；
# 三個 Skill 用自己的說法寫，只檢查每一類的名稱都有
edges=mods/edge-guard/hooks/edges.ts
bad=0
rules=0
while IFS= read -r line; do
  rules=$((rules + 1))
  name=${line#- }
  name=${name%%. UI: *}
  ui=${line#*. UI: }
  ui=${ui%% Server: *}
  for text in "name: '$name'" "ui: '$ui'" "server: '${line#* Server: }'"; do
    if ! grep -qF -- "$text" "$edges"; then
      printf '✗ 邊界情況清單：rules/codex.en.md 的這段在 %s 找不到：%s\n' "$edges" "$text"
      bad=1
    fi
  done
  for skill in feature quick-fix diff-review; do
    if ! grep -qF -- "**$name**" "skills/$skill/SKILL.md"; then
      printf '✗ 邊界情況清單：skills/%s/SKILL.md 少了「%s」這一類\n' "$skill" "$name"
      bad=1
    fi
  done
done < <(grep -E '^- .+\. UI: .+ Server: ' rules/codex.en.md)
if [ "$rules" = 0 ] || [ "$rules" != "$(grep -c "^    name: '" "$edges")" ]; then
  printf '✗ 邊界情況清單：rules/codex.en.md 有 %s 條，和 %s 的條數不同\n' "$rules" "$edges"
  bad=1
fi
if [ "$bad" = 0 ]; then echo "✓ 邊界情況清單在規則檔和 edge-guard 相同，三個 Skill 都有每一類"; else FAILED=1; fi

exit "$FAILED"
