#!/usr/bin/env bash
# 安裝的自動測試：在假的家目錄依不同的 AI 組合安裝，檢查每個 AI 拿到自己的規則（Claude Code 不加補充規則，
# Antigravity、Codex 加 rules/<工具>.en.md）、自己版本的 Skill，mod 只裝給 Claude Code；再測更新與移除。
# 不碰你真正的家目錄；需要 bash。用法：bash scripts/test-install.sh
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
printf '#!/bin/sh\nexit 0\n' >"$WORK/bin/claude" # 假的 claude 指令：mod 只會登記，不會真的安裝到 Claude Code
chmod +x "$WORK/bin/claude"
export PATH="$WORK/bin:$PATH" WORKFLOW_LOCAL_DIR="$ROOT" NO_COLOR=1
unset TERM_PROGRAM COLORTERM

FAILED=0
pass() { printf '  ✓ %s\n' "$1"; }
fail() {
  printf '  ✗ %s\n' "$1"
  FAILED=1
}
check() {
  local msg=$1
  shift
  if "$@" >/dev/null 2>&1; then pass "$msg"; else fail "$msg"; fi
}
has() { grep -qF -- "$2" "$1"; }
lacks() { ! grep -qF -- "$2" "$1"; }
# in_block <規則檔> <文字>：文字出現在 WORKFLOW 區塊裡
in_block() { awk -v t="$2" '/<!-- WORKFLOW_START -->/ { b = 1 } /<!-- WORKFLOW_END -->/ { b = 0 } b && index($0, t) { f = 1 } END { exit !f }' "$1"; }
no_template_left() { ! grep -rqE '\{\{|<!-- /?TOOL' "$@"; }

SKILLS=$(sed -n 's/^OPTIONAL_SKILLS="\(.*\)"/\1/p' "$ROOT/setup.sh" | tr ' ' ',')
ALL_SKILLS="init-project diff-review handoff $(printf '%s' "$SKILLS" | tr ',' ' ')"
MODS="turn-notify,secret-guard"

# setup <家目錄> [參數…]：在假的家目錄執行 setup.sh，輸出存到 <家目錄>.log
setup() {
  local home=$1
  shift
  HOME="$home" bash "$ROOT/setup.sh" "$@" >"$home.log" 2>&1
}
# install <家目錄> <工具> [參數…]：全新安裝全部 Skill
install() {
  local home=$1 tools=$2
  shift 2
  rm -rf "$home"
  mkdir -p "$home/.claude" "$home/.gemini" "$home/.codex"
  setup "$home" --yes --force --tools="$tools" --skills="$SKILLS" "$@"
}

H="$WORK/all"
C="$H/.claude/CLAUDE.md" G="$H/.gemini/GEMINI.md" X="$H/.codex/AGENTS.md"

echo "安裝三個 AI（全部 Skill、兩個 mod）"
install "$H" claude,antigravity,codex --mods="$MODS" & p1=$!
install "$WORK/claude" claude --mods="$MODS" & p2=$!
install "$WORK/core" claude,antigravity,codex --rules=core & p3=$!
install "$WORK/codex" codex & p4=$!
install "$WORK/ui" claude,codex --rules=core --rule-addons=ui-render & p5=$!
for p in $p1 $p2 $p3 $p4 $p5; do wait "$p"; done
check "安裝成功" true

echo "規則：共用基礎規則 + 各 AI 補充"
for f in "$C" "$G" "$X"; do
  check "$(basename "$f") 有共用基礎規則" in_block "$f" "## Act or Ask"
  check "$(basename "$f") 沒有留下模板變數" no_template_left "$f"
done
check "Claude Code 沒有補充規則（有 mod 守門）" lacks "$C" "## Guardrails"
check "Antigravity 補充規則在 WORKFLOW 區塊裡" in_block "$G" "## Guardrails"
check "Codex 補充規則在 WORKFLOW 區塊裡" in_block "$X" "## Guardrails"
for f in "$C" "$G" "$X"; do
  check "$(basename "$f") 有「不確定不能說成肯定答案」的共用規則" in_block "$f" "Never present an unknown as a definite answer"
