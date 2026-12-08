import { atom, read, update } from 'claude-code'
import type { Elements, Register, Timer } from 'claude-code'
import { T, themed, useTheme } from './theme'

// 改檔結果（Edit、Write，以及指令改到的檔案）：平常收合成一行摘要；點「展開」只打開這一個，ctrl+o 則一次全部展開。
// Claude Code 收成一行的工具群組（Ran 1 shell command、Read 3 files…）也加上「展開」按鈕，
// 群組裡有指令時標出成功（✓）或失敗（✗）；單獨一列的失敗指令加上紅框。
// 「失敗」也包含 exit code 是 0、但 Claude Code 從輸出看出測試或檢查失敗的指令（如 npm test | tail）。
// 只在終端機生效；其他介面、出錯、被擋下待審核時都照 Claude Code 原樣畫。
// 配色：深色 Catppuccin Mocha、淺色 Latte，依 Claude Code 主題自動切換（見 theme.ts）

const C = themed(p => ({
  text: p.text,
  subtext: p.subtext,
  overlay: p.overlay,
  divider: p.muted,
  border: p.border,
  header: p.header,
  red: p.red,
  green: p.green,
  redText: p.redText,
  greenText: p.greenText,
  blue: p.blue,
  sky: p.sky,
  mauve: p.mauve,
  peach: p.peach,
}))

// 失敗原因最多顯示幾欄
const MAX_REASON = 60

// 展開時最多畫幾行 diff，超過就註明還有幾行
const MAX_LINES = 80
// 群組展開後，每個指令的輸出最多列幾行
const MAX_OUTPUT_LINES = 6
// 指令改到的檔案：收合時最多列幾個、展開時最多畫幾張框
const MAX_FILES_LISTED = 3
const MAX_FILES_DRAWN = 10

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
  const out = [0, 1, 2].map(i => Math.round(ch(T.base, i) + (ch(color, i) - ch(T.base, i)) * alpha))
  return `#${out.map(n => n.toString(16).padStart(2, '0')).join('')}`
}
const BG = themed(p => ({
  del: blend(p.red, 0.12),
  add: blend(p.green, 0.12),
  delWord: blend(p.red, 0.38),
  addWord: blend(p.green, 0.38),
}))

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
  return hunkList(out.structuredPatch)
}

