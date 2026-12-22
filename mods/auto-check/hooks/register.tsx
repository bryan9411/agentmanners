// auto-check：AI 改完程式、回答結束後，在背景自動排版、修 lint，再跑專案自己的 lint、型別檢查、測試。
//   plan.ts     挑出要跑的指令
//   errors.ts   把失敗輸出縮成「檔案:行號 原因」
//   commands.ts、stats.ts  共用檔
// 全部通過不叫醒 AI；修不掉的錯誤才送一則只有錯誤行的訊息，讓它接著修。
import type { EngineInterface, Register } from 'claude-code'

import { problemLines, problems, relative, signature, type Problem } from './errors'
import { isCode, makePlan, promptText, type Check, type Plan } from './plan'
import { change, dayKey, ledgerDir, projectOf, tallyAll } from './stats'

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const COMMITS = /\bgit\b[^|;&\n]*\s(?:add|commit|stash)\b/
const FIX_TIMEOUT = 60_000
const MAX_SECONDS = 600
const MAX_FILES = 200
const SAME_ERROR_LIMIT = 2 // 同一個錯誤最多請 AI 修幾次
const WAKE_LIMIT = 5 // 你沒有再說話時，最多連續叫醒 AI 幾次
const ENV = { CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' } // CI：測試工具跑一次就結束，不進入監看模式

type Failure = { label: string; list: Problem[] }
type Outcome = { passed: string[]; failed: Failure[]; elsewhere: string[]; unfinished: string[] }

const unique = (list: string[]) => [...new Set(list)]

type Memory = {
  runTests: boolean
  timeoutMs: number
  root: string
  plan: Promise<Plan> | null
  turnNo: number // 新的一輪開始就加一，還在跑的檢查看到號碼變了就停
  turnStartedAt: number
  usedBash: boolean
  running: Promise<void>
  note: string // 下一次你送出訊息時，順便告訴 AI 的結果
  pending: Set<string> // 改過、還沒檢查的檔案（絕對路徑）
  touched: Set<string> // 這個對話改過的檔案（相對路徑）
  reformatted: Set<string> // 被自動改寫、AI 還不知道的檔案（相對路徑）
  wakes: number
  asked: string[] // 上一次請 AI 修的錯誤
  tries: Map<string, number>
  dismissed: Set<string> // 不再為它叫醒 AI 的錯誤：修不好，或 AI 判斷和這次修改無關
}

function reset(m: Memory) {
  m.plan = null
  m.root = ''
  m.note = ''
  m.wakes = 0
  m.asked = []
  for (const s of [m.pending, m.touched, m.reformatted, m.tries, m.dismissed]) s.clear()
}

async function loadPlan($: EngineInterface, m: Memory): Promise<Plan> {
  m.root = (await $.session.root()).replace(/\/+$/, '')
  const read = (name: string) => $.fs.read(`${m.root}/${name}`).then(String, () => null)
  const list = (dir: string) => $.fs.list(dir).then(es => new Set(es.map(f => f.name)), () => new Set<string>())
  const [main, local, packageJson, files, bins] = await Promise.all([
    read('CLAUDE.md'),
    read('CLAUDE.local.md'),
    read('package.json'),
    list(m.root),
    list(`${m.root}/node_modules/.bin`),
  ])
  return makePlan({ rules: [main, local].filter((t): t is string => t !== null), packageJson, files, bins }, m.runTests)
}

// 同一個對話只讀一次：系統提示每次都要一樣，才不會讓快取失效
function getPlan($: EngineInterface, m: Memory): Promise<Plan> {
  return (m.plan ??= loadPlan($, m))
}

function remember(m: Memory, path: string) {
  const full = path.startsWith('/') ? path : `${m.root}/${path}`
  if (!m.root || !full.startsWith(`${m.root}/`) || full.includes('/node_modules/')) return
  m.pending.add(full)
  m.touched.add(relative(full, m.root))
}

// AI 用 sed、腳本改的檔案：這一輪跑過指令時，看 git 裡有哪些檔案在這一輪被改過
async function findShellEdits($: EngineInterface, m: Memory) {
  const r = await $.process.run(['git', 'ls-files', '-m', '-o', '--exclude-standard', '-z'], { cwd: m.root, timeoutMs: 10_000 }).catch(() => null)
  if (!r || r.exitCode !== 0) return
  const names = unique(r.stdout.split('\0').filter(Boolean)).slice(0, MAX_FILES)
  await Promise.all(
    names.map(async name => {
      const s = await $.fs.stat(`${m.root}/${name}`).catch(() => null)
      if (s?.kind === 'file' && s.mtimeMs >= m.turnStartedAt) remember(m, name)
    }),
  )
}

// 只修改過的檔案；修不掉的留給後面的檢查回報，所以不看結束代碼
async function fix($: EngineInterface, m: Memory) {
  const { fixers } = await getPlan($, m)
  const stamp = async (f: string) => {
    const s = await $.fs.stat(f).catch(() => null)
    return s?.kind === 'file' ? `${s.mtimeMs}:${s.size}` : ''
  }
  const before = new Map<string, string>()
  for (const f of m.pending) {
    const s = await stamp(f)
    if (s) before.set(f, s)
  }
  for (const x of fixers) {
    const files = [...before.keys()].filter(f => x.files.test(f))
    if (!files.length) continue
    await $.process
      .run([`${m.root}/node_modules/.bin/${x.bin}`, ...x.args, ...files], { cwd: m.root, env: ENV, timeoutMs: FIX_TIMEOUT })
      .catch(() => undefined)
  }
  let count = 0
  for (const [f, old] of before) {
    if ((await stamp(f)) === old) continue
    m.reformatted.add(relative(f, m.root))
    count += 1
  }
  if (count) await tallyAll($, 'auto-check', { fixed: count })
}

async function runCheck($: EngineInterface, m: Memory, c: Check, out: Outcome) {
  const r = await $.process.run(c.argv, { cwd: m.root, env: ENV, timeoutMs: m.timeoutMs }).catch(() => null)
  const text = r ? `${r.stdout}\n${r.stderr}` : ''
  // 逾時、指令不存在、套件還沒裝：不是程式寫錯，不叫 AI 修
  if (!r || r.exitCode === 127 || /command not found|Missing script/i.test(text)) {
    out.unfinished.push(c.label)
    return
  }
  if (r.exitCode === 0) {
    out.passed.push(c.label)
    return
  }
  const all = problems(c.kind, text, m.root)
  // lint 會連沒改過的檔案一起檢查；那些錯誤原本就在，不請 AI 修
  const mine = c.kind === 'lint' ? all.filter(p => !p.file || m.touched.has(p.file)) : all
  if (mine.length) out.failed.push({ label: c.label, list: mine })
  else out.elsewhere.push(c.label)
}

function takeReformatted(m: Memory): string {
  const list = [...m.reformatted]
  m.reformatted.clear()
  return list.length ? `Files rewritten on disk by the formatter (read again before editing): ${list.slice(0, 20).join(', ')}${list.length > 20 ? ', …' : ''}` : ''
}

// 還值得請 AI 修的錯誤
function worthFixing(m: Memory, failed: Failure[]): Failure[] {
  const open = failed
    .map(f => ({
      label: f.label,
      list: f.list.filter(p => {
        const s = signature(f.label, p)
        if ((m.tries.get(s) ?? 0) >= SAME_ERROR_LIMIT) m.dismissed.add(s)
        return !m.dismissed.has(s)
      }),
    }))
    .filter(f => f.list.length)
  return m.wakes < WAKE_LIMIT ? open : []
}

function wake($: EngineInterface, m: Memory, failed: Failure[]) {
  m.wakes += 1
  m.asked = unique(failed.flatMap(f => f.list.map(p => signature(f.label, p))))
  for (const s of m.asked) m.tries.set(s, (m.tries.get(s) ?? 0) + 1)
  const text = [
    'Automatic checks found errors that could not be fixed automatically:',
    ...failed.map(f => `\`${f.label}\`\n${problemLines(f.list)}`),
    takeReformatted(m),
    'Fix the cause of these errors only; never weaken a test to make it pass. The checks run again by themselves after your reply. If an error is unrelated to your change, do not edit anything for it: say so in one line.',
  ]
  m.note = ''
  // 這個 promise 要等到那一輪開始才完成，不能等它
  void $.prompt.submit({ text: text.filter(Boolean).join('\n\n') }).catch(() => undefined)
}

async function record($: EngineInterface, counts: Record<string, number>) {
  await tallyAll($, 'auto-check', counts)
  try {
    const [id, project, now, dir] = await Promise.all([$.session.id(), projectOf($), $.clock.now(), ledgerDir($)])
    await change($, dir, l => {
      l.sessions[id] = { day: dayKey(now), usd: 0, project, ...l.sessions[id], checked: true }
    })
  } catch {
    // 記帳失敗就算了
  }
}

async function report($: EngineInterface, m: Memory, out: Outcome) {
  const open = worthFixing(m, out.failed)
  const fixed = m.reformatted.size
  const tail = [
    fixed && `自動修好 ${fixed} 個檔案`,
    out.elsewhere.length && `其他檔案原本就有錯誤：${out.elsewhere.join('、')}`,
    out.unfinished.length && `沒跑完：${out.unfinished.join('、')}`,
  ].filter(Boolean)
  const extra = tail.length ? `（${tail.join('；')}）` : ''
  const failed = out.failed.map(f => f.label)
  if (out.passed.length + failed.length + out.elsewhere.length) {
    await record($, { runs: 1, passed: failed.length || out.elsewhere.length || out.unfinished.length ? 0 : 1, woke: open.length ? 1 : 0 })
  }
  if (open.length) {
    $.ui.status(`✗ 自動檢查沒過，已請 Claude 修正：${open.map(f => f.label).join('、')}${extra}`)
    wake($, m, open)
    return
  }
  if (failed.length) $.ui.status(`✗ 自動檢查還有錯誤，不再自動請 Claude 修：${failed.join('、')}${extra}`)
  else if (out.passed.length) $.ui.status(`✓ 自動檢查通過：${out.passed.join('、')}${extra}`)
  else $.ui.status(tail.length ? `自動檢查：${tail.join('；')}` : undefined)
  const parts = [
    out.passed.length && `passed: ${out.passed.join(', ')}`,
    failed.length && `still failing: ${failed.join(', ')}`,
    out.elsewhere.length && `failing only in files you did not change: ${out.elsewhere.join(', ')}`,
    out.unfinished.length && `did not finish, run it yourself if you need it: ${out.unfinished.join(', ')}`,
  ].filter(Boolean)
  m.note = parts.length ? `Automatic checks after your last change — ${parts.join('; ')}.` : ''
}

async function runAll($: EngineInterface, m: Memory, turn: number, scanShell: boolean) {
  const { checks, fixers } = await getPlan($, m)
  if (!checks.length && !fixers.length) return
  if (scanShell) await findShellEdits($, m)
  if (![...m.pending].some(isCode)) {
    // 上一次請 AI 修，它一個檔案都沒改：代表它判斷和這次修改無關，不再為同樣的錯誤叫醒它
    for (const s of m.asked) m.dismissed.add(s)
    m.asked = []
    m.pending.clear()
    return
  }
  m.asked = []
  $.ui.status('自動檢查中：排版')
  await fix($, m)
  const out: Outcome = { passed: [], failed: [], elsewhere: [], unfinished: [] }
  for (const c of checks) {
    if (turn !== m.turnNo) return // 新的一輪開始了：檔案留在 pending，那一輪結束再檢查
    $.ui.status(`自動檢查中：${c.label}`)
    await runCheck($, m, c, out)
  }
  if (turn !== m.turnNo) return
  m.pending.clear()
  await report($, m, out)
}

export const register: Register = (on, options) => {
  const seconds = Number(options.timeoutSec)
  const m: Memory = {
    runTests: options.runTests !== false,
    timeoutMs: Math.min(seconds > 0 ? seconds : 300, MAX_SECONDS) * 1000,
    root: '',
    plan: null,
    turnNo: 0,
    turnStartedAt: 0,
    usedBash: false,
    running: Promise.resolve(),
    note: '',
    pending: new Set(),
    touched: new Set(),
    reformatted: new Set(),
    wakes: 0,
    asked: [],
    tries: new Map(),
    dismissed: new Set(),
  }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    reset(m)
    await getPlan($, m).catch(() => undefined)
    return result
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    m.turnNo += 1
    reset(m)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    const text = promptText(await getPlan($, m))
    return text ? { sections: [...result.sections, { id: 'auto-check:rules', text, scope: 'session' }] } : result
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'plugin') return next(e)
    m.wakes = 0
    m.tries.clear()
    const context = [m.note, takeReformatted(m)].filter(Boolean).join(' ')
    m.note = ''
    return next(context ? { ...e, context: [...(e.context ?? []), context] } : e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      m.turnNo += 1
      m.usedBash = false
      m.turnStartedAt = await $.clock.now()
      $.ui.status(undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (e.tool === 'Bash') {
      m.usedBash = true
      // 先排版再 commit，才不會 commit 完又冒出沒提交的排版修改
      if (m.pending.size && COMMITS.test(e.command)) await fix($, m).catch(() => undefined)
      return next(e)
    }
    const result = await next(e)
    if (!EDIT_TOOLS.has(e.tool) || result.deny !== undefined || result.isError) return result
    const input = e as { file_path?: unknown; notebook_path?: unknown }
    const path = input.file_path ?? input.notebook_path
    if (typeof path === 'string') remember(m, path)
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || e.isAborted || e.reason !== 'answer') return result
    const turn = m.turnNo
    const scanShell = m.usedBash
    m.running = m.running.then(() => runAll($, m, turn, scanShell)).catch(() => $.ui.status(undefined))
    // claude -p 沒有畫面，這一輪結束程式就會關掉：等檢查跑完
    if (!(await $.session.surfaces()).length) await m.running
    return result
  }).catch(($, e, next) => next(e))
}
