#!/usr/bin/env bash
# --config 設定選單的自動測試：在假的家目錄安裝，再用模擬終端機（Python 內建的 pty）按方向鍵、空白鍵、Enter 操作選單，
# 檢查寫出來的規則檔與設定檔。不碰你真正的家目錄；需要 bash、python3。
# 用法：bash scripts/test-config.sh
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
# 假的 claude 指令：mod 只會登記，不會真的安裝到 Claude Code。
# plugin configure <id> --json 印出 $WORK/opts/<id>.json；--values-stdin 把 id 與收到的 JSON 記到 $WORK/configure.log
mkdir -p "$WORK/opts"
cat >"$WORK/bin/claude" <<SH
#!/bin/sh
[ "\$2" = configure ] || exit 0
case "\$4" in
  --json) cat "$WORK/opts/\$3.json" 2>/dev/null ;;
  --values-stdin) printf '%s %s\\n' "\$3" "\$(cat)" >>"$WORK/configure.log" ;;
esac
exit 0
SH
chmod +x "$WORK/bin/claude"
export PATH="$WORK/bin:$PATH" WORKFLOW_LOCAL_DIR="$ROOT" NO_COLOR=1
unset TERM_PROGRAM COLORTERM

FAILED=0
pass() { printf '  ✓ %s\n' "$1"; }
fail() {
  printf '  ✗ %s\n' "$1"
  FAILED=1
}
# check <說明> <指令…>：指令成功就算通過
check() {
  local msg=$1
  shift
  if "$@" >/dev/null 2>&1; then pass "$msg"; else fail "$msg"; fi
}
same() { cmp -s "$1" "$2"; }
has() { grep -qF -- "$2" "$1"; }
lacks() { ! grep -qF -- "$2" "$1"; }

# 模擬終端機：每送一個按鍵，等畫面出現提示（在等下一個按鍵）再送；按完等程式結束，卡住就以 2 結束
cat >"$WORK/drive.py" <<'PY'
import fcntl, os, pty, re, select, signal, struct, sys, termios, time
out, term, extra, keys = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
pid, fd = pty.fork()
if pid == 0:
    os.environ['TERM'] = term
    os.execvp('bash', ['bash', os.environ['SETUP'], '--config'] + extra.split())
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
buf = b''
# 選單畫完最後一行是「… q 取消」，文字模式的提問結尾是「q 取消：」，輸入文字的提問結尾是「q 取消）：」；看到就代表在等下一個按鍵
READY = re.compile(r'q 取消）?：?\s*$')
stuck = False  # 還有按鍵沒送，卻等不到提示
def wait_ready(limit=15):
    global buf, stuck
    start = len(buf)
    end = time.time() + limit
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.05)
        if r:
            try:
                d = os.read(fd, 65536)
            except OSError:
                return False
            if not d:
                return False
            buf += d
        tail = re.sub(rb'\x1b\[[0-9;?]*[A-Za-z]', b'', buf[start:]).decode('utf-8', 'replace')
        if READY.search(tail):
            return True
    stuck = True
    return False
alive = wait_ready()
for n, k in enumerate(keys, 1):
    if not alive:
        break
    try:
        os.write(fd, k.encode().decode('unicode_escape').encode())
    except OSError:
        break
    alive = wait_ready()
    # 最後一個按鍵之後不會再有提示，由下面等程式結束
    if n == len(keys):
        stuck = False
code = None
end = time.time() + (0 if stuck else 60)
while time.time() < end:
    r, _, _ = select.select([fd], [], [], 0.05)
    if r:
        try:
            d = os.read(fd, 65536)
            buf += d
        except OSError:
            pass
    p, status = os.waitpid(pid, os.WNOHANG)
    if p:
        code = os.waitstatus_to_exitcode(status)
        break
if code is None:
    os.kill(pid, signal.SIGKILL)
    os.waitpid(pid, 0)
    buf += b'\n[HUNG]\n'
    stuck = True
open(out, 'wb').write(buf)
sys.exit(2 if stuck else 0 if code == 0 else 1)
PY

# install <家目錄> [參數…]：在假的家目錄正式安裝（三個工具、三個有設定的 mod）
install() {
  local home=$1
  shift
  rm -rf "$home"
  mkdir -p "$home/.claude" "$home/.gemini" "$home/.codex"
  HOME="$home" bash "$ROOT/setup.sh" --yes --force --tools=claude,antigravity,codex --skills= \
    --mods=turn-notify,am-report,turn-cards "$@" >"$home.log" 2>&1
}

# drive <家目錄> <輸出檔> <TERM> <額外參數> <按鍵…>：卡住時直接記成失敗，呼叫端用 || true 也不會漏掉
drive() {
  local home=$1 out=$2 term=$3 extra=$4 code=0
  shift 4
  HOME="$home" SETUP="$ROOT/setup.sh" python3 "$WORK/drive.py" "$out" "$term" "$extra" "$@" || code=$?
  [ "$code" != 2 ] || fail "選單卡住，等不到提示或程式沒有結束（輸出：${out}）"
  return "$code"
}

