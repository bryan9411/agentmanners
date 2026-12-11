import { update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { tally } from './stats'

// 專案有 .codegraph/ 時，Claude 這一輪還沒用過 codegraph 就要全專案搜尋程式碼，先擋一次並提醒。
// 擋過一次後同一輪再搜就放行：找字面字串（錯誤訊息、i18n key、設定值）或 codegraph 查不到時不會卡住。
// 這是行為上的提醒，終端機與桌面版的 Code 分頁都會生效。

// 這一輪擋下幾次：turn-cards 讀來顯示在每輪結尾的分隔線
const BLOCKED = { plugin: 'codegraph-guard', key: 'blocked' } as const

// 每個 agent（主對話、子代理）各自記錄這一輪的狀態
type Turn = { usedCodegraph: boolean; reminded: boolean }

// 指令開頭 `cd <dir> &&` 的目的地：搜的是另一個 repo 時，要看那個 repo 有沒有索引
export function cdTarget(command: string): string | null {
  const m = /^\s*cd\s+(["']?)([^"'\s;&|]+)\1\s*(&&|;)/.exec(command)
  return m ? m[2] : null
}

// 專案的 .codegraph/ 所在資料夾：從 start（預設目前資料夾）往上找；沒有就是 null
// 要有 codegraph.db 才算索引：~/.codegraph 是 codegraph 本身的安裝資料夾，不能當成專案索引
async function codegraphRoot(
  $: EngineInterface,
  cache: Map<string, string | null>,
  start?: string | null
): Promise<string | null> {
  const base = await $.session.cwd()
  // cd ~/x、cd $HOME/x 要先換成家目錄，否則會被當成相對路徑而找不到索引
  if (start && /^(~|\$HOME\b|\$\{HOME\})(\/|$)/.test(start)) {
    const home = ((await $.env.get('HOME').catch(() => undefined)) ?? '').replace(/\/+$/, '')
    if (home) start = start.replace(/^(~|\$HOME\b|\$\{HOME\})/, home)
  }
  const cwd = !start ? base : start.startsWith('/') ? start : `${base}/${start}`
  const cached = cache.get(cwd)
  if (cached !== undefined) return cached
  let dir = cwd
  let found: string | null = null
  for (;;) {
    try {
      if (await $.fs.exists(`${dir}/.codegraph/codegraph.db`)) {
        found = dir
        break
      }
    } catch {
      break
    }
    const parent = dir.replace(/\/[^/]+$/, '')
    if (parent === dir || parent === '') break
    dir = parent
  }
  cache.set(cwd, found)
  return found
}

// 有沒有用到 codegraph：MCP 工具，或 Bash 跑 codegraph 指令
function isCodegraph(tool: string, command: unknown): boolean {
  if (/codegraph/i.test(tool)) return true
  return tool === 'Bash' && typeof command === 'string' && /(^|[\s;&|(])codegraph\s/.test(command)
}

// 看起來是在找字面字串（中文、引號裡有空白），這種本來就該直接搜尋
function looksLiteral(text: string): boolean {
  return /[　-鿿＀-￯]/.test(text) || /(["'])[^"']*\s[^"']*\1/.test(text)
}

// 不是專案原始碼的路徑：套件、建置產物、點開頭的資料夾（.git、.husky…）、設定檔與文件
const NON_SOURCE =
  /(^|\/)(node_modules|dist|build|coverage|vendor|\.[^./][^/]*)(\/|$)|\.(json|ya?ml|toml|ini|md|txt|lock|log)$|\.config\.[cm]?[jt]s$/

// 搜尋的路徑全都不是原始碼時，codegraph 本來就查不到，不用提醒
function onlyNonSource(words: string[]): boolean {
  const args = words.filter(w => !w.startsWith('-'))
  const paths = args.slice(1).map(w => w.replace(/^["']|["']$/g, ''))
  return paths.length > 0 && paths.every(p => NON_SOURCE.test(p))
}

// 這段 Bash 是不是「全專案搜尋程式碼」：rg、ag、git grep、grep -r；接在管線後面的 grep 不算
export function isCodeSearch(command: string): boolean {
  for (const chain of command.split(/&&|\|\||;|\n/)) {
    const first = chain.split('|')[0]?.trim() ?? ''
    const words = first.split(/\s+/)
    const verb = words[0] ?? ''
    if (verb === 'rg' || verb === 'ag' || verb === 'ack') {
      if (!looksLiteral(first) && !onlyNonSource(words.slice(1))) return true
    } else if (verb === 'git' && words[1] === 'grep') {
      if (!looksLiteral(first)) return true
    } else if ((verb === 'grep' || verb === 'egrep') && words.some(w => /^-[a-zA-Z]*[rR]/.test(w) || w === '--recursive')) {
      if (!looksLiteral(first) && !onlyNonSource(words.slice(1))) return true
    }
  }
  return false
}

function reminder(root: string): string {
  return (
    `codegraph-guard: this project has a CodeGraph index (${root}/.codegraph). ` +
    `For code logic, call paths or dependencies, call the codegraph_explore MCP tool first (projectPath: "${root}"), ` +
    'or run `codegraph explore "<query>"` if the tool is unavailable. ' +
    'If you are looking for a literal string (error message, i18n key, config value) or CodeGraph found nothing relevant, ' +
    'run the same search again and it will go through.'
  )
}

export const register: Register = on => {
  const turns = new Map<string, Turn>()
  const roots = new Map<string, string | null>()
  const turnOf = (agent: string): Turn => {
    let t = turns.get(agent)
    if (!t) {
      t = { usedCodegraph: false, reminded: false }
      turns.set(agent, t)
    }
    return t
  }

  // 新的一輪：全部重來
  on('prompt.submit', async ($, e, next) => {
    turns.clear()
    await $.state.set(BLOCKED, 0).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const input = e as unknown as { tool: string; command?: unknown; pattern?: unknown; agentId?: string }
    const turn = turnOf(input.agentId ?? 'main')

    if (isCodegraph(input.tool, input.command)) {
      turn.usedCodegraph = true
      return next(e)
    }

    const isSearch =
      (input.tool === 'Grep' && typeof input.pattern === 'string' && !looksLiteral(input.pattern)) ||
      (input.tool === 'Bash' && typeof input.command === 'string' && isCodeSearch(input.command))
    if (!isSearch || turn.usedCodegraph || turn.reminded) return next(e)

    const root = await codegraphRoot($, roots, input.tool === 'Bash' ? cdTarget(String(input.command)) : null)
    if (!root) return next(e)

    turn.reminded = true
    await update($, BLOCKED, n => (n ?? 0) + 1).catch(() => undefined)
    // 有裝 am-report 時記一筆，給 /am-report 統計
    await tally($, 'codegraph-guard', 'blocked')
    return { deny: reminder(root) }
  }).catch(($, e, next) => next(e)) // 判斷出錯時一律放行，不影響正常工作
}
