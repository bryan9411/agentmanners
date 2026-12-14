#!/usr/bin/env bash
# 發佈新版（維護者用，安裝程式不會下載這個檔案）
#
#   bash scripts/release.sh          出現選單：小修正／新功能／大改版／自己輸入／只檢查
#
# 流程：發佈前檢查 → 選版本（同時在背景跑慢的檢查）→ 完整檢查（預演安裝、mod 測試）→ 確認 →
#       改 VERSION、commit、打 tag、main 與 tag 一起 push → 等 GitHub 自動檢查的結果
# 任何檢查沒過就停下，什麼都不改。相容 macOS 內建 bash 3.2。
set -euo pipefail

REPO_API="https://api.github.com/repos/bryan9411/agentmanners"

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  B=$'\033[1m' DIM=$'\033[2m' RED=$'\033[31m' GREEN=$'\033[32m' YELLOW=$'\033[33m' CYAN=$'\033[36m' R=$'\033[0m'
else
  B="" DIM="" RED="" GREEN="" YELLOW="" CYAN="" R=""
fi

say() { printf '%s\n' "$*"; }
ok() { say "  ${GREEN}✔${R} $*"; }
step() { say ""; say "${B}${CYAN}$*${R}"; }
die() {
  say "" >&2
  say "${RED}❌ $*${R}" >&2
  say "${DIM}沒有改動任何東西。${R}" >&2
  exit 1
}

# 從 /dev/tty 讀一行（選單、確認都用這個，管線裡也能互動）
ask() {
  local prompt=$1 reply=""
  printf '%s' "$prompt" >/dev/tty
  IFS= read -r reply </dev/tty || reply=""
  printf '%s' "$reply"
}

cd "$(dirname "$0")/.."
[ -f setup.sh ] || die "找不到 setup.sh，請在 agentmanners 專案裡執行。"

# ---------------------------------------------------------------------------
# 版本號
# ---------------------------------------------------------------------------

CURRENT=$(sed -n 's/^VERSION="\(v[0-9][0-9.]*\)".*/\1/p' setup.sh)
case "$CURRENT" in
  v[0-9]*.[0-9]*.[0-9]*) ;;
  *) die "setup.sh 的 VERSION 格式看不懂：「${CURRENT}」，應該像 v1.5.1。" ;;
esac

# parts <vX.Y.Z>：印出 X Y Z
parts() { printf '%s' "${1#v}" | tr '.' ' '; }

bump() {
  local x y z
  read -r x y z <<EOF
$(parts "$CURRENT")
EOF
  case "$1" in
    patch) printf 'v%d.%d.%d' "$x" "$y" "$((z + 1))" ;;
    minor) printf 'v%d.%d.0' "$x" "$((y + 1))" ;;
    major) printf 'v%d.0.0' "$((x + 1))" ;;
  esac
}

# newer <a> <b>：a 比 b 新就回傳 0
newer() {
  local a1 a2 a3 b1 b2 b3
  read -r a1 a2 a3 <<EOF
$(parts "$1")
EOF
  read -r b1 b2 b3 <<EOF
$(parts "$2")
EOF
  [ "$a1" -gt "$b1" ] && return 0
  [ "$a1" -lt "$b1" ] && return 1
  [ "$a2" -gt "$b2" ] && return 0
  [ "$a2" -lt "$b2" ] && return 1
  [ "$a3" -gt "$b3" ]
}

# ---------------------------------------------------------------------------
# 1. 發佈前檢查（很快，先做）
# ---------------------------------------------------------------------------

step "[1/5] 發佈前檢查"

BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$BRANCH" = main ] || die "目前在 ${BRANCH} 分支，請先切回 main：git checkout main"
ok "在 main 分支"

DIRTY=$(git status --porcelain)
if [ -n "$DIRTY" ]; then
  say "${YELLOW}還沒 commit 的改動：${R}"
  printf '%s\n' "$DIRTY" | sed 's/^/    /'
  die "請先 commit 或還原以上改動，再發佈。"