done
check "Claude Code 沒有邊界情況完整清單（由 edge-guard 提醒）" lacks "$C" "## Edge cases"
check "Antigravity 有邊界情況完整清單" in_block "$G" "## Edge cases"
check "Codex 有邊界情況完整清單" in_block "$X" "## Edge cases"
check "Antigravity 規則裡的檔名換成 GEMINI.md" has "$G" "related tests from GEMINI.md Commands"
check "Codex 規則裡的檔名換成 AGENTS.md" has "$X" "related tests from AGENTS.md Commands"
check "Claude Code 的回覆語言規則沒有 concise" in_block "$C" "- Reply in Traditional Chinese (Taiwan)."
check "Claude Code 沒有其他工具的回覆語言規則" lacks "$C" "Reply in concise"
for f in "$G" "$X"; do
  check "$(basename "$f") 的回覆語言規則有 concise" in_block "$f" "- Reply in concise Traditional Chinese (Taiwan)."
  check "$(basename "$f") 沒有 Claude Code 的回覆語言規則" lacks "$f" "- Reply in Traditional Chinese"
done
check "只裝 Claude Code 跟三個一起裝的 CLAUDE.md 相同" cmp -s "$C" "$WORK/claude/.claude/CLAUDE.md"
check "只裝 Codex 跟三個一起裝的 AGENTS.md 相同" cmp -s "$X" "$WORK/codex/.codex/AGENTS.md"
check "核心規則：Codex 拿掉 Locate" lacks "$WORK/core/.codex/AGENTS.md" "## Locate"
check "核心規則：Codex 補充規則還在" in_block "$WORK/core/.codex/AGENTS.md" "## Guardrails"
check "核心規則：Claude Code 沒有補充規則" lacks "$WORK/core/.claude/CLAUDE.md" "## Guardrails"

echo "可選規則：預設不加，選了才插進 WORKFLOW 區塊"
check "預設沒有 UI 可選規則" lacks "$C" "## UI Code"
check "Claude Code 有 UI 可選規則" in_block "$WORK/ui/.claude/CLAUDE.md" "## UI Code"
check "Codex 有 UI 可選規則" in_block "$WORK/ui/.codex/AGENTS.md" "## UI Code"
check "Codex 補充規則還在" in_block "$WORK/ui/.codex/AGENTS.md" "## Guardrails"
check "可選規則和核心範圍可以一起用" lacks "$WORK/ui/.codex/AGENTS.md" "## Locate"
check "可選規則沒有留下模板變數" no_template_left "$WORK/ui/.claude/CLAUDE.md" "$WORK/ui/.codex/AGENTS.md"
check "安裝紀錄有 rule_addons=ui-render" grep -qx "rule_addons=ui-render" "$WORK/ui/.config/agentmanners/manifest"
setup "$WORK/ui" --update --yes
check "更新沿用可選規則" in_block "$WORK/ui/.claude/CLAUDE.md" "## UI Code"
setup "$WORK/ui" --update --yes --rule-addons=none
check "--rule-addons=none 拿掉可選規則" lacks "$WORK/ui/.claude/CLAUDE.md" "## UI Code"
check "拿掉後跟沒選時一樣" cmp -s "$WORK/ui/.codex/AGENTS.md" "$WORK/core/.codex/AGENTS.md"
if setup "$WORK/ui-bad" --yes --force --tools=claude --rule-addons=nope; then
  fail "不認得的可選規則卻能安裝"
else
  check "不認得的可選規則會被拒絕" has "$WORK/ui-bad.log" "--rule-addons 有不認得的規則"
fi

echo "Skill：每個 AI 裝自己的版本"
for s in $ALL_SKILLS; do
  ok=1
  for d in "$H/.claude/skills" "$H/.gemini/config/skills" "$H/.agents/skills"; do
    [ -s "$d/$s/SKILL.md" ] || ok=0
  done
  check "/$s 三個 AI 都有裝" test "$ok" = 1
done
check "Skill 都沒有留下模板變數或工具段落標記" no_template_left "$H/.claude/skills" "$H/.gemini/config/skills" "$H/.agents/skills"
check "/learn Claude Code 版用 .claude/skills" has "$H/.claude/skills/learn/SKILL.md" ".claude/skills/"
check "/learn Claude Code 版沒有 Codex 的內容" lacks "$H/.claude/skills/learn/SKILL.md" "AGENTS.local.md"
check "/learn Codex 版用 AGENTS.local.md" has "$H/.agents/skills/learn/SKILL.md" "AGENTS.local.md"
check "/learn Codex 版沒有 Claude Code 的內容" lacks "$H/.agents/skills/learn/SKILL.md" "CLAUDE.local.md"
check "/learn Antigravity 版用 .agents/rules/local.md" has "$H/.gemini/config/skills/learn/SKILL.md" ".agents/rules/local.md"
check "/learn Antigravity 版沒有 Claude Code 的內容" lacks "$H/.gemini/config/skills/learn/SKILL.md" "CLAUDE.local.md"
check "/diff-review Claude Code 版沒有額外檢查（由 mod 負責）" lacks "$H/.claude/skills/diff-review/SKILL.md" "Extra checks"
check "/diff-review Codex 版有額外檢查" has "$H/.agents/skills/diff-review/SKILL.md" "from Commands in AGENTS.md"
check "/diff-review Antigravity 版有額外檢查" has "$H/.gemini/config/skills/diff-review/SKILL.md" "from Commands in GEMINI.md"
check "Codex 的 Skill 有禁止自行叫用的設定" test -s "$H/.agents/skills/learn/agents/openai.yaml"
check "Claude Code 的 Skill 沒有 Codex 設定" test ! -e "$H/.claude/skills/learn/agents/openai.yaml"

