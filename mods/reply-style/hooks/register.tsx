import type { Register, RenderChildren } from 'claude-code'
import { themed, useTheme } from './theme'

// Claude 的回答：標題加色條與細線、行內程式碼加底色、清單符號上色、
// 「注意／警告／提示／建議」引用變成框、表格加框、結尾的問句加亮、建議 /handoff 再 /clear 的那一行改黃色。
// 只在終端機生效；程式碼區塊與畫不下的表格交回 Claude Code 原本的畫法（code-frame 照常加框）。
// 解析失敗就整段照原樣畫。配色：深色 Mocha、淺色 Latte，依 Claude Code 主題自動切換（見 theme.ts）

const C = themed(p => ({
  text: p.text,
  dim: p.muted,
  rule: p.rule,
  pill: p.surface,
  mauve: p.mauve,
  blue: p.blue,
  sky: p.sky,
  teal: p.teal,
  green: p.green,
  yellow: p.yellow,
  peach: p.peach,
  red: p.red,
}))

// tone 存顏色名稱、畫的時候才查色，換主題才跟得上
type Callout = { icon: string; label: string; tone: 'red' | 'yellow' | 'green' | 'blue' }

const CALLOUTS: [RegExp, Callout][] = [
  [/^(警告|錯誤|危險|caution|danger|warning)$/i, { icon: '✖', label: '警告', tone: 'red' }],
  [/^(注意|重要|important)$/i, { icon: '⚠', label: '注意', tone: 'yellow' }],
  [/^(建議|推薦|recommended?)$/i, { icon: '★', label: '建議', tone: 'green' }],
  [/^(提示|備註|說明|tip|note|info)$/i, { icon: 'ℹ', label: '提示', tone: 'blue' }],
]

export type Block =
  | { kind: 'blank' }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'rule' }
  | { kind: 'item'; depth: number; marker: string; text: string }
  | { kind: 'quote'; callout?: Callout; title?: string; lines: string[] }
  | { kind: 'table'; rows: string[][]; raw: string }
  | { kind: 'raw'; raw: string }
  | { kind: 'para'; text: string }

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string) =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())

function calloutOf(first: string): { callout?: Callout; rest: string; title?: string } {
  // GitHub 寫法：[!NOTE]
  const gh = first.match(/^\[!(\w+)\]\s*(.*)$/)
  // 一般寫法：**注意**：…、注意：…
  const zh = first.match(/^\*{0,2}([^*:：\s]{1,12})\*{0,2}\s*[:：]\s*(.*)$/)
  const m = gh ?? zh
  if (!m) return { rest: first }
  for (const [re, c] of CALLOUTS) if (re.test(m[1] ?? '')) return { callout: c, rest: m[2] ?? '' }
  return { rest: first }
}

export function parse(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const fence = line.match(FENCE)
    if (fence) {
      const f = fence[1] ?? '```'
      const close = new RegExp(`^\\s{0,3}${f[0] === '`' ? '`' : '~'}{${f.length},}\\s*$`)
      let j = i + 1
      while (j < lines.length && !close.test(lines[j] ?? '')) j++
      out.push({ kind: 'raw', raw: lines.slice(i, Math.min(j + 1, lines.length)).join('\n') })
      i = j + 1
      continue
    }
    if (line.trim() === '') {
      if (out.length && out[out.length - 1]?.kind !== 'blank') out.push({ kind: 'blank' })
      i++
      continue
    }
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (h) {
      out.push({ kind: 'heading', level: (h[1] ?? '#').length, text: h[2] ?? '' })
      i++
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ kind: 'rule' })
      i++
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1] ?? '')) {
      let j = i + 2
      while (j < lines.length && (lines[j] ?? '').includes('|') && (lines[j] ?? '').trim() !== '') j++
      const rows = [line, ...lines.slice(i + 2, j)].map(l => cells(l ?? ''))
      out.push({ kind: 'table', rows, raw: lines.slice(i, j).join('\n') })
      i = j
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = []
      while (i < lines.length && /^\s{0,3}>/.test(lines[i] ?? '')) {
        body.push((lines[i] ?? '').replace(/^\s{0,3}>\s?/, ''))
        i++
      }
      const { callout, rest } = calloutOf((body[0] ?? '').trim())
      if (callout) out.push({ kind: 'quote', callout, lines: [rest, ...body.slice(1)].filter(l => l.trim() !== '') })
      else out.push({ kind: 'quote', lines: body })
      continue
    }
    const li = line.match(/^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/)
    if (li) {
      out.push({ kind: 'item', depth: Math.floor((li[1] ?? '').replace(/\t/g, '  ').length / 2), marker: li[2] ?? '-', text: li[3] ?? '' })
      i++
      continue
    }
    out.push({ kind: 'para', text: line.trim() })
    i++
  }
  while (out.length && out[out.length - 1]?.kind === 'blank') out.pop()
  return out
}

