#!/usr/bin/env bash
# AgentManners 安裝程式：把全域工作流規則與 Skills 安裝到 Claude Code、Antigravity、Codex。
# 相容 macOS 內建 bash 3.2 與 BSD/GNU 工具。整支腳本包在函式裡，檔尾才呼叫 main，
# 避免 `curl | bash` 下載中斷時只執行到一半。
set -euo pipefail

VERSION="v5.5.3"   # 預設下載的 tag；--ref 可改成其他 tag 或分支
REPO_RAW_BASE="https://raw.githubusercontent.com/bryan9411/agentmanners"
# 這份 setup.sh 的完整路徑；用 curl … | bash 執行時是空的（給 setup_cmd 印出再跑一次的指令）
SETUP_FILE=${BASH_SOURCE[0]:-}
[ -z "$SETUP_FILE" ] || [ ! -f "$SETUP_FILE" ] || case "$SETUP_FILE" in /*) ;; *) SETUP_FILE="$PWD/$SETUP_FILE" ;; esac
REPO_TARBALL_BASE="https://codeload.github.com/bryan9411/agentmanners/tar.gz"
CONFIG_DIR="$HOME/.config/agentmanners"
MANIFEST_FILE="$CONFIG_DIR/manifest"
MARK_START="<!-- WORKFLOW_START -->"
MARK_END="<!-- WORKFLOW_END -->"

ALL_TOOLS="claude antigravity codex"
# 有自己補充規則（rules/<工具>.en.md）的工具：沒有 mod 守門，規則要寫得比 Claude Code 多。
# 補充規則插在全域規則的 {{TOOL_RULES}} 那一行；不在清單裡的工具整行刪除
TOOLS_WITH_RULES="antigravity codex"
REQUIRED_SKILLS="init-project diff-review handoff"
OPTIONAL_SKILLS="clarify feature quick-fix idea mvp-spec commit learn"

# 選用 mod：只支援 Claude Code。每個 mod 的檔案都是 MOD_FILES 這幾個，再加上 mod_files 列的額外檔案
OPTIONAL_MODS="turn-cards status-bar diff-view code-frame reply-style turn-notify secret-guard blast-radius context-guard auto-check edge-guard am-report skill-args"
MOD_FILES=".claude-plugin/plugin.json hooks/hooks.json hooks/register.tsx"
# 有用到 $.state 的 mod，多一支型別檔（plugin.json 的 types 指向它）
MODS_WITH_TYPES="diff-view blast-radius secret-guard"
# 外部 mod：不放在本專案，從 EXT_MARKET_REPO 安裝、更新（不鎖版本，跟著原作者的最新版）
EXTERNAL_MODS="md-preview browser-lanes"
EXT_MARKET_NAME="claude-code-mods"
EXT_MARKET_REPO="hamzafer/claude-code-mods"
ALL_MODS="$OPTIONAL_MODS $EXTERNAL_MODS"
# 改名或被本專案取代的 mod：<舊 id>:<新名稱>。安裝或更新到新名稱時，舊的會從 Claude Code 移除
REPLACED_MODS="env-guard@agentmanners:secret-guard secret-guard@claude-code-mods:secret-guard blast-radius@claude-code-mods:blast-radius"
# 畫面類 mod，多一支共用配色檔（每支內容相同，深色 Mocha／淺色 Latte）
MODS_WITH_THEME="turn-cards status-bar diff-view code-frame reply-style"
# 會記帳給 am-report 的 mod，多一支共用記帳檔 hooks/stats.ts（每支內容相同）
MODS_WITH_STATS="am-report secret-guard blast-radius context-guard auto-check"
# 有自己設定（plugin.json 的 userConfig）的 mod，--config 會各給一區；值由 claude plugin configure 讀寫
MODS_WITH_OPTIONS="blast-radius secret-guard context-guard auto-check"
# am-report 的記帳資料與存過的報告，跟設定放在同一個資料夾；移除時會問要不要一起刪
REPORT_DATA_DIR="$CONFIG_DIR/data"
KEPT_REPORT_DATA=0  # 移除時選擇保留記帳資料：設定資料夾不整個刪掉
MARKET_NAME="agentmanners"
MARKET_DIR="$CONFIG_DIR/marketplace"

# 參數解析結果（之後的 Commit 會用到）
MODE="install"        # install | update | uninstall | doctor | config
UNINST_PARTIAL=0      # 1：--uninstall 只刪部分 Skill、mod（規則不動）
CANCEL_WHAT="安裝"     # 取消時訊息裡的動作名稱
DRY_RUN=0
ASSUME_YES=0
FORCE=0
OPT_TOOLS=""          # --tools=a,b
OPT_SKILLS=""         # --skills=a,b
OPT_MODS=""           # --mods=a,b
OPT_RULES=""          # --rules=full|core
OPT_RULE_ADDONS=""    # --rule-addons=a,b|none
OPT_RULE_ADDONS_SET=0 # 1：有給 --rule-addons（none 代表全部不加）
INTERACTIVE=0

# 全域規則選項（預設值等於舊版行為）
RULE_SCOPE="full"     # 規則範圍：full | core（拿掉 Scope、Locate）
# 可選規則：rules/addons/<名稱>.en.md，預設都不加；選了就插在全域規則的 {{RULE_ADDONS}} 那一行
ALL_RULE_ADDONS="ui-render"
RULE_ADDONS=""        # 選了的可選規則，以空白分隔

# 選單結果：以空白分隔
DETECTED_TOOLS=""
SELECTED_TOOLS=""
SELECTED_SKILLS=""    # 含必裝的 init-project、diff-review、handoff
SELECTED_MODS=""      # 選用 mod（只在選了 Claude Code 時才會有）
LOG_MOD_FAILED=""     # 這次安裝或移除失敗的 mod
LOG_MOD_GONE=""       # 更新時發現已被手動移除、因此從紀錄拿掉的 mod
NEW_ITEMS=""          # 更新時：這個版本新增、還沒安裝的選用項目（skill:名稱 或 mod:名稱）

# 階段 1 暫存區（trap 於結束時清除）
TMP_DIR=""
RENDER_DIR=""
SRC_DIR=""            # 來源檔所在：下載解到 $TMP_DIR/src，本機模式就是 WORKFLOW_LOCAL_DIR

# --update：manifest 記錄的舊版號
OLD_VERSION=""

# ---------------------------------------------------------------------------
# 訊息
# ---------------------------------------------------------------------------

# 顏色碼：setup_colors 只在該輸出是終端機、沒設 NO_COLOR、TERM 不是 dumb 時填入，否則維持空字串。
# C_* 給 stdout，E_* 給 stderr（兩者可能一個導向檔案、一個仍是終端機）
C_RESET=""
C_BOLD=""
C_DIM=""
C_RED=""
C_GREEN=""
C_YELLOW=""
C_CYAN=""
E_RESET=""
E_RED=""
E_YELLOW=""

color_ok() {
  [ -t "$1" ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]
}

setup_colors() {
  local esc
  esc=$(printf '\033')
  if color_ok 1; then
    C_RESET="$esc[0m"
    C_BOLD="$esc[1m"
    C_DIM="$esc[2m"
    C_RED="$esc[31m"
    C_GREEN="$esc[32m"
    C_YELLOW="$esc[33m"
    C_CYAN="$esc[36m"
  fi
  if color_ok 2; then
    E_RESET="$esc[0m"
    E_RED="$esc[31m"
    E_YELLOW="$esc[33m"
  fi
}

# 上一行 info 是否為空行；gap／step 用來避免連續兩行空行
LAST_BLANK=1

info() {
  printf '%s\n' "$*"
  if [ -z "$*" ]; then LAST_BLANK=1; else LAST_BLANK=0; fi
}

# 補一行空行（上一行已是空行就不補）
gap() {
  [ "$LAST_BLANK" = 1 ] || info ""
}

warn() { printf '%s⚠️  %s%s\n' "$E_YELLOW" "$*" "$E_RESET" >&2; }

# err <訊息>：印出錯誤但不結束（die 與多行錯誤訊息共用）
err() { printf '%s❌ %s%s\n' "$E_RED" "$*" "$E_RESET" >&2; }

die() {
  err "$*"
  exit 1
}

banner() {
  info "${C_BOLD}${C_CYAN}╭─ AgentManners ${VERSION} ─╮${C_RESET}"
  info "${C_DIM}  低 Token 全端 AI 工作流${C_RESET}"
}

# step <目前> <總數> <標題>
step() {
  gap
  info "${C_BOLD}${C_CYAN}[$1/$2]${C_RESET} ${C_BOLD}$3${C_RESET}"
}

# ok <訊息>：步驟內的成功訊息
ok() { info "  ${C_GREEN}✔${C_RESET} $*"; }

# 把 $HOME 開頭的路徑顯示成 ~
pretty_path() {
  pretty_path_var "$1"
  printf '%s' "$PRETTY"
}

# pretty_path_var <路徑>：結果放在 PRETTY（不用 $(…)，省一個子程序）
pretty_path_var() {
  PRETTY=$1
  case "$PRETTY" in
    "$HOME") PRETTY="~" ;;
    "$HOME"/*) PRETTY="~${PRETTY#"$HOME"}" ;;
  esac
}

# dir_of <路徑>：上層資料夾放在 DIR_OF，結果同 dirname，但不開子程序（安裝時要呼叫上百次）
dir_of() {
  local p=$1
  while [ "$p" != / ] && [ "${p%/}" != "$p" ]; do p=${p%/}; done
  case "$p" in
    */*)
      p=${p%/*}
      while [ -n "$p" ] && [ "${p%/}" != "$p" ]; do p=${p%/}; done
      DIR_OF=${p:-/}
      ;;
    *) DIR_OF=. ;;
  esac
}

usage() {
  cat <<EOF
AgentManners 安裝程式 $VERSION

用法：
  bash setup.sh [選項]
  curl -fsSL https://raw.githubusercontent.com/bryan9411/agentmanners/main/setup.sh | bash -s -- [選項]

常用：
  --update          沿用上次的選擇，更新到這個版本
  --config          設定選單：規則範圍、可選規則、mod 配色、通知門檻、報告保留天數、各 mod 的細項、啟用或停用 mod
  --doctor          健康檢查：規則、Skills、mod 是否正常（只讀）
  --uninstall       移除：選單選「全部移除」或「只刪部分 Skill、mod」（全域規則不動）。
                    加 --skills、--mods 就只刪指定項目，例如 --uninstall --mods=turn-notify；
                    非互動又沒指定時全部移除
  -h, --help        顯示這份說明

進階：
  --dry-run         只列出將執行的動作，不寫入任何檔案
  --yes             不跳選單，全部取預設值（非互動模式）
  --force           沒偵測到任何 AI 工具時仍繼續安裝
  --tools=a,b       指定工具：claude、antigravity、codex
  --skills=a,b      指定選用 Skills：clarify、feature、quick-fix、idea、mvp-spec、commit、learn
  --mods=a,b        指定選用 mod（只支援 Claude Code）：turn-cards、status-bar、diff-view、code-frame、reply-style、turn-notify、secret-guard、blast-radius、context-guard、auto-check、edge-guard、am-report、skill-args；
                    外部 mod（從 hamzafer/claude-code-mods 安裝）：md-preview、browser-lanes
  --rules=<範圍>     全域規則範圍：full（完整，預設）、core（不含「修改範圍」和「找程式碼」兩條）
                    --update 時加上這個參數可以改設定，不加就沿用上次的選擇
  --rule-addons=a,b 加入可選規則（預設不加）：ui-render（UI 程式碼的邏輯與畫面分開）；none 代表全部不加。
                    --update 時加上這個參數可以改設定，不加就沿用上次的選擇
  --ref=<tag|分支>   從指定的 tag 或分支下載（預設 ${VERSION}），例如測試用 --ref=main

範例：
  bash setup.sh --yes --tools=claude,codex --skills=quick-fix --mods=turn-cards
EOF
}

# ---------------------------------------------------------------------------
# 檔案系統共用函式：所有寫檔、建目錄、刪檔都必須經過這裡（供 --dry-run 攔截）
# ---------------------------------------------------------------------------

# log_group <標題>：檔案紀錄的分組標題（工具名稱等），之後的動作多縮排一層
LOG_INDENT="  "

log_group() {
  info "  ${C_BOLD}$1${C_RESET}"
  LOG_INDENT="    "
}

# log_action <標籤> <路徑> [附註]：標籤用 [新增] 等原始寫法，這裡換成符號與顏色
log_action() {
  local label=$1 target=$2 note=${3:-} color=""
  case "$label" in
    "[新增]") label="+ 新增" color=$C_GREEN ;;
    "[修改]") label="~ 修改" color=$C_YELLOW ;;
    "[刪除]") label="- 刪除" color=$C_RED ;;
    "[備份]") label="* 備份" color=$C_CYAN ;;
    "[搬移]") label="> 搬移" color=$C_CYAN ;;
    "[詢問]") label="? 詢問" color=$C_YELLOW ;;
    "[略過]") label="= 略過" color=$C_DIM ;;
    "[執行]") label="▶ 執行" color=$C_CYAN ;;
  esac
  [ -z "$note" ] || note="${C_DIM}${note}${C_RESET}"
  pretty_path_var "$target"
  info "${LOG_INDENT}${color}${label}${C_RESET} ${PRETTY}${note}"
}

# 拒絕對空路徑、根目錄、家目錄做破壞性操作
guard_path() {
  local p=$1
  case "$p" in
    "" | "/" | "$HOME" | "$HOME/") die "內部錯誤：拒絕操作危險路徑「${p}」，請回報此問題。" ;;
  esac
}

# 預演時記錄「假裝已建立」的路徑（一行一個），讓後續動作的標籤與正式執行一致。
# 因此 fs_* 不可放在管線（子 shell）裡呼叫，內容改用重新導向或 here-doc 餵入
DRY_PATHS=""

dry_record() {
  DRY_PATHS="$DRY_PATHS$1
"
}

# path_exists <路徑>：實際存在，或預演中已假裝建立（含它的上層目錄）
path_exists() {
  local p=$1
  if [ -e "$p" ] || [ -L "$p" ]; then
    return 0
  fi
  [ "$DRY_RUN" = 1 ] || return 1
  case "
$DRY_PATHS" in
    *"
$p
"* | *"
$p/"*) return 0 ;;
  esac
  return 1
}

fs_mkdir() {
  local dir=$1
  path_exists "$dir" && return 0
  if [ "$DRY_RUN" = 1 ]; then
    dry_record "$dir"
    return 0
  fi
  mkdir -p "$dir"
}

# fs_write <目的> [附註]：從 stdin 讀內容寫入檔案。
# 先寫同目錄暫存檔再 mv，避免寫到一半留下殘檔；目的是 symlink 時改為寫穿連結，不把連結換成一般檔
fs_write() {
  local dest=$1 note=${2:-} tmp
  guard_path "$dest"
  dir_of "$dest"
  fs_mkdir "$DIR_OF"
  if path_exists "$dest"; then
    log_action "[修改]" "$dest" "$note"
  else
    log_action "[新增]" "$dest" "$note"
  fi
  if [ "$DRY_RUN" = 1 ]; then
    # 照樣讀完 stdin，避免上游管線因讀取端提早結束收到 SIGPIPE
    cat >/dev/null
    dry_record "$dest"
    return 0
  fi
  tmp="$dest.tmp.$$"
  if ! cat >"$tmp"; then
    rm -f "$tmp"
    die "無法寫入 $(pretty_path "$dest")，請確認權限與磁碟空間後重試。"
  fi
  if [ -L "$dest" ]; then
    if ! cat "$tmp" >"$dest"; then
      rm -f "$tmp"
      die "無法寫入 $(pretty_path "$dest")，請確認權限與磁碟空間後重試。"
    fi
    rm -f "$tmp"
  else
    mv -f "$tmp" "$dest"
  fi
}

# fs_append <目的> <一行>：把一行追加到檔案尾端（manifest 逐筆紀錄用，不另外印動作）
fs_append() {
  local dest=$1
  guard_path "$dest"
  dir_of "$dest"
  fs_mkdir "$DIR_OF"
  [ "$DRY_RUN" = 1 ] && return 0
  printf '%s\n' "$2" >>"$dest" || die "無法寫入 $(pretty_path "$dest")，請確認權限與磁碟空間後重試。"
}

# fs_copy <來源> <目的> [標籤]：標籤預設依目的是否存在用 [新增]／[修改]，備份時傳 [備份]
fs_copy() {
  local src=$1 dest=$2 label=${3:-}
  guard_path "$dest"
  dir_of "$dest"
  fs_mkdir "$DIR_OF"
  if [ -z "$label" ]; then
    if path_exists "$dest"; then label="[修改]"; else label="[新增]"; fi
  fi
  log_action "$label" "$dest"
  if [ "$DRY_RUN" = 1 ]; then
    dry_record "$dest"
    return 0
  fi
  cp -R "$src" "$dest"
}

fs_move() {
  local src=$1 dest=$2
  guard_path "$src"
  guard_path "$dest"
  dir_of "$dest"
  fs_mkdir "$DIR_OF"
  log_action "[搬移]" "$(pretty_path "$src") → $(pretty_path "$dest")"
  if [ "$DRY_RUN" = 1 ]; then
    dry_record "$dest"
    return 0
  fi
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
  [ "$DRY_RUN" = 1 ] && return 0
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
  tool_skills_dir_var "$1"
  echo "$SKILLS_DIR"
}

# tool_skills_dir_var <工具>：結果放在 SKILLS_DIR（不用 $(…)，省一個子程序）
tool_skills_dir_var() {
  case "$1" in
    claude) SKILLS_DIR="$HOME/.claude/skills" ;;
    antigravity) SKILLS_DIR="$HOME/.gemini/config/skills" ;;
    codex) SKILLS_DIR="$HOME/.agents/skills" ;;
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

# {{LOCAL_FILE}} 的值（相對於專案根目錄）
# Antigravity 會自動載入 .agents/rules/*.md，所以本機補充檔放那裡，不用靠全域規則提醒
tool_local_file() {
  case "$1" in
    claude) echo "CLAUDE.local.md" ;;
    antigravity) echo ".agents/rules/local.md" ;;
    codex) echo "AGENTS.local.md" ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# {{LOCAL_RULE_LINE}} 的值；claude、antigravity 原生載入本機補充檔，回傳空字串代表整行刪除
tool_local_rule_line() {
  case "$1" in
    claude | antigravity) echo "" ;;
    codex)
      echo "- Read $(tool_local_file "$1") at repo root (if exists) at session start; re-read before planning or verifying if its contents are no longer in context."
      ;;
    *) die "內部錯誤：未知的工具代號「$1」。" ;;
  esac
}

# tool_has_rules <工具>：有沒有自己的補充規則 rules/<工具>.en.md
tool_has_rules() {
  case " $TOOLS_WITH_RULES " in *" $1 "*) return 0 ;; esac
  return 1
}

# 選用 Skill 的一句話說明（選單用）
skill_desc() {
  case "$1" in
    clarify) echo "把模糊需求用選單問清楚、改寫成好的指令後執行" ;;
    feature) echo "做功能並證明能用：找影響範圍、列驗收條件、實際操作、逐條附證據" ;;
    quick-fix) echo "修 bug：先重現、找有證據的根因、查影響範圍、最小改動、再驗證" ;;
    idea) echo "討論點子、判斷可行性與台灣變現機率，產出給 /mvp-spec 的簡報" ;;
    mvp-spec) echo "新專案 MVP 藍圖、初始專案，可拆任務卡" ;;
    commit) echo "照固定格式寫具體的 commit 訊息並 commit，不加 AI 署名" ;;
    learn) echo "學任何主題：規劃課程並建立家教式學習環境，可升級舊資料夾" ;;
    *) echo "" ;;
  esac
}

# 選用 mod 的一句話說明（選單用）
mod_desc() {
  case "$1" in
    turn-cards) echo "問題卡片、每輪結尾分隔線、工具圓點" ;;
    status-bar) echo "彩色狀態列：模型、effort、git、ctx、5h／7d 用量、花費" ;;
    diff-view) echo "diff 與指令群組預設收合，點按鈕單獨展開" ;;
    code-frame) echo "回答裡的程式碼區塊加框，標出語言與行數" ;;
    reply-style) echo "回答的標題、清單、行內程式碼上色，注意／警告變成框" ;;
    turn-notify) echo "超過 60 秒的任務做完、有失敗、等你回答時發系統通知" ;;
    secret-guard) echo "機密檔、環境變數、金鑰要給 AI 看或送出去前先問你，其他輸出自動遮掉（桌面版也生效）" ;;
    blast-radius) echo "執行後救不回來的指令先問你，救得回來的不問（桌面版也生效）" ;;
    context-guard) echo "大檔不整份讀、長輸出只留重點，省 Token（桌面版也生效）" ;;
    auto-check) echo "改完程式自動在背景排版、跑 lint 和測試，修不掉才叫 AI，省 Token（桌面版也生效）" ;;
    edge-guard) echo "第一次改前端或後端程式時，提醒 AI 檢查邊界情況：查無資料、重複送出、做到一半失敗等（桌面版也生效）" ;;
    am-report) echo "/am-report 報表：Token、花費、有沒有跑檢查、守門 mod 擋了什麼" ;;
    skill-args) echo "打完 /handoff、/stage、/am-report 加空格，列出子指令給你選" ;;
    md-preview) echo "[外部] 旁邊面板預覽 AI 改的 Markdown，前後對照（/md）" ;;
    browser-lanes) echo "[外部] 管理 Playwright 瀏覽器，避免多個 agent 搶同一個" ;;
    *) echo "" ;;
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
  info "  偵測 AI 工具："
  for t in $ALL_TOOLS; do
    case " $DETECTED_TOOLS " in
      *" $t "*) info "    ${C_GREEN}✔${C_RESET} $(tool_label "$t")" ;;
      *) info "    ${C_DIM}○ $(tool_label "$t")（未安裝）${C_RESET}" ;;
    esac
  done
}

# ---------------------------------------------------------------------------
# 工具與 Skills 選擇
# ---------------------------------------------------------------------------

# resolve_choices <輸入> <合法清單> <可用編號 0|1>
# 輸入以空白或逗號分隔；可用編號時 1、2、3… 對應合法清單的第 N 項。
# 結果放在 CHOICES（依合法清單順序、去重）；不合法的項目放在 INVALID_CHOICES。
resolve_choices() {
  local input=$1 allowed=$2 by_number=$3 tok item picked=" " i
  CHOICES=""
  INVALID_CHOICES=""
  set -f # 避免使用者輸入 * 之類的字被展開成檔名
  for tok in $(printf '%s' "$input" | tr ',' ' '); do
    item=""
    case " $allowed " in
      *" $tok "*) item=$tok ;;
    esac
    if [ -z "$item" ] && [ "$by_number" = 1 ]; then
      i=0
      for item in $allowed; do
        i=$((i + 1))
        [ "$tok" = "$i" ] && break
        item=""
      done
    fi
    if [ -n "$item" ]; then
      picked="$picked$item "
    else
      INVALID_CHOICES="${INVALID_CHOICES:+$INVALID_CHOICES }$tok"
    fi
  done
  set +f
  for item in $allowed; do
    case "$picked" in
      *" $item "*) CHOICES="${CHOICES:+$CHOICES }$item" ;;
    esac
  done
}

is_detected() {
  case " $DETECTED_TOOLS " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

cancel_install() {
  info "已取消${CANCEL_WHAT}，沒有寫入任何檔案。"
  exit 0
}

# ---------------------------------------------------------------------------
# 核取方塊選單：↑↓ 移動、空白鍵勾選、Enter 確認、q／Esc 取消
# bash 3.2 只用 read -rsn1 與 ANSI 游標控制；TERM 為 dumb 時退回輸入編號
# ---------------------------------------------------------------------------

MENU_LABELS=()
MENU_STATE=()
MENU_PICKED=""        # 勾選的編號（1 起算，空白分隔）
MENU_ALL=0            # 1：選單最上面多一列「全選」
MENU_STTY=""

can_draw_menu() {
  case "${TERM:-dumb}" in
    dumb) return 1 ;;
  esac
  return 0
}

# 恢復游標與終端機設定；結束選單、取消或 Ctrl-C 時都要呼叫
menu_restore() {
  printf '\033[?25h\033[?7h' >/dev/tty # 顯示游標、恢復自動換行
  [ -z "$MENU_STTY" ] || stty "$MENU_STTY" </dev/tty 2>/dev/null || true
  trap - INT TERM
}

# menu_cancel [結束碼]：q／Esc 為 0，Ctrl-C 為 130
menu_cancel() {
  menu_restore
  printf '\r\033[2K' >/dev/tty # 取消訊息蓋掉按鍵提示那一行
  [ "${1:-0}" != 0 ] || cancel_install
  info "已取消${CANCEL_WHAT}，沒有寫入任何檔案。"
  exit "$1"
}

# menu_all_on：是否每一項都勾了（「全選」那一列的勾選狀態）
menu_all_on() {
  local i=0 n=${#MENU_LABELS[@]}
  while [ "$i" -lt "$n" ]; do
    [ "${MENU_STATE[$i]}" = 1 ] || return 1
    i=$((i + 1))
  done
  return 0
}

# menu_toggle_all：全部勾了就全部取消，否則全部勾選
menu_toggle_all() {
  local i=0 n=${#MENU_LABELS[@]} v=1
  ! menu_all_on || v=0
  while [ "$i" -lt "$n" ]; do
    MENU_STATE[$i]=$v
    i=$((i + 1))
  done
}

# menu_row <游標> <勾選框> <文字>
menu_row() {
  local pointer="  " box="[ ]"
  [ "$1" != 1 ] || pointer="${C_CYAN}❯${C_RESET} "
  [ "$2" != 1 ] || box="${C_GREEN}[x]${C_RESET}"
  printf '\r\033[2K  %s%s %s\n' "$pointer" "$box" "$3" >/dev/tty
}

# menu_draw <游標所在列，-1 表示不顯示> <狀態列文字>
# MENU_ALL=1 時第 0 列是「全選」，項目從第 1 列開始
menu_draw() {
  local cur=$1 msg=$2 n=${#MENU_LABELS[@]} i=0 on
  if [ "$MENU_ALL" = 1 ]; then
    on=0
    ! menu_all_on || on=1
    menu_row "$([ "$cur" = 0 ] && echo 1 || echo 0)" "$on" "${C_BOLD}全選${C_RESET}"
  fi
  while [ "$i" -lt "$n" ]; do
    menu_row "$([ "$((i + MENU_ALL))" = "$cur" ] && echo 1 || echo 0)" "${MENU_STATE[$i]}" "${MENU_LABELS[$i]}"
    i=$((i + 1))
  done
  printf '\r\033[2K%s' "$msg" >/dev/tty
}

# checkbox_menu [沒勾任何項目時的提示]：給了提示就表示至少要勾一項。
# 選項與預設勾選放在 MENU_LABELS、MENU_STATE，結果放在 MENU_PICKED。
# 呼叫前設 MENU_ALL=1 會在最上面多一列「全選」，也可以按 a 全選／全部取消；選單結束後自動恢復成 0
checkbox_menu() {
  local require_msg=${1:-} n=${#MENU_LABELS[@]} rows cur=0 key k2 k3 msg i
  local hint="${C_DIM}  ↑↓ 移動　空白鍵 勾選　Enter 確認　q 取消${C_RESET}"
  [ "$MENU_ALL" = 1 ] || MENU_ALL=0
  [ "$MENU_ALL" = 0 ] || hint="${C_DIM}  ↑↓ 移動　空白鍵 勾選　a 全選　Enter 確認　q 取消${C_RESET}"
  rows=$((n + MENU_ALL))
  MENU_STTY=$(stty -g </dev/tty 2>/dev/null || true)
  trap 'menu_cancel 130' INT TERM
  # 隱藏游標並關閉自動換行：超出終端機寬度的列會被截斷而不是折成兩行，
  # 否則重畫時往上移的列數（每項一列）會算錯，殘留重複的列
  printf '\033[?25l\033[?7l' >/dev/tty
  msg=$hint
  menu_draw "$cur" "$msg"
  while :; do
    key=""
    IFS= read -rsn1 key </dev/tty || key=q # 讀不到輸入就當作取消
    msg=$hint
    case "$key" in
      $'\033')
        # 方向鍵是 ESC [ A／ESC [ B；單按 Esc 時 1 秒內沒有後續字元就取消
        k2=""
        IFS= read -rsn1 -t 1 k2 </dev/tty || k2=""
        case "$k2" in
          "[" | O)
            k3=""
            IFS= read -rsn1 -t 1 k3 </dev/tty || k3=""
            case "$k3" in
              A) cur=$(((cur + rows - 1) % rows)) ;;
              B) cur=$(((cur + 1) % rows)) ;;
            esac
            ;;
          *) menu_cancel 0 ;;
        esac
        ;;
      k | K) cur=$(((cur + rows - 1) % rows)) ;;
      j | J) cur=$(((cur + 1) % rows)) ;;
      [1-9])
        # 數字對應項目編號（不含「全選」那一列）
        if [ "$key" -le "$n" ]; then
          i=$((key - 1))
          cur=$((i + MENU_ALL))
          MENU_STATE[$i]=$((1 - MENU_STATE[$i]))
        fi
        ;;
      a | A) [ "$MENU_ALL" = 0 ] || menu_toggle_all ;;
      " ")
        if [ "$MENU_ALL" = 1 ] && [ "$cur" = 0 ]; then
          menu_toggle_all
        else
          i=$((cur - MENU_ALL))
          MENU_STATE[$i]=$((1 - MENU_STATE[$i]))
        fi
        ;;
      q | Q) menu_cancel 0 ;;
      "")
        MENU_PICKED=""
        i=0
        while [ "$i" -lt "$n" ]; do
          [ "${MENU_STATE[$i]}" != 1 ] || MENU_PICKED="${MENU_PICKED:+$MENU_PICKED }$((i + 1))"
          i=$((i + 1))
        done
        if [ -n "$MENU_PICKED" ] || [ -z "$require_msg" ]; then
          printf '\r\033[%dA' "$rows" >/dev/tty
          menu_draw -1 ""
          menu_restore
          MENU_ALL=0
          return 0
        fi
        msg="${C_YELLOW}  ⚠️  $require_msg${C_RESET}"
        ;;
    esac
    printf '\r\033[%dA' "$rows" >/dev/tty
    menu_draw "$cur" "$msg"
  done
}

tool_menu() {
  local t i=0
  can_draw_menu || {
    tool_menu_text
    return 0
  }
  info "  要安裝到哪些 AI 工具？"
  MENU_LABELS=()
  MENU_STATE=()
  for t in $ALL_TOOLS; do
    if is_detected "$t"; then
      MENU_LABELS[$i]="$(printf '%-12s' "$(tool_label "$t")") ${C_GREEN}✔ 已偵測到${C_RESET}"
      MENU_STATE[$i]=1
    else
      MENU_LABELS[$i]="$(printf '%-12s' "$(tool_label "$t")") ${C_DIM}○ 未安裝${C_RESET}"
      MENU_STATE[$i]=0
    fi
    i=$((i + 1))
  done
  checkbox_menu "至少要勾選一個工具"
  resolve_choices "$MENU_PICKED" "$ALL_TOOLS" 1
  SELECTED_TOOLS=$CHOICES
  info ""
}

# 退回用：輸入編號
tool_menu_text() {
  local t i=0 reply
  info "  要安裝到哪些 AI 工具？"
  for t in $ALL_TOOLS; do
    i=$((i + 1))
    if is_detected "$t"; then
      info "  [$i] $(tool_label "$t")  ${C_GREEN}✔ 已偵測到${C_RESET}"
    else
      info "  [$i] $(tool_label "$t")  ${C_DIM}○ 未安裝${C_RESET}"
    fi
  done
  while :; do
    reply=$(ask "輸入編號（可多選，以空白或逗號分隔），直接按 Enter 安裝所有已偵測到的，q 取消：" "")
    case "$reply" in
      q | Q) cancel_install ;;
      "")
        if [ -n "$DETECTED_TOOLS" ]; then
          SELECTED_TOOLS=$DETECTED_TOOLS
          info ""
          return 0
        fi
        warn "沒有偵測到任何工具，請輸入要安裝的編號。"
        continue
        ;;
    esac
    resolve_choices "$reply" "$ALL_TOOLS" 1
    if [ -n "$INVALID_CHOICES" ] || [ -z "$CHOICES" ]; then
      warn "看不懂「${reply}」，請輸入 1 到 3 的編號，例如：1 3"
      continue
    fi
    SELECTED_TOOLS=$CHOICES
    info ""
    return 0
  done
}

select_tools() {
  local t
  if [ -z "$DETECTED_TOOLS" ] && [ "$FORCE" != 1 ]; then
    err "沒有偵測到 Claude Code、Antigravity 或 Codex，已中止安裝。"
    printf '   %s\n' "請先安裝至少一個工具並開啟過一次；若要先預裝，請加上 --force（可搭配 --tools=claude,codex 指定）。" >&2
    exit 1
  fi

  if [ -n "$OPT_TOOLS" ]; then
    resolve_choices "$OPT_TOOLS" "$ALL_TOOLS" 0
    [ -z "$INVALID_CHOICES" ] || die "--tools 有不認得的工具：${INVALID_CHOICES}。可用的有：claude、antigravity、codex。"
    [ -n "$CHOICES" ] || die "--tools 沒有指定任何工具。可用的有：claude、antigravity、codex。"
    SELECTED_TOOLS=$CHOICES
  elif [ "$INTERACTIVE" = 1 ]; then
    tool_menu
  else
    [ -n "$DETECTED_TOOLS" ] || die "沒有偵測到任何工具，非互動模式請用 --tools=claude,antigravity,codex 指定要安裝的工具。"
    SELECTED_TOOLS=$DETECTED_TOOLS
  fi

  for t in $SELECTED_TOOLS; do
    is_detected "$t" || warn "沒有偵測到 $(tool_label "$t")，仍會照指定安裝。"
  done
}

skills_menu() {
  local s i=0
  can_draw_menu || {
    skills_menu_text
    return 0
  }
  gap
  info "  必裝 Skills 會自動安裝：/init-project、/diff-review、/handoff"
  info "  選用 Skills（不需要就直接按 Enter 跳過）："
  MENU_LABELS=()
  MENU_STATE=()
  for s in $OPTIONAL_SKILLS; do
    MENU_LABELS[$i]="$(printf '%-12s' "/$s") ${C_DIM}$(skill_desc "$s")${C_RESET}"
    MENU_STATE[$i]=0
    i=$((i + 1))
  done
  MENU_ALL=1
  checkbox_menu
  resolve_choices "$MENU_PICKED" "$OPTIONAL_SKILLS" 1
  info ""
}

# 退回用：輸入編號
skills_menu_text() {
  local s i=0 reply
  gap
  info "  必裝 Skills 會自動安裝：/init-project、/diff-review、/handoff"
  info "  選用 Skills："
  for s in $OPTIONAL_SKILLS; do
    i=$((i + 1))
    info "  [$i] /$s  $(skill_desc "$s")"
  done
  while :; do
    reply=$(ask "輸入編號（可多選，以空白或逗號分隔），a 全選，直接按 Enter 全部跳過，q 取消：" "")
    case "$reply" in
      q | Q) cancel_install ;;
      a | A | all | ALL)
        CHOICES=$OPTIONAL_SKILLS
        info ""
        return 0
        ;;
      "")
        CHOICES=""
        info ""
        return 0
        ;;
    esac
    resolve_choices "$reply" "$OPTIONAL_SKILLS" 1
    if [ -n "$INVALID_CHOICES" ] || [ -z "$CHOICES" ]; then
      warn "看不懂「${reply}」，請輸入 1 到 $i 的編號，例如：1 2"
      continue
    fi
    info ""
    return 0
  done
}

select_skills() {
  local all="$REQUIRED_SKILLS $OPTIONAL_SKILLS"
  if [ -n "$OPT_SKILLS" ]; then
    resolve_choices "$OPT_SKILLS" "$all" 0
    [ -z "$INVALID_CHOICES" ] || die "--skills 有不認得的 Skill：${INVALID_CHOICES}。可用的有：clarify、feature、quick-fix、idea、mvp-spec、commit、learn。"
  elif [ "$INTERACTIVE" = 1 ]; then
    skills_menu
  else
    CHOICES=""
  fi
  # 必裝兩個一定在前面，再依固定順序接上選用的
  resolve_choices "$REQUIRED_SKILLS $CHOICES" "$all" 0
  SELECTED_SKILLS=$CHOICES
}

has_claude_tool() {
  case " $SELECTED_TOOLS " in
    *" claude "*) return 0 ;;
  esac
  return 1
}

mods_menu() {
  local m i=0
  can_draw_menu || {
    mods_menu_text
    return 0
  }
  gap
  info "  選用 mod（只支援 Claude Code；畫面類只改終端機，標「桌面版也生效」的會改變行為；不需要就直接按 Enter 跳過）："
  MENU_LABELS=()
  MENU_STATE=()
  for m in $ALL_MODS; do
    MENU_LABELS[$i]="$(printf '%-16s' "$m") ${C_DIM}$(mod_desc "$m")${C_RESET}"
    MENU_STATE[$i]=0
    i=$((i + 1))
  done
  MENU_ALL=1
  checkbox_menu
  resolve_choices "$MENU_PICKED" "$ALL_MODS" 1
  info ""
}

# 退回用：輸入編號
mods_menu_text() {
  local m i=0 reply
  gap
  info "  選用 mod（只支援 Claude Code；畫面類只改終端機，標「桌面版也生效」的會改變行為）："
  for m in $ALL_MODS; do
    i=$((i + 1))
    info "  [$i] $m  $(mod_desc "$m")"
  done
  while :; do
    reply=$(ask "輸入編號（可多選，以空白或逗號分隔），a 全選，直接按 Enter 全部跳過，q 取消：" "")
    case "$reply" in
      q | Q) cancel_install ;;
      a | A | all | ALL)
        CHOICES=$ALL_MODS
        info ""
        return 0
        ;;
      "")
        CHOICES=""
        info ""
        return 0
        ;;
    esac
    resolve_choices "$reply" "$ALL_MODS" 1
    if [ -n "$INVALID_CHOICES" ] || [ -z "$CHOICES" ]; then
      warn "看不懂「${reply}」，請輸入 1 到 $i 的編號，例如：1 2"
      continue
    fi
    info ""
    return 0
  done
}

# mod 只支援 Claude Code，而且要用 claude 指令安裝；沒選 Claude Code 或沒有 claude 指令就不提供
select_mods() {
  SELECTED_MODS=""
  if ! has_claude_tool; then
    [ -z "$OPT_MODS" ] || die "--mods 只支援 Claude Code，請在 --tools 加上 claude。"
    return 0
  fi
  if ! has_cmd claude; then
    [ -z "$OPT_MODS" ] || die "找不到 claude 指令，無法安裝 mod。請先安裝 Claude Code 的指令列工具，或拿掉 --mods。"
    [ "$INTERACTIVE" != 1 ] || info "  ${C_DIM}找不到 claude 指令，略過選用 mod。${C_RESET}"
    return 0
  fi
  if [ -n "$OPT_MODS" ]; then
    resolve_choices "$(rename_mods "$OPT_MODS")" "$ALL_MODS" 0
    [ -z "$INVALID_CHOICES" ] || die "--mods 有不認得的 mod：${INVALID_CHOICES}。可用的有：$(printf '%s' "$ALL_MODS" | sed 's/ /、/g')。"
  elif [ "$INTERACTIVE" = 1 ]; then
    mods_menu
  else
    CHOICES=""
  fi
  SELECTED_MODS=$CHOICES
}

# 全域規則選項：參數 > 互動選擇 > 上次的安裝紀錄 > 預設值
resolve_rule_options() {
  local v
  if [ -f "$MANIFEST_FILE" ]; then
    v=$(manifest_field rules)
    case "$v" in full | core) RULE_SCOPE=$v ;; esac
    resolve_choices "$(manifest_field rule_addons)" "$ALL_RULE_ADDONS" 0
    RULE_ADDONS=$CHOICES
  fi
  [ -z "$OPT_RULES" ] || RULE_SCOPE=$OPT_RULES
  if [ "$OPT_RULE_ADDONS_SET" = 1 ]; then
    resolve_choices "$OPT_RULE_ADDONS" "$ALL_RULE_ADDONS" 0
    RULE_ADDONS=$CHOICES
  fi
}

# rule_addon_label <名稱>：可選規則在選單和摘要上的名稱
rule_addon_label() {
  case "$1" in
    ui-render) echo "UI 邏輯與畫面分開" ;;
    *) echo "$1" ;;
  esac
}

# rule_addons_text：摘要用的可選規則清單，沒選就印「無」
rule_addons_text() {
  local a out=""
  for a in $RULE_ADDONS; do out="${out:+${out}、}$(rule_addon_label "$a")"; done
  printf '%s' "${out:-無}"
}

# radio_draw <游標所在的選項列，-1 表示不顯示> <狀態列文字>
# 分組單選選單：RADIO_TITLES 是各組標題，RADIO_HINTS 是標題後的灰字說明（可省略），
# MENU_LABELS／RADIO_GROUP／MENU_STATE 是每個選項的文字、所屬組別、是否選中
radio_draw() {
  local cur=$1 msg=$2 n=${#MENU_LABELS[@]} i=0 g=-1 pointer mark
  while [ "$i" -lt "$n" ]; do
    if [ "${RADIO_GROUP[$i]}" != "$g" ]; then
      g=${RADIO_GROUP[$i]}
      printf '\r\033[2K  %s\n' "$(radio_title "$g")" >/dev/tty
    fi
    pointer="  "
    [ "$i" != "$cur" ] || pointer="${C_CYAN}❯${C_RESET} "
    mark="( )"
    [ "${MENU_STATE[$i]}" != 1 ] || mark="${C_GREEN}(●)${C_RESET}"
    printf '\r\033[2K    %s%s %s\n' "$pointer" "$mark" "${MENU_LABELS[$i]}" >/dev/tty
    i=$((i + 1))
  done
  printf '\r\033[2K%s' "$msg" >/dev/tty
}

# radio_title <組別>：組標題，有 RADIO_HINTS 就接灰字說明
radio_title() {
  local hint=""
  [ "${#RADIO_HINTS[@]}" -le "$1" ] || hint=${RADIO_HINTS[$1]}
  printf '%s' "${C_BOLD}${RADIO_TITLES[$1]}${C_RESET}${hint:+  ${C_DIM}${hint}${C_RESET}}"
}

# radio_menu：↑↓ 移動，空白鍵選這一項（同組其他項取消），Enter 確認全部；結果留在 MENU_STATE
radio_menu() {
  local n=${#MENU_LABELS[@]} rows cur=0 key k2 k3 i
  local hint="${C_DIM}  ↑↓ 移動　空白鍵 選擇　Enter 確認　q 取消${C_RESET}"
  rows=$((n + ${#RADIO_TITLES[@]}))
  MENU_STTY=$(stty -g </dev/tty 2>/dev/null || true)
  trap 'menu_cancel 130' INT TERM
  printf '\033[?25l\033[?7l' >/dev/tty
  radio_draw "$cur" "$hint"
  while :; do
    key=""
    IFS= read -rsn1 key </dev/tty || key=q
    case "$key" in
      $'\033')
        k2=""
        IFS= read -rsn1 -t 1 k2 </dev/tty || k2=""
        case "$k2" in
          "[" | O)
            k3=""
            IFS= read -rsn1 -t 1 k3 </dev/tty || k3=""
            case "$k3" in
              A) cur=$(((cur + n - 1) % n)) ;;
              B) cur=$(((cur + 1) % n)) ;;
            esac
            ;;
          *) menu_cancel 0 ;;
        esac
        ;;
      k | K) cur=$(((cur + n - 1) % n)) ;;
      j | J) cur=$(((cur + 1) % n)) ;;
      " ")
        i=0
        while [ "$i" -lt "$n" ]; do
          [ "${RADIO_GROUP[$i]}" != "${RADIO_GROUP[$cur]}" ] || MENU_STATE[$i]=0
          i=$((i + 1))
        done
        MENU_STATE[$cur]=1
        ;;
      q | Q) menu_cancel 0 ;;
      "")
        printf '\r\033[%dA' "$rows" >/dev/tty
        radio_draw -1 ""
        menu_restore
        return 0
        ;;
    esac
    printf '\r\033[%dA' "$rows" >/dev/tty
    radio_draw "$cur" "$hint"
  done
}

# radio_add <組別> <值> <文字> <目前的值>：加一個選項，值等於目前的值就預先選好
radio_add() {
  local i=${#MENU_LABELS[@]}
  RADIO_GROUP[$i]=$1
  RADIO_VALUES[$i]=$2
  MENU_LABELS[$i]=$3
  MENU_STATE[$i]=0
  [ "$2" != "$4" ] || MENU_STATE[$i]=1
}

# radio_value <組別>：這一組選中的值
radio_value() {
  local i=0 n=${#MENU_LABELS[@]}
  while [ "$i" -lt "$n" ]; do
    if [ "${RADIO_GROUP[$i]}" = "$1" ] && [ "${MENU_STATE[$i]}" = 1 ]; then
      printf '%s' "${RADIO_VALUES[$i]}"
      return 0
    fi
    i=$((i + 1))
  done
}

# 規則範圍兩個選項的說明，安裝、--config 和文字模式共用；選單一項只有一行，太長會被終端機切掉
RULE_HINT_FULL="核心規則＋修改範圍、找程式碼兩條"
RULE_HINT_CORE="只有核心規則"

# rule_scope_details：選單上方的說明，列出核心規則和「完整」多的兩條（內容對應 global-rules.en.md，改規則時一起改）
rule_scope_details() {
  info "    ${C_BOLD}核心規則${C_RESET}（兩種都有）"
  info "      先問再做  ${C_DIM}改資料庫結構、加套件、刪改既有 API、動到權限或金流，先等你同意${C_RESET}"
  info "      寫程式    ${C_DIM}先找現有元件重用；驗證輸入、檢查權限，不為了能跑就關掉資安防護${C_RESET}"
  info "      註解      ${C_DIM}只在接手的人可能看不懂的地方寫，一看就懂的不寫${C_RESET}"
  info "      空行      ${C_DIM}同種類的語句放一起，不同種類之間空一行；專案排版設定優先${C_RESET}"
  info "      修 bug    ${C_DIM}追到根源再改，不改測試來過關；同一個錯修 2 次沒好就停下來問${C_RESET}"
  info "      驗證      ${C_DIM}lint、typecheck、相關測試都通過才算完成；查證過才寫，不憑記憶${C_RESET}"
  info "      回報      ${C_DIM}用簡短繁體中文，列出改了哪些檔、跑了哪些檢查和結果${C_RESET}"
  info "      機密      ${C_DIM}不讀、不印出 .env、金鑰檔和環境變數${C_RESET}"
  info "      省 token  ${C_DIM}合併讀檔和檢查，適時提醒你開新對話${C_RESET}"
  info ""
  info "    ${C_BOLD}「完整」再多兩條${C_RESET}"
  info "      修改範圍  ${C_DIM}只改任務需要的地方，不順手重構。只改前端就能完成的任務，${C_RESET}"
  info "                ${C_DIM}不會順手動後端、資料庫；有需要時照樣會改${C_RESET}"
  info "      找程式碼  ${C_DIM}已知檔名、函式名或錯誤訊息：直接搜尋，只讀相關段落${C_RESET}"
  info "                ${C_DIM}不知道在哪、要查呼叫關係或改動影響：有 CodeGraph 索引就先用它查${C_RESET}"
  info ""
  info "    ${C_BOLD}可選規則${C_RESET}（預設不加，和規則範圍無關）"
  info "      UI 邏輯與畫面分開  ${C_DIM}return／template 只描述畫面，簡單運算可以留著；${C_RESET}"
  info "                         ${C_DIM}條件分支（含 &&）達 3 行以上或三元巢狀就抽出去，命名 maybeRenderX／renderX 或拆子元件；${C_RESET}"
  info "                         ${C_DIM}變數也不寫巢狀三元，改成小函式提早返回或物件對照表；${C_RESET}"
  info "                         ${C_DIM}優先於專案既有習慣，專案規則或 lint 明確要求才照專案${C_RESET}"
  info ""
}

# radio_add_rule_scope：規則範圍這一組（組別 0），每個可選規則各一組開關（組別 1 起）
radio_add_rule_scope() {
  local a g=1 cur
  RADIO_TITLES=("規則範圍")
  RADIO_HINTS=("寫進全域規則檔，AI 在每個專案都會遵守")
  radio_add 0 full "完整 ${C_DIM}${RULE_HINT_FULL}${C_RESET}" "$RULE_SCOPE"
  radio_add 0 core "核心 ${C_DIM}${RULE_HINT_CORE}${C_RESET}" "$RULE_SCOPE"
  for a in $ALL_RULE_ADDONS; do
    RADIO_TITLES+=("可選規則：$(rule_addon_label "$a")")
    RADIO_HINTS+=("")
    if has_word "$RULE_ADDONS" "$a"; then cur=true; else cur=false; fi
    radio_add_switch "$g" "$cur" false
    g=$((g + 1))
  done
}

# rule_options_from_menu：從選單結果讀回規則範圍和可選規則
rule_options_from_menu() {
  local a g=1
  RULE_SCOPE=$(radio_value 0)
  RULE_ADDONS=""
  for a in $ALL_RULE_ADDONS; do
    [ "$(radio_value "$g")" != true ] || RULE_ADDONS="${RULE_ADDONS:+$RULE_ADDONS }$a"
    g=$((g + 1))
  done
}

# 沒辦法畫選單時（TERM=dumb）：輸入編號，直接按 Enter 沿用括號裡的選擇
rule_options_text() {
  local a
  info "  規則設定（直接按 Enter 沿用括號裡的選擇）："
  rule_scope_details
  info "    完整：${RULE_HINT_FULL}"
  info "    核心：${RULE_HINT_CORE}"
  a=$(ask "    規則範圍 1) 完整 2) 核心（$([ "$RULE_SCOPE" = core ] && echo 核心 || echo 完整)）：" "")
  case "$a" in 1) RULE_SCOPE=full ;; 2) RULE_SCOPE=core ;; esac
  local x cur picked=""
  for x in $ALL_RULE_ADDONS; do
    if has_word "$RULE_ADDONS" "$x"; then cur=開; else cur=關; fi
    a=$(ask "    可選規則「$(rule_addon_label "$x")」1) 開 2) 關（${cur}）：" "")
    case "$a" in
      1) cur=開 ;;
      2) cur=關 ;;
    esac
    [ "$cur" != 開 ] || picked="${picked:+$picked }$x"
  done
  RULE_ADDONS=$picked
}

# 安裝時的規則設定：預先選好目前的值（第一次安裝就是預設值），直接按 Enter 就沿用
select_rule_options() {
  resolve_rule_options
  [ "$INTERACTIVE" = 1 ] || return 0
  [ -z "$OPT_RULES" ] && [ "$OPT_RULE_ADDONS_SET" = 0 ] || return 0
  gap
  if ! can_draw_menu; then
    rule_options_text
    return 0
  fi
  info "  規則設定（已選好預設值，不需要改就直接按 Enter）："
  MENU_LABELS=()
  MENU_STATE=()
  RADIO_GROUP=()
  RADIO_VALUES=()
  rule_scope_details
  radio_add_rule_scope
  radio_menu
  rule_options_from_menu
  info ""
}

print_selection() {
  local t s tools="" skills="" mods=""
  for t in $SELECTED_TOOLS; do tools="${tools:+${tools}、}$(tool_label "$t")"; done
  for s in $SELECTED_SKILLS; do skills="${skills:+${skills} }/$s"; done
  for s in $SELECTED_MODS; do mods="${mods:+${mods}、}$s"; done
  # 標題由 main 的 step 印出；欄名用固定寬度對齊（中文字佔 2 欄）
  if [ "$MODE" = update ]; then
    info "  ${C_DIM}版本${C_RESET}    $OLD_VERSION → $VERSION"
  fi
  info "  ${C_DIM}工具${C_RESET}    $tools"
  info "  ${C_DIM}Skills${C_RESET}  $skills"
  [ -z "$mods" ] || info "  ${C_DIM}mod${C_RESET}     $mods"
  info "  ${C_DIM}規則${C_RESET}    $([ "$RULE_SCOPE" = core ] && echo 核心規則 || echo 完整規則)，可選規則：$(rule_addons_text)"
}

# ---------------------------------------------------------------------------
# 階段 1：下載到暫存區並渲染模板（全部成功前不碰目標目錄）
# 暫存區不屬於安裝目標，直接用 mkdir/cp/rm，不經 fs_*（--dry-run 也要能下載與渲染）
# ---------------------------------------------------------------------------

cleanup_tmp() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}

make_tmp_dir() {
  TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t agentmanners) ||
    die "無法建立暫存資料夾，請確認 \$TMPDIR 可寫入後重試。"
  # 成功、失敗都會觸發 EXIT；Ctrl+C／終止時先轉成 exit，讓 EXIT 統一清理
  trap cleanup_tmp EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

# fetch_archive：一次下載整包 tarball 解到 $TMP_DIR/src（比逐檔 curl 快很多）。
# 失敗不中止：fetch_file 會對缺少的檔案退回逐檔下載
fetch_archive() {
  [ -z "${WORKFLOW_LOCAL_DIR:-}" ] || return 0
  has_cmd curl && has_cmd tar || return 0
  # 先完整下載再解開，避免下載中斷時留下半截檔案；解壓失敗就清掉重來（逐檔下載）
  curl -fsSL "$REPO_TARBALL_BASE/$VERSION" -o "$TMP_DIR/repo.tgz" 2>/dev/null || return 0
  mkdir -p "$TMP_DIR/src"
  tar -xzf "$TMP_DIR/repo.tgz" -C "$TMP_DIR/src" --strip-components=1 2>/dev/null ||
    { rm -rf "$TMP_DIR/src"; mkdir -p "$TMP_DIR/src"; }
}

# fetch_file <repo 內相對路徑>：確認 $SRC_DIR/<相對路徑> 可用。
# 下載時存到 $TMP_DIR/src（tarball 已有就直接用）；本機模式直接讀 WORKFLOW_LOCAL_DIR，不另外複製
fetch_file() {
  local rel=$1 dest="$SRC_DIR/$1" src http=""
  if [ -n "${WORKFLOW_LOCAL_DIR:-}" ]; then
    src=$dest
    [ -f "$dest" ] && [ -r "$dest" ] && [ -s "$dest" ] && return 0
    dest=""
  else
    [ ! -s "$dest" ] || return 0
    dir_of "$dest"
    mkdir -p "$DIR_OF"
    has_cmd curl || die "找不到 curl，請先安裝 curl 後重試。"
    src="$REPO_RAW_BASE/$VERSION/$rel"
    http=$(curl -fsSL -w '%{http_code}' "$src" -o "$dest" 2>/dev/null) || true
  fi
  if [ -z "$dest" ] || [ ! -s "$dest" ]; then
    err "下載失敗：$rel"
    printf '   來源：%s\n' "$src" >&2
    # 404 是連得到但這個版本沒有該檔案：多半是 CDN 給了發佈前的舊 setup.sh，清單和 VERSION 對不上
    [ "$http" != 404 ] ||
      die "尚未修改任何檔案。${VERSION} 裡沒有這個檔案，可能是拿到快取的舊版 setup.sh，請過 5 分鐘再重新執行；有用 --ref 的話，請確認版本正確。"
    die "尚未修改任何檔案。請確認網路連線（或 WORKFLOW_LOCAL_DIR 路徑）後重新執行。"
  fi
}

# stage_files 接好的可選規則檔（沒選就是空字串）
RULE_ADDONS_FILE=""

# render_template 依工具算好的值（快取）
RT_TOOL="" RT_RULE_NAME="" RT_SKILLS_DIR="" RT_LOCAL_FILE="" RT_LOCAL_LINE=""

# render_template <來源> <工具> <輸出>
# {{RULE_FILE}}、{{LOCAL_FILE}}、{{SKILLS_DIR}} 就地替換；
# <!-- SECTION:x --> 段落在 --rules=core 時拿掉；{{LOCAL_RULE_LINE}} 所在行整行換成規則行，值為空則刪除該行
# <!-- TOOL:a,b --> 到 <!-- /TOOL --> 的段落只留給列出的工具（整行標記，不可巢狀）
# {{TOOL_RULES}} 所在行整行換成 <補充規則檔>（已渲染好的檔案）的內容；沒給就刪除該行
# {{RULE_ADDONS}} 所在行整行換成 RULE_ADDONS_FILE（選了的可選規則）的內容；沒選就刪除該行
render_template() {
  local src=$1 tool=$2 out=$3 trules=${4:-} rule_name local_file local_line skills_dir
  # 同一個工具會連續渲染好幾份，工具相關的值只算一次
  if [ "$tool" != "$RT_TOOL" ]; then
    RT_RULE_NAME=$(tool_rule_name "$tool")
    RT_SKILLS_DIR=$(tool_skills_dir "$tool")
    RT_LOCAL_FILE=$(tool_local_file "$tool")
    RT_LOCAL_LINE=$(tool_local_rule_line "$tool")
    RT_TOOL=$tool
  fi
  rule_name=$RT_RULE_NAME skills_dir=$RT_SKILLS_DIR local_file=$RT_LOCAL_FILE local_line=$RT_LOCAL_LINE
  dir_of "$out"
  [ -d "$DIR_OF" ] || mkdir -p "$DIR_OF"
  # 用 index/substr 取代 gsub，避免替換值中的 & 或 \ 被當成特殊字元
  if ! awk -v rule="$rule_name" -v lfile="$local_file" -v lline="$local_line" -v sdir="$skills_dir" \
    -v scope="$RULE_SCOPE" -v tool="$tool" -v trules="$trules" -v addons="$RULE_ADDONS_FILE" '
    function repl(s, from, to,    i, res) {
      res = ""
      while ((i = index(s, from)) > 0) {
        res = res substr(s, 1, i - 1) to
        s = substr(s, i + length(from))
      }
      return res s
    }
    # 工具段落：不在清單內的工具整段拿掉；標記行本身一律不輸出
    /^<!-- TOOL:[a-z,]+ -->$/ {
      list = substr($0, 11, length($0) - 14)
      tskip = (index("," list ",", "," tool ",") == 0)
      next
    }
    /^<!-- \/TOOL -->$/ { tskip = 0; next }
    tskip { next }
    index($0, "{{LOCAL_RULE_LINE}}") > 0 {
      if (lline != "") print lline
      next
    }
    index($0, "{{TOOL_RULES}}") > 0 {
      if (trules != "") { while ((getline l < trules) > 0) print l; close(trules) }
      blank = 0
      next
    }
    index($0, "{{RULE_ADDONS}}") > 0 {
      if (addons != "") { while ((getline l < addons) > 0) print l; close(addons) }
      next
    }
    # 選用段落：<!-- SECTION:x --> 到 <!-- /SECTION:x -->，core 時整段拿掉；標記行本身一律不輸出
    /^<!-- SECTION:[a-z-]+ -->$/ { if (scope == "core") skip = 1; next }
    /^<!-- \/SECTION:[a-z-]+ -->$/ { skip = 0; next }
    skip { next }
    # core 拿掉段落後留下的連續空行只留一行
    scope == "core" && $0 == "" { if (blank) next; blank = 1; print; next }
    { blank = 0 }
    {
      line = repl($0, "{{RULE_FILE}}", rule)
      line = repl(line, "{{LOCAL_FILE}}", lfile)
      line = repl(line, "{{SKILLS_DIR}}", sdir)
      print line
    }
  ' "$src" >"$out"; then
    die "內部錯誤：無法渲染 ${src}（$(tool_label "$tool")），請回報此問題。"
  fi
  # 正常情況只跑一次 grep；有問題時再分辨是哪一種
  grep -q -e '{{' -e '<!-- /\{0,1\}TOOL' "$out" || return 0
  if grep -q '{{' "$out"; then
    die "內部錯誤：$(basename "$src") 渲染後仍有未替換的模板變數（$(tool_label "$tool")），請回報此問題。"
  fi
  if grep -q '<!-- /\{0,1\}TOOL' "$out"; then
    die "內部錯誤：$(basename "$src") 渲染後仍有工具段落標記（$(tool_label "$tool")），請回報此問題。"
  fi
}

# 渲染結果位置：$RENDER_DIR/<工具>/global-rules.md（已含補充規則 tool-rules.md）、$RENDER_DIR/<工具>/skills/<name>/SKILL.md

# 一個 mod 要裝的檔案
mod_files() {
  local files="$MOD_FILES"
  case " $MODS_WITH_THEME " in *" $1 "*) files="$files hooks/theme.ts" ;; esac
  case " $MODS_WITH_TYPES " in *" $1 "*) files="$files types/index.d.ts" ;; esac
  case " $MODS_WITH_STATS " in *" $1 "*) files="$files hooks/stats.ts" ;; esac
  case "$1" in
    secret-guard) files="$files hooks/env.ts hooks/shell.ts hooks/card.tsx hooks/secrets.ts hooks/rules.ts hooks/snippet.ts LICENSE" ;;
    blast-radius) files="$files hooks/shell.ts hooks/danger.ts hooks/loss.ts hooks/card.tsx hooks/snippet.ts hooks/supply.ts hooks/install.ts LICENSE" ;;
    context-guard) files="$files hooks/shell.ts hooks/read.ts hooks/trim.ts hooks/ai-runs.ts" ;;
    auto-check) files="$files hooks/plan.ts hooks/errors.ts hooks/commands.ts" ;;
    edge-guard) files="$files hooks/edges.ts" ;;
    am-report) files="$files hooks/checks.ts hooks/commands.ts hooks/report.ts hooks/transcripts.ts" ;;
    turn-notify) files="$files hooks/icons.ts" ;;
  esac
  echo "$files"
}

is_external_mod() {
  case " $EXTERNAL_MODS " in *" $1 "*) return 0 ;; esac
  return 1
}

# mod_id <名稱>：Claude Code 裡的 plugin id（名稱@marketplace）
mod_id() {
  if is_external_mod "$1"; then printf '%s@%s' "$1" "$EXT_MARKET_NAME"; else printf '%s@%s' "$1" "$MARKET_NAME"; fi
}

# rename_mods <清單>：把改名前的 mod 名稱換成新名稱（例如 env-guard → secret-guard）
rename_mods() {
  printf '%s' "$1" | tr ',' ' ' | sed -E 's/(^| )env-guard( |$)/\1secret-guard\2/g'
}

stage_files() {
  local s t f count=0
  make_tmp_dir
  RENDER_DIR="$TMP_DIR/rendered"
  SRC_DIR=${WORKFLOW_LOCAL_DIR:-$TMP_DIR/src}

  if [ -n "${WORKFLOW_LOCAL_DIR:-}" ]; then
    info "  ${C_DIM}從本機讀取檔案：$(pretty_path "$WORKFLOW_LOCAL_DIR")${C_RESET}"
  else
    info "  ${C_DIM}下載檔案（${VERSION}）…${C_RESET}"
  fi
  fetch_archive
  fetch_file "global-rules.en.md"
  for t in $SELECTED_TOOLS; do
    ! tool_has_rules "$t" || fetch_file "rules/$t.en.md"
  done
  # 可選規則先接成一個檔案，渲染全域規則時整段插進 {{RULE_ADDONS}}
  RULE_ADDONS_FILE=""
  if [ -n "$RULE_ADDONS" ]; then
    mkdir -p "$RENDER_DIR"
    RULE_ADDONS_FILE="$RENDER_DIR/rule-addons.md"
    : >"$RULE_ADDONS_FILE"
    for t in $RULE_ADDONS; do
      fetch_file "rules/addons/$t.en.md"
      cat "$SRC_DIR/rules/addons/$t.en.md" >>"$RULE_ADDONS_FILE"
    done
  fi
  for s in $SELECTED_SKILLS; do
    fetch_file "skills/$s/SKILL.md"
  done
  for s in $SELECTED_MODS; do
    ! is_external_mod "$s" || continue
    for f in $(mod_files "$s"); do
      fetch_file "mods/$s/$f"
      count=$((count + 1))
    done
  done

  # 渲染輸出的資料夾一次建好（render_template 看到已存在就不再呼叫 mkdir）
  local dirs=()
  for t in $SELECTED_TOOLS; do
    dirs+=("$RENDER_DIR/$t")
    for s in $SELECTED_SKILLS; do dirs+=("$RENDER_DIR/$t/skills/$s"); done
  done
  [ ${#dirs[@]} = 0 ] || mkdir -p "${dirs[@]}"

  for t in $SELECTED_TOOLS; do
    if tool_has_rules "$t"; then
      # 補充規則先渲染（替換 {{RULE_FILE}} 等），再插進全域規則
      render_template "$SRC_DIR/rules/$t.en.md" "$t" "$RENDER_DIR/$t/tool-rules.md"
      render_template "$SRC_DIR/global-rules.en.md" "$t" "$RENDER_DIR/$t/global-rules.md" "$RENDER_DIR/$t/tool-rules.md"
      count=$((count + 2))
    else
      render_template "$SRC_DIR/global-rules.en.md" "$t" "$RENDER_DIR/$t/global-rules.md"
      count=$((count + 1))
    fi
    for s in $SELECTED_SKILLS; do
      render_template "$SRC_DIR/skills/$s/SKILL.md" "$t" "$RENDER_DIR/$t/skills/$s/SKILL.md"
      count=$((count + 1))
    done
  done
  ok "已準備 $count 個檔案"
}

# ---------------------------------------------------------------------------
# 階段 2：全域規則 WORKFLOW 區塊與 manifest
# ---------------------------------------------------------------------------

# marker_state <規則檔>：印出 new（檔案不存在）、append（沒有標記）、replace（一組標記）、
# corrupt（其他狀況，含標記沒有獨佔一行）、unreadable（讀不到）
marker_state() {
  local file=$1
  if [ ! -e "$file" ]; then
    echo new
    return 0
  fi
  awk -v s="$MARK_START" -v e="$MARK_END" '
    function trim(x) { gsub(/^[ \t\r]+|[ \t\r]+$/, "", x); return x }
    index($0, s) > 0 { ns++; if (trim($0) != s) bad = 1; if (!sl) sl = NR }
    index($0, e) > 0 { ne++; if (trim($0) != e) bad = 1; if (!el) el = NR }
    END {
      if (bad) print "corrupt"
      else if (ns == 0 && ne == 0) print "append"
      else if (ns == 1 && ne == 1 && sl < el) print "replace"
      else print "corrupt"
    }
  ' "$file" 2>/dev/null || echo unreadable
}

# 寫入前先檢查所有選定工具的規則檔；任何一個有問題就在寫入任何東西之前中止
check_rule_files() {
  local t file state bad=0
  for t in $SELECTED_TOOLS; do
    file=$(tool_rule_file "$t")
    state=$(marker_state "$file")
    case "$state" in
      corrupt)
        err "WORKFLOW 標記損毀：$(pretty_path "$file")"
        bad=1
        ;;
      unreadable)
        err "無法讀取：$(pretty_path "$file")"
        bad=1
        ;;
    esac
  done
  if [ "$bad" = 1 ]; then
    printf '   %s\n' "請手動修復上面的檔案：$MARK_START 與 $MARK_END 必須各只有一行、各自獨佔一行且 START 在前（或兩行都刪掉），並確認檔案可讀取。" >&2
    die "尚未修改任何檔案，修復後請重新執行。"
  fi
}

# merge_rule_block <原檔或 /dev/null> <渲染後的區塊> <模式 append|replace> <保留結尾換行 0|1>
# append：原內容後空一行再接區塊；replace：只換標記之間（含標記），其他內容原樣輸出
merge_rule_block() {
  awk -v rfile="$2" -v mode="$3" -v eol="$4" -v s="$MARK_START" -v e="$MARK_END" '
    function emit(x) { printf "%s%s", sep, x; sep = "\n" }
    function emit_block(   l) {
      while ((getline l < rfile) > 0) emit(l)
      close(rfile)
    }
    mode == "replace" && !done && index($0, s) > 0 { emit_block(); skip = 1; done = 1; next }
    skip { if (index($0, e) > 0) skip = 0; next }
    { emit($0); last = $0 }
    END {
      if (mode == "append") {
        t = last
        gsub(/[ \t\r]/, "", t)
        if (NR > 0 && t != "") emit("")
        emit_block()
      }
      if (sep != "" && eol == 1) printf "\n"
    }
  ' "$1"
}

write_rule_block() {
  local tool=$1 file state merged eol=1 note
  file=$(tool_rule_file "$tool")
  state=$(marker_state "$file")
  merged="$TMP_DIR/merged-$tool.md"

  # 更新模式只替換既有區塊；檔案或區塊不見了代表使用者自己拿掉，不重新加入、也不備份
  if [ "$MODE" = update ] && [ "$state" != replace ]; then
    warn "$(pretty_path "$file") 找不到 WORKFLOW 區塊，沒有更新（如要重新加入，請改用一般安裝）。"
    LOG_RULE_SKIPPED="$LOG_RULE_SKIPPED $tool"
    return 0
  fi

  # 只備份還沒有 WORKFLOW 區塊的原檔；已有區塊代表是本工作流寫過的，不算原始內容
  if [ "$state" = append ] && [ ! -e "$file.bak.orig" ]; then
    fs_copy "$file" "$file.bak.orig" "[備份]"
  fi

  case "$state" in
    new)
      merge_rule_block /dev/null "$RENDER_DIR/$tool/global-rules.md" append 1 >"$merged"
      note=""
      ;;
    append)
      merge_rule_block "$file" "$RENDER_DIR/$tool/global-rules.md" append 1 >"$merged"
      note="（附加 WORKFLOW 區塊）"
      ;;
    replace)
      # 原檔結尾沒有換行就維持沒有
      [ -z "$(tail -c 1 "$file")" ] || eol=0
      merge_rule_block "$file" "$RENDER_DIR/$tool/global-rules.md" replace "$eol" >"$merged"
      note="（替換 WORKFLOW 區塊，其他內容不變）"
      ;;
    *) die "內部錯誤：$(pretty_path "$file") 狀態為「${state}」，請回報此問題。" ;;
  esac

  fs_write "$file" "$note" <"$merged"
  manifest_add "rule|$tool|$file"
}

# 階段 2 開始時寫 manifest header；已有 manifest 時 tools、skills 取聯集，檔案紀錄去重保留
manifest_begin() {
  local old_tools="" old_skills="" old_mods="" tools skills mods
  if [ -f "$MANIFEST_FILE" ]; then
    old_tools=$(awk '/^tools=/ { sub(/^tools=/, ""); print; exit }' "$MANIFEST_FILE")
    old_skills=$(awk '/^skills=/ { sub(/^skills=/, ""); print; exit }' "$MANIFEST_FILE")
    old_mods=$(awk '/^mods=/ { sub(/^mods=/, ""); print; exit }' "$MANIFEST_FILE")
  fi
  resolve_choices "$old_tools $SELECTED_TOOLS" "$ALL_TOOLS" 0
  tools=$CHOICES
  resolve_choices "$old_skills $SELECTED_SKILLS" "$REQUIRED_SKILLS $OPTIONAL_SKILLS" 0
  skills=$CHOICES
  resolve_choices "$(rename_mods "$old_mods") $SELECTED_MODS" "$ALL_MODS" 0
  mods=$CHOICES

  {
    printf 'version=%s\ntools=%s\nskills=%s\nmods=%s\nknown=%s\n' "$VERSION" "$tools" "$skills" "$mods" "$(known_items "$tools")"
    printf 'rules=%s\nrule_addons=%s\n' "$RULE_SCOPE" "$RULE_ADDONS"
    if [ -f "$MANIFEST_FILE" ]; then
      awk 'index($0, "|") > 0 && !seen[$0]++' "$MANIFEST_FILE"
    fi
  } >"$TMP_DIR/manifest.new"
  fs_write "$MANIFEST_FILE" <"$TMP_DIR/manifest.new"
}

# known_items <工具清單>：這個版本提供的所有選用項目；記在安裝紀錄裡，下次更新時用來找出「新增的」
known_items() {
  local out="" x
  for x in $OPTIONAL_SKILLS; do out="${out:+$out }skill:$x"; done
  case " $1 " in
    *" claude "*) for x in $ALL_MODS; do out="${out:+$out }mod:$x"; done ;;
  esac
  printf '%s' "$out"
}

# 更新時找出新增、而且還沒安裝的選用項目；舊的安裝紀錄沒有 known= 時，列出所有還沒裝的
find_new_items() {
  local old_known installed x
  old_known=" $(manifest_field known) "
  installed=" $(manifest_field skills) $(rename_mods "$(manifest_field mods)") "
  NEW_ITEMS=""
  for x in $(known_items "$SELECTED_TOOLS"); do
    case "$old_known" in *" $x "*) continue ;; esac
    case "$installed" in *" ${x#*:} "*) continue ;; esac
    # mod 要有 claude 指令才裝得了
    if [ "${x%%:*}" = mod ] && ! has_cmd claude; then continue; fi
    NEW_ITEMS="${NEW_ITEMS:+$NEW_ITEMS }$x"
  done
}

# manifest_add <紀錄>：寫完一個檔案就立刻追加一行，已有相同紀錄則略過
manifest_add() {
  local line=$1
  if grep -qxF -- "$line" "$MANIFEST_FILE" 2>/dev/null; then
    return 0
  fi
  fs_append "$MANIFEST_FILE" "$line"
}

# manifest_field <欄位>：印出 manifest header 的值（第一筆）
manifest_field() {
  awk -v k="$1=" 'index($0, k) == 1 { print substr($0, length(k) + 1); exit }' "$MANIFEST_FILE"
}

# --update：沿用 manifest 的工具與 Skills，不跳選單
load_manifest() {
  [ -f "$MANIFEST_FILE" ] ||
    die "找不到安裝紀錄（$(pretty_path "$MANIFEST_FILE")），請改用一般安裝：拿掉 --update 再跑一次。"
  OLD_VERSION=$(manifest_field version)
  [ -n "$OLD_VERSION" ] || OLD_VERSION="（未知版本）"

  resolve_choices "$(manifest_field tools)" "$ALL_TOOLS" 0
  [ -z "$INVALID_CHOICES" ] || warn "安裝紀錄有不認得的工具，已略過：$INVALID_CHOICES"
  [ -n "$CHOICES" ] || die "安裝紀錄裡沒有任何工具，請改用一般安裝：拿掉 --update 再跑一次。"
  SELECTED_TOOLS=$CHOICES

  # 必裝 Skill 一律帶上：新版本新增的必裝 Skill（全域規則會用到）更新時也會裝
  resolve_choices "$REQUIRED_SKILLS $(manifest_field skills)" "$REQUIRED_SKILLS $OPTIONAL_SKILLS" 0
  [ -z "$INVALID_CHOICES" ] || warn "安裝紀錄有不認得的 Skill，已略過：$INVALID_CHOICES"
  SELECTED_SKILLS=$CHOICES

  # 只更新這次能處理的 mod：要有 claude 指令；沒裝過的不會新增
  resolve_choices "$(rename_mods "$(manifest_field mods)")" "$ALL_MODS" 0
  SELECTED_MODS=$CHOICES
  if [ -n "$SELECTED_MODS" ] && ! has_cmd claude; then
    warn "找不到 claude 指令，這次不更新 mod：$SELECTED_MODS"
    SELECTED_MODS=""
  fi

  find_new_items
  resolve_rule_options

  if [ -n "$OPT_TOOLS" ] || [ -n "$OPT_SKILLS" ] || [ -n "$OPT_MODS" ]; then
    warn "更新模式沿用上次的選擇，--tools、--skills、--mods 不會生效。"
  fi
}

# 更新完成後才改 version 與 known，中途失敗時 manifest 仍是舊版號
manifest_set_version() {
  awk -v v="$VERSION" -v k="$(known_items "$(manifest_field tools)")" -v rs="$RULE_SCOPE" -v ra="$RULE_ADDONS" '
    !dv && index($0, "version=") == 1 { print "version=" v; dv = 1; next }
    !dk && index($0, "known=") == 1 { print "known=" k; dk = 1; next }
    index($0, "lang=") == 1 || index($0, "report=") == 1 { next }  # 舊版的語言、回報長度設定，已移除
    !ds && index($0, "rules=") == 1 { print "rules=" rs; ds = 1; next }
    !da && index($0, "rule_addons=") == 1 { print "rule_addons=" ra; da = 1; next }
    { print }
    END {
      if (!dv) print "version=" v; if (!dk) print "known=" k
      if (!ds) print "rules=" rs; if (!da) print "rule_addons=" ra
    }' \
    "$MANIFEST_FILE" >"$TMP_DIR/manifest.new"
  fs_write "$MANIFEST_FILE" "（版本 $OLD_VERSION → ${VERSION}）" <"$TMP_DIR/manifest.new"
}

# ---------------------------------------------------------------------------
# 階段 2：Skills 安裝與撞名檢查
# ---------------------------------------------------------------------------

# skill_state <Skill 資料夾>：印出 none（不存在）、ours（本工作流舊版）、foreign（別人的同名 Skill）
skill_state() {
  skill_state_var "$1"
  echo "$SKILL_STATE"
}

# skill_state_var <Skill 資料夾>：結果放在 SKILL_STATE（不用 $(…)，省一個子程序）
skill_state_var() {
  local dir=$1
  if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then
    SKILL_STATE=none
  elif [ -f "$dir/SKILL.md" ] && grep -Eq 'installed-by:[[:space:]]*agentmanners' "$dir/SKILL.md" 2>/dev/null; then
    SKILL_STATE=ours
  else
    SKILL_STATE=foreign
  fi
}

# 摘要紀錄（一行一筆，欄位以 | 分隔）
LOG_SKIPPED=""   # <工具>|<name>|<原因>
LOG_BACKUPS=""   # <工具>|<name>|<備份路徑>
LOG_ABSENT=""    # <工具>|<name>：--update 時這個工具本來就沒裝，不列入摘要
LOG_RULE_SKIPPED="" # --update 時找不到 WORKFLOW 區塊的工具（以空白分隔）

log_skipped() { LOG_SKIPPED="$LOG_SKIPPED$1|$2|$3
"; }

# Codex 不認得 disable-model-invocation，改用這份設定禁止自行叫用（repo 內不放此檔）
write_codex_policy() {
  fs_write "$1/agents/openai.yaml" <<'EOF'
policy:
  allow_implicit_invocation: false
EOF
}

# ask_collision <工具> <name> <Skill 資料夾>：回傳 0 表示覆蓋，1 表示跳過
ask_collision() {
  local tool=$1 name=$2 dir=$3 reply
  if [ "$DRY_RUN" = 1 ] && [ "$INTERACTIVE" = 1 ]; then
    log_action "[詢問]" "$dir/" " 已有同名 Skill，正式執行時會詢問"
    log_skipped "$tool" "$name" "已有同名 Skill（非本工作流安裝），正式執行時會詢問是否覆蓋，預演中當作跳過"
    return 1
  fi
  if [ "$INTERACTIVE" != 1 ]; then
    log_skipped "$tool" "$name" "已有同名 Skill（非本工作流安裝），非互動模式自動跳過"
    return 1
  fi
  info ""
  warn "$(pretty_path "$dir")/ 已有同名 Skill，而且不是本工作流安裝的。"
  while :; do
    reply=$(ask "  [s] 跳過（預設）／[o] 覆蓋（原資料夾會先備份）：" "s")
    case "$reply" in
      s | S)
        log_skipped "$tool" "$name" "已有同名 Skill（非本工作流安裝），你選擇跳過"
        return 1
        ;;
      o | O) return 0 ;;
      *) warn "請輸入 s 或 o。" ;;
    esac
  done
}

install_skill() {
  local tool=$1 name=$2 dir backup
  tool_skills_dir_var "$tool"
  dir="$SKILLS_DIR/$name"

  skill_state_var "$dir"
  case "$SKILL_STATE" in
    foreign)
      ask_collision "$tool" "$name" "$dir" || return 0
      # 備份放在 Skills 目錄外，避免備份裡的 SKILL.md 被當成重複的 Skill 載入
      backup="$CONFIG_DIR/backup/$tool/$name"
      if [ -e "$backup" ] || [ -L "$backup" ]; then
        warn "備份位置 $(pretty_path "$backup")/ 已存在，為了不覆蓋舊備份，跳過 /${name}（$(tool_label "$tool")）。"
        log_skipped "$tool" "$name" "備份位置已有舊備份，未覆蓋；請先處理 $(pretty_path "$backup")/ 再重新執行"
        return 0
      fi
      fs_move "$dir" "$backup"
      manifest_add "backup|$tool|$name|$backup"
      LOG_BACKUPS="$LOG_BACKUPS$tool|$name|$backup
"
      ;;
  esac

  write_skill "$tool" "$name" "$dir"
}

write_skill() {
  local tool=$1 name=$2 dir=$3
  fs_write "$dir/SKILL.md" <"$RENDER_DIR/$tool/skills/$name/SKILL.md"
  manifest_add "skill|$tool|$dir"
  if [ "$tool" = codex ]; then
    write_codex_policy "$dir"
  fi
}

# --update：只更新這個工具實際裝過、而且還帶本工作流標記的 Skill；不新增、不備份、不詢問
update_skill() {
  local tool=$1 name=$2 dir
  tool_skills_dir_var "$tool"
  dir="$SKILLS_DIR/$name"

  # skills= 是所有工具的聯集，這個工具沒裝過的就安靜略過
  if ! grep -qxF -- "skill|$tool|$dir" "$MANIFEST_FILE" 2>/dev/null; then
    # 新版本新增的必裝 Skill（全域規則會用到）：從沒裝過、資料夾也不存在時補裝
    if has_word "$REQUIRED_SKILLS" "$name"; then
      skill_state_var "$dir"
      if [ "$SKILL_STATE" = none ]; then
        write_skill "$tool" "$name" "$dir"
        return 0
      fi
    fi
    LOG_ABSENT="$LOG_ABSENT$tool|$name
"
    return 0
  fi

  skill_state_var "$dir"
  case "$SKILL_STATE" in
    ours) write_skill "$tool" "$name" "$dir" ;;
    foreign)
      warn "$(pretty_path "$dir")/ 已沒有本工作流標記，視為你自己的 Skill，沒有更新。"
      log_skipped "$tool" "$name" "已沒有本工作流標記（可能換成你自己的版本），沒有更新"
      ;;
    none)
      log_skipped "$tool" "$name" "資料夾已不存在，更新不會重新安裝（如要重新安裝，請改用一般安裝）"
      ;;
  esac
}

# 列出某工具在摘要紀錄中的項目：skill_names_for <紀錄> <工具>
skill_names_for() {
  printf '%s' "$1" | awk -F'|' -v t="$2" '$1 == t { print $2 }'
}

# ---------------------------------------------------------------------------
# 階段 2：選用 mod（只支援 Claude Code）
# mod 檔案放在 $MARKET_DIR，這個資料夾同時是一個本機 marketplace；
# Claude Code 會直接讀資料夾裡的檔案，所以更新只要覆蓋檔案即可
# ---------------------------------------------------------------------------

# run_claude <說明> <claude 參數…>：預演時只列出指令；失敗時警告但不中止（規則與 Skills 已經裝好）
run_claude() {
  local desc=$1 out shown
  shift
  shown="claude $*"
  log_action "[執行]" "${shown//$HOME/~}"
  [ "$DRY_RUN" = 1 ] && return 0
  if out=$(claude "$@" 2>&1 </dev/null); then
    return 0
  fi
  warn "${desc}失敗：$(printf '%s' "$out" | tail -n 3)"
  return 1
}

# Claude Code 目前裝了哪些 plugin、加了哪些 marketplace（只讀，預演時也會查）。
# 查不到時當作「有」，照原本的流程執行，不會漏掉該移除的東西
CLAUDE_PLUGINS=""
CLAUDE_MARKETS=""
CLAUDE_LISTED=0

load_claude_lists() {
  [ "$CLAUDE_LISTED" = 0 ] || return 0
  CLAUDE_LISTED=1
  CLAUDE_PLUGINS=$(claude plugin list --json 2>/dev/null </dev/null) || CLAUDE_PLUGINS="?"
  CLAUDE_MARKETS=$(claude plugin marketplace list --json 2>/dev/null </dev/null) || CLAUDE_MARKETS="?"
}

mod_installed() {
  plugin_listed "$(mod_id "$1")"
}

# plugin_listed <plugin id>：這個 plugin 有沒有裝在 Claude Code（查不到清單時當作有）
plugin_listed() {
  load_claude_lists
  [ "$CLAUDE_PLUGINS" != "?" ] || return 0
  case "$CLAUDE_PLUGINS" in
    *"\"$1\""*) return 0 ;;
  esac
  return 1
}

# market_added [marketplace 名稱]：預設是本專案的 marketplace
market_added() {
  load_claude_lists
  [ "$CLAUDE_MARKETS" != "?" ] || return 0
  # 不用 grep -q：清單很長時 grep 提早結束會讓 printf 寫入失敗，pipefail 下誤判成沒加過
  printf '%s' "$CLAUDE_MARKETS" | grep "\"name\": *\"${1:-$MARKET_NAME}\"" >/dev/null
}

# drop_gone_mods <mod 清單>：從安裝紀錄拿掉已被手動移除的 mod（mod| 紀錄與 mods= 欄位）
drop_gone_mods() {
  awk -v gone=" $1 " '
    index($0, "mods=") == 1 {
      n = split(substr($0, 6), a, " "); out = ""
      for (i = 1; i <= n; i++) if (index(gone, " " a[i] " ") == 0) out = out (out == "" ? "" : " ") a[i]
      print "mods=" out; next
    }
    index($0, "mod|claude|") == 1 && index(gone, " " substr($0, 12) " ") > 0 { next }
    { print }' "$MANIFEST_FILE" >"$TMP_DIR/manifest.new"
  fs_write "$MANIFEST_FILE" "${2:-（移除已不在 Claude Code 的 mod 紀錄）}" <"$TMP_DIR/manifest.new"
}

# write_marketplace <mod 清單>：列出所有已安裝與這次要裝的 mod
write_marketplace() {
  local list=$1 m first=1
  {
    printf '{\n  "name": "%s",\n  "owner": { "name": "AgentManners" },\n  "plugins": [\n' "$MARKET_NAME"
    for m in $list; do
      [ "$first" = 1 ] || printf ',\n'
      printf '    { "name": "%s", "source": "./mods/%s" }' "$m" "$m"
      first=0
    done
    printf '\n  ]\n}\n'
  } >"$TMP_DIR/marketplace.json"
  fs_write "$MARKET_DIR/.claude-plugin/marketplace.json" <"$TMP_DIR/marketplace.json"
}

# 改名或被本專案取代的舊 mod：要裝的新 mod 有對應的舊 id 還在 Claude Code，就先移除
replace_old_mods() {
  local pair old new
  for pair in $REPLACED_MODS; do
    old=${pair%:*}
    new=${pair##*:}
    has_word "$SELECTED_MODS" "$new" || continue
    load_claude_lists
    # 查不到清單時不動，避免誤刪
    [ "$CLAUDE_PLUGINS" != "?" ] || continue
    case "$CLAUDE_PLUGINS" in *"\"$old\""*) ;; *) continue ;; esac
    run_claude "移除被 ${new} 取代的 ${old} " plugin uninstall "$old" -s user || continue
    log_action "[取代]" "$old" "（改用本專案的 ${new}）"
    if [ "${old#*@}" = "$MARKET_NAME" ]; then
      # mods= 欄位的舊名稱讀取時會由 rename_mods 換成新名稱，這裡只拿掉舊的檔案紀錄
      fs_remove "$MARKET_DIR/mods/${old%@*}"
      if grep -qxF "mod|claude|${old%@*}" "$MANIFEST_FILE" 2>/dev/null; then
        grep -vxF "mod|claude|${old%@*}" "$MANIFEST_FILE" >"$TMP_DIR/manifest.new" || true
        fs_write "$MANIFEST_FILE" "（${old%@*} 改名為 ${new}）" <"$TMP_DIR/manifest.new"
      fi
    fi
  done
}

# 外部 mod：marketplace 沒加過就加上（記下是本專案加的，移除時才一起拿掉）；更新時先抓最新版
prepare_ext_market() {
  if market_added "$EXT_MARKET_NAME"; then
    [ "$MODE" != update ] || run_claude "更新 marketplace $EXT_MARKET_NAME " plugin marketplace update "$EXT_MARKET_NAME" || return 1
    return 0
  fi
  run_claude "加入 marketplace $EXT_MARKET_REPO " plugin marketplace add "$EXT_MARKET_REPO" || return 1
  manifest_add "market|claude|$EXT_MARKET_NAME"
}

install_ext_mods() {
  local m list="" ready=1
  for m in $SELECTED_MODS; do
    ! is_external_mod "$m" || list="${list:+$list }$m"
  done
  [ -n "$list" ] || return 0
  prepare_ext_market || ready=0
  for m in $list; do
    if [ "$ready" = 0 ]; then
      LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"
    elif mod_installed "$m"; then
      if [ "$MODE" = update ]; then
        run_claude "更新 mod $m " plugin update "$(mod_id "$m")" -s user || LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"
      else
        log_action "[略過]" "$m" "（已安裝）"
      fi
      manifest_add "mod|claude|$m"
    elif run_claude "安裝 mod $m " plugin install "$(mod_id "$m")" -s user; then
      manifest_add "mod|claude|$m"
    else
      LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"
    fi
  done
}

install_mods() {
  local m f all="" recorded keep="" own=""
  [ -n "$SELECTED_MODS" ] || return 0
  log_group "Claude Code mod"

  # 更新：你自己從 Claude Code 移除的 mod，不再更新，並從紀錄拿掉。
  # 改名的 mod（env-guard → secret-guard）看舊名稱還在不在
  if [ "$MODE" = update ]; then
    for m in $SELECTED_MODS; do
      if mod_installed "$m" || { [ "$m" = secret-guard ] && plugin_listed "env-guard@$MARKET_NAME"; }; then
        keep="${keep:+$keep }$m"
      else
        log_action "[略過]" "$m" "（你已從 Claude Code 移除，不再更新）"
        LOG_MOD_GONE="${LOG_MOD_GONE:+$LOG_MOD_GONE }$m"
        is_external_mod "$m" || fs_remove "$MARKET_DIR/mods/$m"
      fi
    done
    SELECTED_MODS=$keep
    [ -z "$LOG_MOD_GONE" ] || drop_gone_mods "$LOG_MOD_GONE"
  fi

  replace_old_mods
  install_ext_mods

  for m in $SELECTED_MODS; do
    is_external_mod "$m" || own="${own:+$own }$m"
  done
  if [ -z "$own" ]; then
    # 本專案的 mod 一個都不剩：marketplace 也一起拿掉
    if [ "$MODE" = update ] && [ -d "$MARKET_DIR" ]; then
      ! market_added || run_claude "移除 marketplace $MARKET_NAME " plugin marketplace remove "$MARKET_NAME" || true
      fs_remove "$MARKET_DIR"
    fi
    return 0
  fi

  for m in $own; do
    for f in $(mod_files "$m"); do
      fs_write "$MARKET_DIR/mods/$m/$f" <"$SRC_DIR/mods/$m/$f"
    done
  done

  # marketplace 要列出以前裝過的 mod，避免它們從清單消失
  recorded=$(awk -F'|' '$1 == "mod" { print $3 }' "$MANIFEST_FILE" 2>/dev/null || true)
  resolve_choices "$(rename_mods "$recorded") $own" "$OPTIONAL_MODS" 0
  all=$CHOICES
  write_marketplace "$all"

  for m in $own; do
    if mod_installed "$m"; then
      # 更新：覆蓋檔案就好，Claude Code 重開後讀到新版
      [ "$MODE" = update ] || log_action "[略過]" "$m" "（已安裝，檔案已更新）"
      manifest_add "mod|claude|$m"
      continue
    fi
    if run_claude "安裝 mod $m " plugin install "$m" --marketplace "$MARKET_DIR" -s user; then
      manifest_add "mod|claude|$m"
    else
      LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"
    fi
  done
}

print_summary() {
  local t s list skipped
  gap
  if [ "$DRY_RUN" = 1 ]; then
    info "${C_BOLD}預演結束，沒有寫入任何檔案。${C_RESET}正式執行後的結果："
  elif [ "$MODE" = update ]; then
    info "${C_BOLD}${C_GREEN}✔ 更新完成${C_RESET}"
  else
    info "${C_BOLD}${C_GREEN}✔ 安裝完成${C_RESET}"
  fi
  if [ "$MODE" = update ]; then
    info "  ${C_DIM}版本${C_RESET}         $OLD_VERSION → $VERSION" # 與下方 11 欄寬的工具名稱對齊
  fi
  for t in $SELECTED_TOOLS; do
    skipped=$(skill_names_for "$LOG_SKIPPED$LOG_ABSENT" "$t")
    case " $LOG_RULE_SKIPPED " in
      *" $t "*) list="" ;;
      *) list="全域規則" ;;
    esac
    for s in $SELECTED_SKILLS; do
      case "
$skipped
" in
        *"
$s
"*) ;;
        *) list="${list:+${list}、}/$s" ;;
      esac
    done
    info "  ${C_BOLD}$(printf '%-11s' "$(tool_label "$t")")${C_RESET}  ${list:-（沒有可更新的項目）}"
  done
  if [ -n "$SELECTED_MODS" ]; then
    list=""
    for s in $SELECTED_MODS; do
      case " $LOG_MOD_FAILED " in
        *" $s "*) ;;
        *) list="${list:+${list}、}$s" ;;
      esac
    done
    [ -z "$list" ] || info "  ${C_BOLD}$(printf '%-11s' "mod")${C_RESET}  $list"
  fi
  if [ -n "$LOG_MOD_FAILED" ]; then
    info ""
    info "${C_YELLOW}沒有裝好的 mod：${C_RESET}$LOG_MOD_FAILED"
    info "  可以之後手動安裝：claude plugin install <mod> --marketplace $(pretty_path "$MARKET_DIR") -s user"
  fi
  if [ -n "$LOG_MOD_GONE" ]; then
    info ""
    info "${C_DIM}你先前已從 Claude Code 移除的 mod，之後不會再更新：$LOG_MOD_GONE${C_RESET}"
  fi
  if [ -n "$NEW_ITEMS" ]; then
    info ""
    info "${C_CYAN}這個版本有你還沒安裝的選用項目：${C_RESET}"
    for s in $NEW_ITEMS; do
      case "$s" in
        skill:*) info "  /${s#skill:}  ${C_DIM}$(skill_desc "${s#skill:}")${C_RESET}" ;;
        mod:*) info "  ${s#mod:}（mod）  ${C_DIM}$(mod_desc "${s#mod:}")${C_RESET}" ;;
      esac
    done
    info "  想安裝的話，執行一般安裝（不加 --update），在選單勾選即可；已裝的不會重複安裝："
    info "  curl -fsSL $REPO_RAW_BASE/main/setup.sh | bash"
  fi

  if [ -n "$LOG_SKIPPED" ]; then
    info ""
    info "${C_YELLOW}跳過的 Skills：${C_RESET}"
    printf '%s' "$LOG_SKIPPED" | while IFS='|' read -r t s reason; do
      [ -n "$t" ] || continue
      info "  ⏭️  /${s}（$(tool_label "$t")）：$reason"
    done
  fi

  if [ -n "$LOG_BACKUPS" ]; then
    info ""
    info "${C_CYAN}原有的同名 Skills 已備份到：${C_RESET}"
    printf '%s' "$LOG_BACKUPS" | while IFS='|' read -r t s path; do
      [ -n "$t" ] || continue
      info "  📦 /${s}（$(tool_label "$t")）→ $(pretty_path "$path")/"
    done
  fi

  info ""
  if [ "$DRY_RUN" = 1 ]; then
    info "${C_YELLOW}如要執行，請拿掉 --dry-run 再跑一次${C_RESET}"
  elif [ "$MODE" = update ]; then
    info "${C_BOLD}下一步：${C_RESET}開新對話，新版規則與 Skills 就會生效"
  else
    info "${C_BOLD}下一步：${C_RESET}開新對話，在專案中輸入 /init-project（Codex 請輸入 \$init-project）"
  fi
  if [ "$DRY_RUN" != 1 ] && [ -n "$SELECTED_MODS" ]; then
    info "        重開 Claude Code 後 mod 就會生效"
  fi
  if [ "$DRY_RUN" != 1 ]; then
    info ""
    print_config_hint
  fi
}

# setup_cmd <參數>：印出再跑一次 setup.sh 的指令。從檔案執行就用那個檔案，用 curl 管線執行就印 curl 那一行
setup_cmd() {
  local f
  if [ -n "$SETUP_FILE" ] && [ -f "$SETUP_FILE" ]; then
    f=$(pretty_path "$SETUP_FILE")
    case "$f" in *" "*) f="\"$SETUP_FILE\"" ;; esac
    printf 'bash %s %s' "$f" "$1"
  else
    printf 'curl -fsSL %s/main/setup.sh | bash -s -- %s' "$REPO_RAW_BASE" "$1"
  fi
}

# 結尾提示：之後想改設定要跑哪個指令
print_config_hint() {
  info "${C_DIM}之後想改設定（規則範圍、mod 配色、通知門檻等），跑：${C_RESET}"
  info "  $(setup_cmd --config)"
}

install_files() {
  local t s title
  check_rule_files
  if [ "$DRY_RUN" = 1 ]; then title="將執行的動作"; else title="寫入檔案"; fi
  if [ "$MODE" = update ]; then step 2 2 "$title"; else step 3 3 "$title"; fi
  # 更新模式的 manifest 已有完整紀錄，只在最後改版號
  if [ "$MODE" != update ]; then
    log_group "安裝紀錄"
    manifest_begin
  fi
  for t in $SELECTED_TOOLS; do
    log_group "$(tool_label "$t")"
    write_rule_block "$t"
    for s in $SELECTED_SKILLS; do
      if [ "$MODE" = update ]; then
        update_skill "$t" "$s"
      else
        install_skill "$t" "$s"
      fi
    done
  done
  install_mods
  if [ "$MODE" = update ]; then
    log_group "安裝紀錄"
    manifest_set_version
  fi
  print_summary
}

# ---------------------------------------------------------------------------
# 移除模式
# ---------------------------------------------------------------------------

UNINST_SKILLS=""   # 要移除的 Skill，以空白分隔的 <工具>:<name>
UNINST_MODS=""     # 要移除的 mod，以空白分隔
UNINST_EXT_MARKET=0 # 外部 marketplace 是不是本專案加的（是的話移除時一起拿掉）
REMOVED_SKILLS=" " # 這次已刪除（或預演中假裝刪除）的 <工具>:<name>
KEPT_ORIG=""       # 保留下來的 .bak.orig（一行一個）
KEPT_BACKUPS=""    # 沒有搬回的撞名備份（一行一個）

is_known_tool() {
  case " $ALL_TOOLS " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

# 含改名前的 env-guard，舊版裝的也能移除
is_known_mod() {
  case " $ALL_MODS env-guard " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

is_known_skill() {
  case " $REQUIRED_SKILLS $OPTIONAL_SKILLS " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

# add_word <清單> <項目>：印出加入項目（去重）後的清單
add_word() {
  case " $1 " in
    *" $2 "*) printf '%s' "$1" ;;
    *) printf '%s' "${1:+$1 }$2" ;;
  esac
}

# 依 manifest 的 rule|、skill| 紀錄決定要移除的項目；路徑必須是已知位置才處理，不信任被改過的紀錄
load_uninstall_manifest() {
  local kind tool path rest name
  SELECTED_TOOLS=""
  while IFS='|' read -r kind tool path rest; do
    case "$kind" in
      rule | skill) ;;
      mod)
        if [ "$tool" = claude ] && is_known_mod "$path"; then
          UNINST_MODS=$(add_word "$UNINST_MODS" "$path")
        else
          warn "安裝紀錄有不認得的 mod，已略過：$kind|$tool|$path"
        fi
        continue
        ;;
      market)
        [ "$tool|$path" != "claude|$EXT_MARKET_NAME" ] || UNINST_EXT_MARKET=1
        continue
        ;;
      *) continue ;;
    esac
    if ! is_known_tool "$tool"; then
      warn "安裝紀錄有不認得的項目，已略過：$kind|$tool|$path"
      continue
    fi
    if [ "$kind" = rule ]; then
      if [ "$path" = "$(tool_rule_file "$tool")" ]; then
        SELECTED_TOOLS=$(add_word "$SELECTED_TOOLS" "$tool")
      else
        warn "安裝紀錄的規則檔路徑不是預期位置，已略過：$path"
      fi
    else
      name=${path##*/}
      if is_known_skill "$name" && [ "$path" = "$(tool_skills_dir "$tool")/$name" ]; then
        UNINST_SKILLS=$(add_word "$UNINST_SKILLS" "$tool:$name")
      else
        warn "安裝紀錄的 Skill 路徑不是預期位置，已略過：$path"
      fi
    fi
  done <"$MANIFEST_FILE"
}

