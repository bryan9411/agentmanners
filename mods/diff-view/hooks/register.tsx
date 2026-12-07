import type { Register } from 'claude-code'

// 改檔結果（Edit、Write）：平常收合成一行摘要；點「展開」只打開這一個，ctrl+o 則一次全部展開。
// Claude Code 收成一行的工具群組（Ran 1 shell command、Read 3 files…）也加上「展開」按鈕。
// 只在終端機生效；其他介面、出錯、被擋下待審核時都照 Claude Code 原樣畫。
// 配色：Catppuccin Mocha

const BASE = '#1e1e2e'
const C = {
  text: '#cdd6f4',
  subtext: '#a6adc8',
  overlay: '#6c7086',
  divider: '#7f849c',
  border: '#585b70',
  header: '#181825',
  red: '#f38ba8',
  green: '#a6e3a1',
  redText: '#f2cdcd',
  greenText: '#d9f2d4',
}

// 展開時最多畫幾行 diff，超過就註明還有幾行
const MAX_LINES = 80

type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }
type EditResult = {
  filePath?: unknown
  type?: unknown
  content?: unknown
  structuredPatch?: unknown
  staged?: unknown
}

// 在底色上疊一層半透明顏色，算出終端機用的實色
function blend(color: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const out = [0, 1, 2].map(i => Math.round(ch(BASE, i) + (ch(color, i) - ch(BASE, i)) * alpha))
  return `#${out.map(n => n.toString(16).padStart(2, '0')).join('')}`
}
const BG = {
  del: blend(C.red, 0.12),
  add: blend(C.green, 0.12),
  delWord: blend(C.red, 0.38),
  addWord: blend(C.green, 0.38),
}

// 字串在終端機佔的欄數：中日韓全形字算 2 欄
function cellsOf(ch: string): number {
  const c = ch.codePointAt(0) ?? 0
  return c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6)) ? 2 : 1
}
function cells(text: string): number {
  let n = 0
  for (const ch of text) n += cellsOf(ch)
  return n
}

// 依欄數切掉超出的部分，回傳切好的字串
function fit(text: string, width: number): string {
  let out = ''
  let used = 0
  for (const ch of text) {
    const w = cellsOf(ch)
    if (used + w > width) return width > 1 ? `${out.slice(0, -1)}…` : out
    out += ch
    used += w
  }
  return out
}

function hunksOf(out: EditResult): Hunk[] {
  if (!Array.isArray(out.structuredPatch)) return []
  return out.structuredPatch.filter(
    (h): h is Hunk => typeof h === 'object' && h !== null && Array.isArray((h as Hunk).lines),
  )
}

function stats(hunks: Hunk[]): { add: number; del: number } {
  let add = 0
  let del = 0
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.startsWith('+')) add += 1
      else if (l.startsWith('-')) del += 1
    }
  }
  return { add, del }
}

// 一段修改從第幾行開始算「改在這裡」：跳過前面沒改的行
function firstChangedLine(h: Hunk): number {
  let n = h.newStart
  for (const l of h.lines) {
    if (l.startsWith('+') || l.startsWith('-')) return n
    n += 1
  }
  return h.newStart
}

// 同一行改了哪幾個字：去掉前後相同的部分，剩下中間就是改的字
function changedRange(a: string, b: string): { pre: number; sufA: number; sufB: number } {
  const x = [...a]
  const y = [...b]
  let pre = 0
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre += 1
  let suf = 0
  while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf += 1
  return { pre, sufA: x.length - suf, sufB: y.length - suf }
}

type Row =
  | { kind: 'gap'; text: string }
  | { kind: 'line'; sign: ' ' | '+' | '-'; no: number; text: string; word?: [number, number] }

