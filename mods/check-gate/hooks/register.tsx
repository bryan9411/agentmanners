import type { EngineInterface, Register } from 'claude-code'

import { projectChecks } from './commands'
import { blockReason, fingerprints, linesAbout, newLines, pick, provenChecks } from './gate'
import type { Run } from './gate'
import { tally } from './stats'

// 這回合 Claude 改過檔案，結束前跑專案規則檔 Commands 區塊列的 typecheck、lint（可選測試）。
// 只擋這回合造成的錯誤：對話開始時先跑一次當基準，基準就有的錯誤不擋。
// 同一回合最多退回 MAX 次，之後放行並告訴使用者檢查仍未通過；
// 退回後 Claude 沒有再改任何檔案就想結束（例如使用者限制了能改的檔案），表示它決定不修，不再退回。
// Claude 最後一次改檔之後，自己已經跑過而且通過的檢查不再重跑（全域規則本來就要它改完跑檢查）。
// 沒有 Commands 區塊時不擋，每個專案只提示一次去跑 /init-project。

const MAX = 3
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])

type Options = { enabled: boolean; runTests: boolean; timeoutMs: number }

export function parseOptions(raw: unknown): Options {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const seconds = typeof o.timeoutSeconds === 'number' && o.timeoutSeconds >= 10 ? Math.min(o.timeoutSeconds, 600) : 120
  return { enabled: o.enabled !== false, runTests: o.runTests === true, timeoutMs: seconds * 1000 }
}

async function rootOf($: EngineInterface): Promise<string> {
  try {
    return await $.session.root()
  } catch {
    return await $.session.cwd()
  }
}

async function runOne($: EngineInterface, cmd: string, cwd: string, timeoutMs: number): Promise<Run> {
  try {
    const r = await $.process.run(['sh', '-c', cmd], { cwd, timeoutMs })
    return { cmd, exitCode: r.exitCode, output: `${r.stdout}\n${r.stderr}` }
  } catch {
    return { cmd, timedOut: true }
  }
}

async function commandsFor($: EngineInterface, root: string, runTests: boolean): Promise<string[] | null> {
  const listed = await projectChecks($, root, new Map())
  return listed ? pick(listed, runTests) : null
}

// 跑一次全部檢查，記下每個指令輸出的指紋（成功的指令是空集合）；沒有檢查指令時是 null
async function captureBaseline($: EngineInterface, opts: Options): Promise<Map<string, Set<string>> | null> {
  const root = await rootOf($)
  const cmds = await commandsFor($, root, opts.runTests)
  if (!cmds || cmds.length === 0) return null
  const found = new Map<string, Set<string>>()
  for (const cmd of cmds) {
    const run = await runOne($, cmd, root, opts.timeoutMs)
    if ('timedOut' in run) continue
    found.set(cmd, run.exitCode === 0 ? new Set() : fingerprints(run.output))
  }
  return found
}

// Claude 用 Bash 跑完指令：成功、而且就是 Commands 區塊列的檢查，記成已通過
async function noteBash($: EngineInterface, e: unknown, answer: unknown, proven: Set<string>, runTests: boolean): Promise<void> {
  const r = answer as {
    deny?: unknown; isError?: boolean
    result?: { interrupted?: boolean; backgroundTaskId?: string; returnCodeInterpretation?: string; timedOutAfterMs?: number }
  }
  try {
    const input = e as { command?: unknown; run_in_background?: unknown }
    const res = r.result
    if (r.deny !== undefined || r.isError === true || typeof input.command !== 'string' || input.run_in_background === true) return
    if (!res || res.interrupted || res.backgroundTaskId || res.returnCodeInterpretation || res.timedOutAfterMs) return
    const root = await rootOf($)
    const cmds = await commandsFor($, root, runTests)
    if (cmds) for (const c of provenChecks(input.command, cmds, root)) proven.add(c)
  } catch {
    // 判斷不了就當沒跑過，Stop 時照常檢查
  }
}

