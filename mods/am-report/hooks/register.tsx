import type { EngineInterface, Register } from 'claude-code'

import { projectChecks, ranCheck } from './checks'
import {
  dailyTotals,
  daysIn,
  ALL,
  findProjects,
  forgetAll,
  forgetProject,
  forgetSummary,
  inProject,
  isForgotten,
  knownProjects,
  parseArgs,
  projectFile,
  projectNames,
  render,
  type Row,
  snapshot,
  spanText,
  toMarkdown,
} from './report'
import { addCounts, change, dayKey, emptyLedger, type Ledger, ledgerDir, parseLedger, projectOf, statsFile } from './stats'
import { loadSessions } from './transcripts'

// am-report：/am-report 顯示 AgentManners 的使用報表（Token、花費、有沒有跑檢查、守門 mod 擋了什麼）。
//   全部在本機算，不呼叫模型；報表只顯示給你看，不會送給 AI。
//   每輪結束記下 Claude Code 算好的這一輪花費（跟 /cost 同一個來源），寫進記帳檔 stats.json。
//   資料都在 ~/.config/agentmanners/data/：記帳檔 stats.json、存檔的報告 reports/（加 save 才存，
//   超過保留天數自動刪除，預設 90 天）。統計分專案記，/am-report here 只看目前這個專案，
//   /am-report forget <專案> 刪掉某個專案的統計，forget all 全部清掉重新計算（都先列出會刪什麼，加 confirm 才真的刪）。
// 設定檔 ~/.config/agentmanners/report.json：{"keepDays": 30} 改報告保留天數。

const DEFAULT_KEEP_DAYS = 90

// 報表最下面的提示：還能怎麼用（只顯示在畫面上，存檔的報告不含）
export const HINT = '還可以：today · yesterday · 2026-12-05 · 30d · month · here（只看這個專案）· save（存檔）· forget <專案> · forget all'

// Claude Code 的設定資料夾（對話紀錄在它的 projects/ 底下）：CLAUDE_CONFIG_DIR，沒設就是 ~/.claude
async function claudeDir($: EngineInterface): Promise<string | undefined> {
  const custom = await $.env.get('CLAUDE_CONFIG_DIR')
  if (custom) return custom.replace(/\/+$/, '')
  const home = await $.env.get('HOME')
  return home ? `${home.replace(/\/+$/, '')}/.claude` : undefined
}

// 記帳檔目前的內容（唯讀）；沒有或讀不到是空的
async function readLedger($: EngineInterface, dir: string): Promise<Ledger> {
  const text = await $.fs.read(statsFile(dir)).catch(() => '')
  return parseLedger(String(text)) ?? emptyLedger()
}

export function parseKeepDays(j: unknown): number {
  const n = (j as { keepDays?: unknown } | null)?.keepDays
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : DEFAULT_KEEP_DAYS
}

async function keepDays($: EngineInterface): Promise<number> {
  try {
    const home = ((await $.env.get('HOME')) ?? '').replace(/\/+$/, '')
    return parseKeepDays(JSON.parse(String(await $.fs.read(`${home}/.config/agentmanners/report.json`))))
  } catch {
    return DEFAULT_KEEP_DAYS
  }
}

// 本機時區某一天 00:00 的毫秒
function startOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d).getTime()
}

// 刪掉存過的報告：all 全部，否則只刪超過保留天數的；回傳刪了幾份
async function cleanReports($: EngineInterface, dir: string, all: boolean): Promise<number> {
  const reports = `${dir}/reports`
  const keep = all ? 0 : await keepDays($)
  const cutoff = (await $.clock.now()) - keep * 86_400_000
  let removed = 0
  for (const f of await $.fs.list(reports).catch(() => [])) {
    if (f.kind !== 'file' || !f.name.endsWith('.md')) continue
    if (!all && f.mtimeMs >= cutoff) continue
    await $.fs.remove(`${reports}/${f.name}`).then(() => removed++, () => undefined)
  }
  return removed
}

// 刪除前確認：有畫面時跳出「刪除／取消」對話框。
// 沒有畫面（claude -p）、對話框被關掉或叫不出來時回 'none'：改成列出預覽和要再輸入的確認指令，什麼都不刪。
async function askDelete($: EngineInterface, preview: readonly string[]): Promise<'delete' | 'cancel' | 'none'> {
  const surfaces = await $.session.surfaces().catch(() => [])
  if (surfaces.length === 0) return 'none'
  try {
    const answer = await $.ui.ask(`${preview.join('\n')}\n確定要刪除嗎？`, { options: ['刪除', '取消'], header: 'am-report' })
    return answer === '刪除' ? 'delete' : 'cancel'
  } catch {
    return 'none'
  }
}