# 沒有 manifest：只找三家已知路徑中有 WORKFLOW 標記的規則檔與有本工作流標記的 Skill
scan_uninstall_targets() {
  local t s
  SELECTED_TOOLS=""
  for t in $ALL_TOOLS; do
    case "$(marker_state "$(tool_rule_file "$t")")" in
      replace | corrupt) SELECTED_TOOLS=$(add_word "$SELECTED_TOOLS" "$t") ;;
    esac
    for s in $REQUIRED_SKILLS $OPTIONAL_SKILLS; do
      if [ "$(skill_state "$(tool_skills_dir "$t")/$s")" = ours ]; then
        UNINST_SKILLS=$(add_word "$UNINST_SKILLS" "$t:$s")
      fi
    done
  done
  for s in $OPTIONAL_MODS; do
    [ ! -d "$MARKET_DIR/mods/$s" ] || UNINST_MODS=$(add_word "$UNINST_MODS" "$s")
  done
}

# 掃描結果先列給使用者確認；非互動模式必須加 --yes 才會繼續
confirm_scan_targets() {
  local t item reply
  if [ -z "$SELECTED_TOOLS" ] && [ -z "$UNINST_SKILLS" ] && [ ! -d "$CONFIG_DIR" ]; then
    info "  找不到安裝紀錄，也沒有在已知位置找到本工作流的規則區塊或 Skills，不需要移除。"
    exit 0
  fi
  info "  找不到安裝紀錄，改為掃描已知位置，找到以下本工作流的項目："
  for t in $SELECTED_TOOLS; do
    info "    規則檔：$(pretty_path "$(tool_rule_file "$t")")（WORKFLOW 區塊）"
  done
  for item in $UNINST_SKILLS; do
    info "    Skill：$(pretty_path "$(tool_skills_dir "${item%%:*}")/${item#*:}")/"
  done
  for item in $UNINST_MODS; do
    info "    mod：${item}（Claude Code）"
  done
  [ ! -d "$CONFIG_DIR" ] || info "    設定資料夾：$(pretty_path "$CONFIG_DIR")/"
  info ""
  [ "$DRY_RUN" = 1 ] && return 0
  if [ "$INTERACTIVE" != 1 ]; then
    [ "$ASSUME_YES" = 1 ] || die "非互動模式找不到安裝紀錄時，請加上 --yes 確認移除以上項目。"
    return 0
  fi
  while :; do
    reply=$(ask "確定要移除以上項目嗎？[y/N]：" "n")
    case "$reply" in
      y | Y) info "" && return 0 ;;
      n | N)
        info "已取消移除，沒有修改任何檔案。"
        exit 0
        ;;
      *) warn "請輸入 y 或 n。" ;;
    esac
  done
}

