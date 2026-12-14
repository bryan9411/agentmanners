// 資訊卡裡要顯示指令的哪幾行：詢問視窗不能滾動，所以直接挑出最重要的那幾行，前後留一點上下文。
// 哪一行重要由各個 mod 的 card.tsx 決定；挑錯行只影響顯示，不影響該不該問。
// blast-radius 與 secret-guard 共用，每份內容相同（scripts/release.sh 會檢查）。

export type Part = { from: number; source: string } // from：從第幾行開始（1 起算）
export type Snippet = {
  parts: readonly Part[]
  total: number
  isSplit: boolean // 很長的單行指令，為了好讀在 && 、; 後面換行；行號不是原本的，所以不顯示
}

const LONG_LINE = 90
const MAX_LINE = 500

/** 最多佔 rows 列；段落之間的「…」也算一列。rank：這一行多重要，0 不重要、1 可能有關、2 以上一定要列。 */
export function snippetOf(command: string, rank: (line: string, index: number) => number, rows: number): Snippet {
  // 控制字元會讓整張卡片畫不出來
  const clean = command.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').replace(/^\n+|\s+$/g, '')
  const isSplit = !clean.includes('\n') && clean.length > LONG_LINE
  const lines = (isSplit ? splitSteps(clean) : clean.split('\n')).map(l => l.slice(0, MAX_LINE))

  const scores = lines.map((line, i) => (line.trim() === '' ? 0 : rank(line, i)))
  const best = Math.max(...scores)
  const wanted = scores.flatMap((s, i) => (s > 0 && s >= Math.min(best, 2) ? [i] : [])).sort((a, b) => (scores[b] as number) - (scores[a] as number) || a - b)

  // 先放重要的行，再一行一行往外補上下文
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

// 「指令」「指令（共 13 行，只列出相關的）」
export function codeTitle({ parts, total, isSplit }: Snippet): string {
  const shown = parts.reduce((n, p) => n + p.source.split('\n').length, 0)
  if (shown === total) return '指令'
  return isSplit ? '指令（太長，只列出相關的）' : `指令（共 ${total} 行，只列出相關的）`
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
