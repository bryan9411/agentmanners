// blast-radius：執行後救不回來的操作，先問使用者。終端機與桌面版的 Code 分頁都會生效：
//   danger.ts  從指令找出可能救不回來的操作（用 shell.ts 拆解指令）
//   loss.ts    看實際的檔案與 git 狀態，決定是不是真的救不回來；救得回來就不問
//   card.tsx   詢問視窗的文字與外觀
//   snippet.ts 資訊卡裡要顯示指令的哪幾行
//   supply.ts  選用：裝新套件、下載腳本直接執行前先問（install.ts 查套件註冊站）
// 最早移植自 hamzafer/claude-code-mods 的 blast-radius 0.2.6（MIT 授權，見 ../LICENSE），0.4.0 起判斷與詢問重寫。
import type { EngineInterface, Register } from 'claude-code'

import type { HeldCommand } from '../types'
import { type Ask, askFor, card, cardOf, hideCard, showCard, withDescriptions } from './card'
import { destructiveSql } from './danger'
import { type Created, findLosses, type Host, type Loss } from './loss'
import { tallyAll } from './stats'
import { supplyLoss } from './supply'

const HELD = { plugin: 'blast-radius', key: 'held' } as const

export const register: Register = (on, options) => {
  const isCheckingInstalls = options.checkInstalls === true
  // 只放在記憶體：AI 這次對話建立的檔案，以及選過「這次對話都允許」的指令（同一個資料夾、一模一樣的指令）
  const created: Created = new Map()
  const allowed = new Set<string>()

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const host = await hostOf($)
    let found: { losses: Loss[]; writes: string[] }
    try {
      found = await findLosses(e.command, host, created)
      if (isCheckingInstalls) {
        const supply = await supplyLoss(e.command, host, await $.clock.now())
        if (supply) found.losses.push(supply)
      }
    } catch {
      found = { losses: LOOKS_RISKY.test(e.command) ? [CHECK_FAILED] : [], writes: [] }
    }
    const key = `${host.cwd}\n${e.command}`
    if (found.losses.length > 0 && !allowed.has(key)) {
      const answer = await decide($, e.tool_use_id, e.command, found.losses)
      if (answer === 'session') allowed.add(key)
      else if (answer !== 'once') return { deny: answer }
    }
    if (found.writes.length === 0) return next(e)
    const before = await Promise.all(found.writes.map(p => host.stat(p)))
    const result = await next(e)
    for (const [i, path] of found.writes.entries()) await remember(host, created, path, before[i])
    return result
  })

  // AI 用 Write／Edit 建立的檔案：內容在對話紀錄裡，之後刪掉不用問
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const host = await hostOf($)
    const before = await host.stat(e.file_path)
    const result = await next(e)
    if (result.deny === undefined && !result.isError) await remember(host, created, e.file_path, before)
    return result
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    if (created.size === 0) return next(e)
    const host = await hostOf($)
    const before = await host.stat(e.file_path)
    const result = await next(e)
    if (before && result.deny === undefined && !result.isError) await remember(host, created, e.file_path, before)
    return result
  }).catch(($, e, next) => next(e))

  // MCP 的資料庫工具（例如 Supabase 的 execute_sql）
  on('tool.call', async ($, e, next) => {
    if (!e.tool.startsWith('mcp__')) return next(e)
    const input = e as unknown as Record<string, unknown>
    const sql = ['sql', 'query', 'statement'].map(k => input[k]).find((v): v is string => typeof v === 'string')
    const what = sql && destructiveSql(sql)
    if (!what) return next(e)
    const answer = await decide($, e.tool_use_id, sql, [{ risk: 'database', isCritical: true, title: '要清掉資料庫的資料', what, names: [], why: '資料刪了就沒了，除非你有備份', en: `permanently destroy data (${what})` }], 'sql')
    return answer === 'once' ? next(e) : { deny: answer }
  })

  // 詢問視窗：上方畫資訊卡，選項補上說明（$.ui.ask 只收選項文字）
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const ask = cardOf(e.props.questions)
    if (!ask) return next(e)
    return card(ask, $.ui.resolve(e), await next({ ...e, props: { ...e.props, questions: withDescriptions(e.props.questions, ask) } } as typeof e))
  })
}

// 檢查程式自己出錯時：看起來危險的照樣問，其他放行
const LOOKS_RISKY = /\b(?:rm|rimraf|shred|reset|clean|destroy|delete|drop|truncate|mkfs|dd)\b|--force|\s-f\b/i
const CHECK_FAILED: Loss = { risk: 'delete', isCritical: false, title: '沒辦法檢查這個指令', what: '不確定會失去什麼', names: [], why: '檢查時發生錯誤，請自己看一下指令', en: 'could not be checked' }

async function hostOf($: EngineInterface): Promise<Host> {
  return {
    home: ((await $.env.get('HOME').catch(() => undefined)) ?? '').replace(/\/+$/, '') || '/nonexistent',
    cwd: await $.session.cwd(),
    run: (argv, init) => $.process.run(argv, init),
    // 引擎規定變數名稱要寫死；其他變數當成不明，會問
    env: async name => (name === 'TMPDIR' ? $.env.get('TMPDIR') : name === 'USER' ? $.env.get('USER') : undefined),
    stat: async path => {
      const s = await $.fs.stat(path).catch(() => undefined)
      return s && s.kind === 'file' ? { realPath: s.realPath ?? path, mtimeMs: s.mtimeMs } : undefined
    },
    read: async path => $.fs.read(path).catch(() => undefined),
  }
}

// 原本不存在、或本來就是 AI 建的檔案：記住這次寫完的修改時間。別人再改過，時間就對不上，刪除時會問
async function remember(host: Host, created: Created, path: string, before: { realPath: string; mtimeMs: number } | undefined) {
  if (before && created.get(before.realPath) !== before.mtimeMs) return
  const after = await host.stat(path)
  if (after) created.set(after.realPath, after.mtimeMs)
}

// 問使用者；回傳 once／session，或是給 AI 看的拒絕原因
async function decide($: EngineInterface, id: string, command: string, losses: Loss[], language: Ask['language'] = 'bash'): Promise<string> {
  const would = `It would ${losses.map(l => l.en).join('; ')}.`
  const ask = askFor(command, losses, language)
  const picked = await choose($, ask, { id, command, risk: (losses[0] as Loss).risk, summary: ask.title.replace(/^要/, '') })
  await tallyAll($, 'blast-radius', { held: 1, [picked === 'once' || picked === 'session' ? 'proceed' : 'cancel']: 1 })
  if (picked === 'once' || picked === 'session') return picked
  if (picked === null) return `blast-radius: nobody could confirm this command, so it was not run. ${would} Don't look for another way to do it: ask the user to run it themselves.`
  return `blast-radius: the user declined this command. ${would} Don't look for another way to do it: ask the user what they want instead.`
}

// 只有選項文字完全相同才算數。關掉視窗或沒有人可以問（claude -p）是 null；自己打字回答當成擋下
async function choose($: EngineInterface, ask: Ask, held: HeldCommand) {
  showCard(ask)
  await $.state.set(HELD, held).catch(() => undefined)
  try {
    const answer = await $.ui.ask(ask.question, { options: ask.choices.map(c => c.label), header: '防止誤刪' })
    return ask.choices.find(c => c.label === answer)?.id ?? 'block'
  } catch {
    return null
  } finally {
    hideCard(ask)
    await $.state.set(HELD, null).catch(() => undefined)
  }
}