# ask_yes_no <預演時的路徑> <預演附註> <提示>：回傳 0 表示 y；預設 N，非互動模式一律 N
ask_yes_no() {
  local path=$1 dry_note=$2 prompt=$3 reply
  if [ "$DRY_RUN" = 1 ] && [ "$INTERACTIVE" = 1 ]; then
    log_action "[詢問]" "$path" "$dry_note"
    return 1
  fi
  [ "$INTERACTIVE" = 1 ] || return 1
  while :; do
    reply=$(ask "$prompt" "n")
    case "$reply" in
      y | Y) return 0 ;;
      n | N) return 1 ;;
      *) warn "請輸入 y 或 n。" ;;
    esac
  done
}

# strip_rule_block <規則檔> <保留結尾換行 0|1>：去掉 WORKFLOW 區塊（含標記）與它前面那一行空行
strip_rule_block() {
  awk -v eol="$2" -v s="$MARK_START" -v e="$MARK_END" '
    function emit(x) { printf "%s%s", sep, x; sep = "\n" }
    function blank(x) { gsub(/[ \t\r]/, "", x); return x == "" }
    skip { if (index($0, e) > 0) skip = 0; next }
    index($0, s) > 0 { if (held_set && !blank(held)) emit(held); held_set = 0; skip = 1; next }
    { if (held_set) emit(held); held = $0; held_set = 1 }
    END {
      if (held_set) emit(held)
      if (sep != "" && eol == 1) printf "\n"
    }
  ' "$1"
}

