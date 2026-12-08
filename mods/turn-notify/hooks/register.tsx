import type { EngineInterface, Register, Timer } from 'claude-code'

// 讀別的 mod 的共享狀態：Blast Radius 擋下危險指令、等你按 Cancel／Proceed 時，held 不是 null。
// 在這裡宣告它的形狀，不必把 blast-radius 列成相依（沒裝時讀到的就是 undefined）
declare module 'claude-code' {
  interface PluginState {
    'blast-radius': { held: { id: string; command: string; summary: string } | null }
  }
}
const BLAST_HELD = { plugin: 'blast-radius', key: 'held' } as const

// 長任務做完、有失敗、或 Claude 在等你回答時，送一則系統通知（照你在 Claude Code 的通知設定送出，
// iTerm2 等終端機會變成 macOS 通知）。只在終端機生效。
// 一輪超過門檻秒數（預設 60）才通知；有失敗一律通知；你按 Esc 中斷的不通知；子代理的一輪不算。
// 設定檔 ~/.config/my-ai-workflow/notify.json：{"seconds": 90} 改門檻，{"enabled": false} 關閉。
// 權限詢問框與閒置 60 秒，Claude Code 本身就會通知，這裡不重複發。
// 另一個 mod Blast Radius 擋下指令等你確認時，立刻通知（它 60 秒沒按就自動取消，不能等）。

export const DEFAULT_SECONDS = 60

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const MAX_LINE = 80

type Failure = { command: string; code: number | null; reason: string }

type Turn = {
  startedAt: number | null
  files: Set<string>
  added: number
  removed: number
  bash: number
  tests: string
  // 指令 → 最後一次的結果（null 是成功）；先失敗、修好後再跑成功的不算失敗
  runs: Map<string, Failure | null>
  asked: boolean
}

export type Config = { enabled: boolean; seconds: number }

export function parseConfig(raw: unknown): Config {
  const o = raw && typeof raw === 'object' ? (raw as { enabled?: unknown; seconds?: unknown }) : {}
  const seconds = typeof o.seconds === 'number' && o.seconds >= 0 ? o.seconds : DEFAULT_SECONDS
  return { enabled: o.enabled !== false, seconds }
}

// 2m 14s、45s
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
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
  const parts: string[] = []
  if (passed !== null) parts.push(`${passed} 通過`)
  if (failed !== null && failed > 0) parts.push(`${failed} 失敗`)
  return parts.join(' · ')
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
  ms: number
  project: string
  files: number
  added: number
  removed: number
  bash: number
  tests: string
  failures: Failure[]
  answer: string
  isError: boolean
}

// 通知的標題與內文
export function message(s: Summary): { title: string; text: string } {
  const where = s.project ? ` ${s.project}` : ''
  if (s.isError) return { title: `⚠${where} 這一輪出錯停止 · ${duration(s.ms)}`, text: fit(s.answer || '請回到終端機查看', MAX_LINE) }
  if (s.failures.length > 0) {
    const f = s.failures[0] as Failure
    const head = s.failures.length > 1 ? `${s.failures.length} 個指令失敗` : '1 個指令失敗'
    const detail = [fit(f.command, 40), f.code !== null ? `exit ${f.code}` : '', s.tests || fit(f.reason, 40)]
      .filter(p => p !== '')
      .join(' · ')
    return { title: `✗${where} 完成，${head} · ${duration(s.ms)}`, text: detail }
  }
  const parts: string[] = []
  if (s.files > 0) {
    const lines = [s.added > 0 ? `+${s.added}` : '', s.removed > 0 ? `−${s.removed}` : ''].filter(p => p !== '').join(' ')
    parts.push(`改 ${s.files} 檔${lines ? ` ${lines}` : ''}`)
  }
  if (s.bash > 0) parts.push(`跑 ${s.bash} 指令`)
  if (s.tests) parts.push(`測試 ${s.tests}`)
  return { title: `✓${where} 完成 · ${duration(s.ms)}`, text: parts.length > 0 ? parts.join(' · ') : fit(s.answer, MAX_LINE) }
}

