// AgentManners 共用檔：讀專案規則檔 Commands 區塊裡的檢查指令（lint、typecheck、test）。
// 每支用到的 mod 都放一份一模一樣的 commands.ts（正本是 mods/am-report/hooks/commands.ts，scripts/release.sh 會比對每一份）。
import type { EngineInterface } from 'claude-code'

// 這一行在講檢查（標籤或指令本身）
const CHECK_WORDS = /\b(lint|linter|test|tests|testing|typecheck|type-check|types|tsc|check|vet|clippy|pytest|jest|vitest|mocha|eslint|biome|ruff|mypy|pyright|rspec|phpunit)\b|檢查|測試|型別/i

export const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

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
    let quoted = false
    for (const m of line.matchAll(/`([^`\n]+)`/g)) {
      quoted = true
      const cmd = squash(m[1]!)
      if (cmd && /\s/.test(cmd)) out.push(cmd) // 至少兩個字（`pnpm lint`），單字（`lint`）多半是標籤
    }
    // 沒用反引號的「- Typecheck: pnpm tsc --noEmit」：冒號後面本身像檢查指令才算，避免把說明文字當指令
    const plain = !quoted && line.match(/^\s*[-*]\s+[^:：]{1,40}[:：]\s*(.+)$/)
    if (plain) {
      const cmd = squash(plain[1]!)
      if (/\s/.test(cmd) && CHECK_WORDS.test(cmd) && /^[\w.@/-]+\s/.test(cmd)) out.push(cmd)
    }
  }
  return found ? [...new Set(out)] : null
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