remove_rule_block() {
  local tool=$1 file bak state stripped eol=1
  file=$(tool_rule_file "$tool")
  bak="$file.bak.orig"
  state=$(marker_state "$file")
  stripped="$TMP_DIR/uninstall-$tool.md"

  if [ "$state" = replace ]; then
    [ -z "$(tail -c 1 "$file")" ] || eol=0
    strip_rule_block "$file" "$eol" >"$stripped"
    # 拿掉區塊後與安裝前一模一樣：備份已無用處，直接刪除
    if [ -f "$bak" ] && cmp -s "$stripped" "$bak"; then
      fs_write "$file" "（移除 WORKFLOW 區塊，與安裝前相同）" <"$stripped"
      fs_remove "$bak"
      return 0
    fi
  elif [ ! -e "$bak" ]; then
    [ "$state" = new ] || log_action "[略過]" "$file" "（沒有 WORKFLOW 區塊）"
    return 0
  fi

  if [ -f "$bak" ]; then
    if [ "$INTERACTIVE" = 1 ] && [ "$DRY_RUN" != 1 ]; then
      info ""
      warn "找到安裝前的備份：$(pretty_path "$bak")"
      warn "還原會覆蓋安裝後你自己對此檔的所有修改。"
    fi
    if ask_yes_no "$bak" " 正式執行時會詢問是否還原，預演中當作不還原" \
      "  要用備份還原 $(pretty_path "$file") 嗎？[y/N]："; then
      fs_write "$file" "（從 .bak.orig 還原）" <"$bak"
      fs_remove "$bak"
      return 0
    fi
    KEPT_ORIG="$KEPT_ORIG$bak
"
  fi

  if [ "$state" = replace ]; then
    # 剩下只有空白代表原本不存在、由本工作流建立
    if [ -z "$(tr -d ' \t\r\n' <"$stripped")" ]; then
      fs_remove "$file"
    else
      fs_write "$file" "（移除 WORKFLOW 區塊，其他內容不變）" <"$stripped"
    fi
  fi
  return 0
}

