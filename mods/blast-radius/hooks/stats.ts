// AgentManners 共用記帳檔：每支會記帳的 mod 都放一份一模一樣的 stats.ts
// （正本是 mods/am-report/hooks/stats.ts，scripts/release.sh 會比對每一份）。
//
// 記帳檔 ~/.config/agentmanners/data/stats.json，每天、每個專案、每個 mod 一筆次數，不存指令或檔案內容：
//   { "v": 1,
//     "days":     { "2026-12-08": { "/Users/me/app": { "secret-guard": { "masked": 3 }, "cost": { "usd": 1.2, "turns": 3 } } } },
//     "months":   { "2025-11": { ... } },     超過一年的 days 合併成每月一筆
//     "sessions": { "<對話 id>": { "day": "2026-12-08", "usd": 0.82, "project": "/Users/me/app" } },   保留 40 天
//     "forgotten": { "/Users/me/old": { "day": "2026-12-08", "at": 1765000000000 } } }   /am-report forget 刪掉的專案，保留一年
// 專案是對話的專案根目錄（$.session.root()）；不知道時是空字串。
// data 資料夾由 am-report 建立；沒裝 am-report（資料夾不存在）時，其他 mod 什麼都不記。
// 同時開好幾個對話一起寫：用 $.fs.write 的 ifVersion 輪流寫，寫輸了就重讀再寫，不會掉次數。
import type { EngineInterface } from 'claude-code'

export type Counts = Record<string, number>
export type Groups = Record<string, Counts> // 'secret-guard' → { masked: 3 }
export type Day = Record<string, Groups> // 專案路徑 → 各組次數
export type SessionCost = { day: string; usd: number; project: string; checked?: true } // checked：auto-check 自動跑過檢查
// 刪掉的專案：在這之前的對話紀錄不再算進報表（對話紀錄本身由 Claude Code 保管，刪不到）
export type Forgotten = { day: string; at: number }
export type Ledger = {
  v: 1
  days: Record<string, Day>
  months: Record<string, Day>
  sessions: Record<string, SessionCost>
  forgotten: Record<string, Forgotten>
}

const KEEP_DAYS = 365
const KEEP_SESSION_DAYS = 40
const TRIES = 6

// 記帳資料夾：~/.config/agentmanners/data，跟 AgentManners 的設定、安裝紀錄放在一起
export function statsDir(home: string | undefined): string | undefined {
  return home ? `${home.replace(/\/+$/, '')}/.config/agentmanners/data` : undefined
}

export const statsFile = (dir: string) => `${dir}/stats.json`

// 這個 Claude Code 的記帳資料夾；讀不到 HOME 就是 undefined（不記）
export async function ledgerDir($: EngineInterface): Promise<string | undefined> {
  try {
    return statsDir(await $.env.get('HOME'))
  } catch {
    return undefined
  }
}

