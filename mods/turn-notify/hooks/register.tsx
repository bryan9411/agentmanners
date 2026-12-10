import type { EngineInterface, Register, Timer } from 'claude-code'
import { ICONS, type IconKind } from './icons'

// 讀別的 mod 的共享狀態：Blast Radius 擋下危險指令、等你按 Cancel／Proceed 時，held 不是 null；
// secret-guard 掃到金鑰、等你按 Block it／Allow once 時，asking 不是 null。
// 在這裡宣告它們的形狀，不必把那兩個 mod 列成相依（沒裝時讀到的就是 undefined）
declare module 'claude-code' {
  interface PluginState {
    'blast-radius': { held: { id: string; command: string; summary: string; risk?: string; secondsLeft?: number | null } | null }
    'secret-guard': { asking: { id: string; why: string } | null }
  }
}
const BLAST_HELD = { plugin: 'blast-radius', key: 'held' } as const
const SECRET_ASKING = { plugin: 'secret-guard', key: 'asking' } as const

// 長任務做完、有失敗、或 Claude 在等你回答時，送一則系統通知（照你在 Claude Code 的通知設定送出，
// iTerm2 等終端機會變成 macOS 通知）。只在終端機生效。
// 一輪超過門檻秒數（預設 60）才通知；有失敗一律通知；你按 Esc 中斷的不通知；子代理的一輪不算。
// 設定檔 ~/.config/agentmanners/notify.json：{"seconds": 90} 改門檻，{"enabled": false} 關閉。
// 權限詢問框與閒置 60 秒，Claude Code 本身就會通知，這裡不重複發。
// 另一個 mod Blast Radius 擋下指令等你確認時，立刻通知（它預設 5 分鐘沒按就自動取消，不能等）。
// secret-guard 掃到金鑰、跳出詢問等你確認時，也立刻通知。
// 在 iTerm2 裡（不在 tmux 內）改送 iTerm2 的豐富通知：標題、副標（專案名稱）、內文、右側彩色狀態圖；
// 送不出去或其他終端機，就照 Claude Code 的通知設定送。notify.json 寫 {"rich": false} 可以關掉豐富通知。

export const DEFAULT_SECONDS = 60

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const MAX_LINE = 80
// 任務名稱上限：iTerm2 會在通知前面加「Session <分頁名稱> #N:」，橫幅大約只剩兩行
const TASK_MAX = 20

// check：測試、lint、型別檢查這類檢查失敗；要同一個指令重跑成功才不算失敗
type Failure = { command: string; code: number | null; reason: string; check?: boolean }

// 指令本身在跑檢查（測試、lint、型別檢查、建置）
const CHECK_COMMAND = /\b(test|tests|lint|typecheck|type-check|tsc|check|vet|clippy|pytest|jest|vitest|mocha|eslint|biome|ruff|mypy|pyright|rspec|phpunit|build)\b/i

type Turn = {
  startedAt: number | null
  files: Set<string>
  added: number
  removed: number
  bash: number
  tests: string
  // 指令 → 最後一次的結果（null 是成功）；先失敗、修好後再跑成功的不算失敗。
  // 不是檢查的指令失敗後，只要後面還有指令成功（換個做法、或只是探查），也不算失敗
  runs: Map<string, Failure | null>
  asked: boolean
  task: string
}

export type Config = { enabled: boolean; seconds: number; rich: boolean }

export function parseConfig(raw: unknown): Config {
  const o = raw && typeof raw === 'object' ? (raw as { enabled?: unknown; seconds?: unknown; rich?: unknown }) : {}
  const seconds = typeof o.seconds === 'number' && o.seconds >= 0 ? o.seconds : DEFAULT_SECONDS
  return { enabled: o.enabled !== false, seconds, rich: o.rich !== false }
}

