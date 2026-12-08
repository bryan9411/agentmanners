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

// 專案的 .codegraph/ 所在資料夾：從目前資料夾往上找；沒有就是 null
// 要有 codegraph.db 才算索引：~/.codegraph 是 codegraph 本身的安裝資料夾，不能當成專案索引
async function codegraphRoot($: EngineInterface, cache: Map<string, string | null>): Promise<string | null> {
  const cwd = await $.session.cwd()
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

// 這段 Bash 是不是「全專案搜尋程式碼」：rg、ag、git grep、grep -r；接在管線後面的 grep 不算
export function isCodeSearch(command: string): boolean {
  for (const chain of command.split(/&&|\|\||;|\n/)) {
    const first = chain.split('|')[0]?.trim() ?? ''
    const words = first.split(/\s+/)
    const verb = words[0] ?? ''
    if (verb === 'rg' || verb === 'ag' || verb === 'ack') return !looksLiteral(first)
    if (verb === 'git' && words[1] === 'grep') return !looksLiteral(first)
    if ((verb === 'grep' || verb === 'egrep') && words.some(w => /^-[a-zA-Z]*[rR]/.test(w) || w === '--recursive')) {
      return !looksLiteral(first)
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

    const root = await codegraphRoot($, roots)
    if (!root) return next(e)

    turn.reminded = true
    await update($, BLOCKED, n => (n ?? 0) + 1).catch(() => undefined)
    // 有裝 am-report 時記一筆，給 /am-report 統計
    await tally($, 'codegraph-guard', 'blocked')
    return { deny: reminder(root) }
  }).catch(($, e, next) => next(e)) // 判斷出錯時一律放行，不影響正常工作
}