function hunkList(list: unknown): Hunk[] {
  if (!Array.isArray(list)) return []
  return list.filter(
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

// 指令輸出裡的測試結果：「48 passed」「2 failed」（jest、vitest、pytest、mocha 的寫法），取最後一次出現的數字
export function testSummary(text: string): string {
  const last = (re: RegExp): number | null => {
    let n: number | null = null
    for (const m of text.matchAll(re)) n = Number(m[1])
    return n
  }
  const passed = last(/(\d+) (?:passed|passing)\b/gi)
  const failed = last(/(\d+) (?:failed|failing)\b/gi)
  const parts: string[] = []
  if (passed !== null) parts.push(`${passed} 通過`)
  if (failed !== null && failed > 0) parts.push(`${failed} 失敗`)
  return parts.join(' · ')
}

// 失敗指令的錯誤文字：「Exit code 1\n…」；拿出 exit code 和第一行原因
export function failureOf(text: string): { code: number | null; reason: string } {
  const code = /Exit code (\d+)/.exec(text)
  const reason = text
    .split('\n')
    .map(l => l.trim())
    .find(l => l !== '' && !/^Exit code \d+$/.test(l)) ?? ''
  return { code: code ? Number(code[1]) : null, reason }
}

// 指令的輸出文字：成功時是 { stdout, stderr }，失敗時是錯誤文字
function outputText(output: unknown): string {
  if (typeof output === 'string') return output
  if (output && typeof output === 'object') {
    const o = output as { stdout?: unknown; stderr?: unknown }
    return [o.stdout, o.stderr].filter((t): t is string => typeof t === 'string').join('\n')
  }
  return ''
}

function isInterrupted(output: unknown): boolean {
  return !!output && typeof output === 'object' && (output as { interrupted?: unknown }).interrupted === true
}

// exit code 是 0，但 Claude Code 從輸出看出測試或檢查失敗（例如接了管線的 npm test | tail）
export function hiddenFailure(output: unknown): string {
  if (!output || typeof output !== 'object') return ''
  const kind = (output as { hiddenRunFailure?: unknown }).hiddenRunFailure
  if (kind === 'tests') return '測試失敗'
  if (kind === 'other') return '檢查失敗'
  return ''
}

// 多行指令只顯示第一行（太長就截斷），後面註明共幾行
function oneLine(command: string, width: number): string {
  const lines = command.trim().split('\n')
  const note = lines.length > 1 ? ` …（共 ${lines.length} 行）` : ''
  return fit(lines[0] ?? '', Math.max(10, width - cells(note))) + note
}

// 指令輸出拆成一行一行：去掉終端機色碼、前後空行
export function outputLines(output: unknown): string[] {
  // eslint-disable-next-line no-control-regex
  const lines = outputText(output).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\t/g, '  ').split('\n').map(l => l.replace(/\s+$/, ''))
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

// 失敗指令的標題：「✗ 失敗 · exit 1」「✗ 測試失敗 · 46 通過 · 2 失敗」
function statusOf(output: unknown, isErrored: boolean): string {
  const text = outputText(output)
  if (!isErrored) return ['✗ ' + hiddenFailure(output), testSummary(text)].filter(Boolean).join(' · ')
  const { code } = failureOf(text)
  return ['✗ 失敗', code !== null ? `exit ${code}` : '', testSummary(text)].filter(Boolean).join(' · ')
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

// 展開群組裡一列的標題：工具名稱、對象（檔案、查詢…）、圓點顏色
// MCP 工具（mcp__伺服器__工具）寫成「伺服器 · 工具」
export function toolSpec(tool: string, input: unknown, cwd: string): { label: string; arg: string; color: string } {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  const path = str(i.file_path) || str(i.notebook_path)
  if (EDIT_TOOLS.has(tool)) return { label: tool === 'Write' ? 'Write' : 'Update', arg: relative(path, cwd), color: C.blue }
  if (tool === 'Read') return { label: 'Read', arg: relative(path, cwd), color: C.sky }
  // 對象：常見欄位依序找第一個有值的
  const first = ['description', 'query', 'pattern', 'url', 'skill', 'prompt', 'title', 'slug', 'path']
    .map(k => str(i[k]))
    .find(v => v !== '') ?? Object.values(i).map(str).find(v => v !== '') ?? ''
  const mcp = mcpParts(tool)
  if (mcp) return { label: `${mcp.server} · ${mcp.name}`, arg: first, color: C.mauve }
  if (tool === 'Agent') return { label: '子代理', arg: str(i.description) || first, color: C.overlay }
  return { label: tool, arg: first, color: C.overlay }
}

// MCP 工具名稱（mcp__伺服器__工具）拆成好讀的伺服器名與工具名；不是 MCP 工具就是 null
export function mcpParts(tool: string): { server: string; name: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (!m) return null
  return {
    server: (m[1] as string).replace(/^claude_ai_|^plugin_/, '').replace(/_/g, ' '),
    name: (m[2] as string).replace(/_/g, ' '),
  }
}

// 單獨一列時，標題與結果改用精簡樣式的工具；問答、規劃、待辦這類結果裡有使用者要看的內容，不收
const COMPACT_TOOLS = new Set(['Skill', 'Agent', 'WebSearch', 'WebFetch', 'ToolSearch', 'Grep', 'Glob', 'LSP'])
export function isCompactTool(tool: string): boolean {
  return COMPACT_TOOLS.has(tool) || mcpParts(tool) !== null
}

// 工具結果裡的文字：字串、{ type: 'text', text } 區塊、或 { content | result | text } 欄位
function resultText(output: unknown): string {
  if (typeof output === 'string') return output
  if (Array.isArray(output)) {
    return output
      .map(b => (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : ''))
      .filter(Boolean)
      .join('\n')
  }
  if (output && typeof output === 'object') {
    const o = output as { content?: unknown; result?: unknown; text?: unknown }
    for (const v of [o.content, o.result, o.text]) {
      const t = resultText(v)
      if (t) return t
    }
  }
  return ''
}

// 使用者在權限詢問時拒絕、或按 Esc 中斷：不是工具本身失敗
export function isRejection(text: string): boolean {
  return /doesn'?t want to (proceed|take this action)|user (rejected|denied|declined)|rejected by (the )?user|interrupted by user|^\s*\[?Request interrupted/i.test(text.slice(0, 300))
}

// 失敗紅框的標題：「改檔失敗」「claude-artifacts · edit version 失敗」
function failedLabel(tool: string): string {
  if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') return '改檔'
  if (tool === 'Write') return '寫檔'
  if (tool === 'Read') return '讀檔'
  const mcp = mcpParts(tool)
  return mcp ? `${mcp.server} · ${mcp.name} ` : `${tool} `
}

// 「第一行（共 N 行）」
function firstLineSummary(text: string): string {
  const lines = outputLines(text)
  if (lines.length === 0) return ''
  return lines.length > 1 ? `${lines[0]}（共 ${lines.length} 行）` : (lines[0] as string)
}

// 收合的群組那一行：「改 2 檔 +114 −3 · 讀 1 檔 · 查 claude-artifacts 2 次 · 跑 1 指令」
export function groupSummary(calls: readonly { tool: string; input: unknown; output?: unknown }[]): string {
  const order: string[] = []
  const counts = new Map<string, number>()
  const add = (key: string) => {
    if (!counts.has(key)) order.push(key)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const edited = new Set<string>()
  let plus = 0
  let minus = 0
  for (const c of calls) {
    if (EDIT_TOOLS.has(c.tool)) {
      const i = (c.input && typeof c.input === 'object' ? c.input : {}) as { file_path?: unknown; notebook_path?: unknown }
      const path = typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : `#${edited.size}`
      if (!edited.has(path)) {
        edited.add(path)
        add('edit')
      }
      const f = changedFile(c.tool, c.output, '')
      if (f) {
        const s = stats(f.hunks)
        plus += s.add
        minus += s.del
      }
    } else if (c.tool === 'Read') add('read')
    else if (c.tool === 'Bash') add('bash')
    else if (c.tool === 'Grep' || c.tool === 'Glob' || c.tool === 'ToolSearch') add('search')
    else add(mcpParts(c.tool)?.server ?? c.tool)
  }
  return order
    .map(key => {
      const n = counts.get(key) ?? 0
      if (key === 'edit') return `改 ${n} 檔${plus || minus ? ` +${plus}${minus ? ` −${minus}` : ''}` : ''}`
      if (key === 'read') return `讀 ${n} 檔`
      if (key === 'bash') return `跑 ${n} 指令`
      if (key === 'search') return `搜 ${n} 次`
      return `${key} ${n} 次`
    })
    .join(' · ')
}

// 改檔工具的結果：一個檔案的增刪行數；不是改檔或看不出來就是 null
function changedFile(tool: string, output: unknown, cwd: string): FileDiff | null {
  if (!EDIT_TOOLS.has(tool) || !output || typeof output !== 'object') return null
  const out = output as EditResult
  if (typeof out.filePath !== 'string') return null
  if (tool === 'Write' && out.type === 'create') {
    const content = typeof out.content === 'string' ? out.content.replace(/\n$/, '') : ''
    const lines = content === '' ? [] : content.split('\n').map(l => `+${l}`)
    return { path: relative(out.filePath, cwd), kind: 'new', hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines }] }
  }
  const hunks = hunksOf(out)
  return hunks.length > 0 ? { path: relative(out.filePath, cwd), kind: 'edit', hunks } : null
}

// 其他工具的結果摘要：讀檔寫行數，其他寫輸出的第一行
export function resultSummary(tool: string, output: unknown): string {
  if (tool === 'Read' && output && typeof output === 'object') {
    const f = (output as { file?: { numLines?: unknown; startLine?: unknown; totalLines?: unknown } }).file
    if (f && typeof f.numLines === 'number') {
      const start = typeof f.startLine === 'number' ? f.startLine : 1
      const total = typeof f.totalLines === 'number' ? f.totalLines : f.numLines
      return f.numLines >= total ? `${f.numLines} 行` : `第 ${start}–${start + f.numLines - 1} 行（共 ${total} 行）`
    }
  }
  const o = (output && typeof output === 'object' ? output : {}) as Record<string, unknown>
  if (tool === 'Skill' && typeof o.commandName === 'string') {
    return typeof o.result === 'string' ? `/${o.commandName} · ${firstLineSummary(o.result)}` : `載入 /${o.commandName}`
  }
  if (tool === 'WebSearch' && Array.isArray(o.results)) {
    const hits = o.results.reduce((n: number, r) => n + (r && typeof r === 'object' && Array.isArray((r as { content?: unknown }).content) ? ((r as { content: unknown[] }).content.length) : 0), 0)
    return `${hits} 筆結果${typeof o.durationSeconds === 'number' ? ` · ${Math.round(o.durationSeconds)}s` : ''}`
  }
  if (tool === 'WebFetch' && typeof o.code === 'number') {
    return `${o.code} ${typeof o.codeText === 'string' ? o.codeText : ''}`.trim() + (typeof o.bytes === 'number' ? ` · ${Math.max(1, Math.round(o.bytes / 1024))} KB` : '')
  }
  if (tool === 'ToolSearch' && Array.isArray(o.matches)) {
    return o.matches.length > 0 ? `載入 ${o.matches.length} 個工具` : '沒有找到工具'
  }
  if (tool === 'Agent') {
    const type = typeof o.agentType === 'string' ? `${o.agentType} ` : ''
    const text = resultText(output)
    // 背景子代理：這時只有「已啟動」，回報要等它做完
    if (o.status === 'async_launched' || /async agent launched/i.test(text)) return `${type}子代理已在背景開始`
    return `${type}子代理回報${text ? ` ${outputLines(text).length} 行` : ''}`
  }
  return firstLineSummary(resultText(output))
}

type Ui = Elements['terminal']
// 一個檔案的修改：new 新檔案、gone 刪除、edit 修改
type FileDiff = { path: string; hunks: Hunk[]; kind: 'new' | 'gone' | 'edit' }

function relative(path: string, cwd: string): string {
  return path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path
}

// 指令改到的檔案（Claude Code 放在 Bash 結果的 bashEditDiff）；沒有就是 null
export function bashDiffs(output: unknown, cwd: string): { files: FileDiff[]; more: number } | null {
  if (!output || typeof output !== 'object') return null
  const d = (output as { bashEditDiff?: unknown }).bashEditDiff
  if (!d || typeof d !== 'object') return null
  const list = (d as { files?: unknown }).files
  if (!Array.isArray(list)) return null
  const files: FileDiff[] = []
  for (const f of list) {
    if (!f || typeof f !== 'object' || typeof (f as { filePath?: unknown }).filePath !== 'string') continue
    const file = f as { filePath: string; hunks?: unknown; created?: unknown; deleted?: unknown }
    files.push({
      path: relative(file.filePath, cwd),
      hunks: hunkList(file.hunks),
      kind: file.created === true ? 'new' : file.deleted === true ? 'gone' : 'edit',
    })
  }
  if (files.length === 0) return null
  const more = (d as { moreFiles?: unknown }).moreFiles
  return { files, more: typeof more === 'number' && more > 0 ? more : 0 }
}

// 拿掉 bashEditDiff，讓 Claude Code 只畫指令的輸出
function withoutDiff(output: unknown): unknown {
  const { bashEditDiff: _diff, ...rest } = output as Record<string, unknown>
  return rest
}

// 「+12 −2」「新檔案 · 8 行」「已刪除 · 30 行」
function statText(f: FileDiff): string {
  const { add, del } = stats(f.hunks)
  if (f.kind === 'new') return `新檔案 · ${add} 行`
  if (f.kind === 'gone') return `已刪除 · ${del} 行`
  return `+${add} −${del}${f.hunks.length > 1 ? ` · ${f.hunks.length} 處` : ''}`
}

function statLabel(ui: Ui, f: FileDiff) {
  const { Text } = ui
  const { add, del } = stats(f.hunks)
  if (f.kind === 'new') return <Text color={C.green}>{statText(f)}</Text>
  if (f.kind === 'gone') return <Text color={C.red}>{statText(f)}</Text>
  return (
    <Text>
      <Text color={C.green}>{`+${add}`}</Text> <Text color={C.red}>{`−${del}`}</Text>
      <Text color={C.divider}>{f.hunks.length > 1 ? ` · ${f.hunks.length} 處` : ''}</Text>
    </Text>
  )
}

// 一個檔案一張框：上方檔名與增刪行數，下面每一行有行號、淡色底，並標出改了哪幾個字
function diffBox(ui: Ui, f: FileDiff, columns: number) {
  const { Box, Text } = ui
  const inner = Math.max(30, columns - 3 - 2 - 2) // 左縮排 3、框線 2、左右留白 2

  const rows = rowsOf(f.hunks)
  const shown = rows.slice(0, MAX_LINES)
  const hidden = rows.slice(MAX_LINES).filter(r => r.kind === 'line').length
  const digits = String(Math.max(1, ...rows.map(r => (r.kind === 'line' ? r.no : 0)))).length

  const name = fit(f.path, Math.max(10, inner - cells(statText(f)) - 2))
  const gap = ' '.repeat(Math.max(1, inner - cells(name) - cells(statText(f))))

  return (
    <Box marginLeft={3} borderStyle="round" borderColor={C.border} flexDirection="column" paddingX={1}>
      <Text>
        <Text bold color={C.text}>{name}</Text>
        {gap}
        {statLabel(ui, f)}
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
            <Text color={T.wordText} backgroundColor={isAdd ? BG.addWord : BG.delWord}>{chars.slice(a, b).join('')}</Text>
            <Text color={fg}>{chars.slice(b).join('')}</Text>
            {pad}
          </Text>
        )
      })}
      {hidden > 0 ? <Text color={C.divider}>{`  ⋯ 其餘 ${hidden} 行，完整內容請看檔案`}</Text> : null}
    </Box>
  )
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

