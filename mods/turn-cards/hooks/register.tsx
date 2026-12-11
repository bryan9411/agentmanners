import type { EngineInterface, Register } from 'claude-code'
import { themed, useTheme } from './theme'

// 只在終端機生效：其他介面（桌面版、VS Code、手機）一律 next(e)，照原樣畫。
// 配色：深色 Mocha、淺色 Latte，依 Claude Code 主題自動切換（見 theme.ts）

const C = themed(p => ({
  mauve: p.mauve,
  rosewater: p.rosewater,
  peach: p.peach,
  green: p.green,
  blue: p.blue,
  sky: p.sky,
  subtext: p.subtext,
  overlay: p.overlay,
  divider: p.muted,
  red: p.red,
  text: p.text,
}))

// 送出問題或一輪結束後，多久內第一次畫出的列才算「這次的」，才標上時間
const FRESH_MS = 60_000
// 問題超過幾列就收合；點「展開」只打開這一則，ctrl+o 則一次全部展開
const MAX_PROMPT_ROWS = 6
// 本機最多記幾筆（問題、每輪結尾各自計算），超過就刪最舊的
const MAX_STORED = 5000
// 算作「改檔」的工具
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
// 算作「搜尋」的工具；名稱含 codegraph 的 MCP 工具另外算 CodeGraph
const SEARCH_TOOLS = new Set(['Grep', 'Glob'])
// codegraph-guard 公開的「這一輪擋下幾次全專案搜尋」；沒裝 codegraph-guard 時讀到 undefined
// 型別照 codegraph-guard/types/index.d.ts；不列為 dependencies，codegraph-guard 是選用的
declare module 'claude-code' {
  interface PluginState {
    'codegraph-guard': { blocked: number }
  }
}
const GUARD_BLOCKED = { plugin: 'codegraph-guard', key: 'blocked' } as const

// 存在 $.store 的每則問題：編號、送出時間（null = 不知道）
type PromptRecord = { n: number; t: number | null }
// 存在 $.store 的每輪結尾：結束時間、改過的檔案、這輪的 Token（送出含快取／輸出）與估計花費
// tok、usd 是後來加的，舊紀錄沒有，就不顯示
// cg 是後來加的：這輪查 CodeGraph 幾次（q）、codegraph-guard 擋下幾次全專案搜尋（b）
// cr 是後來加的：這輪從快取讀的輸入 Token，用來算快取省下多少
type EndRecord = {
  at: number
  files: string[]
  tok?: { in: number; out: number }
  usd?: number
  cg?: { q: number; b: number }
  cr?: number
}

// 快取讀取的價格是一般輸入的 0.1 倍（Anthropic 價目表），所以每讀 1 個快取 Token 省下 0.9 個
const CACHE_SAVING = 0.9

// 結尾那一行的一段：文字、顏色、要不要加粗；drop 越大越先在窄螢幕被拿掉（0 = 一定留著）
// tight：和前一段只隔一個空格（↑120k −99k 是一組），不用「 · 」
type Segment = { text: string; color: keyof typeof C; bold?: boolean; drop: number; tight?: boolean }

// 這一輪到目前為止做了什麼：工作中顯示在轉圈那一行
type Progress = { reads: Set<string>; bash: number; search: number; codegraph: number }

// 工具列：顯示名稱、圓點顏色、參數怎麼摘要；沒列到的工具照原樣畫
const TOOLS: Record<string, { label: string; tone: 'green' | 'blue' | 'sky'; arg: (input: Record<string, unknown>) => unknown }> = {
  Bash: { label: 'Bash', tone: 'green', arg: i => i.command },
  Edit: { label: 'Update', tone: 'blue', arg: i => i.file_path },
  MultiEdit: { label: 'Update', tone: 'blue', arg: i => i.file_path },
  Write: { label: 'Write', tone: 'blue', arg: i => i.file_path },
  Read: { label: 'Read', tone: 'sky', arg: i => i.file_path },
}

// 不是你在終端機打的訊息：上面加一行淡色小標說明從哪來；沒列到的來源照原樣
export function originLabel(origin: { kind: string; name?: unknown; server?: unknown }): string | null {
  switch (origin.kind) {
    case 'task-notification': return '🔔 背景任務完成'
    case 'scheduled-trigger': return '🔁 排程觸發（/loop、排程任務）'
    case 'peer':
    case 'peer-send-message': return '💬 其他 Claude 對話或子代理傳來'
    case 'projects-relay': return '↪ 轉送來的訊息'
    case 'bridge': return '📱 從遠端（手機）傳來'
    case 'channel': return `💬 從 ${typeof origin.server === 'string' ? origin.server : '外部'} 頻道傳來`
    case 'slack-ping': return '💬 從 Slack 傳來'
    case 'coordinator': return '🧭 協調對話交辦的工作'
    case 'plugin': return `🧩 ${typeof origin.name === 'string' ? origin.name : '外掛'} 送出`
    default: return null
  }
}

