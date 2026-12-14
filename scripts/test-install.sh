#!/usr/bin/env bash
# 安裝的自動測試：在假的家目錄依不同的 AI 組合安裝，檢查每個 AI 拿到自己的規則（Claude Code 不加補充規則，
# Antigravity、Codex 加 rules/<工具>.en.md）、自己版本的 Skill，mod 只裝給 Claude Code；再測更新、移除，以及下載卡住時會逾時停下。
# 不碰你真正的家目錄；需要 bash、python3、curl。用法：bash scripts/test-install.sh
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
for p in $p1 $p2 $p3 $p4; do wait "$p"; done
check "安裝成功" true

echo "規則：共用基礎規則 + 各 AI 補充"
for f in "$C" "$G" "$X"; do
  check "$(basename "$f") 有共用基礎規則" in_block "$f" "## Act or Ask"
  check "$(basename "$f") 沒有留下模板變數" no_template_left "$f"
done
check "Claude Code 沒有補充規則（有 mod 守門）" lacks "$C" "## Guardrails"
check "Antigravity 補充規則在 WORKFLOW 區塊裡" in_block "$G" "## Guardrails"
check "Codex 補充規則在 WORKFLOW 區塊裡" in_block "$X" "## Guardrails"
check "Antigravity 補充規則換成 GEMINI.md" has "$G" "lint from GEMINI.md Commands"
check "Codex 補充規則換成 AGENTS.md" has "$X" "lint from AGENTS.md Commands"
check "只裝 Claude Code 跟三個一起裝的 CLAUDE.md 相同" cmp -s "$C" "$WORK/claude/.claude/CLAUDE.md"
check "只裝 Codex 跟三個一起裝的 AGENTS.md 相同" cmp -s "$X" "$WORK/codex/.codex/AGENTS.md"
check "核心規則：Codex 拿掉 Locate" lacks "$WORK/core/.codex/AGENTS.md" "## Locate"
check "核心規則：Codex 保留 Scope" in_block "$WORK/core/.codex/AGENTS.md" "- Scope:"
check "核心規則：Codex 補充規則還在" in_block "$WORK/core/.codex/AGENTS.md" "## Guardrails"
check "核心規則：Claude Code 沒有補充規則" lacks "$WORK/core/.claude/CLAUDE.md" "## Guardrails"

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

echo "下載卡住：會自己逾時停下，不會裝到半截檔案"
# 本機假伺服器：整包 tarball 完全不回應，單一檔案只送一半就停住
cat >"$WORK/stall.py" <<'PY'
import http.server, os, sys, time

class Stall(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if "tar.gz" not in self.path:
            self.send_response(200)
            self.send_header("Content-Length", "100000")
            self.end_headers()
            self.wfile.write(b"half a file\n")
            self.wfile.flush()
        time.sleep(60)

    def log_message(self, *args):
        pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stall)
server.daemon_threads = True
with open(sys.argv[1] + ".tmp", "w") as f:
    f.write(str(server.server_port))
os.rename(sys.argv[1] + ".tmp", sys.argv[1])
server.serve_forever()
PY
python3 "$WORK/stall.py" "$WORK/port" 2>/dev/null & server=$!
trap 'kill "$server" 2>/dev/null || true; rm -rf "$WORK"' EXIT
for _ in $(seq 50); do
  [ ! -s "$WORK/port" ] || break
  sleep 0.1
done
# 假的 curl：網址改連假伺服器、逾時秒數縮短成 2 秒，其他參數原樣交給真的 curl
mkdir -p "$WORK/stall-bin"
cat >"$WORK/stall-bin/curl" <<'SH'
#!/usr/bin/env bash
args=() prev=""
for a in "$@"; do
  case "$a" in https://*) a="http://127.0.0.1:$STALL_PORT/${a#https://}" ;; esac
  [ "$prev" != --speed-time ] || a=2
  args+=("$a")
  prev=$a
done
exec "$REAL_CURL" "${args[@]}"
SH
chmod +x "$WORK/stall-bin/curl"
S="$WORK/stall"
mkdir -p "$S/.claude"
env -u WORKFLOW_LOCAL_DIR HOME="$S" PATH="$WORK/stall-bin:$PATH" NO_PROXY=127.0.0.1 \
  STALL_PORT="$(cat "$WORK/port")" REAL_CURL="$(command -v curl)" \
  bash "$ROOT/setup.sh" --yes --force --tools=claude --skills= >"$S.log" 2>&1 & p=$!
for _ in $(seq 30); do
  kill -0 "$p" 2>/dev/null || break
  sleep 0.5
done
if kill -0 "$p" 2>/dev/null; then
  fail "15 秒內自己停下"
  kill "$p" 2>/dev/null || true
else
  pass "15 秒內自己停下"
fi
kill "$server" 2>/dev/null || true # 先關伺服器，還卡著的 curl 才會結束
wait "$p" "$server" 2>/dev/null || true
check "顯示下載失敗" has "$S.log" "下載失敗"
check "沒有寫入規則檔" test ! -e "$S/.claude/CLAUDE.md"

echo
if [ "$FAILED" = 0 ]; then
  echo "✓ 安裝測試全部通過"
else
  echo "✗ 安裝測試有失敗（記錄在 ${WORK}，結束時刪除）"
  exit 1
fi
