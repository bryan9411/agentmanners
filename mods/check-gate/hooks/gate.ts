// check-gate 的判斷邏輯（不碰 $，方便測試）

export type Kind = 'typecheck' | 'lint' | 'test' | 'other'

const TYPECHECK = /\b(tsc|typecheck|type-check|types|mypy|pyright|vue-tsc|svelte-check)\b/i
const LINT = /\b(lint|eslint|biome|ruff|clippy|vet|golangci-lint|rubocop|stylelint)\b/i
const TEST = /\b(test|tests|vitest|jest|pytest|mocha|rspec|phpunit)\b/i

// 指令屬於哪一種檢查；同時像 lint 和 test 時（`pnpm lint && pnpm test`）算 test，因為比較慢
export function kindOf(cmd: string): Kind {
  if (TEST.test(cmd) && !TYPECHECK.test(cmd)) return 'test'
  if (TYPECHECK.test(cmd)) return 'typecheck'
  if (LINT.test(cmd)) return 'lint'
  return 'other'
}

// 範例路徑（path/to/file.test.ts、<file>）的指令不能直接跑
export const hasPlaceholder = (cmd: string) => /path\/to\/|<[^>]+>|\{[^}]+\}/.test(cmd)

// 會改檔的指令不跑：hook 不能偷偷改使用者的程式碼
export const writesFiles = (cmd: string) => /(^|\s)(--fix|--write|-w)(\s|$)|\bformat\b|\bprettier\b(?!.*--check)/.test(cmd)

// 這次要跑哪些指令：預設 typecheck 和 lint，runTests 時加上測試
export function pick(commands: readonly string[], runTests: boolean): string[] {
  return commands.filter(c => {
    if (hasPlaceholder(c) || writesFiles(c)) return false
    const kind = kindOf(c)
    return kind === 'typecheck' || kind === 'lint' || (runTests && kind === 'test')
  })
}

// 一行輸出的「指紋」：數字換成 #，行號、欄號、耗時、錯誤數量變動都不影響比對
export const fingerprint = (line: string) => line.replace(/\x1b\[[0-9;]*m/g, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

export function fingerprints(output: string): Set<string> {
  return new Set(output.split('\n').map(fingerprint).filter(Boolean))
}

// tsc 錯誤的第一行；後面縮排的說明行裡 union 型別的順序每次跑都可能不同
const TSC_HEAD = /: error TS\d+:/

// 這次輸出裡、基準沒有的行（保留原文，最多 limit 行）
export function newLines(output: string, baseline: ReadonlySet<string>, limit = 30): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  let oldTscError = false
  for (const raw of output.split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trimEnd()
    const f = fingerprint(line)
    if (!/^\s/.test(line)) oldTscError = TSC_HEAD.test(line) && baseline.has(f)
    else if (oldTscError) continue
    if (!f || baseline.has(f) || seen.has(f)) continue
    seen.add(f)
    out.push(line)
    if (out.length >= limit) break
  }
  return out
}

// 沒有基準時的退路：輸出裡提到這回合改過的檔案的行
export function linesAbout(output: string, files: readonly string[], root: string, limit = 30): string[] {
  const names = files.map(f => (f.startsWith(`${root}/`) ? f.slice(root.length + 1) : f))
  const out: string[] = []
  for (const raw of output.split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trimEnd()
    if (names.some(n => line.includes(n))) out.push(line)
    if (out.length >= limit) break
  }
  return out
}

// Claude 自己用 Bash 跑的指令證明了哪些檢查通過（呼叫端要先確認這次 Bash 成功、不是背景執行）。
// 只認得用 && 串起來、每段都是單純指令的寫法：用 |、;、|| 串的話，結束碼可能不是檢查本身的，不算數。
// 允許開頭先 cd 到專案根目錄，允許結尾 2>&1。
export function provenChecks(bash: string, checks: readonly string[], root: string): string[] {
  const segments = bash.replace(/\s+2>&1(?=\s*(&&|$))/g, '').split('&&').map(s => s.replace(/\s+/g, ' ').trim())
  if (segments.some(s => s === '' || /[|;&<>`]|\$\(/.test(s))) return []
  const ran = new Set<string>()
  for (const seg of segments) {
    const cd = /^cd (.+)$/.exec(seg)
    if (cd) {
      const to = (cd[1] ?? '').replace(/^["']|["']$/g, '').replace(/\/$/, '')
      if (to !== '.' && to !== root.replace(/\/$/, '')) return []
      continue
    }
    ran.add(seg)
  }
  return checks.filter(c => ran.has(c.replace(/\s+/g, ' ').trim()))
}

export type Run = { cmd: string; exitCode: number; output: string } | { cmd: string; timedOut: true }

// 退回給 Claude 的說明（英文，Claude 讀得最準）
export function blockReason(failures: { cmd: string; exitCode: number; lines: string[] }[], attempt: number, max: number): string {
  const parts = failures.map(f => `$ ${f.cmd}  (exit ${f.exitCode})\n${f.lines.join('\n')}`)
  return (
    `check-gate: the project's checks fail on errors your edits introduced (attempt ${attempt} of ${max}). ` +
    'Fix them, then finish. Do not skip, weaken or disable the checks. ' +
    'If you cannot or should not fix it (for example the user limited which files you may change), say why in your report and finish. ' +
    'If the same error remains after 2 fix attempts, stop and ask the user instead of trying again. ' +
    'Keep replying to the user in the same language as before.\n\n' +
    parts.join('\n\n')
  )
}
