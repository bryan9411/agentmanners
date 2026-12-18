// 縮減太長的工具輸出：先做不丟資訊的整理（色碼、進度列、重複行），還是太長才挑重點。
// 挑選順序：第一個錯誤（含 stack trace）→ 結尾 → 開頭 → 其他錯誤 → 和這次工作有關的字。
// 省略的地方標出行號，行號對應存下來的全文，AI 可以用 sed -n 'A,Bp' 補看。
// 只有純函式，存檔與計數在 register.tsx。

export type Trimmed = { text: string; isCut: boolean }

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g

// UTF-8 位元組數（模組裡沒有 TextEncoder 可以保證）
export function bytes(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

export const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`

// 去掉色碼；\r 覆寫的進度列只留最後畫出來的那段。行數不變，行號才對得上存檔
export function cleanLines(text: string): string[] {
  const lines = text.replace(ANSI, '').split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.map(line => {
    let l = line.endsWith('\r') ? line.slice(0, -1) : line
    if (l.includes('\r')) l = l.split('\r').filter(p => p.trim() !== '').pop() ?? ''
    return l.replace(/\s+$/, '')
  })
}

const MAX_LINE = 600

function clip(line: string): string {
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…[+${line.length - MAX_LINE} chars]` : line
}

// 把一段行（from..to，含頭尾）畫出來：連續重複的行收成一行、連續空行只留一個、超長的行截斷
function renderRange(lines: string[], from: number, to: number): string[] {
  const out: string[] = []
  let i = from
  while (i <= to) {
    const line = lines[i] as string
    let j = i
    while (j + 1 <= to && lines[j + 1] === line) j++
    if (line === '') {
      if (out[out.length - 1] !== '') out.push('')
    } else {
      out.push(clip(line))
      if (j > i) out.push(`[previous line repeated ${j - i} more times]`)
    }
    i = j + 1
  }
  return out
}

// 整份不丟資訊地整理；回傳整理後的文字
export function tidy(text: string): string {
  const lines = cleanLines(text)
  return lines.length ? renderRange(lines, 0, lines.length - 1).join('\n') : ''
}