fi
ok "所有改動都已 commit"

git fetch --quiet origin main --tags || die "無法連到 GitHub（git fetch 失敗），請確認網路。"
BEHIND=$(git rev-list --count HEAD..origin/main)
[ "$BEHIND" = 0 ] || die "本機的 main 落後 GitHub ${BEHIND} 個 commit，請先 git pull。"
ok "本機的 main 跟 GitHub 同步"

if git rev-parse -q --verify "refs/tags/$CURRENT" >/dev/null; then
  COMMITS=$(git log --oneline "$CURRENT"..HEAD)
else
  COMMITS=$(git log --oneline -10)
fi
[ -n "$COMMITS" ] || die "上次發佈（${CURRENT}）之後沒有新的 commit，不需要發佈。"
ok "上次發佈後有 $(printf '%s\n' "$COMMITS" | wc -l | tr -d ' ') 個新的 commit"

# ---------------------------------------------------------------------------
# 比較慢的檢查（設定選單測試、預演安裝、mod 測試）先在背景跑，你選版本時它們同時進行；
# 第 3 步再依序看結果。暫存資料夾當成乾淨的家目錄，結束時（含出錯、Ctrl+C）停掉背景工作並刪掉
# ---------------------------------------------------------------------------

TMP=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

bash scripts/test-config.sh >"$TMP/config.log" 2>&1 &
CONFIG_PID=$!
bash scripts/test-install.sh >"$TMP/install.log" 2>&1 &
INSTALL_PID=$!

# 假的 claude 指令：預演不會真的執行 claude，這樣也不會讀到你的 Claude Code 設定
mkdir -p "$TMP/home/.claude" "$TMP/bin"
printf '#!/bin/sh\nexit 0\n' >"$TMP/bin/claude"
chmod +x "$TMP/bin/claude"
SKILLS=$(sed -n 's/^OPTIONAL_SKILLS="\(.*\)"/\1/p' setup.sh | tr ' ' ',')
MODS=$(grep -E '^(OPTIONAL|EXTERNAL)_MODS=' setup.sh | sed 's/^[A-Z_]*="\(.*\)"/\1/' | tr '\n ' ',,' | sed 's/,$//')
HOME="$TMP/home" PATH="$TMP/bin:$PATH" WORKFLOW_LOCAL_DIR="$PWD" NO_COLOR=1 \
  bash setup.sh --dry-run --yes --force --tools=claude,antigravity,codex --skills="$SKILLS" --mods="$MODS" \
  >"$TMP/dry-run.log" 2>&1 &
DRY_PID=$!