// /am-report forget all [confirm]：全部清掉、從現在重新計算（記帳資料、存過的報告都刪）
async function runForgetAll($: EngineInterface, dir: string, confirm: boolean): Promise<string> {
  const before = await readLedger($, dir)
  const reports = (await $.fs.list(`${dir}/reports`).catch(() => [])).filter(f => f.kind === 'file' && f.name.endsWith('.md'))
  const sum = forgetSummary(before, ALL)
  if (!confirm) {
    const preview = [
      '要清掉 am-report 的全部統計，從現在開始重新計算：',
      `  - ${sum.projects} 個專案、${spanText(sum)}的記帳資料（花費 $${sum.usd.toFixed(2)}、守門紀錄 ${sum.guards} 次）`,
      ...(reports.length ? [`  - ${reports.length} 份存過的報告`] : []),
      '刪掉後沒辦法復原；Claude Code 的對話紀錄不會動，只是現在以前的對話不再算進報表。',
    ]
    const choice = await askDelete($, preview)
    if (choice === 'cancel') return '已取消，沒有刪除任何東西。'
    if (choice === 'none') return [...preview, '確定的話請輸入：/am-report forget all confirm'].join('\n')
  }
  const now = await $.clock.now()
  const ok = await change($, dir, l => forgetAll(l, now, dayKey(now))).catch(() => false)
  if (!ok) return '清除失敗：記帳檔寫不進去，請稍後再試。'
  let removed = 0
  for (const f of reports) await $.fs.remove(`${dir}/reports/${f.name}`).then(() => removed++, () => undefined)
  return [
    `已清掉全部統計：${sum.projects} 個專案、${spanText(sum)}的記帳資料${removed ? `、${removed} 份報告` : ''}。`,
    '從現在開始重新計算。',
  ].join('\n')
}

// /am-report forget <專案> [confirm]：先列出會刪什麼；加 confirm 才刪
async function runForget($: EngineInterface, dir: string, query: string, confirm: boolean): Promise<string> {
  // all 是全部清掉；真的有專案叫 all 時，請用完整路徑
  if (query.toLowerCase() === 'all') return runForgetAll($, dir, confirm)
  const before = await readLedger($, dir)
  const found = findProjects(before, query)
  if (found.length === 0) {
    const names = [...projectNames(knownProjects(before)).values()]
    return `找不到專案「${query}」。${names.length ? `記帳裡有的專案：${names.slice(0, 15).join('、')}` : '記帳裡還沒有任何專案。'}`
  }
  if (found.length > 1) {
    return `「${query}」對到 ${found.length} 個專案，請改填完整路徑：\n${found.map(p => `  /am-report forget ${p}`).join('\n')}`
  }
  const project = found[0]!
  const name = projectNames(knownProjects(before)).get(project) ?? project
  const prefix = projectFile(name, '')
  const reports = (await $.fs.list(`${dir}/reports`).catch(() => [])).filter(f => f.kind === 'file' && f.name.startsWith(prefix))
  const sum = forgetSummary(before, project)
  const what = [
    `${spanText(sum)}的記帳資料（花費 $${sum.usd.toFixed(2)}、守門紀錄 ${sum.guards} 次）`,
    ...(reports.length ? [`${reports.length} 份這個專案的存檔報告（${prefix}…）`] : []),
  ]
  if (!confirm) {
    const preview = [
      `要刪掉專案「${name}」（${project}）的統計：`,
      ...what.map(w => `  - ${w}`),
      '刪掉後沒辦法復原；Claude Code 的對話紀錄不會動，只是報表不再算它們。',
    ]
    const choice = await askDelete($, preview)
    if (choice === 'cancel') return '已取消，沒有刪除任何東西。'
    if (choice === 'none') return [...preview, `確定的話請輸入：/am-report forget ${query} confirm`].join('\n')
  }
  const now = await $.clock.now()
  const ok = await change($, dir, l => forgetProject(l, project, now, dayKey(now))).catch(() => false)
  if (!ok) return '刪除失敗：記帳檔寫不進去，請稍後再試。'
  let removed = 0
  for (const f of reports) await $.fs.remove(`${dir}/reports/${f.name}`).then(() => removed++, () => undefined)
  return [
    `已刪掉專案「${name}」的統計：${spanText(sum)}的記帳資料${removed ? `、${removed} 份報告` : ''}。`,
    '之後在這個專案開的新對話，還是會照常統計。',
  ].join('\n')
}