const ERROR =
  /\b(?:errors?|failed|failures?|fail|fatal|panic(?:ked)?|exception|traceback|denied|refused|cannot|can't|unable to|not found|no such file|undefined reference|segmentation fault|assertion|aborted|timed? ?out)\b|✗|✘|×|\bFAIL\b|\bnot ok\b|\bERR!|\bE\d{3,4}\b|^\s*error\[/i
const NOT_ERROR = /\b(?:0|no) (?:errors?|failures?|failed)\b|\berrors?: 0\b|\bfailed: 0\b/i
const FRAME = /^\s+at |^\s+File "|^\s+in |^\s*\^+\s*$|^\s+\d+ \||^\s+-->|^\s+\|/

export function isErrorLine(line: string): boolean {
  return ERROR.test(line) && !NOT_ERROR.test(line)
}

// 和這次工作有關的字：Bash 的 description、使用者最後一句話裡 4 個字以上的詞
const STOP = new Set(['this', 'that', 'with', 'from', 'what', 'when', 'have', 'into', 'show', 'list', 'file', 'files', 'output', 'check', 'run', 'make'])
export function hintWords(...texts: (string | undefined)[]): string[] {
  const words = new Set<string>()
  for (const t of texts) {
    for (const w of (t ?? '').toLowerCase().match(/[a-z0-9_.\-/]{4,}/g) ?? []) if (!STOP.has(w)) words.add(w)
  }
  return [...words].slice(0, 20)
}

type Span = [number, number]

export type TrimOptions = {
  budget: number // 留下的內容大約幾個位元組
  hints?: string[]
  keep?: RegExp // 一定要優先留的行（例如 Playwright 可以操作的元素）
}

// 挑出要留下的行，回傳畫好的文字（不含表頭）
export function pick(lines: string[], o: TrimOptions): string {
  const n = lines.length
  const kept = new Uint8Array(n)
  let used = 0
  const cost = (i: number) => bytes(clip(lines[i] as string)) + 1
  // 加一段；超過預算就只加到預算為止（allowPartial）或整段不加
  const add = ([a, b]: Span, allowPartial = false): boolean => {
    a = Math.max(0, a)
    b = Math.min(n - 1, b)
    let extra = 0
    for (let i = a; i <= b; i++) if (!kept[i]) extra += cost(i)
    if (used + extra > o.budget) {
      if (!allowPartial) return false
      for (let i = a; i <= b && used < o.budget; i++) {
        if (!kept[i]) {
          kept[i] = 1
          used += cost(i)
        }
      }
      return false
    }
    for (let i = a; i <= b; i++) kept[i] = 1
    used += extra
    return true
  }
  // 錯誤行往下延伸到 stack trace 結束
  const errorSpan = (i: number, before: number, after: number): Span => {
    let end = i + after
    while (end + 1 < n && end - i < 40 && FRAME.test(lines[end + 1] as string)) end++
    return [i - before, end]
  }
  const errors: number[] = []
  for (let i = 0; i < n && errors.length < 200; i++) if (isErrorLine(lines[i] as string)) errors.push(i)
  const first = errors[0]
  if (first !== undefined) add(errorSpan(first, 8, 8), true)
  add([n - 40, n - 1]) || add([n - 15, n - 1]) || add([n - 5, n - 1], true)
  add([0, 19]) || add([0, 7]) || add([0, 2], true)
  for (const i of errors.slice(1)) add(errorSpan(i, 3, 3)) || add([i, i])
  if (o.keep) for (let i = 0; i < n; i++) if (o.keep.test(lines[i] as string)) add([i, i])
  const hints = o.hints ?? []
  if (hints.length) {
    for (let i = 0; i < n; i++) {
      const l = (lines[i] as string).toLowerCase()
      if (hints.some(h => l.includes(h))) add([i - 1, i + 1]) || add([i, i])
    }
  }
  const out: string[] = []
  let i = 0
  while (i < n) {
    if (!kept[i]) {
      let j = i
      while (j + 1 < n && !kept[j + 1]) j++
      out.push(`[… lines ${i + 1}-${j + 1} omitted …]`)
      i = j + 1
      continue
    }
    let j = i
    while (j + 1 < n && kept[j + 1]) j++
    out.push(...renderRange(lines, i, j))
    i = j + 1
  }
  return out.join('\n')
}

// JSON：逐行刪會壞掉，改給結構摘要
export function jsonShape(text: string): string | undefined {
  const t = text.trim()
  if (!/^[[{]/.test(t)) return undefined
  let v: unknown
  try {
    v = JSON.parse(t)
  } catch {
    return undefined
  }
  const out: string[] = []
  const walk = (x: unknown, path: string, depth: number) => {
    if (out.length > 60) return
    if (Array.isArray(x)) {
      out.push(`${path || '.'}: array[${x.length}]`)
      if (x.length && depth < 4) walk(x[0], `${path}[0]`, depth + 1)
    } else if (x && typeof x === 'object') {
      const keys = Object.keys(x)
      out.push(`${path || '.'}: object {${keys.slice(0, 30).join(', ')}${keys.length > 30 ? `, …+${keys.length - 30}` : ''}}`)
      if (depth < 4) for (const k of keys.slice(0, 30)) walk((x as Record<string, unknown>)[k], `${path}.${k}`, depth + 1)
    } else {
      const s = JSON.stringify(x)
      out.push(`${path || '.'}: ${s.length > 80 ? `${s.slice(0, 80)}…` : s}`)
    }
  }
  walk(v, '', 0)
  return out.join('\n')
}

// git diff：每個檔案的增刪行數，加上放得下的完整檔案段落
export function diffDigest(lines: string[], budget: number): string | undefined {
  const starts: number[] = []
  lines.forEach((l, i) => l.startsWith('diff --git ') && starts.push(i))
  if (!starts.length) return undefined
  const files = starts.map((s, k) => {
    const end = (starts[k + 1] ?? lines.length) - 1
    let add = 0
    let del = 0
    for (let i = s; i <= end; i++) {
      const l = lines[i] as string
      if (l.startsWith('+') && !l.startsWith('+++')) add++
      else if (l.startsWith('-') && !l.startsWith('---')) del++
    }
    return { name: (lines[s] as string).replace(/^diff --git a\/(.*) b\/.*$/, '$1'), from: s, to: end, add, del }
  })
  const out = [`${files.length} files changed:`, ...files.map(f => `  ${f.name}  +${f.add} -${f.del}  (lines ${f.from + 1}-${f.to + 1})`), '']
  let used = bytes(out.join('\n'))
  const pre = starts[0] as number
  if (pre > 0) out.push(...renderRange(lines, 0, Math.min(pre - 1, 30)), '')
  const shown: string[] = []
  for (const f of files) {
    const body = renderRange(lines, f.from, f.to).join('\n')
    const size = bytes(body) + 1
    if (used + size > budget) continue
    out.push(body)
    used += size
    shown.push(f.name)
  }
  const hidden = files.filter(f => !shown.includes(f.name))
  if (hidden.length) out.push('', `[not shown: ${hidden.map(f => f.name).join(', ')} — read them by the line ranges above]`)
  return out.join('\n')
}

// grep／rg 的結果：先列每個檔案幾筆，AI 才不會以為只有看到的那幾處；再挑行
const GREP_LINE = /^([^\s:][^:]*):(\d+)[:-]/
export function grepDigest(lines: string[], budget: number, hints: string[] = []): string | undefined {
  const sample = lines.slice(0, 200).filter(l => l !== '')
  if (sample.length < 20 || sample.filter(l => GREP_LINE.test(l)).length < sample.length * 0.7) return undefined
  const counts = new Map<string, number>()
  for (const l of lines) {
    const m = GREP_LINE.exec(l)
    if (m) counts.set(m[1] as string, (counts.get(m[1] as string) ?? 0) + 1)
  }
  const list = [...counts].sort((a, b) => b[1] - a[1])
  const head = [`${lines.length} matching lines in ${counts.size} files:`, ...list.slice(0, 40).map(([f, n]) => `  ${f}: ${n}`)]
  if (list.length > 40) head.push(`  … ${list.length - 40} more files`)
  const rest = Math.max(budget - bytes(head.join('\n')), Math.round(budget / 3))
  return `${head.join('\n')}\n\n${pick(lines, { budget: rest, hints })}`
}