// 把每段修改攤平成要畫的列：段落標頭、沒改的行、刪除的行、新增的行
function rowsOf(hunks: Hunk[]): Row[] {
  const rows: Row[] = []
  for (const h of hunks) {
    const end = h.newStart + Math.max(h.newLines, 1) - 1
    rows.push({ kind: 'gap', text: `⋯ 第 ${h.newStart}–${end} 行` })
    let oldNo = h.oldStart
    let newNo = h.newStart
    const lines = h.lines.map(l => l.replace(/\t/g, '  '))
    let i = 0
    while (i < lines.length) {
      const l = lines[i] as string
      if (l.startsWith('-')) {
        // 一組連續的刪除，接著一組連續的新增：一對一配對，標出改了哪幾個字
        const dels: string[] = []
        while (i < lines.length && (lines[i] as string).startsWith('-')) dels.push((lines[i++] as string).slice(1))
        const adds: string[] = []
        while (i < lines.length && (lines[i] as string).startsWith('+')) adds.push((lines[i++] as string).slice(1))
        const pairs = dels.length === adds.length
        dels.forEach((text, k) => {
          const r = pairs ? changedRange(text, adds[k] as string) : null
          rows.push({ kind: 'line', sign: '-', no: oldNo++, text, word: r ? [r.pre, r.sufA] : undefined })
        })
        adds.forEach((text, k) => {
          const r = pairs ? changedRange(dels[k] as string, text) : null
          rows.push({ kind: 'line', sign: '+', no: newNo++, text, word: r ? [r.pre, r.sufB] : undefined })
        })
        continue
      }
      if (l.startsWith('+')) {
        rows.push({ kind: 'line', sign: '+', no: newNo++, text: l.slice(1) })
      } else if (!l.startsWith('\\')) {
        rows.push({ kind: 'line', sign: ' ', no: newNo, text: l.slice(1) })
        oldNo += 1
        newNo += 1
      }
      i += 1
    }
  }
  return rows
}