function fit(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`
}

// 測試輸出裡最後一次出現的「N passed / N failed」（和 diff-view 同一種讀法）
export function testSummary(text: string): string {
  const last = (re: RegExp): number | null => {
    let n: number | null = null
    for (const m of text.matchAll(re)) n = Number(m[1])
    return n
  }
  const passed = last(/(\d+) (?:passed|passing)\b/gi)
  const failed = last(/(\d+) (?:failed|failing)\b/gi)
  if (failed !== null && failed > 0) return `${failed} 個失敗${passed !== null ? `（${passed} 個通過）` : ''}`
  if (passed !== null) return `${passed} 個全過`
  return ''
}

function outputText(output: unknown): string {
  if (typeof output === 'string') return output
  if (output && typeof output === 'object') {
    const o = output as { stdout?: unknown; stderr?: unknown }
    return [o.stdout, o.stderr].filter((t): t is string => typeof t === 'string').join('\n')
  }
  return ''
}

// 失敗指令的錯誤文字：「Exit code 1\n…」→ exit code 和第一行原因
function failureOf(command: string, text: string): Failure {
  const code = /Exit code (\d+)/.exec(text)
  const reason = text.split('\n').map(l => l.trim()).find(l => l !== '' && !/^Exit code \d+$/.test(l)) ?? ''
  return { command, code: code ? Number(code[1]) : null, reason }
}

// 改檔結果的 structuredPatch：數 + 與 − 行
function patchCounts(result: unknown): { added: number; removed: number } {
  let added = 0
  let removed = 0
  const patch = result && typeof result === 'object' ? (result as { structuredPatch?: unknown }).structuredPatch : null
  if (Array.isArray(patch)) {
    for (const h of patch) {
      const lines = h && typeof h === 'object' ? (h as { lines?: unknown }).lines : null
      if (!Array.isArray(lines)) continue
      for (const l of lines) {
        if (typeof l !== 'string') continue
        if (l.startsWith('+')) added += 1
        else if (l.startsWith('-')) removed += 1
      }
    }
  }
  return { added, removed }
}

export type Summary = {
  task: string
  files: number
  added: number
  removed: number
  bash: number
  tests: string
  failures: Failure[]
  answer: string
  isError: boolean
}

// 這一輪的任務：你送出的問題第一行（去掉貼上的內容標記與空行）
export function taskOf(prompt: string): string {
  const line = prompt
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .split('\n')
    .map(l => l.trim())
    .find(l => l !== '') ?? ''
  return fit(line, TASK_MAX)
}

const firstLine = (text: string) => fit(text.split('\n').map(l => l.trim()).find(l => l !== '') ?? '', MAX_LINE)

// 失敗指令的簡稱：用 ; 或換行串起來時，exit code 來自最後一段，所以只看最後一段；
// 再跳過開頭的 cd、括號、環境變數設定，取第一個程式名稱（去掉路徑），例如「cd x && git log -5」→「git」
export function commandName(command: string): string {
  const lists = topLevel(stripHeredocs(command), /^(;|\n)/)
  for (const seg of topLevel(lists[lists.length - 1] ?? '', /^(&&|\|\||\|)/)) {
    const words = seg.replace(/[(){}]/g, ' ').trim().split(/\s+/).filter(w => w !== '' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
    const first = words[0]
    if (!first || first === 'cd') continue
    return first.split('/').pop() || first
  }
  return ''
}

// 依分隔符號拆開，引號裡的不算；拆完去掉空白的段落
function topLevel(command: string, sep: RegExp): string[] {
  const out: string[] = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!
    if (quote) {
      if (ch === quote) quote = ''
      cur += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    const m = sep.exec(command.slice(i, i + 2))
    if (m) {
      out.push(cur)
      cur = ''
      i += m[0].length - 1
      continue
    }
    cur += ch
  }
  out.push(cur)
  return out.filter(s => s.trim() !== '')
}

// heredoc（<<EOF 到 EOF 之間）是給程式的文字，不是指令：命名前先拿掉
function stripHeredocs(command: string): string {
  const lines = command.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]!)
    for (const m of lines[i]!.matchAll(/(?<!<)<<(-?)[ \t]*(['"]?)([A-Za-z_][\w.-]*)\2/g)) {
      for (i++; i < lines.length; i++) if ((m[1] ? lines[i]!.replace(/^\t+/, '') : lines[i]) === m[3]) break
    }
  }
  return out.join('\n')
}

// 通知只講重點：標題是結果與原因（彩色 emoji），內文是哪個任務（iTerm 顯示成「標題: 內文」一行）
export function message(s: Summary): { title: string; text: string } {
  const task = s.task || fit(firstLine(s.answer), TASK_MAX) || '回到終端機查看'
  if (s.isError) return { title: '⚠️ 出錯停下', text: task }
  if (s.failures.length > 0) {
    const f = s.failures[0] as Failure
    const name = commandName(f.command)
    const why = s.tests && /失敗/.test(s.tests)
      ? `測試 ${s.tests.replace(/（.*）/, '')}`
      : name ? `${fit(name, 20)} 指令失敗` : '指令失敗'
    return { title: `❌ 沒完成 · ${why}`, text: task }
  }
  const stats = s.files > 0 ? ` · ${s.files} 檔 +${s.added} −${s.removed}` : ''
  return { title: `✅ 完成${stats}`, text: task }
}

// Blast Radius 的風險種類翻成白話
const RISKS: Record<string, string> = { delete: '刪除檔案', 'force-push': '強制推送', migration: '資料庫遷移' }

// Blast Radius 擋下的指令：標題與內文
export function heldMessage(
  held: { command: string; summary: string; risk?: string; secondsLeft?: number | null },
): { title: string; text: string } {
  const kind = (held.risk ? RISKS[held.risk] : undefined) ?? held.summary
  return { title: '⚠️ 需要你按確認', text: `有個${kind}的指令` }
}

// secret-guard 在等你確認：標題與內文（原因只取第一句，避免太長）
export function secretMessage(asking: { why: string }): { title: string; text: string } {
  const why = asking.why.split(/(?<=\.)\s/)[0] ?? asking.why
  return { title: '🔐 secret-guard 在等你確認', text: fit(why || '掃到疑似金鑰', MAX_LINE) }
}

// 停下來問你：AskUserQuestion 的第一個問題；ExitPlanMode 是計畫寫好了
export function questionMessage(tool: string, input: unknown, task: string): { title: string; text: string } | null {
  if (tool === 'ExitPlanMode') return { title: '📋 計畫待確認', text: task || '回到終端機看計畫' }
  if (tool !== 'AskUserQuestion') return null
  const qs = input && typeof input === 'object' ? (input as { questions?: unknown }).questions : null
  const first = Array.isArray(qs) ? (qs[0] as { question?: unknown } | undefined)?.question : null
  return { title: '❓ 在問你', text: typeof first === 'string' ? fit(first, MAX_LINE) : '有問題等你回答' }
}

async function homeDir($: EngineInterface): Promise<string> {
  return ((await $.env.get('HOME')) ?? '').replace(/\/+$/, '')
}

async function loadConfig($: EngineInterface): Promise<Config> {
  try {
    return parseConfig(JSON.parse(await $.fs.read(`${await homeDir($)}/.config/agentmanners/notify.json`)))
  } catch {
    return parseConfig(null)
  }
}

// 標題開頭的 emoji → 右側狀態圖
export function iconOf(title: string): IconKind {
  if (title.startsWith('✅')) return 'ok'
  if (title.startsWith('❌')) return 'fail'
  if (title.startsWith('❓') || title.startsWith('📋')) return 'ask'
  return 'warn'
}

// Claude Code 的通知管道設成這些時，不改送 iTerm2 豐富通知（尊重使用者的選擇）
const NOT_RICH_CHANNELS = new Set(['notifications_disabled', 'terminal_bell', 'kitty', 'ghostty'])

// 能不能送 iTerm2 豐富通知：在 iTerm2、不在 tmux 內、設定沒關；可以的話把狀態圖寫到設定資料夾，回傳圖檔所在的資料夾
export async function richDir($: EngineInterface, config: Config): Promise<string | null> {
  if (!config.rich) return null
  if ((await $.env.get('TERM_PROGRAM')) !== 'iTerm.app' || (await $.env.get('TMUX'))) return null
  const settings = (await $.settings.read().catch(() => ({}))) as { preferredNotifChannel?: unknown }
  if (typeof settings.preferredNotifChannel === 'string' && NOT_RICH_CHANNELS.has(settings.preferredNotifChannel)) return null
  const dir = `${await homeDir($)}/.config/agentmanners/turn-notify`
  try {
    for (const kind of Object.keys(ICONS) as IconKind[]) await $.fs.write(`${dir}/${kind}.png`, { base64: ICONS[kind] })
    return dir
  } catch {
    return null
  }
}

// iTerm2 豐富通知（OSC 1337;Notification=…，每個值 base64）：子程式直接寫到終端機
const RICH_SCRIPT =
  'b() { printf %s "$1" | base64 | tr -d "\\n"; }; ' +
  'printf "\\033]1337;Notification=title=%s;subtitle=%s;message=%s;image=%s\\007" ' +
  '"$(b "$1")" "$(b "$2")" "$(b "$3")" "$(b "$4")" > /dev/tty'

// 送一則通知：rich 是狀態圖資料夾（能送 iTerm2 豐富通知時）；失敗或不能送，就照 Claude Code 的通知設定送
export async function send($: EngineInterface, rich: string | null, title: string, text: string): Promise<void> {
  if (rich) {
    try {
      const cwd = await $.session.cwd()
      const project = cwd.replace(/\/+$/, '').split('/').pop() ?? ''
      const r = await $.process.run(['sh', '-c', RICH_SCRIPT, 'turn-notify', title, project, text, `${rich}/${iconOf(title)}.png`], { timeoutMs: 3000 })
      if (r.exitCode === 0) return
    } catch {
      // 退回一般通知
    }
  }
  await $.ui.notify(text, { title }).catch(() => undefined)
}

function fresh(): Turn {
  return { startedAt: null, files: new Set(), added: 0, removed: 0, bash: 0, tests: '', runs: new Map(), asked: false, task: '' }
}

export const register: Register = on => {
  let config: Config = parseConfig(null)
  let rich: string | null = null
  let turn = fresh()

  // 這一輪裡每秒看一次 Blast Radius 有沒有擋下指令、secret-guard 有沒有在詢問；同一個只通知一次
  let watcher: Timer | null = null
  let notifiedHold: string | null = null
  let notifiedAsk: string | null = null

  // 只在終端機生效：桌面版等介面有自己的通知，不重複發
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const terminal = (await $.session.surfaces().catch(() => [] as string[])).includes('terminal')
    config = terminal ? await loadConfig($) : { ...config, enabled: false }
    rich = config.enabled ? await richDir($, config) : null
    return result
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      turn = fresh()
      turn.startedAt = await $.clock.now()
      turn.task = taskOf(String((e as { text?: unknown }).text ?? ''))
      watcher?.cancel()
      watcher = config.enabled
        ? $.clock.every(1000, async () => {
            const held = (await $.state.get(BLAST_HELD).catch(() => null))?.value
            if (held && held.id !== notifiedHold) {
              notifiedHold = held.id
              const { title, text } = heldMessage(held)
              await send($, rich, title, text)
            }
            const asking = (await $.state.get(SECRET_ASKING).catch(() => null))?.value
            if (asking && asking.id !== notifiedAsk) {
              notifiedAsk = asking.id
              const { title, text } = secretMessage(asking)
              await send($, rich, title, text)
            }
          })
        : null
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // 等你回答：這一輪已經做超過門檻才通知（短的你多半還在看）；同一輪只通知一次
  on('tool.call', async ($, e, next) => {
    const question = questionMessage(e.tool, e, turn.task)
    if (question && config.enabled && !turn.asked && turn.startedAt !== null) {
      const ms = (await $.clock.now()) - turn.startedAt
      if (ms >= config.seconds * 1000) {
        turn.asked = true
        await send($, rich, question.title, question.text)
      }
    }

    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    const path = (e as { file_path?: unknown }).file_path
    if (EDIT_TOOLS.has(e.tool) && typeof path === 'string') {
      turn.files.add(path)
      const n = patchCounts(result.result)
      turn.added += n.added
      turn.removed += n.removed
    } else if (e.tool === 'Bash') {
      turn.bash += 1
      const command = String((e as { command?: unknown }).command ?? '').split('\n')[0] ?? ''
      const text = outputText(result.result)
      const tests = testSummary(text)
      if (tests) turn.tests = tests
      const hidden = result.result && typeof result.result === 'object'
        ? (result.result as { hiddenRunFailure?: unknown }).hiddenRunFailure
        : undefined
      const failed = result.isError === true || hidden === 'tests' || hidden === 'other'
      if (failed) {
        const full = stripHeredocs(String((e as { command?: unknown }).command ?? ''))
        const check = /失敗/.test(tests) || hidden === 'tests' || hidden === 'other' || CHECK_COMMAND.test(full)
        turn.runs.set(command, { ...failureOf(command, text), check })
      } else {
        turn.runs.set(command, null)
        for (const [k, f] of turn.runs) if (f && !f.check) turn.runs.delete(k)
      }
    }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result
    watcher?.cancel()
    watcher = null
    if (e.isAborted || !config.enabled) return result
    const isError = e.reason === 'error'
    const failures = [...turn.runs.values()].filter((f): f is Failure => f !== null)
    const failed = failures.length > 0
    if (!isError && !failed && e.durationMs < config.seconds * 1000) return result

    const { title, text } = message({
      task: turn.task,
      files: turn.files.size,
      added: turn.added,
      removed: turn.removed,
      bash: turn.bash,
      tests: turn.tests,
      failures,
      answer: e.answer ?? '',
      isError,
    })
    await send($, rich, title, text)
    return result
  }).catch(($, e, next) => next(e))
}