echo "mod：只裝給 Claude Code"
check "安裝紀錄有兩個 mod" grep -qx "mods=turn-notify secret-guard" "$H/.config/agentmanners/manifest"
check "mod 檔案已準備" test -s "$H/.config/agentmanners/marketplace/mods/secret-guard/hooks/register.tsx"
if setup "$WORK/codex-mod" --yes --force --tools=codex --skills= --mods=turn-notify; then
  fail "沒選 Claude Code 卻能裝 mod"
else
  check "沒選 Claude Code 裝 mod 會被拒絕" has "$WORK/codex-mod.log" "--mods 只支援 Claude Code"
fi
check "只裝 Codex 時沒有 mod 紀錄" grep -qx "mods=" "$WORK/codex/.config/agentmanners/manifest"

echo "更新：舊版規則（沒有補充規則）會換成新版"
awk '/^## Guardrails$/ { skip = 1 } /<!-- WORKFLOW_END -->/ { skip = 0 } !skip' "$X" >"$WORK/x" && cp "$WORK/x" "$X"
printf '\n我自己的規則\n' >>"$X"
cp "$C" "$WORK/claude-before.md"
setup "$H" --update --yes
check "更新成功" true
check "Codex 補充規則補回來" in_block "$X" "## Guardrails"
check "WORKFLOW 區塊只有一個" test "$(grep -c '<!-- WORKFLOW_START -->' "$X")" = 1
check "區塊外的內容保留" has "$X" "我自己的規則"
check "Claude Code 規則沒變" cmp -s "$C" "$WORK/claude-before.md"

echo "移除：補充規則跟著區塊一起拿掉"
setup "$H" --uninstall --yes
for f in "$C" "$G" "$X"; do
  if [ -e "$f" ]; then
    check "$(basename "$f") 沒有 WORKFLOW 區塊" lacks "$f" "<!-- WORKFLOW_START -->"
    check "$(basename "$f") 沒有補充規則" lacks "$f" "## Guardrails"
  else
    pass "$(basename "$f") 已刪除"
  fi
done
check "Codex 區塊外的內容保留" has "$X" "我自己的規則"

echo "下載失敗：404（版本裡沒有這個檔案）和連不上網路的說明不同"
# 假的 curl：不連網路，下載一律失敗；-w 要的 HTTP 狀態碼用 FAKE_HTTP 決定
mkdir -p "$WORK/fakecurl"
printf '%s\n' '#!/bin/sh' 'case "$*" in *http_code*) printf "%s" "$FAKE_HTTP" ;; esac' 'exit 22' >"$WORK/fakecurl/curl"
chmod +x "$WORK/fakecurl/curl"
# download_fails <家目錄> <HTTP 狀態碼>：安裝要失敗，而且沒有寫入規則檔
download_fails() {
  mkdir -p "$1/.claude"
  ! (
    unset WORKFLOW_LOCAL_DIR
    export FAKE_HTTP=$2 PATH="$WORK/fakecurl:$PATH"
    setup "$1" --yes --force --tools=claude
  ) && [ ! -e "$1/.claude/CLAUDE.md" ]
}
check "404：安裝中止且沒有寫入" download_fails "$WORK/dl404" 404
check "404：說明可能是快取的舊版" has "$WORK/dl404.log" "快取的舊版 setup.sh"
check "404：不叫人檢查網路" lacks "$WORK/dl404.log" "請確認網路連線"
check "連不上：安裝中止且沒有寫入" download_fails "$WORK/dl000" 000
check "連不上：請使用者確認網路" has "$WORK/dl000.log" "請確認網路連線"

echo
if [ "$FAILED" = 0 ]; then
  echo "✓ 安裝測試全部通過"
else
  echo "✗ 安裝測試有失敗（記錄在 ${WORK}，結束時刪除）"
  exit 1
fi
