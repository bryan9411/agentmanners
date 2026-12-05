#!/usr/bin/env bash
# my-ai-workflow 安裝程式：把全域工作流規則與 Skills 安裝到 Claude Code、Antigravity、Codex。
# 相容 macOS 內建 bash 3.2 與 BSD/GNU 工具。整支腳本包在函式裡，檔尾才呼叫 main，
# 避免 `curl | bash` 下載中斷時只執行到一半。
set -euo pipefail

VERSION="v0.0.0-dev"
REPO_RAW_BASE="https://raw.githubusercontent.com/OWNER/my-ai-workflow"
CONFIG_DIR="$HOME/.config/my-ai-workflow"

ALL_TOOLS="claude antigravity codex"

# 參數解析結果（之後的 Commit 會用到）
MODE="install"        # install | update | uninstall
DRY_RUN=0
ASSUME_YES=0
FORCE=0
OPT_TOOLS=""          # --tools=a,b
OPT_SKILLS=""         # --skills=a,b
INTERACTIVE=0

# ---------------------------------------------------------------------------
# 訊息
# ---------------------------------------------------------------------------

info() { printf '%s\n' "$*"; }

warn() { printf '⚠️  %s\n' "$*" >&2; }

die() {
  printf '❌ %s\n' "$*" >&2
  exit 1
}