# mod 測試：每個 mod 一個背景工作，PID 依序記在 MOD_PIDS（名稱:PID）
MOD_PIDS=""
if command -v claude >/dev/null 2>&1; then
  for dir in mods/*/; do
    name=$(basename "$dir")
    [ -d "$dir/tests" ] || continue
    claude plugin test "$dir" >"$TMP/test-$name.log" 2>&1 </dev/null &
    MOD_PIDS="$MOD_PIDS $name:$!"
  done
fi

# ---------------------------------------------------------------------------
# 2. 選版本
# ---------------------------------------------------------------------------

step "[2/5] 選擇版本"
say "  目前版本：${B}${CURRENT}${R}"
say ""
say "  要發佈哪一種版本？"
say "    1) 小修正 patch（${CURRENT} → $(bump patch)）"
say "    2) 新功能 minor（${CURRENT} → $(bump minor)）"
say "    3) 大改版 major（${CURRENT} → $(bump major)）"
say "    4) 自己輸入版本號"
say "    5) 只檢查不發佈"
say "    q) 取消"

CHECK_ONLY=0
while :; do
  choice=$(ask "  請選擇：")
  case "$choice" in
    1) NEW=$(bump patch) ;;
    2) NEW=$(bump minor) ;;
    3) NEW=$(bump major) ;;
    4) NEW=$(ask "  輸入版本號（例如 v1.6.0）：") ;;
    5) CHECK_ONLY=1 NEW="" ;;
    q | Q)
      say "已取消，沒有改動任何東西。"
      exit 0
      ;;
    *)
      say "  ${YELLOW}請輸入 1 到 5，或 q 取消。${R}"
      continue
      ;;
  esac
  [ "$CHECK_ONLY" = 1 ] && break
  case "$NEW" in
    v[0-9]*.[0-9]*.[0-9]*) ;;
    [0-9]*.[0-9]*.[0-9]*) NEW="v$NEW" ;;
    *)
      say "  ${YELLOW}版本號格式要像 v1.6.0，請重新選擇。${R}"
      continue
      ;;
  esac
  if ! newer "$NEW" "$CURRENT"; then
    say "  ${YELLOW}${NEW} 沒有比目前的 ${CURRENT} 新，請重新選擇。${R}"
    continue
  fi
  if git rev-parse -q --verify "refs/tags/$NEW" >/dev/null ||
    git ls-remote --exit-code --tags origin "refs/tags/$NEW" >/dev/null 2>&1; then
    say "  ${YELLOW}${NEW} 這個 tag 已經存在，請重新選擇。${R}"
    continue
  fi
  break
done

# ---------------------------------------------------------------------------
# 3. 完整檢查：語法、預演安裝全部項目、mod 測試
# ---------------------------------------------------------------------------

step "[3/5] 完整檢查"

bash -n setup.sh || die "setup.sh 語法錯誤。"
ok "setup.sh 語法正確"

bash scripts/check-docs.sh >"$TMP/docs.log" 2>&1 || { say "$(cat "$TMP/docs.log")"; die "說明文件檢查沒過。"; }
ok "每個 Skill、mod 都有 README，連結都有效"

say "  等背景檢查跑完（設定選單測試、預演安裝、mod 測試）…"
wait "$CONFIG_PID" || { say "$(cat "$TMP/config.log")"; die "--config 設定選單測試沒過。"; }
ok "--config 設定選單測試通過"
wait "$INSTALL_PID" || { say "$(cat "$TMP/install.log")"; die "安裝測試沒過。"; }
ok "安裝測試通過（各 AI 的規則、Skill 版本、mod、更新、移除）"

if ! wait "$DRY_PID"; then
  say "${DIM}$(tail -n 15 "$TMP/dry-run.log")${R}"
  die "預演安裝失敗（以上是最後幾行輸出）。"
fi
ok "預演安裝全部工具、Skill、mod 成功"

# 畫面類 mod 的共用配色檔必須每份都一樣，改一份就要全部一起改
for f in mods/*/hooks/theme.ts; do
  if ! cmp -s "$f" mods/diff-view/hooks/theme.ts; then
    die "$f 和 mods/diff-view/hooks/theme.ts 不一樣，共用配色檔要每份都相同。"
  fi
done
ok "共用配色檔 theme.ts 每份都相同"

# 會記帳的 mod 共用記帳檔，正本是 am-report 的，改一份就要全部一起改
for f in mods/*/hooks/stats.ts; do
  if ! cmp -s "$f" mods/am-report/hooks/stats.ts; then
    die "$f 和 mods/am-report/hooks/stats.ts 不一樣，共用記帳檔要每份都相同。"
  fi
done
ok "共用記帳檔 stats.ts 每份都相同"

# 詢問視窗顯示指令的 mod 共用 snippet.ts
for f in mods/*/hooks/snippet.ts; do
  if ! cmp -s "$f" mods/blast-radius/hooks/snippet.ts; then
    die "$f 和 mods/blast-radius/hooks/snippet.ts 不一樣，共用的指令顯示檔要每份都相同。"
  fi
done
ok "共用的指令顯示檔 snippet.ts 每份都相同"