// Blast Radius 擋下的指令：標題與內文
export function heldMessage(project: string, held: { command: string; summary: string }): { title: string; text: string } {
  const where = project ? ` ${project}` : ''
  const command = held.command.split('\n')[0] ?? ''
  return { title: `⚠${where} 有指令等你確認（${held.summary}）`, text: fit(`$ ${command}`, MAX_LINE) }
}

// AskUserQuestion 的第一個問題；ExitPlanMode 是規劃好了等你確認
export function questionText(tool: string, input: unknown): string | null {
  if (tool === 'ExitPlanMode') return '規劃好了，等你確認'
  if (tool !== 'AskUserQuestion') return null
  const qs = input && typeof input === 'object' ? (input as { questions?: unknown }).questions : null
  const first = Array.isArray(qs) ? (qs[0] as { question?: unknown } | undefined)?.question : null
  return typeof first === 'string' ? fit(first, MAX_LINE) : '有問題等你回答'
}

async function loadConfig($: EngineInterface): Promise<Config> {
  try {
    const home = ((await $.env.get('HOME')) ?? '').replace(/\/+$/, '')
    return parseConfig(JSON.parse(await $.fs.read(`${home}/.config/my-ai-workflow/notify.json`)))
  } catch {
    return parseConfig(null)
  }
}

function fresh(): Turn {
  return { startedAt: null, files: new Set(), added: 0, removed: 0, bash: 0, tests: '', runs: new Map(), asked: false }
}

export const register: Register = on => {
  let config: Config = parseConfig(null)
  let turn = fresh()
  // 這一輪裡每秒看一次 Blast Radius 有沒有擋下指令；同一個擋下的指令只通知一次
  let watcher: Timer | null = null
  let notifiedHold: string | null = null

  // 只在終端機生效：桌面版等介面有自己的通知，不重複發
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const terminal = (await $.session.surfaces().catch(() => [] as string[])).includes('terminal')
    config = terminal ? await loadConfig($) : { ...config, enabled: false }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      turn = fresh()
      turn.startedAt = await $.clock.now()
      watcher?.cancel()
      watcher = config.enabled
        ? $.clock.every(1000, async () => {
            const held = (await $.state.get(BLAST_HELD).catch(() => null))?.value
            if (!held || held.id === notifiedHold) return
            notifiedHold = held.id
            const project = (await $.session.cwd().catch(() => '')).split('/').pop() ?? ''
            const { title, text } = heldMessage(project, held)
            await $.ui.notify(text, { title }).catch(() => undefined)
          })
        : null
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // 等你回答：這一輪已經做超過門檻才通知（短的你多半還在看）；同一輪只通知一次
  on('tool.call', async ($, e, next) => {
    const question = questionText(e.tool, e)
    if (question && config.enabled && !turn.asked && turn.startedAt !== null) {
      const ms = (await $.clock.now()) - turn.startedAt
      if (ms >= config.seconds * 1000) {
        turn.asked = true
        const project = (await $.session.cwd().catch(() => '')).split('/').pop() ?? ''
        await $.ui.notify(question, { title: `❓${project ? ` ${project}` : ''} 等你回答` }).catch(() => undefined)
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
      turn.runs.set(command, failed ? failureOf(command, text) : null)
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

    const project = (await $.session.cwd().catch(() => '')).split('/').pop() ?? ''
    const { title, text } = message({
      ms: e.durationMs,
      project,
      files: turn.files.size,
      added: turn.added,
      removed: turn.removed,
      bash: turn.bash,
      tests: turn.tests,
      failures,
      answer: e.answer ?? '',
      isError,
    })
    await $.ui.notify(text, { title }).catch(() => undefined)
    return result
  }).catch(($, e, next) => next(e))
}