// 斜線指令的輸出怎麼畫：已經帶顏色（如 /context 的方格圖）或空的照原樣；
// 出錯的加紅框；多行加圓角框和指令名稱；只有一行的前面加淡色指令名稱
export function commandStyle(text: string, isErrored: boolean): 'keep' | 'error' | 'box' | 'line' {
  if (text.trim() === '' || text.includes('\u001b[')) return 'keep'
  if (isErrored) return 'error'
  return text.replace(/\n+$/, '').includes('\n') ? 'box' : 'line'
}

function hhmm(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// 每輪結尾要顯示的各段：↑送出 −快取省下 → 實際約花多少 → CodeGraph → 時間
// 花費是 Claude Code 的估計值，不是帳單；舊紀錄缺的欄位就不顯示
export function endSegments(record: EndRecord): Segment[] {
  const out: Segment[] = []
  const tok = record.tok
  if (tok && typeof tok.in === 'number') {
    out.push({ text: `↑${short(tok.in)}`, color: 'subtext', drop: 0 })
    if (typeof record.cr === 'number' && record.cr > 0) {
      out.push({ text: `−${short(record.cr * CACHE_SAVING)}`, color: 'green', drop: 0, tight: true })
    }
  }
  if (typeof record.usd === 'number') out.push({ text: `約 $${record.usd.toFixed(2)}`, color: 'peach', bold: true, drop: 0 })
  const cg = record.cg
  if (cg && typeof cg.q === 'number' && typeof cg.b === 'number') {
    const parts: string[] = []
    if (cg.q > 0) parts.push(`CodeGraph ${cg.q} 次`)
    if (cg.b > 0) parts.push(`擋下 ${cg.b} 次搜尋`)
    if (parts.length > 0) out.push({ text: parts.join('、'), color: 'sky', drop: 4 })
  }
  out.push({ text: `${hhmm(record.at)} 結束`, color: 'overlay', drop: 5 })
  return out
}

// 「讀 6 檔 · 搜 2 · 跑 3 指令 · 改 1 檔」：是 0 的項目不顯示
function progressText(p: Progress, edited: number): string {
  const parts: string[] = []
  if (p.reads.size > 0) parts.push(`讀 ${p.reads.size} 檔`)
  const search = p.search + p.codegraph
  if (search > 0) parts.push(`搜 ${search}`)
  if (p.bash > 0) parts.push(`跑 ${p.bash} 指令`)
  if (edited > 0) parts.push(`改 ${edited} 檔`)
  return parts.join(' · ')
}

// 把 token 數寫短：8123 → 8k、1234567 → 1.2M（和 status-bar 同一種寫法）
function short(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(Math.round(n))
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

// 字串在終端機佔的欄數：中日韓全形字算 2 欄
function cells(text: string): number {
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    n += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6)) ? 2 : 1
  }
  return n
}

// 拿掉貼上內容的標記（<pasted_content …>），以及前後的空行
function cleanPrompt(text: string): string {
  const lines = text
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .split('\n')
    .map(l => l.replace(/\s+$/, ''))
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}

// 依終端機欄數把文字切成一列一列（中文算 2 欄）
function wrap(text: string, width: number): string[] {
  const rows: string[] = []
  for (const line of text.split('\n')) {
    let row = ''
    let used = 0
    for (const ch of line) {
      const w = cells(ch)
      if (used + w > width) {
        rows.push(row)
        row = ''
        used = 0
      }
      row += ch
      used += w
    }
    rows.push(row)
  }
  return rows
}

function truncate(text: string, max: number): string {
  const line = text.split('\n')[0] ?? ''
  const cut = line.length > max ? `${line.slice(0, Math.max(1, max - 1))}…` : line
  return text.includes('\n') && cut === line ? `${line} …` : cut
}

// 這次執行的狀態：每一列第一次畫出時決定好的內容，重畫時沿用
type State = {
  prompts: Map<string, PromptRecord>
  ends: Map<string, Segment[]>
  submittedAt: number | null
  files: Set<string>
  progress: Progress
  pendingEnd: EndRecord | null
  maxSeen: number
  usdAtStart: number | null
}