remove_skill() {
  local tool=$1 name=$2 dir
  dir="$(tool_skills_dir "$tool")/$name"
  case "$(skill_state "$dir")" in
    ours)
      # 只刪 <Skills 目錄>/<name>/，Skills 目錄本身（含共用的 ~/.agents/skills/）不動
      fs_remove "$dir"
      REMOVED_SKILLS="$REMOVED_SKILLS$tool:$name "
      ;;
    foreign)
      warn "$(pretty_path "$dir")/ 已沒有本工作流標記，視為你自己的 Skill，沒有刪除。"
      log_skipped "$tool" "$name" "已沒有本工作流標記（可能換成你自己的版本），沒有刪除"
      ;;
  esac
  return 0
}

# 先從 Claude Code 移除 mod 與 marketplace，再刪掉 mod 檔案
remove_mods() {
  local m
  [ -n "$UNINST_MODS" ] || [ -d "$MARKET_DIR" ] || return 0
  log_group "Claude Code mod"
  if [ -n "$UNINST_MODS" ]; then
    if has_cmd claude; then
      for m in $UNINST_MODS; do
        if ! mod_installed "$m"; then
          log_action "[略過]" "$m" "（已不在 Claude Code，不需移除）"
          continue
        fi
        run_claude "移除 mod $m " plugin uninstall "$(mod_id "$m")" -s user ||
          LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"
      done
      if market_added; then
        run_claude "移除 marketplace $MARKET_NAME " plugin marketplace remove "$MARKET_NAME" || true
      fi
      # 外部 marketplace：本專案加的、而且上面沒有你自己另外裝的 mod 才拿掉
      if [ "$UNINST_EXT_MARKET" = 1 ] && market_added "$EXT_MARKET_NAME" && ! ext_market_in_use; then
        run_claude "移除 marketplace $EXT_MARKET_NAME " plugin marketplace remove "$EXT_MARKET_NAME" || true
      fi
    else
      warn "找不到 claude 指令，沒辦法從 Claude Code 移除 mod：$UNINST_MODS"
      LOG_MOD_FAILED=$UNINST_MODS
    fi
  fi
  fs_remove "$MARKET_DIR"
}

