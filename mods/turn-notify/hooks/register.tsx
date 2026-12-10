import type { EngineInterface, Register, Timer } from 'claude-code'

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
// 設定檔 ~/.config/agentmanners/notify.json：{"seconds": 90} 改門檻，{"enabled": false} 關閉，
// {"sound": false} 不播提示音，{"soundName": "Hero"} 換音效，{"volume": 2} 調音量（macOS 用 afplay 播系統音效）。
// /notify-sound 可以隨時切換開關、換音效、調音量並寫回設定檔。
// 權限詢問框與閒置 60 秒，Claude Code 本身就會通知，這裡不重複發。
// 另一個 mod Blast Radius 擋下指令等你確認時，立刻通知（它 60 秒沒按就自動取消，不能等）。
// secret-guard 掃到金鑰、跳出詢問等你確認時，也立刻通知。

export const DEFAULT_SECONDS = 60
// macOS 內建在 /System/Library/Sounds 的音效
export const SOUNDS = ['Basso', 'Blow', 'Bottle', 'Frog', 'Funk', 'Glass', 'Hero', 'Morse', 'Ping', 'Pop', 'Purr', 'Sosumi', 'Submarine', 'Tink'] as const
export const DEFAULT_SOUND = 'Glass'
export const MAX_VOLUME = 10
export const soundFile = (name: string) => `/System/Library/Sounds/${name}.aiff`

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
  task: string
}

export type Config = { enabled: boolean; seconds: number; sound: boolean; soundName: string; volume: number }

const findSound = (name: string) => SOUNDS.find(s => s.toLowerCase() === name.trim().toLowerCase()) ?? null
const validVolume = (v: unknown): v is number => typeof v === 'number' && v > 0 && v <= MAX_VOLUME

export function parseConfig(raw: unknown): Config {
  const o = raw && typeof raw === 'object'
    ? (raw as { enabled?: unknown; seconds?: unknown; sound?: unknown; soundName?: unknown; volume?: unknown })
    : {}
  const seconds = typeof o.seconds === 'number' && o.seconds >= 0 ? o.seconds : DEFAULT_SECONDS
  const soundName = (typeof o.soundName === 'string' && findSound(o.soundName)) || DEFAULT_SOUND
  const volume = validVolume(o.volume) ? o.volume : 1
  return { enabled: o.enabled !== false, seconds, sound: o.sound !== false, soundName, volume }
}

export type SoundSettings = Pick<Config, 'sound' | 'soundName' | 'volume'>
// /notify-sound 的結果：要存的新設定（null 是不改）、回給你的文字、要不要立刻試聽
export type SoundCommand = { next: SoundSettings | null; text: string; preview: boolean }

const USAGE = [
  '用法：',
  '  /notify-sound            開關切換',
  '  /notify-sound on | off   開啟／關閉',
  '  /notify-sound list       列出可選的音效',
  '  /notify-sound Hero       換音效並試聽',
  `  /notify-sound volume 2   調音量並試聽（大於 0、最大 ${MAX_VOLUME}，1 是原音量）`,
].join('\n')

const describe = (s: SoundSettings) => `${s.soundName}，音量 ${s.volume}`

export function soundCommand(args: string, cur: SoundSettings): SoundCommand {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const first = (words[0] ?? '').toLowerCase()
  if (words.length === 0 || first === 'on' || first === 'off') {
    if (words.length > 1) return { next: null, text: USAGE, preview: false }
    const sound = first === 'on' ? true : first === 'off' ? false : !cur.sound
    const next = { ...cur, sound }
    return { next, text: sound ? `🔔 通知提示音已開啟（${describe(next)}）` : '🔕 通知提示音已關閉', preview: false }
  }
  if (first === 'list' && words.length === 1) {
    const names = SOUNDS.map(s => (s === cur.soundName ? `${s}（目前）` : s)).join('、')
    return { next: null, text: `可選的音效：${names}\n用 /notify-sound <名稱> 換音效並試聽`, preview: false }
  }
  if (first === 'volume') {
    const v = Number(words[1])
    if (words.length !== 2 || !validVolume(v)) {
      return { next: null, text: `目前音量 ${cur.volume}。請輸入大於 0、最大 ${MAX_VOLUME} 的數字，例如 /notify-sound volume 2`, preview: false }
    }
    const next = { ...cur, sound: true, volume: v }
    return { next, text: `🔊 音量改成 ${v}（${next.soundName}），正在試聽`, preview: true }
  }
  const name = words.length === 1 ? findSound(words[0]!) : null
  if (name) {
    const next = { ...cur, sound: true, soundName: name }
    return { next, text: `🔔 提示音換成 ${name}（音量 ${next.volume}），正在試聽`, preview: true }
  }
  return { next: null, text: `找不到「${args.trim()}」。\n${USAGE}`, preview: false }
}