async function runReport($: EngineInterface, args: string): Promise<string> {
  const dir = await ledgerDir($)
  const claude = await claudeDir($)
  if (!dir || !claude) return '找不到家目錄，沒辦法產生報表。'
  const now = await $.clock.now()
  const today = dayKey(now)
  const a = parseArgs(args, today)
  if (a.kind === 'error') return a.text
  if (a.kind === 'clean') {
    const n = await cleanReports($, dir, true)
    return n ? `已刪掉 ${n} 份存過的報告（記帳資料保留）。` : '沒有存過的報告。'
  }
  if (a.kind === 'forget') return runForget($, dir, a.query, a.confirm)

  const { range } = a
  const project = a.here ? await projectOf($) : undefined
  if (project === '') return '讀不到目前這個對話的專案資料夾，沒辦法只看這個專案。'
  const before = await readLedger($, dir)
  const sessions = await loadSessions($, `${claude}/projects`, startOf(range.from))
  const checks = new Map<string, string[] | null>()
  const all: Row[] = []
  for (const s of sessions) {
    if (s.day < range.from || s.day > range.to) continue
    if (isForgotten(before, s.cwd, s.start)) continue // forget 刪掉的專案，刪除前的對話不算
    const listed = s.cwd ? await projectChecks($, s.cwd, checks) : null
    const guessed = !listed || listed.length === 0
    // 專案：am-report 記花費時存下的專案根目錄；沒有就用對話第一則訊息時的資料夾
    const p = before.sessions[s.id]?.project || s.cwd
    all.push({ ...s, project: p, checked: before.sessions[s.id]?.checked === true || ranCheck(s.commands, listed), guessed })
  }

  // 對話紀錄算出的每日、每專案總數存進記帳檔，順便拿回最新的記帳資料
  let ledger: Ledger | null = null
  const totals = dailyTotals(all)
  await change($, dir, l => {
    snapshot(l, totals)
    ledger = l
  }).catch(() => false)
  if (ledger === null) {
    // 記帳檔還沒建立或寫不進去：用讀到的內容加上這次的總數
    ledger = before
    snapshot(ledger, totals)
  }

  const rows = project === undefined ? all : all.filter(r => inProject(r.project, project))
  // 資料夾已經不在的專案，報表標「（已刪除）」
  const paths = new Set<string>(all.map(r => r.project))
  for (const d of daysIn(range.from, range.to)) for (const p of Object.keys((ledger as Ledger).days[d] ?? {})) paths.add(p)
  if (project !== undefined) paths.add(project)
  const missing = new Set<string>()
  for (const p of paths) if (p && !(await $.fs.exists(p).catch(() => true))) missing.add(p)

  const oldest = sessions.length ? sessions[0]!.day : null
  const text = render({ range, rows, ledger, project, missing, oldestTranscript: oldest })
  await cleanReports($, dir, false).catch(() => 0)
  if (!a.save) return `${text}\n\n${HINT}`

  const file = project === undefined ? range.file : projectFile(projectNames([project]).get(project) ?? 'project', range.file)
  const path = `${dir}/reports/${file}`
  const stamp = new Date(now)
  const at = `${today} ${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`
  const saved = await $.fs.write(path, toMarkdown(text, at)).then(
    () => true,
    () => false,
  )
  return `${text}\n\n${saved ? `已存檔：${path}` : `存檔失敗：${path}`}\n${HINT}`
}

export const register: Register = on => {
  let usdAtStart: number | null = null

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command
      .register({ name: 'am-report', description: 'AgentManners 報表：Token、花費、有沒有跑檢查、守門 mod 擋了什麼（today、30d、here、save…）', argumentHint: '[today|30d|month|…] [here] [save]' })
      .catch(() => {}) // 名稱被占用也照常啟動
    // 建立記帳檔：其他 mod 看到這個資料夾才開始記帳
    const dir = await ledgerDir($)
    if (dir && !(await $.fs.exists(statsFile(dir)).catch(() => true))) {
      await $.fs.write(statsFile(dir), '{"v":1,"days":{},"months":{},"sessions":{},"forgotten":{}}\n', { ifVersion: 0 }).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'am-report' }, async ($, e) => {
    const text = await runReport($, e.args).catch((err: unknown) => `報表產生失敗：${err instanceof Error ? err.message : String(err)}`)
    return { text, isTextDisplayOnly: true }
  })

  // 主對話每輪開始記下目前累計花費，結束時相減就是這一輪的（子代理的花費也算在內）
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) usdAtStart = (await $.session.usage().catch(() => null))?.cost?.usd ?? null
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r
    const start = usdAtStart
    usdAtStart = null
    try {
      const usd = (await $.session.usage().catch(() => null))?.cost?.usd
      if (typeof usd !== 'number' || start === null) return r
      const spent = Math.max(0, usd - start)
      const today = dayKey(await $.clock.now())
      const id = await $.session.id()
      const project = await projectOf($)
      await change($, await ledgerDir($), l => {
        addCounts(l.days, today, project, 'cost', { usd: spent, turns: 1 })
        const s = l.sessions[id]
        l.sessions[id] = { ...s, day: s?.day ?? today, usd: Math.round(((s?.usd ?? 0) + spent) * 1e6) / 1e6, project: s?.project || project }
      })
    } catch {
      // 記帳失敗不影響對話
    }
    return r
  })
}