export const register: Register = on => {
  // 使用者點「展開」打開的項目（重新載入後回到收合）
  const opened = new Set<string>()
  const flip = (id: string) => {
    if (opened.has(id)) opened.delete(id)
    else opened.add(id)
  }

  // 工具群組：收合時在同一行最後加「展開」；打開後展開成一列一列，最後加「收合」
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isActive || e.props.isExpanded) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const toggle = () => {
      flip(e.requestId)
      $.ui.invalidate('ui.render')
    }

    if (opened.has(e.requestId)) {
      const rows = await next({ ...e, props: { ...e.props, isExpanded: true } })
      return (
        <Box flexDirection="column">
          {rows}
          <Box marginLeft={2}>
            <Button key="toggle" label="收合" onPress={toggle} />
          </Box>
        </Box>
      )
    }

    const row = await next(e)
    return (
      <Box flexDirection="row" alignItems="flex-end">
        {row}
        <Box marginLeft={1}>
          <Button key="toggle" label="展開" onPress={toggle} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const tool = e.props.tool
    if (e.surface !== 'terminal' || e.props.isErrored || (tool !== 'Edit' && tool !== 'Write')) return next(e)
    const out = e.props.output as EditResult | null
    if (!out || typeof out !== 'object' || out.staged === true || typeof out.filePath !== 'string') return next(e)

    const isNew = tool === 'Write' && out.type === 'create'
    const content = typeof out.content === 'string' ? out.content : ''
    const newLines = content === '' ? 0 : content.replace(/\n$/, '').split('\n').length
    const hunks = isNew
      ? [{ oldStart: 0, oldLines: 0, newStart: 1, newLines, lines: content.replace(/\n$/, '').split('\n').map(l => `+${l}`) }]
      : hunksOf(out)
    if (!isNew && hunks.length === 0) return next(e)

    const { add, del } = stats(hunks)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isOpen = opened.has(e.requestId)
    const toggle = () => {
      flip(e.requestId)
      $.ui.invalidate('ui.render')
    }

    // 平常：一行摘要，最後加「展開」
    if (!e.props.isExpanded && !isOpen) {
      let where: string
      if (isNew) where = ''
      else if (hunks.length === 1) where = ` · 第 ${firstChangedLine(hunks[0] as Hunk)} 行`
      else where = ` · ${hunks.length} 處修改（第 ${hunks.slice(0, 3).map(firstChangedLine).join('、')}${hunks.length > 3 ? '…' : ''} 行）`
      return (
        <Box flexDirection="row">
          <Text>
            <Text color={C.overlay}>{'  ⎿  '}</Text>
            {isNew ? (
              <Text color={C.green}>{`新檔案 · ${newLines} 行`}</Text>
            ) : (
              <Text>
                <Text color={C.green}>{`+${add}`}</Text> <Text color={C.red}>{`−${del}`}</Text>
              </Text>
            )}
            <Text color={C.overlay}>{`${where} `}</Text>
          </Text>
          <Button key="toggle" label="展開" onPress={toggle} />
        </Box>
      )
    }

    // 展開（點「展開」或 ctrl+o）：每個檔案一張框
    const cwd = await $.session.cwd()
    const path = out.filePath.startsWith(`${cwd}/`) ? out.filePath.slice(cwd.length + 1) : out.filePath
    const columns = e.viewport?.columns ?? 100
    const inner = Math.max(30, columns - 3 - 2 - 2) // 左縮排 3、框線 2、左右留白 2

    const rows = rowsOf(hunks)
    const shown = rows.slice(0, MAX_LINES)
    const hidden = rows.slice(MAX_LINES).filter(r => r.kind === 'line').length
    const digits = String(Math.max(1, ...rows.map(r => (r.kind === 'line' ? r.no : 0)))).length

    const statText = isNew ? `新檔案 · ${newLines} 行` : `+${add} −${del}${hunks.length > 1 ? ` · ${hunks.length} 處` : ''}`
    const name = fit(path, Math.max(10, inner - cells(statText) - 2))
    const gap = ' '.repeat(Math.max(1, inner - cells(name) - cells(statText)))

    return (
      <Box marginLeft={3} borderStyle="round" borderColor={C.border} flexDirection="column" paddingX={1}>
        <Text>
          <Text bold color={C.text}>{name}</Text>
          {gap}
          {isNew ? (
            <Text color={C.green}>{statText}</Text>
          ) : (
            <Text>
              <Text color={C.green}>{`+${add}`}</Text> <Text color={C.red}>{`−${del}`}</Text>
              <Text color={C.divider}>{hunks.length > 1 ? ` · ${hunks.length} 處` : ''}</Text>
            </Text>
          )}
        </Text>
        {shown.map(row => {
          if (row.kind === 'gap') return <Text color={C.divider}>{fit(`  ${row.text}`, inner)}</Text>

          const gutter = `${String(row.no).padStart(digits)} ${row.sign === ' ' ? ' ' : row.sign === '+' ? '+' : '−'} `
          const room = inner - cells(gutter)
          const text = fit(row.text, room)
          const pad = ' '.repeat(Math.max(0, room - cells(text)))
          if (row.sign === ' ') {
            return (
              <Text>
                <Text color={C.overlay}>{gutter}</Text>
                <Text color={C.subtext}>{text}</Text>
              </Text>
            )
          }

          const isAdd = row.sign === '+'
          const bg = isAdd ? BG.add : BG.del
          const fg = isAdd ? C.greenText : C.redText
          const chars = [...text]
          const [a, b] = row.word && text === row.text ? row.word : [chars.length, chars.length]
          return (
            <Text backgroundColor={bg}>
              <Text color={isAdd ? C.green : C.red}>{gutter}</Text>
              <Text color={fg}>{chars.slice(0, a).join('')}</Text>
              <Text color="#ffffff" backgroundColor={isAdd ? BG.addWord : BG.delWord}>{chars.slice(a, b).join('')}</Text>
              <Text color={fg}>{chars.slice(b).join('')}</Text>
              {pad}
            </Text>
          )
        })}
        {hidden > 0 ? <Text color={C.divider}>{`  ⋯ 其餘 ${hidden} 行，完整內容請看檔案`}</Text> : null}
        {isOpen && !e.props.isExpanded ? <Button key="toggle" label="收合" onPress={toggle} /> : null}
      </Box>
    )
  })
}
