// 判斷一個對話有沒有跑檢查（lint、typecheck、test）。
// 先看專案 CLAUDE.md、CLAUDE.local.md 的 Commands 區塊列了哪些檢查指令，跑過其中一個才算；
// 專案沒有 Commands 區塊時，才用關鍵字推測，報表會標「推測」。
import type { EngineInterface } from 'claude-code'

// 這一行在講檢查（標籤或指令本身）
const CHECK_WORDS = /\b(lint|linter|test|tests|testing|typecheck|type-check|types|tsc|check|vet|clippy|pytest|jest|vitest|mocha|eslint|biome|ruff|mypy|pyright|rspec|phpunit)\b|檢查|測試|型別/i
// 沒有 Commands 區塊時，Bash 指令裡出現這些字就當作有跑檢查
const GUESS = /(^|[\s;&|/(])(test|lint|typecheck|type-check|tsc|pytest|jest|vitest|eslint|biome|ruff|mypy|pyright|clippy|rspec|phpunit|go vet)(\b|$)|\bcargo (test|clippy)\b|\bgo test\b|\b(npm|pnpm|yarn|bun) (run )?(test|lint|check|typecheck)\b/

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

// Commands 區塊（標題含 Commands 或「指令」）裡和檢查有關的指令；沒有這個區塊是 null
export function checkCommands(md: string): string[] | null {
  const lines = md.split('\n')
  let level = 0
  let inFence = false
  let found = false
  const out: string[] = []
  for (const line of lines) {
    const fence = /^\s*(```|~~~)/.test(line)
    const h = !inFence && line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const lv = h[1]!.length
      if (level && lv <= level) level = 0 // 區塊結束
      if (!level && /commands?\b|指令/i.test(h[2]!)) {
        level = lv
        found = true
      }
      continue
    }
    if (fence) {
      inFence = !inFence
      continue
    }
    if (!level) continue
    if (inFence) {
      const cmd = squash(line.replace(/^\s*\$\s*/, '').replace(/\s+#.*$/, ''))
      if (cmd && CHECK_WORDS.test(cmd)) out.push(cmd)
      continue
    }
    if (!CHECK_WORDS.test(line)) continue
    for (const m of line.matchAll(/`([^`\n]+)`/g)) {
      const cmd = squash(m[1]!)
      if (cmd && /\s/.test(cmd)) out.push(cmd) // 至少兩個字（`pnpm lint`），單字（`lint`）多半是標籤
    }
  }
  return found ? [...new Set(out)] : null
}

// 有沒有跑檢查。listed 是 Commands 區塊的指令（null：沒有這個區塊，改用關鍵字推測）
export function ranCheck(commands: readonly string[], listed: readonly string[] | null): boolean {
  if (listed && listed.length > 0) return commands.some(c => listed.some(l => squash(c).includes(l)))
  return commands.some(c => GUESS.test(c))
}

// 專案的 Commands 區塊（CLAUDE.md 和 CLAUDE.local.md 合起來）；兩個檔都沒有這個區塊是 null。
// 同一個資料夾只讀一次。
export async function projectChecks($: EngineInterface, cwd: string, cache: Map<string, string[] | null>): Promise<string[] | null> {
  const cached = cache.get(cwd)
  if (cached !== undefined) return cached
  let listed: string[] | null = null
  for (const name of ['CLAUDE.md', 'CLAUDE.local.md']) {
    const md = await $.fs.read(`${cwd}/${name}`).catch(() => null)
    if (typeof md !== 'string') continue
    const found = checkCommands(md)
    if (found) listed = [...(listed ?? []), ...found]
  }
  cache.set(cwd, listed)
  return listed
}