// 問題的編號與時間：存在本機，/resume 回到舊對話時照樣顯示
async function promptRecord($: EngineInterface, st: State, id: string): Promise<PromptRecord> {
  const cached = st.prompts.get(id)
  if (cached) return cached

  // 本機儲存讀寫失敗時，改用這次執行內的編號，卡片照樣顯示
  let stored: PromptRecord | undefined
  let maxKey: string | null = null
  let max = st.maxSeen
  try {
    stored = (await $.store.get(`p:${id}`)) as PromptRecord | undefined
    maxKey = `max:${await $.session.id()}`
    max = Math.max(max, Number((await $.store.get(maxKey)) ?? 0))
  } catch {
    stored = undefined
  }

  let record: PromptRecord
  if (stored && typeof stored.n === 'number') {
    record = stored
  } else {
    const at = st.submittedAt
    const fresh = at !== null && (await $.clock.now()) - at < FRESH_MS
    record = { n: max + 1, t: fresh ? at : null }
    if (fresh) st.submittedAt = null
    try {
      await $.store.set(`p:${id}`, record)
      await prune($, 'p:')
    } catch {
      // 存不了就只在這次執行有效
    }
  }
  st.maxSeen = Math.max(st.maxSeen, record.n)
  if (maxKey && record.n > max) {
    try {
      await $.store.set(maxKey, record.n)
    } catch {
      // 同上
    }
  }

  st.prompts.set(id, record)
  return record
}

// 每輪結尾的摘要：存在本機，/resume 回到舊對話時照樣顯示
async function endSummary($: EngineInterface, st: State, id: string): Promise<Segment[]> {
  const cached = st.ends.get(id)
  if (cached !== undefined) return cached

  let record: EndRecord | undefined
  try {
    record = (await $.store.get(`e:${id}`)) as EndRecord | undefined
  } catch {
    record = undefined
  }

  if (!record || typeof record.at !== 'number') {
    const end = st.pendingEnd
    if (end && (await $.clock.now()) - end.at < FRESH_MS) {
      record = end
      st.pendingEnd = null
      try {
        await $.store.set(`e:${id}`, record)
        await prune($, 'e:')
      } catch {
        // 存不了就只在這次執行有效
      }
    }
  }

  // 改了哪些檔只寫檔數，不列路徑（路徑太長會讓分隔線斷成好幾行）
  const summary = record && typeof record.at === 'number' ? endSegments(record) : []
  st.ends.set(id, summary)
  return summary
}

// 本機紀錄超過上限時，刪掉最舊的
async function prune($: EngineInterface, prefix: string): Promise<void> {
  const keys = (await $.store.keys()).filter(k => k.startsWith(prefix))
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_STORED))) {
    await $.store.delete(key)
  }
}