for f in mods/*/hooks/commands.ts; do
  if ! cmp -s "$f" mods/am-report/hooks/commands.ts; then
    die "$f 和 mods/am-report/hooks/commands.ts 不一樣，共用的 Commands 讀取檔要每份都相同。"
  fi
done
ok "共用的 Commands 讀取檔 commands.ts 每份都相同"

if command -v claude >/dev/null 2>&1; then
  for entry in $MOD_PIDS; do
    name=${entry%:*}
    if ! wait "${entry##*:}"; then
      say "${DIM}$(grep -E 'fail|Error|error' "$TMP/test-$name.log" | head -n 15)${R}"
      die "mod「${name}」的測試沒過。"
    fi
    ok "mod「${name}」測試通過"
  done
else
  say "  ${YELLOW}⚠${R} 找不到 claude 指令，略過 mod 測試"
fi

if [ "$CHECK_ONLY" = 1 ]; then
  say ""
  say "${GREEN}${B}✔ 全部檢查通過${R}，沒有發佈。"
  exit 0
fi

# ---------------------------------------------------------------------------
# 4. 確認後發佈
# ---------------------------------------------------------------------------

step "[4/5] 確認"
say "  版本：${CURRENT} → ${B}${NEW}${R}"
say "  這次包含的 commit："
printf '%s\n' "$COMMITS" | sed 's/^/    /'
say ""
reply=$(ask "  確定發佈 ${NEW} 嗎？[y/N]：")
case "$reply" in
  y | Y) ;;
  *)
    say "已取消，沒有改動任何東西。"
    exit 0
    ;;
esac

step "[5/5] 發佈"
sed -i.bak "s/^VERSION=\"$CURRENT\"/VERSION=\"$NEW\"/" setup.sh && rm -f setup.sh.bak
grep -q "^VERSION=\"$NEW\"" setup.sh || die "改 setup.sh 的 VERSION 失敗。"
git add setup.sh
git commit -q -m "chore: 升版 $NEW"
git tag "$NEW"
ok "已改 VERSION、commit 並打上 tag ${NEW}"

# --atomic：main 和 tag 要嘛一起成功、要嘛都不推，避免只推了一半讓別人裝不起來
if ! git push --quiet --atomic origin main "refs/tags/$NEW"; then
  say ""
  say "${RED}❌ push 失敗，GitHub 上還是舊版本，使用者不受影響。${R}"
  say "  網路恢復後重試：  git push --atomic origin main $NEW"
  say "  或放棄這次發佈：  git tag -d $NEW && git reset --hard HEAD~1"
  exit 1
fi
ok "main 和 tag 已一起 push 到 GitHub"

# 等 GitHub 自動檢查的結果（不需要 gh 指令）
SHA=$(git rev-parse HEAD)
say "  等 GitHub 自動檢查結果（最多約 5 分鐘）…"
RESULT=""
if command -v python3 >/dev/null 2>&1; then
  for _ in $(seq 1 30); do
    sleep 10
    RESULT=$(curl -fsSL "$REPO_API/actions/runs?head_sha=$SHA&per_page=5" 2>/dev/null | python3 -c '
import json, sys
runs = json.load(sys.stdin).get("workflow_runs", [])
done = [r for r in runs if r["status"] == "completed"]
if runs and len(done) == len(runs):
    ok = all(r["conclusion"] == "success" for r in runs)
    print(("success " if ok else "failure ") + runs[0]["html_url"])
' 2>/dev/null || true)
    [ -z "$RESULT" ] || break
  done
fi

say ""
case "$RESULT" in
  success*)
    say "${GREEN}${B}✔ ${NEW} 發佈完成，GitHub 自動檢查通過${R}"
    say "  ${DIM}${RESULT#success }${R}"
    ;;
  failure*)
    say "${RED}${B}✘ ${NEW} 已發佈，但 GitHub 自動檢查沒過${R}"
    say "  請看原因：${RESULT#failure }"
    say "  修正後再發佈一個新版本即可。"
    exit 1
    ;;
  *)
    say "${YELLOW}${B}${NEW} 已發佈${R}，但沒等到 GitHub 自動檢查的結果，請到這裡看："
    say "  https://github.com/bryan9411/agentmanners/actions"
    ;;
esac