# 設定檔與規則檔的指紋，用來確認有沒有被改
snapshot() {
  local home=$1
  cat "$home/.claude/CLAUDE.md" "$home/.gemini/GEMINI.md" "$home/.codex/AGENTS.md" \
    "$home/.config/agentmanners/manifest" "$home"/.config/agentmanners/*.json 2>/dev/null | cksum
}

H="$WORK/home"
CFG="$H/.config/agentmanners"
RULE_FILES=".claude/CLAUDE.md .gemini/GEMINI.md .codex/AGENTS.md"

echo "安裝到假的家目錄"
# 三個家目錄互不相干，一起裝比較快；任何一個失敗就停（set -e）
install "$H" &
p1=$!
install "$WORK/ref-full" &
p2=$!
install "$WORK/ref-core" --rules=core &
p3=$!
install "$WORK/ref-full-ui" --rule-addons=ui-render &
p4=$!
wait "$p1"
wait "$p2"
wait "$p3"
wait "$p4"
check "安裝成功" true
check "安裝完成時印出開啟 --config 的指令" has "$H.log" "bash $ROOT/setup.sh --config"

echo "選單模式：改規則範圍、配色、通知門檻、保留天數"
# 舊版安裝紀錄的回報長度設定：要能照常讀取，改設定時清掉
awk '{ print } /^rules=/ { print "report=short" }' "$CFG/manifest" >"$WORK/m" && cp "$WORK/m" "$CFG/manifest"
printf '我自己的規則\n' | cat - "$H/.claude/CLAUDE.md" >"$WORK/x" && mv "$WORK/x" "$H/.claude/CLAUDE.md"
# 規則（核心）→ 配色（深色）→ 通知門檻（2 分鐘）→ 保留天數（30 天）→ mod 開關（不變）
if drive "$H" "$WORK/menu.out" xterm "" j ' ' '\n' j ' ' '\n' j j ' ' '\n' j ' ' '\n' '\n'; then
  pass "選單操作完成"
else
  fail "選單操作沒有正常結束（輸出：$WORK/menu.out）"
fi
check "規則檔區塊外的內容保留" test "$(head -n 1 "$H/.claude/CLAUDE.md")" = "我自己的規則"
tail -n +2 "$H/.claude/CLAUDE.md" >"$WORK/claude.md"
check "Claude Code 規則跟 --rules=core 安裝一致" same "$WORK/claude.md" "$WORK/ref-core/.claude/CLAUDE.md"
check "Antigravity 規則跟 --rules=core 安裝一致" same "$H/.gemini/GEMINI.md" "$WORK/ref-core/.gemini/GEMINI.md"
check "Codex 規則跟 --rules=core 安裝一致" same "$H/.codex/AGENTS.md" "$WORK/ref-core/.codex/AGENTS.md"
check "安裝紀錄改成 rules=core" grep -qx "rules=core" "$CFG/manifest"
check "清掉舊版的 report= 設定" lacks "$CFG/manifest" "report="
check "notify.json 寫成 120 秒" test "$(cat "$CFG/notify.json" 2>/dev/null)" = '{"enabled": true, "seconds": 120}'
check "theme.json 寫成深色" test "$(cat "$CFG/theme.json" 2>/dev/null)" = '{"theme": "mocha"}'
check "report.json 寫成 30 天" test "$(cat "$CFG/report.json" 2>/dev/null)" = '{"keepDays": 30}'

echo "什麼都不改"
before=$(snapshot "$H")
drive "$H" "$WORK/same.out" xterm "" '\n' '\n' '\n' '\n' '\n' || true
check "顯示沒有任何變更" has "$WORK/same.out" "沒有任何變更"
check "沒有改任何檔案" test "$(snapshot "$H")" = "$before"

echo "預演：改回完整規則"
drive "$H" "$WORK/dry.out" xterm --dry-run ' ' '\n' '\n' '\n' '\n' '\n' || true
check "列出要改的規則檔" has "$WORK/dry.out" "替換 WORKFLOW 區塊"
check "顯示預演結束" has "$WORK/dry.out" "預演結束，沒有寫入任何檔案"
check "沒有改任何檔案" test "$(snapshot "$H")" = "$before"

echo "畫不出選單的終端機（TERM=dumb）：輸入編號"
# 規則範圍 1（完整）→ 可選規則 UI 1（開）→ 配色不變 → 通知 6（關閉）→ 保留天數不變
drive "$H" "$WORK/dumb.out" dumb "" '1\n' '1\n' '\n' '6\n' '\n' || true
for f in $RULE_FILES; do
  [ "$f" = .claude/CLAUDE.md ] || check "$f 跟完整規則＋UI 可選規則安裝一致" same "$H/$f" "$WORK/ref-full-ui/$f"
done
tail -n +2 "$H/.claude/CLAUDE.md" >"$WORK/claude.md"
check ".claude/CLAUDE.md 跟完整規則＋UI 可選規則安裝一致" same "$WORK/claude.md" "$WORK/ref-full-ui/.claude/CLAUDE.md"
check "安裝紀錄改成 rules=full" grep -qx "rules=full" "$CFG/manifest"
check "安裝紀錄改成 rule_addons=ui-render" grep -qx "rule_addons=ui-render" "$CFG/manifest"
check "notify.json 寫成關閉通知" test "$(cat "$CFG/notify.json" 2>/dev/null)" = '{"enabled": false, "seconds": 120}'

echo "安裝版本跟 setup.sh 不同"
awk '/^version=/ { print "version=v0.0.1"; next } { print }' "$CFG/manifest" >"$WORK/m" && cp "$WORK/m" "$CFG/manifest"
before=$(snapshot "$H")
drive "$H" "$WORK/ver.out" xterm "" '\n' '\n' '\n' '\n' || true
check "提示改用 --update" has "$WORK/ver.out" "版本不同時不在這裡改"
check "不顯示規則選單" lacks "$WORK/ver.out" "規則範圍"
check "沒有改任何檔案" test "$(snapshot "$H")" = "$before"

echo "mod 細項設定（claude plugin configure）"
H2="$WORK/home-opts"
install "$H2" --mods=secret-guard,context-guard,auto-check
cat >"$WORK/opts/secret-guard@agentmanners.json" <<'JSON'
{ "schema": { "useGitleaks": { "type": "boolean", "default": true } },
  "inputs": { "redactOutput": "true", "useGitleaks": "false", "checkPrompts": "true", "trustedFiles": "" } }
JSON
cat >"$WORK/opts/context-guard@agentmanners.json" <<'JSON'
{ "inputs": { "readGuard": "true", "readLimitKb": "", "trimOutput": "true", "trimKb": "", "mcpServers": "" } }
JSON
cat >"$WORK/opts/auto-check@agentmanners.json" <<'JSON'
{ "inputs": { "runTests": "true", "timeoutSec": "" } }
JSON
# 規則不變 → secret-guard：gitleaks 從目前的「關」改成「開」，其他不變 → context-guard：讀檔守門關、讀檔門檻 32、輸出門檻 16、MCP 改成 playwright,figma → auto-check：測試關、時間上限 600 → mod 開關不變
drive "$H2" "$WORK/opts.out" xterm "" '\n' j j ' ' '\n' '\n' j ' ' j j j ' ' j j j j j j ' ' '\n' 'playwright,figma\n' j ' ' j j j j ' ' '\n' '\n' || true
check "secret-guard 讀到目前的值，只寫入改過的 gitleaks" grep -qxF 'secret-guard@agentmanners {"useGitleaks": "true"}' "$WORK/configure.log"
check "context-guard 只寫入改過的項目" has "$WORK/configure.log" 'context-guard@agentmanners {"readGuard": "false", "readLimitKb": "32", "trimKb": "16", "mcpServers": "playwright,figma"}'
check "auto-check 只寫入改過的項目" has "$WORK/configure.log" 'auto-check@agentmanners {"runTests": "false", "timeoutSec": "600"}'
check "沒裝的 blast-radius 不顯示設定區" lacks "$WORK/opts.out" "blast-radius 設定"

echo "非互動執行"
# 脫離終端機執行（setsid），否則在終端機裡跑這個測試時 setup.sh 仍讀得到 /dev/tty，會畫出選單等人按鍵
if HOME="$H" python3 -c 'import os, sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' \
  bash "$ROOT/setup.sh" --config </dev/null >"$WORK/ni.out" 2>&1; then
  fail "非互動執行應該失敗"
else
  check "顯示需要在終端機執行" has "$WORK/ni.out" "需要在終端機互動執行"
fi

echo "提示的指令"
HOME="$H" bash "$ROOT/setup.sh" --doctor >"$WORK/doc.out" 2>&1 || true
check "從檔案執行 --doctor：印出 bash 路徑" has "$WORK/doc.out" "bash $ROOT/setup.sh --config"
HOME="$H" bash -s -- --doctor <"$ROOT/setup.sh" >"$WORK/doc2.out" 2>&1 || true
check "用管線執行 --doctor：印出 curl 指令" has "$WORK/doc2.out" "curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- --config"

echo
if [ "$FAILED" = 0 ]; then
  echo "✓ --config 測試全部通過"
else
  echo "✗ --config 測試有失敗"
  exit 1
fi