export const register: Register = on => {
  useTheme(on)
  const st: State = {
    prompts: new Map(),
    ends: new Map(),
    submittedAt: null,
    files: new Set(),
    progress: { reads: new Set(), bash: 0, search: 0, codegraph: 0 },
    pendingEnd: null,
    maxSeen: 0,
    usdAtStart: null,
  }
  // 使用者點「展開」打開的問題卡片（重新載入後回到收合）
  const opened = new Set<string>()

  // 只記時間與歸零，絕不擋下送出：出錯時照常送出
  on('prompt.submit', async ($, e, next) => {
    st.submittedAt = await $.clock.now()
    st.files.clear()
    st.progress = { reads: new Set(), bash: 0, search: 0, codegraph: 0 }
    return next(e)
  }).catch(($, e, next) => next(e))

  // 只記下讀了、搜了、跑了、改了什麼（檔案用相對路徑），不改變工具呼叫；被拒絕的不算
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    const path = (e as { file_path?: unknown }).file_path
    const command = (e as { command?: unknown }).command
    const p = st.progress
    if (EDIT_TOOLS.has(e.tool) && typeof path === 'string') {
      const cwd = await $.session.cwd()
      st.files.add(path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path)
    } else if (e.tool === 'Read' && typeof path === 'string') {
      p.reads.add(path)
    } else if (/codegraph/i.test(e.tool) || (e.tool === 'Bash' && typeof command === 'string' && /(^|[\s;&|(])codegraph\s/.test(command))) {
      p.codegraph += 1
    } else if (SEARCH_TOOLS.has(e.tool)) {
      p.search += 1
    } else if (e.tool === 'Bash') {
      p.bash += 1
    } else {
      return result
    }
    $.ui.invalidate('ui.render')
    return result
  }).catch(($, e, next) => next(e))

  // 主對話每輪開始時記下目前累計花費，結束時相減就是這一輪的（子代理的花費也算在內）
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) st.usdAtStart = (await $.session.usage().catch(() => null))?.cost?.usd ?? null
    return next(e)
  }).catch(($, e, next) => next(e))

  // 子代理的一輪結束不算，只記主對話的
  on('turn.complete', async ($, e, next) => {
    if (e.agentId) return next(e)
    const end: EndRecord = { at: await $.clock.now(), files: [...st.files] }
    const blocked = (await $.state.get(GUARD_BLOCKED).catch(() => null))?.value
    end.cg = { q: st.progress.codegraph, b: typeof blocked === 'number' ? blocked : 0 }
    const u = e.usage
    if (u) {
      end.tok = {
        in: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        out: u.output_tokens,
      }
      end.cr = u.cache_read_input_tokens ?? 0
    }
    const usd = (await $.session.usage().catch(() => null))?.cost?.usd
    if (typeof usd === 'number' && st.usdAtStart !== null) end.usd = Math.max(0, usd - st.usdAtStart)
    st.usdAtStart = null
    st.pendingEnd = end
    return next(e)
  })

  // 工作中轉圈那一行：在「Sauteing…」後面接上這一輪到目前為止讀、搜、跑、改了多少
  // 經過時間與 Token 照 Claude Code 原本的畫法
  on('ui.render', { component: 'Spinner' }, ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const text = progressText(st.progress, st.files.size)
    if (!text) return next(e)
    return next({ ...e, props: { ...e.props, suffix: `${e.props.suffix} · ${text}` } })
  })

  // 歡迎框：紫色圓角框、橘色 ✻
  on('ui.render', { component: 'Welcome' }, ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const info = [e.props.model, e.props.cwd].filter(Boolean).join(' · ')
    return (
      <Box borderStyle="round" borderColor={C.mauve} paddingX={1} flexDirection="column" alignSelf="flex-start">
        <Text>
          <Text color={C.peach}>✻</Text> <Text bold>Welcome to Claude Code!</Text>
          <Text color={C.subtext}> v{e.props.version}</Text>
        </Text>
        {info ? <Text color={C.subtext}>{info}</Text> : null}
      </Box>
    )
  })

  // 你的問題：紫色圓角卡片，上框線寫「你 #N · 時間」，淡粉色文字
  // 框線自己畫（每列左右各一條），標題才能確實畫進上框線
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    if (e.props.origin.kind !== 'composer') {
      // 其他來源：內容照 Claude Code 原樣，只在上面加一行小標
      const label = originLabel(e.props.origin as { kind: string; name?: unknown; server?: unknown })
      if (!label) return next(e)
      const body = await next(e)
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column" marginTop={1}>
          <Text color={C.divider}>{label}</Text>
          {body}
        </Box>
      )
    }

    const record = await promptRecord($, st, e.requestId)
    const title = ` 你 #${record.n}${record.t !== null ? ` · ${hhmm(record.t)}` : ''} `

    const width = Math.max(24, (e.viewport?.columns ?? 80) - 2)
    const inner = width - 4 // 左右框線各佔「│ 」「 │」
    const rows = wrap(cleanPrompt(e.props.text), inner - 2) // 每列前面留 2 欄給「> 」

    // 太長就收合：只顯示前幾列，旁邊放「展開」按鈕；打開後換成「收合」
    const canFold = !e.props.isExpanded && rows.length > MAX_PROMPT_ROWS
    const isCollapsed = canFold && !opened.has(e.requestId)
    const shown = isCollapsed ? rows.slice(0, MAX_PROMPT_ROWS) : rows
    const label = isCollapsed ? `  … 還有 ${rows.length - MAX_PROMPT_ROWS} 行 ` : '  '
    const action = isCollapsed ? '展開' : '收合'
    const toggle = () => {
      if (opened.has(e.requestId)) opened.delete(e.requestId)
      else opened.add(e.requestId)
      $.ui.invalidate('ui.render')
    }

    const bottom = `╰${'─'.repeat(width - 2)}╯`
    const pad = (used: number) => ' '.repeat(Math.max(0, inner - used))

    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" marginTop={1}>
        <Text>
          <Text color={C.mauve}>╭─</Text>
          <Text color={C.mauve} bold>{title}</Text>
          <Text color={C.mauve}>{`${'─'.repeat(Math.max(0, width - 3 - cells(title)))}╮`}</Text>
        </Text>
        {shown.map((row, i) => (
          <Text>
            <Text color={C.mauve}>│ </Text>
            <Text color={C.overlay}>{i === 0 ? '> ' : '  '}</Text>
            <Text color={C.rosewater}>{row}</Text>
            {pad(2 + cells(row))}
            <Text color={C.mauve}> │</Text>
          </Text>
        ))}
        {canFold ? (
          <Box flexDirection="row">
            <Text color={C.mauve}>│ </Text>
            <Text color={C.overlay}>{label}</Text>
            <Button key="toggle" label={action} onPress={toggle} />
            <Text>{pad(cells(label) + cells(`[ ${action} ]`))}</Text>
            <Text color={C.mauve}> │</Text>
          </Box>
        ) : null}
        <Text color={C.mauve}>{bottom}</Text>
      </Box>
    )
  })

  // 工具列：依工具換圓點顏色（Bash 綠、Update/Write 藍、Read 天藍）
  // 執行中、出錯、中斷、展開檢視時照原樣畫，保留 Claude Code 的狀態提示
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const spec = TOOLS[e.props.tool]
    const input = e.props.input
    if (
      e.surface !== 'terminal' || !spec || e.props.isRunning || e.props.isErrored ||
      e.props.isInterrupted || e.props.isExpanded || typeof input !== 'object' || input === null
    ) {
      return next(e)
    }

    const raw = spec.arg(input as Record<string, unknown>)
    if (typeof raw !== 'string' || raw === '') return next(e)

    let arg = raw
    if (spec.label !== 'Bash') {
      const cwd = await $.session.cwd()
      if (arg.startsWith(`${cwd}/`)) arg = arg.slice(cwd.length + 1)
    }
    const room = (e.viewport?.columns ?? 80) - cells(spec.label) - 6

    const { Text } = $.ui.resolve(e)
    return (
      <Text>
        <Text color={C[spec.tone]}>⏺</Text> <Text bold>{spec.label}</Text>
        <Text color={C.subtext}>({truncate(arg, room)})</Text>
      </Text>
    )
  })

  // 斜線指令的輸出：內容照 Claude Code 原樣，只在外面加框或指令名稱
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const p = e.props
    const style = commandStyle(p.text, p.isErrored)
    if (style === 'keep') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const name = `/${p.command}`
    if (style === 'line') {
      return (
        <Text>
          <Text color={C.divider}>{`  ⎿  ${name} › `}</Text>
          <Text>{p.text.trim().replace(/`([^`]+)`/g, '$1')}</Text>
        </Text>
      )
    }
    const body = await next(e)
    const failed = style === 'error'
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={failed ? C.red : C.divider} paddingX={1}>
        <Text color={failed ? C.red : C.mauve} bold>{failed ? `✗ ${name} 失敗` : name}</Text>
        {body}
      </Box>
    )
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded || e.props.waitingFor) return next(e)

    // 每輪結尾：「── ✓ 完成 21s · ↑120k −99k · 約 $0.42 · CodeGraph 2 次、擋下 1 次搜尋 · 14:12 結束 ──」
    // ↑ 這輪送出的 token（含快取），− 快取省下的（快取讀取 × 0.9）
    // 靠左一條分隔線，每段各有顏色；螢幕太窄時從最不重要的段落開始拿掉，維持一行
    const head: Segment = { text: `✓ 完成 ${duration(e.props.durationMs)}`, color: 'green', bold: true, drop: 0 }
    let segs = [head, ...(await endSummary($, st, e.requestId))]
    const width = (e.viewport?.columns ?? 80) - 2
    const SEP = ' · '
    const gap = (g: Segment) => (g.tight ? ' ' : SEP)
    const used = (list: Segment[]) => 4 + list.reduce((n, g, i) => n + cells(g.text) + (i > 0 ? cells(gap(g)) : 0), 0) + 1
    while (used(segs) > width) {
      const worst = Math.max(...segs.map(g => g.drop))
      if (worst === 0) break
      segs = segs.filter(g => g !== segs.find(x => x.drop === worst))
    }
    const tail = '─'.repeat(Math.max(2, width - used(segs) + 1))

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box marginTop={1}>
        <Text>
          <Text color={C.divider}>{'── '}</Text>
          {segs.map((g, i) => (
            <Text>
              {i > 0 ? <Text color={C.divider}>{gap(g)}</Text> : null}
              <Text color={C[g.color]} bold={g.bold}>{g.text}</Text>
            </Text>
          ))}
          <Text color={C.divider}>{` ${tail}`}</Text>
        </Text>
      </Box>
    )
  })
}