# am-report 的記帳資料與存過的報告：問要不要一起刪，預設保留（非互動時也保留）
remove_report_data() {
  [ -d "$REPORT_DATA_DIR" ] || return 0
  log_group "am-report 的記帳資料與報告"
  if ask_yes_no "$REPORT_DATA_DIR" "（會問要不要一起刪除，預設保留）" \
    "  要一起刪掉 am-report 的記帳資料和存過的報告嗎？（$(pretty_path "$REPORT_DATA_DIR")）[y/N]："; then
    fs_remove "$REPORT_DATA_DIR"
  else
    KEPT_REPORT_DATA=1
    log_action "[略過]" "$REPORT_DATA_DIR" "（保留；不要了可以自己刪掉這個資料夾）"
  fi
}

# 外部 marketplace 上還有沒有不在移除清單裡的 mod（重新查一次清單）。
# 不用「… | grep -q」：grep 找到就先結束，前面還在寫的指令會寫入失敗，pipefail 下整條變成失敗，
# 結果「明明還在用」被當成「沒在用」而誤刪 marketplace（約一半機率）
ext_market_in_use() {
  local list id
  [ "$DRY_RUN" = 1 ] && list=$CLAUDE_PLUGINS || list=$(claude plugin list --json 2>/dev/null </dev/null) || return 0
  for id in $(printf '%s' "$list" | grep -o "\"[A-Za-z0-9._-]*@$EXT_MARKET_NAME\"" | tr -d '"'); do
    has_word "$UNINST_MODS" "${id%@*}" || return 0
  done
  return 1
}

# 撞名時備份的 Skill：原位置空著才詢問是否搬回；沒搬回的保留並記下位置
restore_backups() {
  local bdir="$CONFIG_DIR/backup" tdir entry tool name target
  [ -d "$bdir" ] || return 0
  for tdir in "$bdir"/*; do
    [ -e "$tdir" ] || [ -L "$tdir" ] || continue
    tool=${tdir##*/}
    if ! is_known_tool "$tool" || [ ! -d "$tdir" ] || [ -L "$tdir" ]; then
      KEPT_BACKUPS="$KEPT_BACKUPS$tdir
"
      continue
    fi
    for entry in "$tdir"/*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      name=${entry##*/}
      target="$(tool_skills_dir "$tool")/$name"
      if ! is_known_skill "$name"; then
        KEPT_BACKUPS="$KEPT_BACKUPS$entry
"
        continue
      fi
      case "$REMOVED_SKILLS" in
        *" $tool:$name "*) ;;
        *)
          if [ "$(skill_state "$target")" != none ]; then
            warn "$(pretty_path "$target")/ 已有 Skill，備份 $(pretty_path "$entry")/ 不搬回。"
            KEPT_BACKUPS="$KEPT_BACKUPS$entry
"
            continue
          fi
          ;;
      esac
      if [ "$INTERACTIVE" = 1 ] && [ "$DRY_RUN" != 1 ]; then
        info ""
        info "找到安裝時備份的同名 Skill：$(pretty_path "$entry")/"
      fi
      if ask_yes_no "$entry/" " 正式執行時會詢問是否搬回原位，預演中當作不搬回" \
        "  要把它搬回 $(pretty_path "$target")/ 嗎？[y/N]："; then
        fs_move "$entry" "$target"
      else
        KEPT_BACKUPS="$KEPT_BACKUPS$entry
"
      fi
    done
  done
  return 0
}

# 沒有保留任何備份時才刪掉整個設定資料夾，否則只刪 manifest
cleanup_config_dir() {
  local f
  if [ -z "$KEPT_BACKUPS" ] && [ "$KEPT_REPORT_DATA" != 1 ]; then
    fs_remove "$CONFIG_DIR"
    return 0
  fi
  fs_remove "$MANIFEST_FILE"
  # 只為了保留 am-report 的資料才留下資料夾：設定檔一起拿掉
  if [ -z "$KEPT_BACKUPS" ]; then
    for f in theme.json notify.json report.json; do fs_remove "$CONFIG_DIR/$f"; done
  fi
}

# print_paths <一行一個的路徑清單> <前綴>
print_paths() {
  local p
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    info "  $2 $(pretty_path "$p")"
  done <<EOF
$1
EOF
}

print_uninstall_summary() {
  local t s reason
  gap
  if [ "$DRY_RUN" = 1 ]; then
    info "${C_BOLD}預演結束，沒有修改任何檔案。${C_RESET}"
  else
    info "${C_BOLD}${C_GREEN}✔ 移除完成${C_RESET}"
  fi

  if [ -n "$LOG_SKIPPED" ]; then
    info ""
    info "${C_YELLOW}保留的 Skills：${C_RESET}"
    while IFS='|' read -r t s reason; do
      [ -n "$t" ] || continue
      info "  ⏭️  /${s}（$(tool_label "$t")）：$reason"
    done <<EOF
$LOG_SKIPPED
EOF
  fi

  if [ -n "$LOG_MOD_FAILED" ]; then
    info ""
    info "${C_YELLOW}沒有從 Claude Code 移除乾淨的 mod：${C_RESET}$LOG_MOD_FAILED"
    info "  可以手動執行：claude plugin uninstall <mod>@$MARKET_NAME -s user（外部 mod 是 <mod>@${EXT_MARKET_NAME}）"
    info "  以及：claude plugin marketplace remove $MARKET_NAME"
  fi

  if [ -n "$KEPT_ORIG" ]; then
    info ""
    info "${C_CYAN}安裝前的規則檔備份保留在（確認不需要後可自行刪除）：${C_RESET}"
    print_paths "$KEPT_ORIG" "📦"
  fi

  if [ -n "$KEPT_BACKUPS" ]; then
    info ""
    info "${C_CYAN}撞名時備份的 Skills 沒有搬回，保留在（設定資料夾因此保留）：${C_RESET}"
    print_paths "$KEPT_BACKUPS" "📦"
  fi

  if [ "$KEPT_REPORT_DATA" = 1 ]; then
    info ""
    info "${C_CYAN}am-report 的記帳資料與報告保留在：${C_RESET}$(pretty_path "$REPORT_DATA_DIR")/"
  fi

  info ""
  if [ "$DRY_RUN" = 1 ]; then
    info "${C_YELLOW}如要執行，請拿掉 --dry-run 再跑一次${C_RESET}"
  else
    info "${C_BOLD}下一步：${C_RESET}開新對話，本工作流的規則與 Skills 就不會再載入"
  fi
}

# uninstall_pick：互動時讓使用者選全部移除或只刪部分；結果放在 UNINST_PARTIAL
uninstall_pick() {
  [ "$UNINST_PARTIAL" = 0 ] || return 0
  if [ -n "$OPT_SKILLS" ] || [ -n "$OPT_MODS" ]; then
    UNINST_PARTIAL=1
    return 0
  fi
  [ -f "$MANIFEST_FILE" ] && [ "$INTERACTIVE" = 1 ] && [ "$ASSUME_YES" != 1 ] && can_draw_menu || return 0
  CANCEL_WHAT="移除"
  info "  要移除哪些？"
  RADIO_TITLES=("移除範圍")
  RADIO_HINTS=()
  MENU_LABELS=()
  MENU_STATE=()
  RADIO_GROUP=()
  RADIO_VALUES=()
  radio_add 0 all "全部移除 ${C_DIM}規則、Skills、mod 都拿掉${C_RESET}" all
  radio_add 0 partial "只刪部分 ${C_DIM}勾選要刪的 Skill、mod，全域規則不動${C_RESET}" all
  radio_menu
  info ""
  [ "$(radio_value 0)" != partial ] || UNINST_PARTIAL=1
}

run_uninstall() {
  local t item title
  uninstall_pick
  if [ "$UNINST_PARTIAL" = 1 ]; then
    run_delete
    return 0
  fi
  step 1 2 "找出要移除的項目"
  if [ -n "$OPT_TOOLS" ]; then
    warn "移除模式依安裝紀錄移除，--tools 不會生效。"
  fi
  make_tmp_dir

  if [ -f "$MANIFEST_FILE" ]; then
    ok "依安裝紀錄移除（$(pretty_path "$MANIFEST_FILE")）"
    load_uninstall_manifest
  else
    scan_uninstall_targets
    confirm_scan_targets
  fi

  # 先檢查所有規則檔的標記，任何一個損毀就在寫入前中止
  check_rule_files
  if [ "$DRY_RUN" = 1 ]; then title="將執行的動作"; else title="移除檔案"; fi
  step 2 2 "$title"
  # 依工具分組：先規則區塊，再該工具的 Skills
  for t in $ALL_TOOLS; do
    case " $SELECTED_TOOLS $UNINST_SKILLS " in
      *" $t "* | *" $t:"*) ;;
      *) continue ;;
    esac
    log_group "$(tool_label "$t")"
    case " $SELECTED_TOOLS " in
      *" $t "*) remove_rule_block "$t" ;;
    esac
    for item in $UNINST_SKILLS; do
      [ "${item%%:*}" = "$t" ] || continue
      remove_skill "$t" "${item#*:}"
    done
  done
  remove_mods
  # am-report 的資料在設定資料夾裡：先問要不要保留，再清設定資料夾
  remove_report_data
  if [ -d "$CONFIG_DIR" ]; then
    log_group "安裝紀錄與備份"
    restore_backups
    cleanup_config_dir
  fi
  print_uninstall_summary
}

# ---------------------------------------------------------------------------
# 部分移除（--uninstall 選「只刪部分」或加 --skills、--mods）：從已安裝的 Skills、mod 挑幾個刪掉；全域規則不動
# ---------------------------------------------------------------------------

DEL_SKILLS=""   # 要刪的 Skill 名稱（從所有裝過的工具刪除）
DEL_MODS=""     # 要刪的 mod 名稱

# 安裝紀錄裡的 Skill（依 REQUIRED、OPTIONAL 的順序）與它裝在哪些工具
installed_skills() {
  local s out=""
  for s in $REQUIRED_SKILLS $OPTIONAL_SKILLS; do
    ! awk -F'|' -v n="$s" '$1 == "skill" && $3 ~ ("/" n "$") { f = 1 } END { exit !f }' "$MANIFEST_FILE" ||
      out="${out:+$out }$s"
  done
  printf '%s' "$out"
}

skill_tools() {
  awk -F'|' -v n="$1" '$1 == "skill" && $3 ~ ("/" n "$") { print $2 }' "$MANIFEST_FILE" | sort -u | tr '\n' ' '
}

installed_mods() {
  local recorded
  recorded=$(awk -F'|' '$1 == "mod" && $2 == "claude" { print $3 }' "$MANIFEST_FILE")
  resolve_choices "$(rename_mods "$recorded")" "$ALL_MODS" 0
  printf '%s' "$CHOICES"
}

# 選單：Skill 在前、mod 在後，最上面有「全選」
delete_menu() {
  local skills=$1 mods=$2 x t tools i=0 picked=""
  info "  勾選要刪除的項目（全域規則不受影響）："
  MENU_LABELS=()
  MENU_STATE=()
  for x in $skills; do
    tools=""
    for t in $(skill_tools "$x"); do tools="${tools:+${tools}、}$(tool_label "$t")"; done
    MENU_LABELS[$i]="$(printf '%-8s' Skill) $(printf '%-16s' "/$x") ${C_DIM}${tools}${C_RESET}"
    MENU_STATE[$i]=0
    i=$((i + 1))
  done
  for x in $mods; do
    MENU_LABELS[$i]="$(printf '%-8s' mod) $(printf '%-16s' "$x") ${C_DIM}$(mod_desc "$x")${C_RESET}"
    MENU_STATE[$i]=0
    i=$((i + 1))
  done
  MENU_ALL=1
  checkbox_menu
  i=0
  for x in $skills; do
    i=$((i + 1))
    ! has_word "$MENU_PICKED" "$i" || DEL_SKILLS="${DEL_SKILLS:+$DEL_SKILLS }$x"
  done
  for x in $mods; do
    i=$((i + 1))
    ! has_word "$MENU_PICKED" "$i" || DEL_MODS="${DEL_MODS:+$DEL_MODS }$x"
  done
  info ""
}

# --skills、--mods 指定時：只接受已安裝的項目
delete_from_args() {
  local skills=$1 mods=$2
  if [ -n "$OPT_SKILLS" ]; then
    resolve_choices "$OPT_SKILLS" "$skills" 0
    [ -z "$INVALID_CHOICES" ] || die "--skills 有沒安裝或不認得的 Skill：${INVALID_CHOICES}。已安裝的有：${skills:-（無）}"
    DEL_SKILLS=$CHOICES
  fi
  if [ -n "$OPT_MODS" ]; then
    resolve_choices "$(rename_mods "$OPT_MODS")" "$mods" 0
    [ -z "$INVALID_CHOICES" ] || die "--mods 有沒安裝或不認得的 mod：${INVALID_CHOICES}。已安裝的有：${mods:-（無）}"
    DEL_MODS=$CHOICES
  fi
}

# 從安裝紀錄拿掉刪除的 Skill（skill| 紀錄與 skills= 欄位）
drop_skills() {
  awk -v del=" $1 " '
    index($0, "skills=") == 1 {
      n = split(substr($0, 8), a, " "); out = ""
      for (i = 1; i <= n; i++) if (index(del, " " a[i] " ") == 0) out = out (out == "" ? "" : " ") a[i]
      print "skills=" out; next
    }
    index($0, "skill|") == 1 { m = split($0, p, "/"); if (index(del, " " p[m] " ") > 0) next }
    { print }' "$MANIFEST_FILE" >"$TMP_DIR/manifest.new"
  fs_write "$MANIFEST_FILE" "（拿掉刪除的 Skill）" <"$TMP_DIR/manifest.new"
}

delete_skills() {
  local s t
  [ -n "$DEL_SKILLS" ] || return 0
  for t in $ALL_TOOLS; do
    case " $(for s in $DEL_SKILLS; do skill_tools "$s"; done) " in *" $t "*) ;; *) continue ;; esac
    log_group "$(tool_label "$t")"
    for s in $DEL_SKILLS; do
      has_word "$(skill_tools "$s")" "$t" || continue
      remove_skill "$t" "$s"
    done
  done
  log_group "安裝紀錄與備份"
  drop_skills "$DEL_SKILLS"
  restore_backups
}

