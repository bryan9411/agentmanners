// 決定要跑什麼：從專案的 Commands 區塊（沒有就看 package.json）挑出能在背景安全執行的檢查指令，
// 以及只處理「這次改到的檔案」的自動修復指令。挑不出來的檢查照原本做法由 AI 自己跑。
import { checkCommands } from './commands'

export type Kind = 'lint' | 'typecheck' | 'test'
export type Check = { kind: Kind; argv: string[]; label: string }
export type Fixer = { bin: string; args: string[]; files: RegExp }
export type Plan = { checks: Check[]; fixers: Fixer[] }

export type Project = {
  rules: string[] // CLAUDE.md、CLAUDE.local.md 的內容
  packageJson: string | null
  files: ReadonlySet<string> // 專案根目錄的檔名，用來判斷套件管理工具
  bins: ReadonlySet<string> // node_modules/.bin 裡有的工具
}

const ORDER: Kind[] = ['lint', 'typecheck', 'test']
// 有條件才跑的檢查（「改 setup.sh 時才跑」）不能每次都跑，留給 AI 判斷
const CONDITIONAL = /\b(when|only|if|before|manual(ly)?|optional)\b|時才|時跑|才跑|只在|手動/i
// 會一直執行、太重、要填參數，或需要 shell 才能解讀的指令
const NOT_BACKGROUND = /--watch\b|\bwatch\b|--ui\b|\be2e\b|playwright|cypress|\bdeploy\b|\brelease\b|\bpublish\b/i
const NEEDS_SHELL = /[|&;<>$`"'\\*?()[\]{}~#]|\.\.\.|…/
const JS = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i

function kindOf(text: string): Kind {
  if (/\b(test|tests|pytest|jest|vitest|mocha|rspec|phpunit)\b/i.test(text)) return 'test'
  if (/\b(typecheck|type-check|check-types|types|tsc|mypy|pyright)\b/i.test(text)) return 'typecheck'
  return 'lint'
}

const isRunnable = (command: string) => !NOT_BACKGROUND.test(command) && !NEEDS_SHELL.test(command)

function managerOf(files: ReadonlySet<string>): string {
  if (files.has('pnpm-lock.yaml')) return 'pnpm'
  if (files.has('yarn.lock')) return 'yarn'
  if (files.has('bun.lock') || files.has('bun.lockb')) return 'bun'
  return 'npm'
}

type Package = { scripts: Record<string, string>; text: string }

function parsePackage(text: string | null): Package {
  try {
    const json = JSON.parse(text ?? '') as { scripts?: unknown }
    const entries = json.scripts && typeof json.scripts === 'object' ? Object.entries(json.scripts) : []
    return { scripts: Object.fromEntries(entries.filter((e): e is [string, string] => typeof e[1] === 'string')), text: text ?? '' }
  } catch {
    return { scripts: {}, text: '' }
  }
}

// 「pnpm lint」「npm run test」指到的 package.json script 內容；不是這種指令就是空字串
function scriptBody(command: string, scripts: Record<string, string>): string {
  const name = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(command)?.[1]
  return (name && scripts[name]) || ''
}

function listedCommands(p: Project, scripts: Record<string, string>): string[] {
  let hasSection = false
  const out: string[] = []
  for (const md of p.rules) {
    if (checkCommands(md)) hasSection = true
    out.push(...(checkCommands(md.split('\n').filter(l => /^#/.test(l) || !CONDITIONAL.test(l)).join('\n')) ?? []))
  }
  if (hasSection) return out
  const pm = managerOf(p.files)
  const names = ['lint', 'typecheck', 'type-check', 'check-types', 'test']
  return names.filter(n => scripts[n] && !/no test specified/.test(scripts[n]!)).map(n => `${pm} run ${n}`)
}

export function makePlan(p: Project, runTests: boolean): Plan {
  const pkg = parsePackage(p.packageJson)
  const checks: Check[] = []
  for (const label of new Set(listedCommands(p, pkg.scripts))) {
    const body = scriptBody(label, pkg.scripts)
    if (!isRunnable(label) || NOT_BACKGROUND.test(body)) continue
    const kind = kindOf(label)
    if (kind === 'test' && !runTests) continue
    checks.push({ kind, argv: label.split(' '), label })
  }
  checks.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))

  // 專案有用到、而且已經裝好的工具才拿來修；只傳改過的檔案，不會動到其他檔案
  const uses = (tool: string) => p.bins.has(tool) && [pkg.text, ...p.rules].some(t => new RegExp(`\\b${tool}\\b`).test(t))
  const fixers: Fixer[] = []
  if (uses('eslint')) fixers.push({ bin: 'eslint', args: ['--fix'], files: JS })
  if (uses('prettier')) fixers.push({ bin: 'prettier', args: ['--write', '--ignore-unknown'], files: /./ })
  if (uses('biome')) fixers.push({ bin: 'biome', args: ['check', '--write', '--no-errors-on-unmatched'], files: /./ })
  return { checks, fixers }
}

// 改了程式或設定才需要檢查；純文件、圖片不用
export const isCode = (path: string) => !/\.(?:md|mdx|txt|rst|adoc|png|jpe?g|gif|svg|webp|ico|pdf|log|csv)$/i.test(path)

// 放進系統提示的一段：讓 AI 知道哪些檢查不用自己跑。沒有東西可以自動跑就是空字串
export function promptText(plan: Plan): string {
  if (!plan.checks.length && !plan.fixers.length) return ''
  const fix = plan.fixers.map(f => f.bin).join(', ')
  const run = plan.checks.map(c => `\`${c.label}\``).join(', ')
  const parts = [fix && `automatic fixes on the changed files (${fix})`, run].filter(Boolean).join('; then ')
  return [
    '# Automatic checks (auto-check plugin)',
    `Whenever you changed code, this runs by itself after your reply ends: ${parts}.`,
    'This replaces any instruction to run those commands after coding: do not run them yourself and do not spend edits on formatting. In your report, say they run automatically after the reply; do not claim they passed.',
    'If something cannot be fixed automatically you get a message with the error lines; no message is needed when all is well.',
    'Run one yourself only when you need its result within this turn: reproducing a bug with a test, or before you commit or push. Checks not listed here are still yours to run.',
  ].join('\n')
}