export const register: Register = (on, options) => {
  const opts = parseOptions(options)
  if (!opts.enabled) return

  // 基準：指令 → 那時輸出的指紋（成功的指令是空集合）
  let baseline: Map<string, Set<string>> | null = null
  let baselineRun: Promise<void> | null = null
  const edited = new Set<string>()
  let blocks = 0
  let editedSinceBlock = false
  // 最後一次改檔之後，Claude 自己跑過而且通過的檢查指令
  const proven = new Set<string>()

  // 對話開始：背景跑一次基準，不擋住對話
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    baseline = null
    edited.clear()
    blocks = 0
    baselineRun = captureBaseline($, opts)
      .then(found => {
        baseline = found
      })
      .catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  // 使用者送出新問題：退回次數重算
  on('prompt.submit', ($, e, next) => {
    blocks = 0
    editedSinceBlock = false
    return next(e)
  }).catch(($, e, next) => next(e))

  // 記下改過的檔案；第一次改檔前等基準跑完，基準才是改檔前的樣子
  on('tool.call', async ($, e, next) => {
    const input = e as unknown as { tool: string; file_path?: unknown; notebook_path?: unknown }
    if (input.tool === 'Bash') {
      const r = await next(e)
      await noteBash($, e, r, proven, opts.runTests)
      return r
    }
    if (!EDIT_TOOLS.has(input.tool)) return next(e)
    if (baselineRun && edited.size === 0) await baselineRun
    const r = await next(e)
    const path = typeof input.file_path === 'string' ? input.file_path : input.notebook_path
    if (r.deny === undefined && r.isError !== true && typeof path === 'string') {
      edited.add(path)
      editedSinceBlock = true
      proven.clear()
    }
    return r
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    const r = await next(e)
    if (edited.size === 0 || r.block) return r

    const root = await rootOf($)
    const cmds = await commandsFor($, root, opts.runTests)
    if (cmds === null) {
      edited.clear()
      const key = `hinted:${root}`
      if (!(await $.store.get(key).catch(() => true))) {
        await $.store.set(key, true).catch(() => undefined)
        $.ui.log('check-gate：這個專案還沒設定檢查指令，跑 /init-project 後，改完檔就會自動檢查。')
      }
      return r
    }
    if (cmds.length === 0) {
      edited.clear()
      return r
    }

    const files = [...edited]
    const runs: Run[] = []
    for (const cmd of cmds) runs.push(proven.has(cmd) ? { cmd, exitCode: 0, output: '' } : await runOne($, cmd, root, opts.timeoutMs))

    const failures: { cmd: string; exitCode: number; lines: string[] }[] = []
    const timedOut: string[] = []
    for (const run of runs) {
      if ('timedOut' in run) {
        timedOut.push(run.cmd)
        continue
      }
      // 127：指令不存在（規則檔寫錯），不算 Claude 的錯
      if (run.exitCode === 0 || run.exitCode === 127) continue
      const base = baseline?.get(run.cmd)
      const lines = base ? newLines(run.output, base) : linesAbout(run.output, files, root)
      if (lines.length > 0) failures.push({ cmd: run.cmd, exitCode: run.exitCode, lines })
    }
    if (timedOut.length > 0) $.ui.log(`check-gate：${timedOut.join('、')} 超過時間限制，這次略過。`)

    // 現在的結果當成新的基準（通過、放棄時都用得到）
    const settle = () => {
      const updated = new Map(baseline ?? [])
      for (const run of runs) if (!('timedOut' in run)) updated.set(run.cmd, run.exitCode === 0 ? new Set() : fingerprints(run.output))
      baseline = updated
      edited.clear()
      proven.clear()
    }

    if (failures.length === 0) {
      if (blocks > 0) {
        await tally($, 'check-gate', 'fixed')
        // Claude 修完不一定自己重跑檢查，回報可能寫「還沒確認」；告訴使用者其實已經通過
        $.ui.log(`check-gate：退回 ${blocks} 次後，檢查已通過（${cmds.join('、')}）。`)
      }
      await tally($, 'check-gate', 'passed')
      settle()
      return r
    }
    if (blocks >= MAX || (blocks > 0 && !editedSinceBlock)) {
      await tally($, 'check-gate', 'gaveUp')
      const why = blocks >= MAX ? `已退回 ${MAX} 次` : 'Claude 被退回後沒有再修改'
      $.ui.log(`check-gate：${why}，檢查仍未通過（${failures.map(f => f.cmd).join('、')}），請自己確認。`)
      settle()
      return r
    }
    blocks += 1
    editedSinceBlock = false
    await tally($, 'check-gate', 'blocked')
    return { ...r, block: blockReason(failures, blocks, MAX) }
  }).catch(($, e, next) => next(e)) // 判斷出錯時一律放行
}