// 這個對話的專案根目錄；讀不到是空字串
export async function projectOf($: EngineInterface): Promise<string> {
  try {
    return await $.session.root()
  } catch {
    return ''
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

// 本機時區的日期 YYYY-MM-DD
export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// 某一天往前或往後 n 天
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return dayKey(new Date(y, m - 1, d + n, 12).getTime())
}

export function emptyLedger(): Ledger {
  return { v: 1, days: {}, months: {}, sessions: {}, forgotten: {} }
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

// 記帳檔內容；空字串是新檔；格式不對（寫到一半、被手動改壞）是 null
export function parseLedger(text: string): Ledger | null {
  if (text.trim() === '') return emptyLedger()
  try {
    const j = JSON.parse(text) as unknown
    if (!isObject(j) || j.v !== 1) return null
    return {
      v: 1,
      days: isObject(j.days) ? (j.days as Ledger['days']) : {},
      months: isObject(j.months) ? (j.months as Ledger['months']) : {},
      sessions: isObject(j.sessions) ? (j.sessions as Ledger['sessions']) : {},
      forgotten: isObject(j.forgotten) ? (j.forgotten as Ledger['forgotten']) : {},
    }
  } catch {
    return null
  }
}

// 金額相加會有浮點誤差，存到小數點後 6 位
const round = (n: number) => Math.round(n * 1e6) / 1e6

// 把次數加進某一筆（某天或某月）、某個專案、某一組
export function addCounts(book: Record<string, Day>, key: string, project: string, group: string, counts: Counts) {
  const g = (((book[key] ??= {})[project] ??= {})[group] ??= {})
  for (const [k, n] of Object.entries(counts)) g[k] = round((g[k] ?? 0) + n)
}

// 超過一年的天合併成每月一筆；對話花費只留 40 天。`tok` 這組是當天的總數（不是次數），合併時照樣相加
export function compact(l: Ledger, today: string) {
  const oldest = shiftDay(today, -KEEP_DAYS)
  for (const [day, projects] of Object.entries(l.days)) {
    if (day >= oldest) continue
    for (const [project, groups] of Object.entries(projects)) {
      for (const [group, counts] of Object.entries(groups)) addCounts(l.months, day.slice(0, 7), project, group, counts)
    }
    delete l.days[day]
  }
  const oldestSession = shiftDay(today, -KEEP_SESSION_DAYS)
  for (const [id, s] of Object.entries(l.sessions)) if (!s || s.day < oldestSession) delete l.sessions[id]
  for (const [p, f] of Object.entries(l.forgotten)) if (!f || f.day < oldest) delete l.forgotten[p]
}

// 讀出記帳檔、交給 fn 修改、寫回。資料夾不存在（沒裝 am-report）就不做，回傳 false。
// 別的對話剛好也在寫：重讀再試。讀到壞掉的檔案：先改名成 stats.json.bad 留著，再從新檔開始。
export async function change($: EngineInterface, dir: string | undefined, fn: (l: Ledger) => void): Promise<boolean> {
  if (!dir || !(await $.fs.exists(dir).catch(() => false))) return false
  const file = statsFile(dir)
  for (let i = 0; i < TRIES; i++) {
    const stat = await $.fs.stat(file).catch(() => null)
    const text = stat ? await $.fs.read(file).catch(() => null) : ''
    let l = text === null ? null : parseLedger(String(text))
    let version = stat ? stat.version : 0
    if (!l) {
      if (i < TRIES - 1) {
        await $.clock.sleep(30 + i * 40) // 可能是別的對話寫到一半
        continue
      }
      await $.fs.rename(file, `${file}.bad`).catch(() => undefined)
      l = emptyLedger()
      version = 0
    }
    fn(l)
    compact(l, dayKey(await $.clock.now()))
    const body = `${JSON.stringify(l)}\n`
    if (version === undefined) {
      // 這個環境不給版本號：只能直接寫
      await $.fs.write(file, body)
      return true
    }
    const r = await $.fs.write(file, body, { ifVersion: version }).catch(() => null)
    if (r?.isSet) return true
    await $.clock.sleep(10 + i * 30)
  }
  return false
}

// 今天、這個對話的專案、這個 mod 的某個次數加 n；出錯就算了，絕不影響 mod 本身的工作
export async function tally($: EngineInterface, mod: string, key: string, n = 1): Promise<void> {
  if (n > 0) await tallyAll($, mod, { [key]: n })
}

// 一次加好幾個次數（例如 blast-radius 的「攔下 1、放行 1」），只寫一次檔
export async function tallyAll($: EngineInterface, mod: string, counts: Counts): Promise<void> {
  try {
    const dir = await ledgerDir($)
    if (!dir) return
    const project = await projectOf($)
    const today = dayKey(await $.clock.now())
    await change($, dir, l => addCounts(l.days, today, project, mod, counts))
  } catch {
    // 記帳失敗就算了
  }
}