// 指令執行中每秒加一，讓執行中那一列的秒數跟著跳
const TICK = atom({ plugin: 'diff-view', key: 'tick' } as const, 0)

// 子代理這段時間做了什麼：讀了哪些檔、跑幾個指令、搜幾次、改了哪些檔，以及最近一個動作
type AgentWork = { reads: Set<string>; bash: number; search: number; edits: Set<string>; last: string }

const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'ToolSearch', 'LSP'])
const EDIT_TOOL_NAMES = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

export function agentWorkText(w: AgentWork | undefined): string {
  if (!w) return ''
  const parts: string[] = []
  if (w.reads.size > 0) parts.push(`讀 ${w.reads.size} 檔`)
  if (w.search > 0) parts.push(`搜 ${w.search}`)
  if (w.bash > 0) parts.push(`跑 ${w.bash} 指令`)
  if (w.edits.size > 0) parts.push(`改 ${w.edits.size} 檔`)
  return parts.join(' · ')
}

function elapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

export const register: Register = on => {
  useTheme(on)
  // 執行中的指令：tool_use_id → 開始時間；有指令在跑時每秒更新 TICK
  const started = new Map<string, number>()
  // 找不到開始時間時，第一次畫出來的時間
  const firstSeen = new Map<string, number>()
  let ticker: Timer | null = null
  // 執行中的子代理：Agent 那一列的 tool_use_id → 開始時間；子代理 id ↔ 那一列；各子代理做了什麼
  const agentStarted = new Map<string, number>()
  const agentRow = new Map<string, string>()
  const agentWork = new Map<string, AgentWork>()
  // 已經開始、還不知道子代理 id 的 Agent 列
  const unlinked: string[] = []
  // 在背景跑的子代理：Agent 那一列的呼叫馬上就回來，子代理自己做完才算結束
  const background = new Set<string>()

  const forgetAgent = (id: string) => {
    agentStarted.delete(id)
    agentWork.delete(id)
    background.delete(id)
    const i = unlinked.indexOf(id)
    if (i >= 0) unlinked.splice(i, 1)
    for (const [agent, row] of agentRow) if (row === id) agentRow.delete(agent)
  }

  const stopTicker = () => {
    if (started.size === 0 && agentStarted.size === 0 && ticker) {
      ticker.cancel()
      ticker = null
    }
  }

  // 子代理產生時記下它屬於哪一列
  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    if (result.agentId && e.tool_use_id) {
      agentRow.set(result.agentId, e.tool_use_id)
      const i = unlinked.indexOf(e.tool_use_id)
      if (i >= 0) unlinked.splice(i, 1)
      if (e.background) {
        background.add(e.tool_use_id)
        if (!agentStarted.has(e.tool_use_id)) agentStarted.set(e.tool_use_id, await $.clock.now())
        if (!ticker) ticker = $.clock.every(1000, () => void update($, TICK, n => (n ?? 0) + 1).catch(() => undefined))
      }
    }
    return result
  }).catch(($, e, next) => next(e))

  // 背景子代理做完（它自己那一輪結束）：那一列回到完成的樣子
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const row = e.agentId ? agentRow.get(e.agentId) : undefined
    if (row && background.has(row)) {
      forgetAgent(row)
      stopTicker()
      $.ui.invalidate('ui.render')
    }
    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    // 子代理裡的工具呼叫：只計數，不改內容
    if (e.agentId) {
      if (!agentRow.has(e.agentId) && unlinked.length === 1) agentRow.set(e.agentId, unlinked.shift() as string)
      const row = agentRow.get(e.agentId)
      if (row) {
        const w = agentWork.get(row) ?? { reads: new Set<string>(), bash: 0, search: 0, edits: new Set<string>(), last: '' }
        const path = (e as { file_path?: unknown }).file_path
        if (e.tool === 'Read' && typeof path === 'string') w.reads.add(path)
        else if (EDIT_TOOL_NAMES.has(e.tool) && typeof path === 'string') w.edits.add(path)
        else if (e.tool === 'Bash') w.bash += 1
        else if (SEARCH_TOOLS.has(e.tool) || /codegraph/i.test(e.tool)) w.search += 1
        const spec = toolSpec(e.tool, e, await $.session.cwd().catch(() => ''))
        w.last = `${spec.label}${spec.arg ? ` ${spec.arg}` : ''}`
        agentWork.set(row, w)
      }
    }

    if (e.tool === 'Agent' && !e.agentId) {
      const id = e.tool_use_id
      agentStarted.set(id, await $.clock.now())
      unlinked.push(id)
      if (!ticker) ticker = $.clock.every(1000, () => void update($, TICK, n => (n ?? 0) + 1).catch(() => undefined))
      try {
        return await next(e)
      } finally {
        // 背景子代理還在跑：留著，等它做完再清
        if (!background.has(id)) forgetAgent(id)
        stopTicker()
      }
    }

    if (e.tool !== 'Bash') return next(e)
    const id = e.tool_use_id
    started.set(id, await $.clock.now())
    if (!ticker) ticker = $.clock.every(1000, () => void update($, TICK, n => (n ?? 0) + 1).catch(() => undefined))
    try {
      return await next(e)
    } finally {
      started.delete(id)
      stopTicker()
    }
  }).catch(($, e, next) => next(e))

  // 執行中的子代理：「⏺ 子代理 · 說明 · 42s · 讀 8 檔 · 跑 2 指令」，下一行是它正在做的事；
  // ctrl+o 照 Claude Code 原樣
  on('ui.render', { component: 'ToolUse', props: { tool: 'Agent' } }, async ($, e, next) => {
    const p = e.props
    const running = p.isRunning || background.has(p.tool_use_id)
    if (e.surface !== 'terminal' || !running || p.isExpanded) return next(e)
    const input = (p.input ?? {}) as { description?: unknown; subagent_type?: unknown }
    await read($, TICK) // 每秒重畫
    const now = await $.clock.now()
    const id = p.tool_use_id
    let start = agentStarted.get(id) ?? firstSeen.get(id)
    if (start === undefined) {
      start = now
      firstSeen.set(id, now)
    }
    const type = typeof input.subagent_type === 'string' && input.subagent_type !== 'general-purpose' ? `（${input.subagent_type}）` : ''
    const head = `子代理${type}${background.has(id) ? ' · 背景' : ''}`
    const description = typeof input.description === 'string' ? input.description : ''
    const work = agentWork.get(id)
    const tail = [elapsed(now - start), agentWorkText(work)].filter(t => t !== '').join(' · ')
    const columns = e.viewport?.columns ?? 100
    const room = Math.max(10, columns - 8 - cells(head) - cells(tail))
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text>
          <Text color={C.peach}>⏺</Text> <Text bold color={C.text}>{head}</Text>
          {description ? <Text color={C.text}>{` · ${fit(description, room)}`}</Text> : null}
          <Text color={C.overlay}>{` · ${tail}`}</Text>
        </Text>
        {work?.last ? <Text color={C.overlay}>{fit(`  ⎿  ${work.last}`, columns - 2)}</Text> : null}
      </Box>
    )
  })

  // 進行中的群組裡有指令在跑：換成精簡的兩行「⏺ 說明 · 經過秒數」「$ 指令縮成一行」，
  // 取代 Claude Code 把整段多行指令印出來的畫法
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !e.props.isActive || e.props.isExpanded) return next(e)
    const running = e.props.calls.filter(c => c.tool === 'Bash' && c.isRunning)
    const call = running[running.length - 1]
    const input = call?.input as { command?: unknown; description?: unknown } | undefined
    if (!call || typeof input?.command !== 'string') return next(e)

    await read($, TICK) // 每秒重畫
    const now = await $.clock.now()
    // 開始時間：照編號找；對不上時，只有一個指令在跑就用它的；都沒有就從第一次畫出來算起
    const key = call.tool_use_id ?? e.requestId
    let start = started.get(key) ?? (started.size === 1 ? [...started.values()][0] : undefined) ?? firstSeen.get(key)
    if (start === undefined) {
      start = now
      firstSeen.set(key, now)
    }
    const columns = e.viewport?.columns ?? 100
    const description = typeof input.description === 'string' ? input.description : '執行指令'
    const done = e.props.calls.length - running.length
    const tail = ` · ${elapsed(now - start)}${running.length > 1 ? ` · ${running.length} 個執行中` : ''}${done > 0 ? ` · 已完成 ${done} 個` : ''}`

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text>
          <Text color={C.peach}>⏺</Text> <Text bold color={C.text}>{fit(description, Math.max(10, columns - 4 - cells(tail)))}</Text>
          <Text color={C.overlay}>{tail}</Text>
        </Text>
        <Text color={C.overlay}>{`  $ ${oneLine(input.command, columns - 6)}`}</Text>
      </Box>
    )
  })

  // 使用者點「展開」打開的項目（重新載入後回到收合）
  const opened = new Set<string>()
  const flip = (id: string) => {
    if (opened.has(id)) opened.delete(id)
    else opened.add(id)
  }
  // 用「展開」按鈕打開的群組裡，各指令的 tool_use_id
  const unfolded = new Set<string>()

  // 群組展開後的其他工具列（改檔、讀檔、MCP 工具…）：一行「工具 + 對象」，下面一行結果摘要；
  // 失敗時紅點並寫出第一行原因。Bash 由下一個 hook 處理；ctrl+o 照 Claude Code 原樣
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const p = e.props
    if (e.surface !== 'terminal' || p.tool === 'Bash' || p.isRunning || !unfolded.has(e.requestId)) return next(e)
    const cwd = await $.session.cwd()
    const spec = toolSpec(p.tool, p.input, cwd)

    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const columns = e.viewport?.columns ?? 100
    const failed = p.isErrored
    const reason = failed ? (outputLines(p.output).find(l => !/^Exit code \d+$/.test(l)) ?? '') : ''
    const file = failed ? null : changedFile(p.tool, p.output, cwd)
    const summary = failed || file ? '' : resultSummary(p.tool, p.output)
    const head = `${spec.label}${spec.arg ? ' ' : ''}`

    return (
      <Box flexDirection="column">
        <Text>
          <Text color={failed ? C.red : p.isInterrupted ? C.overlay : spec.color}>⏺</Text>{' '}
          <Text bold color={C.text}>{head}</Text>
          <Text color={C.subtext}>{fit(spec.arg, Math.max(10, columns - 4 - cells(head)))}</Text>
        </Text>
        {p.isInterrupted ? <Text color={C.overlay}>{'  ⎿  已中斷'}</Text> : null}
        {failed ? (
          <Text>
            <Text color={C.red} bold>{'  ⎿  ✗ 失敗'}</Text>
            {reason ? <Text color={C.redText}>{` · ${fit(reason, Math.max(10, columns - 16))}`}</Text> : null}
          </Text>
        ) : null}
        {file ? (
          <Text>
            <Text color={C.overlay}>{'  ⎿  '}</Text>
            {statLabel(ui, file)}
          </Text>
        ) : null}
        {summary ? <Text color={C.overlay}>{fit(`  ⎿  ${summary}`, columns - 2)}</Text> : null}
      </Box>
    )
  })

  // 群組展開後的指令列：說明一行、指令縮成一行、輸出只列前幾行並加淡色左邊線，
  // 改到的檔案每個一行，失敗時標紅色 ✗。ctrl+o（不是按鈕打開的）照 Claude Code 原樣完整顯示
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const p = e.props
    if (e.surface !== 'terminal' || p.tool !== 'Bash' || p.isRunning || !unfolded.has(e.requestId)) return next(e)
    const input = p.input as { command?: unknown; description?: unknown } | null
    const command = typeof input?.command === 'string' ? input.command : ''
    if (!command) return next(e)

    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const columns = e.viewport?.columns ?? 100
    const description = typeof input?.description === 'string' ? input.description : ''
    const failed = p.isErrored || !!hiddenFailure(p.output)
    const status = p.isInterrupted ? '已中斷' : failed ? statusOf(p.output, p.isErrored) : ''
    const lines = outputLines(p.output)
    const shown = lines.slice(0, MAX_OUTPUT_LINES)
    const diffs = p.isErrored ? null : bashDiffs(p.output, await $.session.cwd())

    return (
      <Box flexDirection="column">
        <Text>
          <Text color={failed ? C.red : p.isInterrupted ? C.overlay : C.green}>⏺</Text>{' '}
          <Text bold color={C.text}>{description ? fit(description, columns - 4) : oneLine(command, columns - 4)}</Text>
        </Text>
        {description ? <Text color={C.overlay}>{`  $ ${oneLine(command, columns - 6)}`}</Text> : null}
        {status ? <Text color={p.isInterrupted ? C.overlay : C.red} bold>{fit(`  ${status}`, columns - 2)}</Text> : null}
        {shown.map(l => (
          <Text>
            <Text color={failed ? C.red : C.border}>{'  │ '}</Text>
            <Text color={failed ? C.redText : C.subtext}>{fit(l, columns - 6)}</Text>
          </Text>
        ))}
        {lines.length > shown.length ? (
          <Text color={C.divider}>{`  │ ⋯ 還有 ${lines.length - shown.length} 行（ctrl+o 看全部）`}</Text>
        ) : null}
        {diffs
          ? diffs.files.slice(0, MAX_FILES_LISTED).map(f => (
              <Text>
                <Text color={C.overlay}>{'  ⎿  '}</Text>
                <Text color={C.text}>{`${f.path} `}</Text>
                {statLabel(ui, f)}
              </Text>
            ))
          : null}
        {diffs && diffs.files.length - MAX_FILES_LISTED + diffs.more > 0 ? (
          <Text color={C.divider}>{`     還有 ${diffs.files.length - MAX_FILES_LISTED + diffs.more} 個檔`}</Text>
        ) : null}
      </Box>
    )
  })

  // 工具群組：收合時在同一行最後加「展開」；打開後展開成一列一列，最後加「收合」
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isActive || e.props.isExpanded) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const toggle = () => {
      flip(e.requestId)
      $.ui.invalidate('ui.render')
    }

    if (opened.has(e.requestId)) {
      // 記下這個群組裡的指令：它們的列改用精簡樣式（ctrl+o 打開的不算，照原樣完整顯示）
      for (const c of e.props.calls) if (c.tool_use_id) unfolded.add(c.tool_use_id)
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

    const { Text } = $.ui.resolve(e)
    // 只有工具呼叫的群組：英文的「Made 2 edits, ran 1 shell command」換成中文摘要；
    // 夾了其他東西（想法以外的提示、出錯的呼叫）的群組照 Claude Code 原樣
    const summary = e.props.isCallsOnly === true ? groupSummary(e.props.calls) : ''
    const anyFailed = e.props.calls.some(
      c => (c.isErrored && !c.isInterrupted && !isRejection(outputText(c.output))) || hiddenFailure(c.output),
    )
    const row = summary ? (
      <Text>
        <Text color={anyFailed ? C.red : C.green}>⏺</Text> <Text color={C.text}>{summary}</Text>
      </Text>
    ) : (
      await next(e)
    )

    // 群組裡的指令：有失敗就標紅色 ✗ 和原因，全部成功標綠色 ✓；被中斷的不算
    const shells = e.props.calls.filter(c => c.tool === 'Bash' && !c.isRunning && !c.isInterrupted)
    const failed = shells.filter(c => c.isErrored || hiddenFailure(c.output))
    // 指令以外失敗的工具；使用者自己拒絕的不算
    const others = e.props.calls.filter(
      c => c.tool !== 'Bash' && c.isErrored && !c.isInterrupted && !isRejection(outputText(c.output)),
    )
    let badge = null
    if (failed.length > 0) {
      const first = failed[0]?.output
      const hidden = hiddenFailure(first)
      // exit 0 卻失敗：原因寫測試結果；真的失敗：原因寫錯誤訊息第一行
      const { code, reason } = hidden ? { code: null, reason: testSummary(outputText(first)) } : failureOf(outputText(first))
      const head =
        failed.length > 1 ? `✗ ${failed.length} 個指令失敗` : `✗ ${hidden || '失敗'}${code !== null ? ` · exit ${code}` : ''}`
      badge = (
        <Text>
          <Text color={C.red} bold>{head}</Text>
          {reason ? <Text color={C.redText}>{` · ${fit(reason, MAX_REASON)}`}</Text> : null}
        </Text>
      )
    } else if (others.length > 0) {
      // 指令都成功，但其他工具失敗（改檔找不到字串、MCP 出錯…）：不能標 ✓
      const first = others[0]
      const reason = outputLines(first?.output).find(l => l !== '') ?? ''
      const head = others.length > 1 ? `✗ ${others.length} 個失敗` : `✗ ${failedLabel(first?.tool ?? '')}失敗`
      badge = (
        <Text>
          <Text color={C.red} bold>{head}</Text>
          {reason ? <Text color={C.redText}>{` · ${fit(reason, MAX_REASON)}`}</Text> : null}
        </Text>
      )
    } else if (shells.length > 0) {
      const tests = testSummary(outputText(shells[shells.length - 1]?.output))
      badge = <Text color={C.green}>{tests ? `✓ ${tests}` : '✓'}</Text>
    }

    return (
      <Box flexDirection="row" alignItems="flex-end">
        {row}
        {badge ? <Box marginLeft={1}>{badge}</Box> : null}
        <Box marginLeft={1}>
          <Button key="toggle" label="展開" onPress={toggle} />
        </Box>
      </Box>
    )
  })

  // 單獨一列的 Skill、子代理、MCP、網路搜尋…：標題改成「⏺ 工具 · 對象」一行（結果另有自己的列）
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const p = e.props
    if (e.surface !== 'terminal' || p.isRunning || p.isExpanded || unfolded.has(e.requestId) || !isCompactTool(p.tool) ||
      background.has(p.tool_use_id)) {
      return next(e)
    }
    const spec = toolSpec(p.tool, p.input, await $.session.cwd())
    const columns = e.viewport?.columns ?? 100
    const head = `${spec.label}${spec.arg ? ' ' : ''}`
    const { Text } = $.ui.resolve(e)
    return (
      <Text>
        <Text color={p.isErrored ? C.red : p.isInterrupted ? C.overlay : spec.color}>⏺</Text>{' '}
        <Text bold color={C.text}>{head}</Text>
        <Text color={C.subtext}>{fit(spec.arg, Math.max(10, columns - 4 - cells(head)))}</Text>
      </Text>
    )
  })

  // 上面那些工具的結果：收合成一行摘要加「展開」，打開後照 Claude Code 原樣；ctrl+o 照原樣
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const p = e.props
    if (e.surface !== 'terminal' || p.isErrored || p.isExpanded || !isCompactTool(p.tool)) return next(e)
    const summary = resultSummary(p.tool, p.output)
    if (!summary) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    const toggle = () => {
      flip(e.requestId)
      $.ui.invalidate('ui.render')
    }
    if (opened.has(e.requestId)) {
      const body = await next(e)
      return (
        <Box flexDirection="column">
          {body}
          <Box marginLeft={5}>
            <Button key="toggle" label="收合" onPress={toggle} />
          </Box>
        </Box>
      )
    }
    const columns = e.viewport?.columns ?? 100
    return (
      <Box flexDirection="row">
        <Text>
          <Text color={C.overlay}>{'  ⎿  '}</Text>
          <Text color={C.subtext}>{`${fit(summary, Math.max(10, columns - 18))} `}</Text>
        </Text>
        <Button key="toggle" label="展開" onPress={toggle} />
      </Box>
    )
  })

  // 指令以外的工具失敗（改檔找不到字串、MCP 出錯…）：紅框，上方寫哪個工具失敗；框裡照原樣畫錯誤內容
  // 使用者自己拒絕的不算失敗，照原樣
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const p = e.props
    if (e.surface !== 'terminal' || !p.isErrored || p.tool === 'Bash' || p.isExpanded) return next(e)
    const text = outputText(p.output)
    if (isRejection(text)) return next(e)
    const body = await next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box marginLeft={2} borderStyle="round" borderColor={C.red} flexDirection="column" paddingX={1}>
        <Text color={C.red} bold>{`✗ ${failedLabel(p.tool)}失敗`}</Text>
        {body}
      </Box>
    )
  })

  // 單獨一列的失敗指令：紅框，上方寫 exit code 與測試結果；框裡照 Claude Code 原樣畫錯誤內容
  on('ui.render', { component: 'ToolResult', props: { tool: 'Bash', isErrored: true } }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded || isInterrupted(e.props.output)) return next(e)
    const text = outputText(e.props.output)
    if (/interrupted/i.test(text.slice(0, 200))) return next(e)

    const { code } = failureOf(text)
    const tests = testSummary(text)
    const head = ['✗ 指令失敗', code !== null ? `exit ${code}` : '', tests].filter(Boolean).join(' · ')
    const body = await next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box marginLeft={2} borderStyle="round" borderColor={C.red} flexDirection="column" paddingX={1}>
        <Text color={C.red} bold>{head}</Text>
        {body}
      </Box>
    )
  })

  // 成功結束的指令：改到的檔案收合成每檔一行摘要（點「展開」畫 diff 框）；
  // exit 0 卻被看出測試或檢查失敗時加紅框。ctrl+o 時照 Claude Code 原樣畫
  on('ui.render', { component: 'ToolResult', props: { tool: 'Bash', isErrored: false } }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded) return next(e)
    const out = e.props.output
    const diffs = bashDiffs(out, await $.session.cwd())
    const failure = hiddenFailure(out)
    if (!diffs && !failure) return next(e)

    const body = diffs ? await next({ ...e, props: { ...e.props, output: withoutDiff(out) } }) : await next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const isOpen = opened.has(e.requestId)
    const toggle = () => {
      flip(e.requestId)
      $.ui.invalidate('ui.render')
    }

    let changes = null
    if (diffs) {
      const listed = isOpen ? diffs.files.slice(0, MAX_FILES_DRAWN) : diffs.files.slice(0, MAX_FILES_LISTED)
      const rest = diffs.files.length - listed.length + diffs.more
      changes = isOpen ? (
        <Box flexDirection="column">
          {listed.map(f => diffBox(ui, f, e.viewport?.columns ?? 100))}
          {rest > 0 ? <Text color={C.divider}>{`     還有 ${rest} 個檔`}</Text> : null}
          <Box marginLeft={3}>
            <Button key="toggle" label="收合" onPress={toggle} />
          </Box>
        </Box>
      ) : (
        <Box flexDirection="column">
          {listed.map((f, i) => (
            <Box flexDirection="row">
              <Text>
                <Text color={C.overlay}>{'  ⎿  '}</Text>
                <Text color={C.text}>{`${f.path} `}</Text>
                {statLabel(ui, f)}
                {' '}
              </Text>
              {i === 0 ? <Button key="toggle" label="展開" onPress={toggle} /> : null}
            </Box>
          ))}
          {rest > 0 ? <Text color={C.divider}>{`     還有 ${rest} 個檔`}</Text> : null}
        </Box>
      )
    }

    if (!failure) {
      return (
        <Box flexDirection="column">
          {body}
          {changes}
        </Box>
      )
    }

    const tests = testSummary(outputText(out))
    return (
      <Box flexDirection="column">
        <Box marginLeft={2} borderStyle="round" borderColor={C.red} flexDirection="column" paddingX={1}>
          <Text color={C.red} bold>{['✗ ' + failure, 'exit 0', tests].filter(Boolean).join(' · ')}</Text>
          {body}
        </Box>
        {changes}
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
    const file: FileDiff = { path: relative(out.filePath, cwd), hunks, kind: isNew ? 'new' : 'edit' }
    const box = diffBox($.ui.resolve(e), file, e.viewport?.columns ?? 100)
    if (!isOpen || e.props.isExpanded) return box
    return (
      <Box flexDirection="column">
        {box}
        <Box marginLeft={3}>
          <Button key="toggle" label="收合" onPress={toggle} />
        </Box>
      </Box>
    )
  })
}