delete_mods() {
  local m own="" left
  [ -n "$DEL_MODS" ] || return 0
  log_group "Claude Code mod"
  if ! has_cmd claude; then
    warn "找不到 claude 指令，沒辦法從 Claude Code 移除 mod：$DEL_MODS"
    LOG_MOD_FAILED=$DEL_MODS
    return 0
  fi
  for m in $DEL_MODS; do
    if mod_installed "$m"; then
      run_claude "移除 mod $m " plugin uninstall "$(mod_id "$m")" -s user ||
        { LOG_MOD_FAILED="${LOG_MOD_FAILED:+$LOG_MOD_FAILED }$m"; continue; }
    else
      log_action "[略過]" "$m" "（已不在 Claude Code）"
    fi
    is_external_mod "$m" || fs_remove "$MARKET_DIR/mods/$m"
  done
  # 移除失敗的留在紀錄裡，下次還能再刪
  left=""
  for m in $DEL_MODS; do has_word "$LOG_MOD_FAILED" "$m" || left="${left:+$left }$m"; done
  [ -z "$left" ] || drop_gone_mods "$left" "（拿掉刪除的 mod）"

  for m in $(installed_mods); do
    is_external_mod "$m" || has_word "$left" "$m" || own="${own:+$own }$m"
  done
  if [ -n "$own" ]; then
    write_marketplace "$own"
  elif [ -d "$MARKET_DIR" ]; then
    # 本專案的 mod 都刪光了：marketplace 一起拿掉
    ! market_added || run_claude "移除 marketplace $MARKET_NAME " plugin marketplace remove "$MARKET_NAME" || true
    fs_remove "$MARKET_DIR"
  fi
  # 外部 marketplace：本專案加的、而且上面沒有其他 mod 才拿掉
  UNINST_MODS=$left
  if grep -qxF "market|claude|$EXT_MARKET_NAME" "$MANIFEST_FILE" 2>/dev/null &&
    market_added "$EXT_MARKET_NAME" && ! ext_market_in_use; then
    run_claude "移除 marketplace $EXT_MARKET_NAME " plugin marketplace remove "$EXT_MARKET_NAME" || true
    grep -vxF "market|claude|$EXT_MARKET_NAME" "$MANIFEST_FILE" >"$TMP_DIR/manifest.new" || true
    fs_write "$MANIFEST_FILE" "（拿掉 $EXT_MARKET_NAME 紀錄）" <"$TMP_DIR/manifest.new"
  fi
}

run_delete() {
  local skills mods x reply title
  CANCEL_WHAT="刪除"
  step 1 2 "選擇要刪除的項目"
  [ -f "$MANIFEST_FILE" ] || die "找不到安裝紀錄（$(pretty_path "$MANIFEST_FILE")），沒有可刪除的項目。"
  [ -z "$OPT_TOOLS" ] || warn "只刪部分時會從所有裝過的工具刪除，--tools 不會生效。"
  make_tmp_dir
  skills=$(installed_skills)
  mods=$(installed_mods)
  if [ -z "$skills" ] && [ -z "$mods" ]; then
    info "  安裝紀錄裡沒有 Skill 或 mod，沒有可刪除的項目。"
    return 0
  fi

  if [ -n "$OPT_SKILLS" ] || [ -n "$OPT_MODS" ]; then
    delete_from_args "$skills" "$mods"
  elif [ "$INTERACTIVE" = 1 ] && can_draw_menu; then
    delete_menu "$skills" "$mods"
  else
    die "非互動模式請用 --skills、--mods 指定要刪除的項目，例如：--uninstall --skills=commit --mods=turn-notify"
  fi
  if [ -z "$DEL_SKILLS" ] && [ -z "$DEL_MODS" ]; then
    info "  沒有勾選任何項目，沒有刪除任何東西。"
    return 0
  fi

  for x in $DEL_SKILLS; do info "  ${C_DIM}Skill${C_RESET}  /$x"; done
  for x in $DEL_MODS; do info "  ${C_DIM}mod${C_RESET}    $x"; done
  if has_word "$DEL_SKILLS" init-project || has_word "$DEL_SKILLS" diff-review || has_word "$DEL_SKILLS" handoff; then
    warn "/init-project、/diff-review、/handoff 是必裝的 Skill，刪除後要再跑一次一般安裝才會裝回來。"
  fi
  if [ "$INTERACTIVE" = 1 ] && [ "$DRY_RUN" != 1 ] && [ "$ASSUME_YES" != 1 ]; then
    while :; do
      reply=$(ask "確定要刪除以上項目嗎？[y/N]：" "n")
      case "$reply" in
        y | Y) break ;;
        n | N | "")
          info "已取消，沒有刪除任何東西。"
          return 0
          ;;
        *) warn "請輸入 y 或 n。" ;;
      esac
    done
  fi

  if [ "$DRY_RUN" = 1 ]; then title="將執行的動作"; else title="刪除"; fi
  step 2 2 "$title"
  delete_skills
  delete_mods
  ! has_word "$DEL_MODS" am-report || remove_report_data

  gap
  if [ "$DRY_RUN" = 1 ]; then
    info "${C_BOLD}預演結束，沒有修改任何檔案。${C_RESET}"
  else
    info "${C_BOLD}${C_GREEN}✔ 刪除完成${C_RESET}"
  fi
  if [ -n "$LOG_SKIPPED" ]; then
    info ""
    info "${C_YELLOW}保留的 Skills：${C_RESET}"
    while IFS='|' read -r x title reply; do
      [ -n "$x" ] || continue
      info "  ⏭️  /${title}（$(tool_label "$x")）：$reply"
    done <<EOF
$LOG_SKIPPED
EOF
  fi
  if [ -n "$LOG_MOD_FAILED" ]; then
    info ""
    info "${C_YELLOW}沒有刪乾淨的 mod：${C_RESET}$LOG_MOD_FAILED"
    info "  可以手動執行：claude plugin uninstall <mod>@$MARKET_NAME -s user（外部 mod 是 <mod>@${EXT_MARKET_NAME}）"
  fi
  if [ -n "$KEPT_BACKUPS" ]; then
    info ""
    info "${C_CYAN}安裝時備份的同名 Skills 保留在：${C_RESET}"
    print_paths "$KEPT_BACKUPS" "📦"
  fi
  if [ "$DRY_RUN" = 1 ]; then
    info ""
    info "${C_YELLOW}如要執行，請拿掉 --dry-run 再跑一次${C_RESET}"
  elif [ -n "$DEL_MODS" ]; then
    info ""
    info "重開 Claude Code 後生效；想裝回來，再跑一次一般安裝並勾選即可。"
  fi
}

# ---------------------------------------------------------------------------
# 健康檢查（--doctor）：只讀，不寫任何檔案
# ---------------------------------------------------------------------------

DOC_FAIL=0
DOC_WARN=0

doc_ok() { info "  ${C_GREEN}✔${C_RESET} $*"; }
doc_warn() {
  info "  ${C_YELLOW}⚠${C_RESET} $*"
  DOC_WARN=$((DOC_WARN + 1))
}
doc_fail() {
  info "  ${C_RED}✗${C_RESET} $*"
  DOC_FAIL=$((DOC_FAIL + 1))
}
doc_hint() { info "    ${C_DIM}$*${C_RESET}"; }

# plugin_enabled <id>：claude plugin list --json 裡這個 plugin 的 enabled 值（true／false；找不到印空字串）
plugin_enabled() {
  printf '%s\n' "$CLAUDE_PLUGINS" | awk -v id="\"$1\"" '
    index($0, "\"id\"") > 0 { hit = index($0, id) > 0; next }
    hit && index($0, "\"enabled\"") > 0 { v = $0; sub(/.*"enabled"[ \t]*:[ \t]*/, "", v); sub(/[ \t,].*/, "", v); print v; exit }'
}

# json_shape_ok <檔案>：粗檢是否為單一 JSON 物件（第一個非空字元是 {、最後一個是 }）
json_shape_ok() {
  tr -d ' \t\r\n' <"$1" | grep -q '^{.*}$'
}

doctor_rules() {
  local t file state
  for t in $1; do
    file=$(tool_rule_file "$t")
    state=$(marker_state "$file")
    case "$state" in
      replace) doc_ok "$(tool_label "$t") 規則區塊完整：$(pretty_path "$file")" ;;
      new) doc_fail "$(tool_label "$t") 找不到規則檔：$(pretty_path "$file")" && doc_hint "重新安裝：bash setup.sh --update" ;;
      append) doc_fail "$(tool_label "$t") 規則檔沒有 WORKFLOW 區塊：$(pretty_path "$file")" && doc_hint "重新安裝：bash setup.sh --update" ;;
      corrupt) doc_fail "$(tool_label "$t") WORKFLOW 標記損毀：$(pretty_path "$file")" && doc_hint "$MARK_START 與 $MARK_END 必須各只有一行、各自獨佔一行且 START 在前" ;;
      *) doc_fail "$(tool_label "$t") 規則檔無法讀取：$(pretty_path "$file")" ;;
    esac
  done
}

doctor_skills() {
  local t s dir missing
  for t in $1; do
    missing=""
    for s in $2; do
      dir="$(tool_skills_dir "$t")/$s"
      [ "$(skill_state "$dir")" = ours ] || missing="${missing:+$missing }$s"
    done
    if [ -z "$missing" ]; then
      doc_ok "$(tool_label "$t") Skills 都在（$(printf '%s' "$2" | wc -w | tr -d ' ') 個）"
    else
      doc_warn "$(tool_label "$t") 少了 Skill：$missing"
      # 更新不會補回少掉的項目，要用一般安裝指定工具與 Skill
      doc_hint "你自己刪的可以不理；要補回來（--update 不會補）：bash setup.sh --tools=$t --skills=$(printf '%s' "$missing" | tr ' ' ',')"
    fi
  done
}

doctor_mods() {
  local mods=$1 m state out
  [ -n "$mods" ] || return 0
  if ! has_cmd claude; then
    doc_warn "找不到 claude 指令，略過 mod 檢查"
    return 0
  fi
  doc_ok "Claude Code $(claude --version 2>/dev/null </dev/null | awk '{ print $1; exit }')"
  load_claude_lists
  for m in $mods; do
    state=""
    [ "$CLAUDE_PLUGINS" = "?" ] || state=$(plugin_enabled "$(mod_id "$m")")
    if [ "$m" = secret-guard ] && [ -z "$state" ] && [ -n "$(plugin_enabled "env-guard@$MARKET_NAME")" ]; then
      doc_warn "secret-guard 還是舊版的 env-guard"
      doc_hint "更新後會自動換成 secret-guard：bash setup.sh --update"
      continue
    fi
    if [ "$CLAUDE_PLUGINS" != "?" ] && [ -z "$state" ]; then
      doc_warn "$m 沒有安裝在 Claude Code"
      doc_hint "你自己移除的可以不理；要裝回來：再跑一次一般安裝並勾選"
      continue
    fi
    # 外部 mod 的檔案由 Claude Code 管理，只看有沒有裝、有沒有啟用
    if is_external_mod "$m"; then
      if [ "$state" = false ]; then doc_warn "$m 已停用（外部 mod）"; else doc_ok "$m 正常（外部 mod）"; fi
      continue
    fi
    if [ ! -d "$MARKET_DIR/mods/$m" ]; then
      doc_fail "$m 的檔案不見了：$(pretty_path "$MARKET_DIR/mods/$m")"
      doc_hint "重新安裝：bash setup.sh --update"
      continue
    fi
    if ! out=$(claude plugin validate "$MARKET_DIR/mods/$m" 2>&1 </dev/null); then
      doc_fail "$m 跟目前的 Claude Code 不相容"
      # 只取「Found N error」區段裡的 ❯ 行（前 2 行；上架目錄的檢查不算），路徑縮成 ~，太長截斷
      printf '%s\n' "$out" | awk '/Found [0-9]+ error/ { on = 1; next } on && /^(Validating|Plugin directory|[⚠✘✔])/ { on = 0 } on && /❯/ { sub(/^[ \t]*❯[ \t]*/, ""); print; if (++n == 2) exit }' |
        while IFS= read -r line; do
          line=${line//$HOME/\~}
          [ "${#line}" -le 160 ] || line="${line:0:157}..."
          doc_hint "$line"
        done
      doc_hint "先試更新：bash setup.sh --update；還是不行請回報 issue"
      continue
    fi
    if [ "$state" = false ]; then
      doc_warn "$m 已停用（檔案正常）"
    else
      doc_ok "$m 正常"
    fi
  done
}

doctor_configs() {
  local f="$CONFIG_DIR/theme.json"
  if [ -f "$f" ]; then
    if json_shape_ok "$f" && grep -Eq '"theme"[[:space:]]*:[[:space:]]*"(auto|mocha|latte)"' "$f"; then
      doc_ok "theme.json 格式正確"
    else
      doc_fail "theme.json 格式不對：$(pretty_path "$f")"
      doc_hint '應該寫成 {"theme": "auto"}（或 "mocha"、"latte"）；寫錯時 mod 會改用預設值'
    fi
  fi
  f="$CONFIG_DIR/notify.json"
  if [ -f "$f" ]; then
    if json_shape_ok "$f" &&
      ! grep -Eq '"seconds"[[:space:]]*:[[:space:]]*[^0-9[:space:]]' "$f" &&
      ! grep -Eq '"enabled"[[:space:]]*:[[:space:]]*[^tf[:space:]]' "$f"; then
      doc_ok "notify.json 格式正確"
    else
      doc_fail "notify.json 格式不對：$(pretty_path "$f")"
      doc_hint '應該寫成 {"seconds": 60} 或 {"enabled": false}；寫錯時通知會改用預設值'
    fi
  fi
}

run_doctor() {
  local tools skills mods ver
  step 1 1 "健康檢查（只讀，不會修改任何檔案）"
  if [ ! -f "$MANIFEST_FILE" ]; then
    doc_fail "找不到安裝紀錄：$(pretty_path "$MANIFEST_FILE")"
    doc_hint "還沒安裝，或已經移除；安裝請拿掉 --doctor 再跑一次"
  else
    ver=$(manifest_field version)
    if [ "$ver" = "$VERSION" ]; then
      doc_ok "已安裝版本 ${ver}"
    else
      doc_warn "已安裝版本 ${ver:-（未知）}，最新是 ${VERSION}"
      doc_hint "更新：$(setup_cmd --update)"
    fi
    resolve_choices "$(manifest_field tools)" "$ALL_TOOLS" 0
    tools=$CHOICES
    resolve_choices "$(manifest_field skills)" "$REQUIRED_SKILLS $OPTIONAL_SKILLS" 0
    skills=$CHOICES
    resolve_choices "$(rename_mods "$(manifest_field mods)")" "$ALL_MODS" 0
    mods=$CHOICES
    doctor_rules "$tools"
    doctor_skills "$tools" "$skills"
    doctor_mods "$mods"
  fi
  doctor_configs

  if [ -f "$MANIFEST_FILE" ]; then
    gap
    print_config_hint
  fi
  gap
  if [ "$DOC_FAIL" -gt 0 ]; then
    local more=""
    [ "$DOC_WARN" = 0 ] || more="、$DOC_WARN 個提醒"
    info "${C_RED}${C_BOLD}有 $DOC_FAIL 個問題${C_RESET}${more}，照上面的提示處理後再跑一次 --doctor。"
    return 1
  fi
  if [ "$DOC_WARN" -gt 0 ]; then
    info "${C_GREEN}${C_BOLD}沒有問題${C_RESET}，有 $DOC_WARN 個提醒。"
  else
    info "${C_GREEN}${C_BOLD}一切正常 ✔${C_RESET}"
  fi
}

# ---------------------------------------------------------------------------
# 設定選單（--config）：主題、通知、開關 mod。先問完全部，最後才一起寫入
# ---------------------------------------------------------------------------

# json_value <檔案> <鍵>：粗略取出 "鍵": 值 的值（字串去掉引號）；檔案不存在或沒有這個鍵印空字串
json_value() {
  [ -f "$1" ] || return 0
  tr -d '\r\n' <"$1" | grep -Eo "\"$2\"[[:space:]]*:[[:space:]]*(\"[^\"]*\"|[^,}[:space:]]+)" |
    head -n 1 | sed -E 's/^[^:]*:[[:space:]]*//; s/^"//; s/"$//' || true
}

has_word() {
  case " $1 " in *" $2 "*) return 0 ;; esac
  return 1
}

# 已安裝的 mod 裡有沒有任一個在清單中
any_mod_in() {
  local m
  for m in $1; do
    ! has_word "$2" "$m" || return 0
  done
  return 1
}

# --config 的選單：先建好 RADIO_TITLES、MENU_LABELS 等（用 radio_add），再呼叫 config_pick。
# 能畫選單就用方向鍵選；終端機畫不出來或高度不夠，就逐組列出編號讓你輸入
config_pick() {
  local rows=$((${#MENU_LABELS[@]} + ${#RADIO_TITLES[@]} + 2)) h
  h=$(tput lines 2>/dev/null || echo 0)
  case "$h" in "" | *[!0-9]*) h=0 ;; esac
  if can_draw_menu && { [ "$h" = 0 ] || [ "$rows" -lt "$h" ]; }; then
    radio_menu
    info ""
    return 0
  fi
  local g=0 i k a n=${#MENU_LABELS[@]}
  while [ "$g" -lt "${#RADIO_TITLES[@]}" ]; do
    info "  $(radio_title "$g")"
    i=0
    k=0
    while [ "$i" -lt "$n" ]; do
      if [ "${RADIO_GROUP[$i]}" = "$g" ]; then
        k=$((k + 1))
        if [ "${MENU_STATE[$i]}" = 1 ]; then a=" ${C_GREEN}← 目前${C_RESET}"; else a=""; fi
        info "    [$k] ${MENU_LABELS[$i]}$a"
      fi
      i=$((i + 1))
    done
    while :; do
      a=$(ask "    輸入編號，直接按 Enter 保留目前，q 取消：" "")
      case "$a" in
        "") break ;;
        q | Q) cancel_install ;;
        *[!0-9]*) warn "請輸入 1 到 $k" ;;
        *)
          if [ "$a" -ge 1 ] && [ "$a" -le "$k" ]; then
            radio_set "$g" "$a"
            break
          fi
          warn "請輸入 1 到 $k"
          ;;
      esac
    done
    g=$((g + 1))
  done
  info ""
}

# radio_set <組別> <組內第幾項，從 1 起算>：選這一項、同組其他項取消
radio_set() {
  local i=0 k=0 n=${#MENU_LABELS[@]}
  while [ "$i" -lt "$n" ]; do
    if [ "${RADIO_GROUP[$i]}" = "$1" ]; then
      k=$((k + 1))
      if [ "$k" = "$2" ]; then MENU_STATE[$i]=1; else MENU_STATE[$i]=0; fi
    fi
    i=$((i + 1))
  done
}

# config_section <標題> <說明>：每一區設定的標題列
config_section() {
  info "  ${C_BOLD}${C_CYAN}▍${C_RESET}${C_BOLD}$1${C_RESET}  ${C_DIM}$2${C_RESET}"
}

config_menu_reset() {
  RADIO_TITLES=()
  RADIO_HINTS=()
  MENU_LABELS=()
  MENU_STATE=()
  RADIO_GROUP=()
  RADIO_VALUES=()
}

# config_rules：規則範圍；改了就在寫入階段重寫各工具全域規則的 WORKFLOW 區塊
config_rules() {
  local installed
  RULES_CHANGED=0
  resolve_rule_options
  OLD_RULE_SCOPE=$RULE_SCOPE
  OLD_RULE_ADDONS=$RULE_ADDONS
  config_section "全域規則" "三個工具共用，改完開新對話生效"
  installed=$(manifest_field version)
  if [ "$installed" != "$VERSION" ]; then
    info "    ${C_DIM}已安裝 ${installed:-（未知版本）}，這份 setup.sh 是 ${VERSION}，版本不同時不在這裡改，以免規則跟 Skills 版本不一致。${C_RESET}"
    info "    ${C_DIM}請改用：bash setup.sh --update --rules=full|core --rule-addons=ui-render|none${C_RESET}"
    info ""
    return 0
  fi
  config_menu_reset
  rule_scope_details
  radio_add_rule_scope
  config_pick
  rule_options_from_menu
  [ "$RULE_SCOPE" = "$OLD_RULE_SCOPE" ] && [ "$RULE_ADDONS" = "$OLD_RULE_ADDONS" ] || RULES_CHANGED=1
}

config_theme() {
  local cur
  cur=$(json_value "$CONFIG_DIR/theme.json" theme)
  case "$cur" in mocha | latte | auto) ;; *) cur=auto ;; esac
  config_section "配色" "畫面類 mod 共用"
  config_menu_reset
  RADIO_TITLES=("配色")
  radio_add 0 auto "自動 ${C_DIM}跟著 Claude Code 的 /theme${C_RESET}" "$cur"
  radio_add 0 mocha "深色 ${C_DIM}固定 Catppuccin Mocha${C_RESET}" "$cur"
  radio_add 0 latte "淺色 ${C_DIM}固定 Catppuccin Latte${C_RESET}" "$cur"
  config_pick
  NEW_THEME=$(radio_value 0)
  [ "$NEW_THEME" != "$cur" ] || NEW_THEME=""
}