// 終端機的顯示寬度：中日韓全形字與 emoji 佔兩格
export function width(s: string): number {
  let w = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    w += (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd) ? 2 : 1
  }
  return w
}

// 去掉行內 markdown 記號，算表格欄寬用
const plain = (s: string) =>
  s.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|~~([^~\n]+)~~|(?<![*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g
const PATHLIKE = /^[~.\w@-]*[\\/][\w@./\\-]*$|^[\w@-]+\.[a-z0-9]{1,6}$/i

// 表格儲存格拆成一段一段（同一段同一種樣式），寬度照畫出來的樣子算：
// 行內程式碼前後各多一格底色空白，連結後面接網址
type SegKind = 'plain' | 'code' | 'path' | 'bold' | 'link' | 'url' | 'strike' | 'italic'
export type Seg = { text: string; kind: SegKind }

export function segments(s: string): Seg[] {
  const out: Seg[] = []
  let last = 0
  for (const m of s.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: s.slice(last, at), kind: 'plain' })
    if (m[1] !== undefined) out.push(PATHLIKE.test(m[1]) ? { text: m[1], kind: 'path' } : { text: ` ${m[1]} `, kind: 'code' })
    else if (m[2] !== undefined) out.push({ text: m[2], kind: 'bold' })
    else if (m[3] !== undefined) {
      out.push({ text: m[3], kind: 'link' })
      if (m[4] !== m[3]) out.push({ text: ` ${m[4]}`, kind: 'url' })
    } else if (m[5] !== undefined) out.push({ text: m[5], kind: 'strike' })
    else out.push({ text: m[6] ?? '', kind: 'italic' })
    last = at + m[0].length
  }
  if (last < s.length) out.push({ text: s.slice(last), kind: 'plain' })
  return out
}

export const segWidth = (segs: Seg[]) => segs.reduce((n, g) => n + width(g.text), 0)

// 把一格的內容折成每行不超過 w 格；優先在空白、頓號、逗號後面斷，行內程式碼盡量不拆開
export function wrapSegs(segs: Seg[], w: number): Seg[][] {
  const tokens: Seg[] = []
  for (const g of segs) {
    if (g.kind === 'code' && width(g.text) <= w) {
      tokens.push(g)
      continue
    }
    for (const t of g.text.match(/[^\s、，,]*[\s、，,]+|[^\s、，,]+/g) ?? []) tokens.push({ text: t, kind: g.kind })
  }
  const lines: Seg[][] = [[]]
  let used = 0
  const put = (t: Seg) => {
    const line = lines[lines.length - 1] as Seg[]
    const prev = line[line.length - 1]
    if (prev && prev.kind === t.kind) prev.text += t.text
    else line.push({ ...t })
    used += width(t.text)
  }
  for (const t of tokens) {
    const tw = width(t.text)
    if (used + tw <= w) {
      put(t)
      continue
    }
    if (used > 0 && tw <= w) {
      lines.push([])
      used = 0
      put({ text: t.kind === 'code' ? t.text : t.text.replace(/^\s+/, ''), kind: t.kind })
      continue
    }
    // 一個字串比整格還寬：逐字切
    for (const ch of t.text) {
      if (used + width(ch) > w && used > 0) {
        lines.push([])
        used = 0
      }
      put({ text: ch, kind: t.kind })
    }
  }
  for (const line of lines) {
    const tail = line[line.length - 1]
    if (tail && tail.kind !== 'code') tail.text = tail.text.replace(/\s+$/, '')
  }
  return lines
}

// 表格欄寬：放得下就照原寬；太寬就先縮最寬的欄（最窄縮到 8 格）；還是放不下回傳 null
export function fitColumns(natural: number[], cols: number): number[] | null {
  const ws = [...natural]
  const room = cols - (3 * ws.length + 1)
  let total = ws.reduce((a, b) => a + b, 0)
  while (total > room) {
    let i = 0
    for (let k = 1; k < ws.length; k++) if ((ws[k] ?? 0) > (ws[i] ?? 0)) i = k
    if ((ws[i] ?? 0) <= 8) return null
    ws[i] = (ws[i] ?? 0) - 1
    total -= 1
  }
  return ws
}

