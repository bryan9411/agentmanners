// 判斷一個對話有沒有跑檢查（lint、typecheck、test）。
// 先看專案 CLAUDE.md、CLAUDE.local.md 的 Commands 區塊列了哪些檢查指令，跑過其中一個才算；
// 專案沒有 Commands 區塊時，才用關鍵字推測，報表會標「推測」。
import { squash } from './commands'

export { checkCommands, projectChecks } from './commands'

// 沒有 Commands 區塊時，Bash 指令裡出現這些字就當作有跑檢查
const GUESS = /(^|[\s;&|/(])(test|lint|typecheck|type-check|tsc|pytest|jest|vitest|eslint|biome|ruff|mypy|pyright|clippy|rspec|phpunit|go vet)(\b|$)|\bcargo (test|clippy)\b|\bgo test\b|\b(npm|pnpm|yarn|bun) (run )?(test|lint|check|typecheck)\b/

// 有沒有跑檢查。listed 是 Commands 區塊的指令（null：沒有這個區塊，改用關鍵字推測）
export function ranCheck(commands: readonly string[], listed: readonly string[] | null): boolean {
  if (listed && listed.length > 0) return commands.some(c => listed.some(l => squash(c).includes(l)))
  return commands.some(c => GUESS.test(c))
}