# notify.json 目前的值放在 N_*，選完由 notify_json 組回去
notify_load() {
  local f="$CONFIG_DIR/notify.json"
  N_ENABLED=true
  [ "$(json_value "$f" enabled)" != false ] || N_ENABLED=false
  N_SECS=$(json_value "$f" seconds)
  case "$N_SECS" in "" | *[!0-9]*) N_SECS=60 ;; *) N_SECS=$((10#$N_SECS)) ;; esac
  NOTIFY_BEFORE=$(notify_json)
}

notify_json() { printf '{"enabled": %s, "seconds": %s}' "$N_ENABLED" "$N_SECS"; }

# radio_add_numbers <組別> <目前的值> <值:說明>…：數字選項；目前的值不在清單裡就補一項「目前」
radio_add_numbers() {
  local g=$1 cur=$2 x v found=0
  shift 2
  for x in "$@"; do
    v=${x%%:*}
    [ "$v" != "$cur" ] || found=1
    radio_add "$g" "$v" "${x#*:}" "$cur"
  done
  [ "$found" = 1 ] || [ -z "$cur" ] || radio_add "$g" "$cur" "$cur ${C_DIM}目前的設定${C_RESET}" "$cur"
}

config_notify() {
  local cur
  if [ "$N_ENABLED" = false ]; then cur=off; else cur=$N_SECS; fi
  config_section "turn-notify 通知" "一輪做超過門檻秒數才通知；有失敗一律通知"
  config_menu_reset
  RADIO_TITLES=("通知門檻")
  radio_add_numbers 0 "$([ "$cur" = off ] || echo "$cur")" \
    "30:30 秒" "60:60 秒 ${C_DIM}預設${C_RESET}" "120:2 分鐘" "300:5 分鐘" "600:10 分鐘"
  radio_add 0 off "關閉通知" "$cur"
  config_pick
  cur=$(radio_value 0)
  if [ "$cur" = off ]; then N_ENABLED=false; else N_ENABLED=true; N_SECS=$cur; fi
}

config_report() {
  local cur
  cur=$(json_value "$CONFIG_DIR/report.json" keepDays)
  case "$cur" in "" | *[!0-9]* | 0) cur=90 ;; *) cur=$((10#$cur)) ;; esac
  config_section "am-report 報告保留天數" "超過的存檔報告自動刪除，記帳資料不受影響"
  config_menu_reset
  RADIO_TITLES=("保留天數")
  radio_add_numbers 0 "$cur" "7:7 天" "30:30 天" "90:90 天 ${C_DIM}預設${C_RESET}" "180:180 天" "365:1 年"
  config_pick
  NEW_REPORT="{\"keepDays\": $(radio_value 0)}"
  [ "$NEW_REPORT" != "{\"keepDays\": $cur}" ] || NEW_REPORT=""
}

# 寫入階段：用新的規則範圍重新產生全域規則，只替換各工具規則檔裡的 WORKFLOW 區塊
apply_rule_options() {
  local t
  resolve_choices "$(manifest_field tools)" "$ALL_TOOLS" 0
  SELECTED_TOOLS=$CHOICES
  SELECTED_SKILLS=""
  SELECTED_MODS=""
  MODE=update
  stage_files
  check_rule_files
  for t in $SELECTED_TOOLS; do
    log_group "$(tool_label "$t")"
    write_rule_block "$t"
  done
  log_group "安裝紀錄"
  awk -v rs="$RULE_SCOPE" -v ra="$RULE_ADDONS" '
    index($0, "report=") == 1 { next }  # 舊版的回報長度設定，已移除
    !ds && index($0, "rules=") == 1 { print "rules=" rs; ds = 1; next }
    !da && index($0, "rule_addons=") == 1 { print "rule_addons=" ra; da = 1; next }
    { print }
    END { if (!ds) print "rules=" rs; if (!da) print "rule_addons=" ra }' \
    "$MANIFEST_FILE" >"$TMP_DIR/manifest.new"
  fs_write "$MANIFEST_FILE" "（規則範圍 ${RULE_SCOPE}，可選規則：$(rule_addons_text)）" <"$TMP_DIR/manifest.new"
}

# mod 自己的設定：Claude Code 存在 settings.json 的 pluginConfigs，用 claude plugin configure 讀寫。
# opt_load 讀出目前的值（--json 的 inputs 物件）；選完用 opt_set 記下有改的鍵，整理成 NEW_OPTIONS 的一行「mod|JSON」
opt_load() {
  OPT_INPUTS=$(claude plugin configure "$(mod_id "$1")" --json 2>/dev/null </dev/null | tr -d '\r\n' |
    sed -n 's/.*"inputs"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p') || OPT_INPUTS=""
  OPT_CHANGES=""
}

# opt_get <鍵> <預設值>：目前的值；沒設定過就是預設值
opt_get() {
  local v
  v=$(printf '%s' "$OPT_INPUTS" | grep -Eo "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" |
    sed -E 's/^[^:]*:[[:space:]]*"//; s/"$//' | head -n 1) || v=""
  printf '%s' "${v:-$2}"
}

# opt_set <鍵> <原本的值> <新的值>：有改才記下（值一律是字串，claude plugin configure 會照設定型別轉換）
opt_set() {
  local v=$3
  [ "$v" != "$2" ] || return 0
  v=${v//\\/\\\\}
  v=${v//\"/\\\"}
  OPT_CHANGES="${OPT_CHANGES:+$OPT_CHANGES, }\"$1\": \"$v\""
}

# radio_add_switch <組別> <目前 true|false> <預設 true|false>
radio_add_switch() {
  local on="" off=""
  if [ "$3" = true ]; then on=" ${C_DIM}預設${C_RESET}"; else off=" ${C_DIM}預設${C_RESET}"; fi
  radio_add "$1" true "開$on" "$2"
  radio_add "$1" false "關$off" "$2"
}

# opt_ask <鍵> <標題> <目前的值> <說明> <例子>：文字設定（逗號分隔），直接按 Enter 保留
opt_ask() {
  local v
  info "  ${C_BOLD}$2${C_RESET}  ${C_DIM}$4${C_RESET}"
  info "    ${C_DIM}目前${C_RESET}  ${3:-${C_DIM}（空白）${C_RESET}}"
  info "    ${C_DIM}例如${C_RESET}  ${C_DIM}$5${C_RESET}"
  v=$(ask "    ${C_CYAN}❯${C_RESET} 新的值 ${C_DIM}（逗號分隔；Enter 保留，q 取消）${C_RESET}：" "")
  case "$v" in
    "") return 0 ;;
    q | Q) cancel_install ;;
  esac
  opt_set "$1" "$3" "$v"
}

# config_options <mod>：一個 mod 的設定區；選項名稱、預設值跟 mods/<mod>/.claude-plugin/plugin.json 一致
config_options() {
  local m=$1 a b c d s
  opt_load "$m"
  config_menu_reset
  case "$m" in
    blast-radius)
      config_section "blast-radius 設定" "危險指令前先問"
      a=$(opt_get checkInstalls false)
      RADIO_TITLES=("安裝套件、管線執行下載的腳本前也詢問")
      radio_add_switch 0 "$a" false
      config_pick
      opt_set checkInstalls "$a" "$(radio_value 0)"
      ;;
    secret-guard)
      config_section "secret-guard 設定" "金鑰不外流"
      a=$(opt_get redactOutput true)
      b=$(opt_get useGitleaks true)
      c=$(opt_get checkPrompts true)
      s=$(opt_get trustedFiles "")
      RADIO_TITLES=("工具輸出裡的金鑰先遮掉" "有裝 gitleaks 就一起掃描" "檢查你自己送出的訊息")
      RADIO_HINTS=("其他工具輸出裡的金鑰遮掉才給 AI 看" "加上 gitleaks 的偵測規則，只在本機執行" "你的訊息帶到金鑰或機密檔時，送出前先問")
      radio_add_switch 0 "$a" true
      radio_add_switch 1 "$b" true
      radio_add_switch 2 "$c" true
      config_pick
      opt_set redactOutput "$a" "$(radio_value 0)"
      opt_set useGitleaks "$b" "$(radio_value 1)"
      opt_set checkPrompts "$c" "$(radio_value 2)"
      opt_ask trustedFiles "不用詢問的檔案" "$s" "不含真機密的檔案，碰到時不再先問" ".env.test, certs/dev.pem"
      ;;
    context-guard)
      config_section "context-guard 設定" "大檔與長輸出不整包進上下文"
      a=$(opt_get readGuard true)
      b=$(opt_get readLimitKb 16)
      c=$(opt_get trimOutput true)
      d=$(opt_get trimKb 8)
      s=$(opt_get mcpServers "")
      RADIO_TITLES=("整份讀大檔先擋一次" "讀檔門檻" "縮短長輸出" "輸出門檻")
      RADIO_HINTS=("AI 沒指定範圍讀大檔時，先給大小和大綱，讓它只讀需要的段落"
        "檔案超過這個大小，整份讀取才會被擋"
        "長 log 只給 AI 第一個錯誤、開頭和結尾，全文另存可補看"
        "指令輸出超過這個大小才縮（git diff 至少 32 KB）")
      radio_add_switch 0 "$a" true
      radio_add_numbers 1 "$b" "8:8 KB" "16:16 KB ${C_DIM}預設${C_RESET}" "32:32 KB" "64:64 KB"
      radio_add_switch 2 "$c" true
      radio_add_numbers 3 "$d" "4:4 KB" "8:8 KB ${C_DIM}預設${C_RESET}" "16:16 KB" "32:32 KB"
      config_pick
      opt_set readGuard "$a" "$(radio_value 0)"
      opt_set readLimitKb "$b" "$(radio_value 1)"
      opt_set trimOutput "$c" "$(radio_value 2)"
      opt_set trimKb "$d" "$(radio_value 3)"
      opt_ask mcpServers "也要縮短輸出的 MCP" "$s" "這些 MCP 的輸出也縮短；只比對名稱，不會安裝 MCP" "playwright, figma"
      ;;
    auto-check)
      config_section "auto-check 設定" "改完程式自動檢查"
      a=$(opt_get runTests true)
      b=$(opt_get timeoutSec 300)
      RADIO_TITLES=("也自動跑測試" "每個指令的時間上限")
      RADIO_HINTS=("關掉就只自動排版、跑 lint 和型別檢查，測試由 AI 自己跑"
        "超過就停掉那個指令，只告訴你，不叫 AI 處理")
      radio_add_switch 0 "$a" true
      radio_add_numbers 1 "$b" "60:1 分鐘" "120:2 分鐘" "300:5 分鐘 ${C_DIM}預設${C_RESET}" "600:10 分鐘"
      config_pick
      opt_set runTests "$a" "$(radio_value 0)"
      opt_set timeoutSec "$b" "$(radio_value 1)"
      ;;
  esac
  info ""
  [ -z "$OPT_CHANGES" ] || NEW_OPTIONS="${NEW_OPTIONS}${m}|{${OPT_CHANGES}}
"
}

# claude_configure <mod> <JSON>：把改過的設定交給 Claude Code 寫入
claude_configure() {
  local id out
  id=$(mod_id "$1")
  log_action "[執行]" "claude plugin configure $id --values-stdin  $2"
  [ "$DRY_RUN" = 1 ] && return 0
  if out=$(printf '%s' "$2" | claude plugin configure "$id" --values-stdin 2>&1); then
    return 0
  fi
  warn "設定 $1 失敗：$(printf '%s' "$out" | tail -n 3)"
  return 1
}

# 已安裝的 mod 用核取方塊開關；結果放在 MOD_TOGGLES（每項 enable:名稱 或 disable:名稱）
config_mods() {
  local mods=$1 m i=0 was picked
  MOD_TOGGLES=""
  load_claude_lists
  if [ "$CLAUDE_PLUGINS" = "?" ]; then
    warn "讀不到 Claude Code 的 plugin 清單，略過開關 mod"
    return 0
  fi
  if ! can_draw_menu; then
    info "  ${C_DIM}這個終端機畫不出選單，開關 mod 請在 Claude Code 輸入 /plugin${C_RESET}"
    return 0
  fi
  config_section "啟用哪些 mod" "打勾＝啟用；停用後檔案還在，之後可再打開"
  MENU_LABELS=()
  MENU_STATE=()
  for m in $mods; do
    MENU_LABELS[$i]="$(printf '%-16s' "$m") ${C_DIM}$(mod_desc "$m")${C_RESET}"
    if [ "$(plugin_enabled "$(mod_id "$m")")" = false ]; then MENU_STATE[$i]=0; else MENU_STATE[$i]=1; fi
    i=$((i + 1))
  done
  MENU_ALL=1
  checkbox_menu
  i=0
  for m in $mods; do
    was=1
    [ "$(plugin_enabled "$(mod_id "$m")")" != false ] || was=0
    picked=0
    ! has_word "$MENU_PICKED" "$((i + 1))" || picked=1
    if [ "$was" = 1 ] && [ "$picked" = 0 ]; then MOD_TOGGLES="${MOD_TOGGLES:+$MOD_TOGGLES }disable:$m"; fi
    if [ "$was" = 0 ] && [ "$picked" = 1 ]; then MOD_TOGGLES="${MOD_TOGGLES:+$MOD_TOGGLES }enable:$m"; fi
    i=$((i + 1))
  done
  info ""
}

run_config() {
  local mods x m json changed=0 mod_changed=0
  NEW_THEME=""
  NEW_OPTIONS=""
  NEW_NOTIFY=""
  NEW_REPORT=""
  MOD_TOGGLES=""
  RULES_CHANGED=0
  CANCEL_WHAT="設定"
  step 1 2 "選擇設定（已選好目前的值，不需要改就直接按 Enter）"
  [ "$INTERACTIVE" = 1 ] ||
    die "--config 需要在終端機互動執行；也可以手動編輯 $(pretty_path "$CONFIG_DIR") 裡的 theme.json、notify.json、report.json，mod 細項用 claude plugin configure，規則範圍和可選規則用 --update --rules=…、--rule-addons=…。"
  [ -f "$MANIFEST_FILE" ] || die "找不到安裝紀錄（$(pretty_path "$MANIFEST_FILE")），請先安裝。"
  resolve_choices "$(rename_mods "$(manifest_field mods)")" "$ALL_MODS" 0
  mods=$CHOICES
  [ -z "$mods" ] || has_cmd claude || die "找不到 claude 指令，無法設定 mod。"

  gap
  config_rules
  if [ -n "$mods" ]; then
    ! any_mod_in "$mods" "$MODS_WITH_THEME" || config_theme
    if has_word "$mods" turn-notify; then
      notify_load
      config_notify
      [ "$(notify_json)" = "$NOTIFY_BEFORE" ] || NEW_NOTIFY=$(notify_json)
    fi
    ! has_word "$mods" am-report || config_report
    for m in $MODS_WITH_OPTIONS; do
      ! has_word "$mods" "$m" || config_options "$m"
    done
    config_mods "$mods"
  else
    info "  ${C_DIM}沒有安裝 mod，只有全域規則可以設定。要加裝 mod，請再跑一次一般安裝並在選單勾選。${C_RESET}"
  fi

  if [ "$DRY_RUN" = 1 ]; then x="將執行的動作"; else x="寫入設定"; fi
  step 2 2 "$x"
  if [ "$RULES_CHANGED" = 1 ]; then
    apply_rule_options
    changed=1
  fi
  if [ -n "$NEW_THEME$NEW_NOTIFY$NEW_REPORT$NEW_OPTIONS$MOD_TOGGLES" ]; then
    log_group "mod 設定"
    mod_changed=1
    changed=1
  fi
  [ -z "$NEW_THEME" ] ||
    printf '{"theme": "%s"}\n' "$NEW_THEME" | fs_write "$CONFIG_DIR/theme.json" "（配色 ${NEW_THEME}）"
  [ -z "$NEW_NOTIFY" ] || printf '%s\n' "$NEW_NOTIFY" | fs_write "$CONFIG_DIR/notify.json"
  [ -z "$NEW_REPORT" ] || printf '%s\n' "$NEW_REPORT" | fs_write "$CONFIG_DIR/report.json"
  while IFS='|' read -r m json; do
    [ -z "$m" ] || claude_configure "$m" "$json" || true
  done <<OPTIONS
$NEW_OPTIONS
OPTIONS
  for x in $MOD_TOGGLES; do
    run_claude "${x%%:*} ${x#*:} " plugin "${x%%:*}" "$(mod_id "${x#*:}")" -s user || true
  done
  gap
  if [ "$changed" = 0 ]; then
    info "沒有任何變更。"
  elif [ "$DRY_RUN" = 1 ]; then
    info "${C_YELLOW}預演結束，沒有寫入任何檔案。${C_RESET}"
  else
    info "${C_GREEN}${C_BOLD}完成 ✔${C_RESET}"
    [ "$RULES_CHANGED" = 0 ] || info "  全域規則：開新對話生效（Claude Code、Antigravity、Codex 都一樣）"
    [ "$mod_changed" = 0 ] || info "  mod 設定：重開 Claude Code 對話，或在對話裡輸入 /reload-plugins 生效"
  fi
}

# ---------------------------------------------------------------------------
# 參數解析
# ---------------------------------------------------------------------------

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --uninstall) MODE="uninstall" ;;
      --update) MODE="update" ;;
      --doctor) MODE="doctor" ;;
      --delete)
        # 舊參數：已併入 --uninstall，保留相容
        MODE="uninstall"
        UNINST_PARTIAL=1
        ;;
      --config) MODE="config" ;;
      --dry-run) DRY_RUN=1 ;;
      --yes | -y) ASSUME_YES=1 ;;
      --force) FORCE=1 ;;
      --tools=*) OPT_TOOLS=${1#--tools=} ;;
      --skills=*) OPT_SKILLS=${1#--skills=} ;;
      --mods=*) OPT_MODS=${1#--mods=} ;;
      --rules=*)
        OPT_RULES=${1#--rules=}
        case "$OPT_RULES" in full | core) ;; *) die "--rules 只能是 full 或 core，收到：「${OPT_RULES}」。" ;; esac
        ;;
      --rule-addons=*)
        OPT_RULE_ADDONS=${1#--rule-addons=}
        OPT_RULE_ADDONS_SET=1
        if [ "$OPT_RULE_ADDONS" = none ]; then
          OPT_RULE_ADDONS=""
        else
          resolve_choices "$OPT_RULE_ADDONS" "$ALL_RULE_ADDONS" 0
          [ -z "$INVALID_CHOICES" ] && [ -n "$CHOICES" ] ||
            die "--rule-addons 有不認得的規則：「${INVALID_CHOICES:-$OPT_RULE_ADDONS}」。可用的有：$(printf '%s' "$ALL_RULE_ADDONS" | sed 's/ /、/g')，或填 none 全部不加。"
        fi
        ;;
      --ref=*)
        VERSION=${1#--ref=}
        case "$VERSION" in
          "" | -* | *[!A-Za-z0-9._/-]* | *..*) die "--ref 的值不合法：「${VERSION}」。請填 tag 或分支名稱，例如 --ref=main。" ;;
        esac
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *)
        err "不認得的參數：$1"
        printf '\n' >&2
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
  setup_colors

  banner
  if [ "$DRY_RUN" = 1 ]; then
    info "  ${C_YELLOW}🔍 預演模式：以下動作都不會真的執行${C_RESET}"
  fi

  # 步驟：安裝 [1/3] 偵測與選擇 → [2/3] 安裝內容 → [3/3] 寫入；更新 [1/2] 更新內容 → [2/2] 寫入
  case "$MODE" in
    uninstall)
      run_uninstall
      return 0
      ;;
    doctor)
      run_doctor
      return $?
      ;;
    config)
      run_config
      return 0
      ;;
    update)
      step 1 2 "更新內容（沿用上次的選擇）"
      load_manifest
      ;;
    *)
      step 1 3 "偵測與選擇"
      detect_tools
      # 互動選單本身會列出偵測狀態，其他情況才另外印
      if [ "$INTERACTIVE" != 1 ] || [ -n "$OPT_TOOLS" ] || { [ -z "$DETECTED_TOOLS" ] && [ "$FORCE" != 1 ]; }; then
        print_detection
      fi
      select_tools
      select_skills
      select_mods
      select_rule_options
      step 2 3 "安裝內容"
      ;;
  esac
  print_selection

  # 階段 1：全部下載並渲染成功，才進入階段 2 寫入
  stage_files
  install_files
}

if [ "${WORKFLOW_SOURCE_ONLY:-}" != 1 ]; then
  main "$@"
fi