// 建議存摘要或開新對話的那一行（同時提到 /handoff 和 /clear）：加 ⚠ 並改黃色，跟狀態列的提醒一樣醒目
export function isSessionHint(text: string): boolean {
  return /\/handoff\b/.test(text) && /\/clear\b/.test(text)
}

export const register: Register = on => {
  useTheme(on)
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isSummary || e.props.text.trim() === '') return next(e)

    let blocks: Block[]
    try {
      blocks = parse(e.props.text)
    } catch {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const cols = Math.max(20, (e.viewport?.columns ?? 80) - 4)

    const inline = (s: string, base?: string) => {
      const parts: RenderChildren[] = []
      let last = 0
      let k = 0
      for (const m of s.matchAll(INLINE)) {
        const at = m.index ?? 0
        if (at > last) parts.push(s.slice(last, at))
        const key = `i${k++}`
        if (m[1] !== undefined) {
          parts.push(PATHLIKE.test(m[1])
            ? <Text key={key} color={C.teal} underline>{m[1]}</Text>
            : <Text key={key} color={C.peach} backgroundColor={C.pill}>{` ${m[1]} `}</Text>)
        } else if (m[2] !== undefined) {
          parts.push(<Text key={key} color={C.yellow} bold>{m[2]}</Text>)
        } else if (m[3] !== undefined) {
          parts.push(<Text key={key} color={C.blue} underline>{m[3]}</Text>)
          if (m[4] !== m[3]) parts.push(<Text key={`${key}u`} color={C.dim}>{` ${m[4]}`}</Text>)
        } else if (m[5] !== undefined) {
          parts.push(<Text key={key} strikethrough color={C.dim}>{m[5]}</Text>)
        } else {
          parts.push(<Text key={key} italic>{m[6]}</Text>)
        }
        last = at + m[0].length
      }
      if (last < s.length) parts.push(s.slice(last))
      return <Text color={base}>{parts}</Text>
    }

    // 最後一段是問句就加亮（「要繼續嗎？」）
    const lastIdx = blocks.length - 1
    const isQuestion = (b: Block, idx: number) => idx === lastIdx && b.kind === 'para' && /[?？]$/.test(b.text)

    const rows: RenderChildren[] = []
    for (let idx = 0; idx < blocks.length; idx++) {
      const b = blocks[idx]
      if (!b) continue
      const key = `b${idx}`
      switch (b.kind) {
        case 'blank':
          rows.push(<Text key={key}> </Text>)
          break
        case 'heading':
          if (b.level <= 2) {
            rows.push(
              <Box key={key} flexDirection="column">
                <Text color={C.mauve} bold>{`▍${plain(b.text)}`}</Text>
                <Text color={C.rule}>{'─'.repeat(Math.min(cols, 48))}</Text>
              </Box>,
            )
          } else {
            rows.push(<Text key={key} color={C.blue} bold>{plain(b.text)}</Text>)
          }
          break
        case 'rule':
          rows.push(<Text key={key} color={C.rule}>{'─'.repeat(Math.min(cols, 48))}</Text>)
          break
        case 'item': {
          const task = b.text.match(/^\[([ xX])\]\s+(.*)$/)
          const num = /^\d/.test(b.marker)
          const mark = task
            ? <Text color={task[1] === ' ' ? C.dim : C.green}>{task[1] === ' ' ? '○ ' : '✔ '}</Text>
            : num
              ? <Text><Text color={C.mauve} bold>{b.marker.slice(0, -1)}</Text><Text color={C.dim}>{`${b.marker.slice(-1)} `}</Text></Text>
              : <Text color={C.mauve}>{b.depth > 0 ? '◦ ' : '• '}</Text>
          rows.push(
            <Box key={key} flexDirection="row" paddingLeft={b.depth * 2}>
              {mark}
              <Box flexShrink={1}>{inline(task ? task[2] ?? '' : b.text)}</Box>
            </Box>,
          )
          break
        }
        case 'quote':
          if (b.callout) {
            const c = b.callout
            rows.push(
              <Box key={key} borderStyle="round" borderColor={C[c.tone]} flexDirection="column" paddingX={1}>
                <Text color={C[c.tone]} bold>{`${c.icon} ${c.label}`}</Text>
                {b.lines.map((l, n) => <Box key={`${key}l${n}`}>{inline(l)}</Box>)}
              </Box>,
            )
          } else {
            rows.push(
              <Box key={key} flexDirection="column">
                {b.lines.map((l, n) => (
                  <Box key={`${key}l${n}`} flexDirection="row">
                    <Text color={C.rule}>{'▎ '}</Text>
                    <Box flexShrink={1}>{inline(l, C.dim)}</Box>
                  </Box>
                ))}
              </Box>,
            )
          }
          break
        case 'table': {
          const n = Math.max(...b.rows.map(r => r.length))
          const cellsOf = b.rows.map(r => Array.from({ length: n }, (_, c) => segments(r[c] ?? '')))
          const natural = Array.from({ length: n }, (_, c) => Math.max(...cellsOf.map(r => segWidth(r[c] ?? []))))
          const ws = fitColumns(natural, cols)
          if (!ws) {
            // 欄數太多、縮不進螢幕：交給 Claude Code 原本的畫法
            rows.push(<Box key={key}>{await next({ ...e, props: { ...e.props, text: b.raw } })}</Box>)
            break
          }
          const segText = (g: Seg, k: string, head: boolean) => {
            if (head) return <Text key={k} color={C.mauve} bold>{g.text}</Text>
            switch (g.kind) {
              case 'code': return <Text key={k} color={C.peach} backgroundColor={C.pill}>{g.text}</Text>
              case 'path': return <Text key={k} color={C.teal} underline>{g.text}</Text>
              case 'bold': return <Text key={k} color={C.yellow} bold>{g.text}</Text>
              case 'link': return <Text key={k} color={C.blue} underline>{g.text}</Text>
              case 'url': return <Text key={k} color={C.dim}>{g.text}</Text>
              case 'strike': return <Text key={k} strikethrough color={C.dim}>{g.text}</Text>
              case 'italic': return <Text key={k} italic>{g.text}</Text>
              default: return <Text key={k}>{g.text}</Text>
            }
          }
          // 一列表格：每格折行後，以最高的那格為準，逐行畫出框線
          const tableRow = (cells: Seg[][], head: boolean, k: string) => {
            const wrapped = cells.map((c, i) => wrapSegs(c, ws[i] ?? 1))
            const height = Math.max(1, ...wrapped.map(l => l.length))
            return Array.from({ length: height }, (_, ln) => (
              <Text key={`${k}l${ln}`}>
                {ws.map((w, c) => {
                  const segs = wrapped[c]?.[ln] ?? []
                  return (
                    <Text key={`c${c}`}>
                      <Text color={C.rule}>{c === 0 ? '│ ' : ' │ '}</Text>
                      {segs.map((g, gi) => segText(g, `g${gi}`, head))}
                      {' '.repeat(Math.max(0, w - segWidth(segs)))}
                    </Text>
                  )
                })}
                <Text color={C.rule}>{' │'}</Text>
              </Text>
            ))
          }
          const edge = (l: string, m: string, r: string, k: string) =>
            <Text key={k} color={C.rule}>{l + ws.map(w => '─'.repeat(w + 2)).join(m) + r}</Text>
          const body = cellsOf.slice(1)
          // 每一列之間都加分隔線：列多、或格子折成多行時都看得出哪幾行是同一列
          const out: RenderChildren[] = [edge('╭', '┬', '╮', 'top'), ...tableRow(cellsOf[0] ?? [], true, 'h'), edge('├', '┼', '┤', 'hs')]
          body.forEach((r, i) => {
            if (i > 0) out.push(edge('├', '┼', '┤', `s${i}`))
            out.push(...tableRow(r, false, `r${i}`))
          })
          out.push(edge('╰', '┴', '╯', 'bottom'))
          rows.push(<Box key={key} flexDirection="column">{out}</Box>)
          break
        }
        case 'raw':
          rows.push(<Box key={key} flexDirection="column">{await next({ ...e, props: { ...e.props, text: b.raw } })}</Box>)
          break
        case 'para':
          rows.push(
            <Box key={key}>
              {isSessionHint(b.text)
                ? <Text><Text color={C.yellow} bold>{'⚠ '}</Text>{inline(b.text, C.yellow)}</Text>
                : isQuestion(b, idx) ? <Text color={C.sky} bold>{plain(b.text)}</Text> : inline(b.text)}
            </Box>,
          )
          break
      }
    }

    return <Box flexDirection="column">{rows}</Box>
  })
}
