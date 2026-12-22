// 把檢查工具的輸出縮成「檔案:行號 原因」。看不懂格式時，退回最像錯誤的幾行。

export type Problem = { file: string; line: number; message: string } // 不知道檔案時是空字串、行號 0

const MAX_PROBLEMS = 8
const MAX_MESSAGE = 200
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

const PATH = String.raw`((?:[A-Za-z]:)?[^\s:()'"]*[\w\])-]\.[A-Za-z]\w{0,6})`
const ESLINT_ROW = /^\s+(\d+):\d+\s+(error|warning)\s+(.+?)\s*$/
const LONE_PATH = new RegExp(`^${PATH}$`)
const TSC = new RegExp(`^${PATH}(?:\\((\\d+),\\d+\\):|:(\\d+):\\d+ -) error (.+)$`)
const LOCATED = new RegExp(`^\\s*${PATH}:(\\d+)(?::\\d+)?:?\\s+(.+)$`)
const PRETTIER = new RegExp(`^\\[(?:warn|error)\\] ${PATH}(?:: (.+))?$`)
const FRAME = new RegExp(`(?:^|[\\s(])(?:file://)?${PATH}:(\\d+)(?::\\d+)?\\)?\\s*$`)
const FAILURE = /^\s*(?:●\s+(.+)|(?:FAIL|FAILED|✗|✖|×|not ok)\s+(.+)|E\s{2,}(.+)|---\s+FAIL:\s+(.+))$/
const REASON = /^\s*(?:\w*(?:Error|Exception)\b.*:.*|Expected:? .+|Received:? .+|expect\(.+)$/
const ERRORISH = /error|fail|exception|cannot|not found|unexpected|expected/i

const fit = (s: string, max: number) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`
}

export function relative(path: string, root: string): string {
  const base = `${root.replace(/\/+$/, '')}/`
  return (path.startsWith(base) ? path.slice(base.length) : path).replace(/^\.\//, '')
}

// lint、型別檢查：每個問題自己有檔案和行號
function located(lines: string[]): Problem[] {
  const out: Problem[] = []
  let file = ''
  for (const line of lines) {
    const row = ESLINT_ROW.exec(line)
    if (row) {
      if (file && row[2] === 'error') out.push({ file, line: Number(row[1]), message: row[3]! })
      continue
    }
    const alone = LONE_PATH.exec(line)
    if (alone) {
      file = alone[1]!
      continue
    }
    const tsc = TSC.exec(line)
    if (tsc) {
      out.push({ file: tsc[1]!, line: Number(tsc[2] ?? tsc[3]), message: tsc[4]! })
      continue
    }
    const pretty = PRETTIER.exec(line)
    if (pretty) {
      out.push({ file: pretty[1]!, line: 0, message: pretty[2] ?? 'not formatted' })
      continue
    }
    const at = LOCATED.exec(line)
    if (at && !/^warning\b/i.test(at[3]!)) out.push({ file: at[1]!, line: Number(at[2]), message: at[3]! })
  }
  return out
}

// 測試：失敗標題、原因、第一個專案內的位置，三個湊成一筆
function failures(lines: string[]): Problem[] {
  const out: Problem[] = []
  let cur: { title: string; reasons: string[]; file: string; line: number } | null = null
  const flush = () => {
    if (cur && (cur.reasons.length || cur.file)) {
      out.push({ file: cur.file, line: cur.line, message: [cur.title, ...cur.reasons].filter(Boolean).join(' — ') })
    }
    cur = null
  }
  for (const line of lines) {
    const m = FAILURE.exec(line)
    const title = m && (m[1] ?? m[2] ?? m[4])
    if (title) {
      flush()
      cur = { title, reasons: [], file: '', line: 0 }
      continue
    }
    const reason = m?.[3] ?? (REASON.test(line) ? line.trim() : '')
    if (reason) {
      cur ??= { title: '', reasons: [], file: '', line: 0 }
      if (cur.reasons.length < 3) cur.reasons.push(reason)
      continue
    }
    const frame = FRAME.exec(line)
    if (cur && !cur.file && frame && !/node_modules|node:internal/.test(line)) {
      cur.file = frame[1]!
      cur.line = Number(frame[2])
    }
  }
  flush()
  return out
}

export function problems(kind: 'lint' | 'typecheck' | 'test', output: string, root: string): Problem[] {
  const lines = output.replace(ANSI, '').split(/\r?\n/)
  let found = kind === 'test' ? failures(lines) : located(lines)
  if (!found.length) found = kind === 'test' ? located(lines) : []
  if (!found.length) {
    const useful = lines.map(l => l.trim()).filter(Boolean)
    const hits = useful.filter(l => ERRORISH.test(l))
    found = (hits.length ? hits.slice(0, 3) : useful.slice(-3)).map(message => ({ file: '', line: 0, message }))
  }
  const seen = new Set<string>()
  return found
    .map(p => ({ file: p.file && relative(p.file, root), line: p.line, message: fit(p.message, MAX_MESSAGE) }))
    .filter(p => {
      const key = `${p.file}:${p.line}:${p.message}`
      return !seen.has(key) && seen.add(key)
    })
}

// 認得出是「同一個錯誤」：不含行號與時間，改了上面幾行也算同一個
export const signature = (label: string, p: Problem) => `${label}|${p.file}|${p.message.replace(/\d+/g, '#')}`

export function problemLines(list: readonly Problem[]): string {
  const rows = list.slice(0, MAX_PROBLEMS).map(p => `- ${p.file ? `${p.file}${p.line ? `:${p.line}` : ''} ` : ''}${p.message}`)
  if (list.length > MAX_PROBLEMS) rows.push(`- (${list.length - MAX_PROBLEMS} more not shown)`)
  return rows.join('\n')
}
