// 資訊卡裡要顯示指令的哪幾行：詢問視窗不能滾動，所以直接挑出會動手的那幾行，前後留一點上下文。
// 挑錯行不影響安全：會失去什麼由 loss.ts 決定，這裡只管顯示。
import { findDanger } from './danger'

export type Part = { from: number; source: string } // from：從第幾行開始（1 起算）
export type Snippet = {
  parts: readonly Part[]
  total: number
  isSplit: boolean // 很長的單行指令，為了好讀在 && 、; 後面換行；行號不是原本的，所以不顯示
}

const LONG_LINE = 90
const MAX_LINE = 500
const MAX_CHECKED = 400 // 超過這麼多行，後面的只用關鍵字比對

// 包在 python、SQL、heredoc 裡的，拆解指令看不出來，用關鍵字找
const RISKY = /\b(?:rm|rmdir|rimraf|rmtree|unlink|rmSync|shred|reset|clean|checkout|restore|stash|push|destroy|delete|drop|truncate|mkfs|dd|install|add|curl|wget)\b/i

/** 最多佔 rows 列；段落之間的「…」也算一列。names：會失去的檔案，用來優先挑出提到它們的行。 */
export function snippetOf(command: string, names: readonly string[], rows: number): Snippet {
  // 控制字元會讓整張卡片畫不出來
  const clean = command.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').replace(/^\n+|\s+$/g, '')
  const isSplit = !clean.includes('\n') && clean.length > LONG_LINE
  const lines = (isSplit ? splitSteps(clean) : clean.split('\n')).map(l => l.slice(0, MAX_LINE))

  const words = [...new Set(names.flatMap(n => n.split('/')))].filter(w => w.length > 1)
  const scores = lines.map((line, i) => {
    const isNamed = words.some(w => line.includes(w))
    const isOp = i < MAX_CHECKED && isDanger(line)
    if (isOp) return isNamed ? 3 : 2
    return RISKY.test(line) ? (isNamed ? 2 : 1) : 0
  })
  const best = Math.max(...scores)
  const wanted = scores.flatMap((s, i) => (s > 0 && s >= Math.min(best, 2) ? [i] : [])).sort((a, b) => (scores[b] as number) - (scores[a] as number) || a - b)

  // 先放會動手的行，再一行一行往外補上下文
  let picked = new Set<number>()
  const tryAdd = (i: number) => {
    if (i < 0 || i >= lines.length || picked.has(i)) return false
    const next = new Set(picked).add(i)
    if (height(next) > rows) return false
    picked = next
    return true
  }
  for (const i of wanted.slice(0, 50)) tryAdd(i)
  if (picked.size === 0) tryAdd(0)
  for (let isGrowing = true; isGrowing; ) {
    isGrowing = false
    for (const i of [...picked]) {
      if (tryAdd(i - 1)) isGrowing = true
      if (tryAdd(i + 1)) isGrowing = true
    }
  }

  const parts: Part[] = []
  let last = -2
  for (const i of [...picked].sort((a, b) => a - b)) {
    const part = parts.at(-1)
    if (part && i === last + 1) part.source += `\n${lines[i]}`
    else parts.push({ from: i + 1, source: lines[i] as string })
    last = i
  }
  return { parts, total: lines.length, isSplit }
}

// 行數加上段落之間的「…」
function height(picked: ReadonlySet<number>): number {
  let gaps = -1
  for (const i of picked) if (!picked.has(i - 1)) gaps += 1
  return picked.size + gaps
}

function isDanger(line: string): boolean {
  if (line.trim() === '') return false
  try {
    return findDanger(line, '/', new Map()).ops.length > 0
  } catch {
    return false
  }
}

// 在 &&、||、; 後面換行；引號裡的不動
function splitSteps(line: string): string[] {
  const out = ['']
  for (const [token] of line.matchAll(/\\.|'[^']*'|"(?:\\.|[^"\\])*"|(?:&&|\|\||;)\s+|[^]/g)) {
    out[out.length - 1] += token
    if (/^(?:&&|\|\||;)\s+$/.test(token)) out.push('')
  }
  return out.map(l => l.trimEnd()).filter(l => l !== '')
}