# 把 $HOME 開頭的路徑顯示成 ~
pretty_path() {
  local p=$1
  case "$p" in
    "$HOME") p="~" ;;
    "$HOME"/*) p="~${p#"$HOME"}" ;;
  esac
  printf '%s' "$p"
}

usage() {
  cat <<EOF
my-ai-workflow 安裝程式 $VERSION

用法：
  bash setup.sh [選項]
  curl -fsSL <網址>/setup.sh | bash -s -- [選項]

選項：
  --update          沿用上次的選擇，更新到這個版本
  --uninstall       移除本工作流安裝的規則區塊與 Skills
  --dry-run         只列出將執行的動作，不寫入任何檔案
  --yes             不跳選單，全部取預設值（非互動模式）
  --force           沒偵測到任何 AI 工具時仍繼續安裝
  --tools=a,b       指定工具：claude、antigravity、codex
  --skills=a,b      指定選用 Skills：locate、quick-fix、mvp-spec
  -h, --help        顯示這份說明

範例：
  bash setup.sh --yes --tools=claude,codex --skills=locate
EOF
}

# ---------------------------------------------------------------------------
# 檔案系統共用函式：所有寫檔、建目錄、刪檔都必須經過這裡（供 --dry-run 攔截）
# ---------------------------------------------------------------------------

log_action() {
  local label=$1 target=$2
  printf '  %s %s\n' "$label" "$(pretty_path "$target")"
}

# 拒絕對空路徑、根目錄、家目錄做破壞性操作
guard_path() {
  local p=$1
  case "$p" in
    "" | "/" | "$HOME" | "$HOME/") die "內部錯誤：拒絕操作危險路徑「$p」，請回報此問題。" ;;
  esac
}

fs_mkdir() {
  local dir=$1
  [ -d "$dir" ] && return 0
  log_action "[建立目錄]" "$dir/"
  mkdir -p "$dir"
}

# 從 stdin 讀內容寫入檔案：先寫同目錄暫存檔再 mv，避免寫到一半留下殘檔
fs_write() {
  local dest=$1 tmp
  guard_path "$dest"
  fs_mkdir "$(dirname "$dest")"
  if [ -e "$dest" ]; then
    log_action "[修改]" "$dest"
  else
    log_action "[新增]" "$dest"
  fi
  tmp="$dest.tmp.$$"
  if ! cat >"$tmp"; then
    rm -f "$tmp"
    die "無法寫入 $(pretty_path "$dest")，請確認權限與磁碟空間後重試。"
  fi
  mv -f "$tmp" "$dest"
}

# fs_copy <來源> <目的> [標籤]：標籤預設依目的是否存在用 [新增]／[修改]，備份時傳 [備份]
fs_copy() {
  local src=$1 dest=$2 label=${3:-}
  guard_path "$dest"
  fs_mkdir "$(dirname "$dest")"
  if [ -z "$label" ]; then
    if [ -e "$dest" ]; then label="[修改]"; else label="[新增]"; fi
  fi
  log_action "$label" "$dest"
  cp -R "$src" "$dest"
}

fs_move() {
  local src=$1 dest=$2
  guard_path "$src"
  guard_path "$dest"
  fs_mkdir "$(dirname "$dest")"
  log_action "[搬移]" "$(pretty_path "$src") → $(pretty_path "$dest")"
  mv "$src" "$dest"
}

fs_remove() {
  local target=$1
  guard_path "$target"
  [ -e "$target" ] || [ -L "$target" ] || return 0
  if [ -d "$target" ]; then
    log_action "[刪除]" "$target/"
  else
    log_action "[刪除]" "$target"
  fi
  rm -rf "$target"
}

# ---------------------------------------------------------------------------
# 互動輸入
# ---------------------------------------------------------------------------

detect_tty() {
  INTERACTIVE=0
  [ "$ASSUME_YES" = 1 ] && return 0
  if { : </dev/tty; } 2>/dev/null; then
    INTERACTIVE=1
  fi
}

# ask <提示> <預設值>：從 /dev/tty 讀一行；非互動或直接按 Enter 時回傳預設值
ask() {
  local prompt=$1 default=${2:-} reply=""
  if [ "$INTERACTIVE" != 1 ]; then
    printf '%s\n' "$default"
    return 0
  fi
  printf '%s' "$prompt" >/dev/tty
  IFS= read -r reply </dev/tty || reply=""
  [ -n "$reply" ] || reply=$default
  printf '%s\n' "$reply"
}

# ---------------------------------------------------------------------------
# 工具資訊（bash 3.2 沒有關聯陣列，用 case 對應）
# ---------------------------------------------------------------------------

tool_label() {
  case "$1" in
    claude) echo "Claude Code" ;;
    antigravity) echo "Antigravity" ;;
    codex) echo "Codex" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

tool_rule_file() {
  case "$1" in
    claude) echo "$HOME/.claude/CLAUDE.md" ;;
    antigravity) echo "$HOME/.gemini/GEMINI.md" ;;
    codex) echo "$HOME/.codex/AGENTS.md" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# Codex 的 ~/.agents/skills 是跨工具共用目錄：只能動 <name>/，絕不刪目錄本身
tool_skills_dir() {
  case "$1" in
    claude) echo "$HOME/.claude/skills" ;;
    antigravity) echo "$HOME/.gemini/config/skills" ;;
    codex) echo "$HOME/.agents/skills" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# {{RULE_FILE}} 的值
tool_rule_name() {
  case "$1" in
    claude) echo "CLAUDE.md" ;;
    antigravity) echo "GEMINI.md" ;;
    codex) echo "AGENTS.md" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# {{LOCAL_FILE}} 的值
tool_local_file() {
  case "$1" in
    claude) echo "CLAUDE.local.md" ;;
    antigravity) echo "GEMINI.local.md" ;;
    codex) echo "AGENTS.local.md" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# {{LOCAL_RULE_LINE}} 的值；claude 原生載入 CLAUDE.local.md，回傳空字串代表整行刪除
tool_local_rule_line() {
  case "$1" in
    claude) echo "" ;;
    antigravity | codex)
      echo "- Read $(tool_local_file "$1") at repo root (if exists) at session start; re-read before planning or verifying if its contents are no longer in context."
      ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# ---------------------------------------------------------------------------
# 環境偵測
# ---------------------------------------------------------------------------

check_platform() {
  case "$(uname -s)" in
    Darwin | Linux) ;;
    *) die "不支援這個作業系統，請在 macOS、Linux 或 WSL 執行。" ;;
  esac
}

has_cmd() { command -v "$1" >/dev/null 2>&1; }

# 偵測條件：CLI 指令 OR 設定目錄／App
tool_detected() {
  case "$1" in
    claude) has_cmd claude || [ -d "$HOME/.claude" ] ;;
    antigravity)
      has_cmd agy || [ -d "$HOME/.gemini/antigravity" ] || [ -d "/Applications/Antigravity.app" ]
      ;;
    codex) has_cmd codex || [ -d "$HOME/.codex" ] ;; # 不看 ~/.agents/（共用目錄）
    *) return 1 ;;
  esac
}

detect_tools() {
  local t
  DETECTED_TOOLS=""
  for t in $ALL_TOOLS; do
    if tool_detected "$t"; then
      DETECTED_TOOLS="${DETECTED_TOOLS:+$DETECTED_TOOLS }$t"
    fi
  done
}

print_detection() {
  local t
  info "偵測 AI 工具："
  for t in $ALL_TOOLS; do
    case " $DETECTED_TOOLS " in
      *" $t "*) info "  ✅ $(tool_label "$t")（已偵測到）" ;;
      *) info "  ⚪ $(tool_label "$t")（未安裝）" ;;
    esac
  done
}

# ---------------------------------------------------------------------------
# 參數解析
# ---------------------------------------------------------------------------

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --uninstall) MODE="uninstall" ;;
      --update) MODE="update" ;;
      --dry-run) DRY_RUN=1 ;;
      --yes | -y) ASSUME_YES=1 ;;
      --force) FORCE=1 ;;
      --tools=*) OPT_TOOLS=${1#--tools=} ;;
      --skills=*) OPT_SKILLS=${1#--skills=} ;;
      -h | --help)
        usage
        exit 0
        ;;
      *)
        printf '❌ 不認得的參數：%s\n\n' "$1" >&2
        usage >&2
        exit 1
        ;;
    esac
    shift
  done
}

# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

main() {
  check_platform
  parse_args "$@"
  detect_tty

  info "my-ai-workflow 安裝程式 $VERSION"
  info ""

  case "$MODE" in
    update | uninstall)
      die "--$MODE 尚未實作，請先使用一般安裝。"
      ;;
  esac

  detect_tools
  print_detection
}

if [ "${WORKFLOW_SOURCE_ONLY:-}" != 1 ]; then
  main "$@"
fi