export function soundArgv(s: SoundSettings): string[] {
  return s.volume === 1 ? ['afplay', soundFile(s.soundName)] : ['afplay', '-v', String(s.volume), soundFile(s.soundName)]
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
  return fit(line, 40)
}

const firstLine = (text: string) => fit(text.split('\n').map(l => l.trim()).find(l => l !== '') ?? '', MAX_LINE)

// 通知只講重點：標題是結果，內文是哪個任務（iTerm 顯示成「標題: 內文」一行）
export function message(s: Summary): { title: string; text: string } {
  const task = s.task || firstLine(s.answer) || '回到終端機查看'
  if (s.isError) return { title: '⚠ 出錯停下', text: task }
  if (s.failures.length > 0) {
    const f = s.failures[0] as Failure
    const what = s.tests && /失敗/.test(s.tests) ? `測試 ${s.tests.replace(/（.*）/, '')}` : `${fit(f.command, 30)} 失敗`
    return { title: '✗ 沒完成', text: `${task}（${what}）` }
  }
  return { title: '✓ 完成', text: task }
}

// Blast Radius 的風險種類翻成白話
const RISKS: Record<string, string> = { delete: '刪除檔案', 'force-push': '強制推送', migration: '資料庫遷移' }

// Blast Radius 擋下的指令：標題與內文
export function heldMessage(
  held: { command: string; summary: string; risk?: string; secondsLeft?: number | null },
): { title: string; text: string } {
  const kind = (held.risk ? RISKS[held.risk] : undefined) ?? held.summary
  return { title: '⚠ 需要你按確認', text: `有個${kind}的指令` }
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

async function configPath($: EngineInterface): Promise<string> {
  const home = ((await $.env.get('HOME')) ?? '').replace(/\/+$/, '')
  return `${home}/.config/agentmanners/notify.json`
}

async function loadConfig($: EngineInterface): Promise<Config> {
  try {
    return parseConfig(JSON.parse(await $.fs.read(await configPath($))))
  } catch {
    return parseConfig(null)
  }
}

// 只改音效相關欄位，其他欄位（門檻秒數、開關）照原樣保留
async function saveSound($: EngineInterface, next: SoundSettings): Promise<void> {
  const path = await configPath($)
  let raw: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(await $.fs.read(path))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>
  } catch {}
  const { sound, soundName, volume } = next
  await $.fs.write(path, `${JSON.stringify({ ...raw, sound, soundName, volume })}\n`)
}

// 送通知；開著音效就在背景播提示音（不是 macOS、沒有 afplay 時播放失敗，不影響通知）
async function send($: EngineInterface, config: Config, title: string, text: string): Promise<void> {
  await $.ui.notify(text, { title }).catch(() => undefined)
  if (config.sound) void $.process.run(soundArgv(config)).catch(() => undefined)
}

function fresh(): Turn {
  return { startedAt: null, files: new Set(), added: 0, removed: 0, bash: 0, tests: '', runs: new Map(), asked: false, task: '' }
}

export const register: Register = on => {
  let config: Config = parseConfig(null)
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
    await $.command
      .register({ name: 'notify-sound', description: 'turn-notify 通知的提示音：on、off、list、換音效（如 Hero）、volume 2' })
      .catch(() => {}) // 名稱被占用也照常啟動
    return result
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'notify-sound' }, async ($, e) => {
    const r = soundCommand(String(e.args ?? ''), config)
    if (!r.next) return { text: r.text, isTextDisplayOnly: true }
    config = { ...config, ...r.next }
    if (r.preview) void $.process.run(soundArgv(config)).catch(() => undefined)
    const saved = await saveSound($, r.next).then(() => true, () => false)
    return { text: saved ? r.text : `${r.text}（只在這次對話有效，設定檔寫入失敗）`, isTextDisplayOnly: true }
  })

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
              await send($, config, title, text)
            }
            const asking = (await $.state.get(SECRET_ASKING).catch(() => null))?.value
            if (asking && asking.id !== notifiedAsk) {
              notifiedAsk = asking.id
              const { title, text } = secretMessage(asking)
              await send($, config, title, text)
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
        await send($, config, question.title, question.text)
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
    await send($, config, title, text)
    return result
  }).catch(($, e, next) => next(e))
}
