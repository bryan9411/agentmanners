// /am-report 的範圍解析、統計與排版。純函式，不碰檔案，方便測試。
import type { Session } from './transcripts'
import { type Counts, type Day, type Ledger, shiftDay } from './stats'

export type Range = { from: string; to: string; label: string; file: string; single: boolean }
export type Args =
  | { kind: 'report'; range: Range; save: boolean; here: boolean }
  | { kind: 'clean' }
  | { kind: 'forget'; query: string; confirm: boolean }
  | { kind: 'error'; text: string }

export const USAGE =
  '用法：/am-report [today | yesterday | 2026-12-05 | 7d | 30d | month] [here] [save]\n' +
  '　here 只看目前這個專案，save 另存成 Markdown；/am-report clean 刪掉存過的報告\n' +
  '　/am-report forget <專案名稱> 刪掉某個專案的統計；/am-report forget all 全部清掉、從現在重新計算'

const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`

export function parseArgs(args: string, today: string): Args {
  // forget 後面是專案名稱，保留大小寫和空白
  const forget = args.trim().match(/^forget(?:\s+(.*))?$/i)
  if (forget) {
    const rest = (forget[1] ?? '').trim()
    const confirm = /\s+confirm$/i.test(rest)
    const query = rest.replace(/\s+confirm$/i, '').trim()
    if (!query) return { kind: 'error', text: '用法：/am-report forget <專案名稱>（名稱看 /am-report 的「各專案」，或填完整路徑）' }
    return { kind: 'forget', query, confirm }
  }
  const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const save = words.includes('save')
  const here = words.includes('here')
  const rest = words.filter(w => w !== 'save' && w !== 'here')
  if (rest.length === 1 && rest[0] === 'clean' && !save && !here) return { kind: 'clean' }
  if (rest.length > 1) return { kind: 'error', text: USAGE }
  const w = rest[0] ?? '7d'
  const report = (range: Range): Args => ({ kind: 'report', save, here, range })
  const one = (day: string, label: string) => report({ from: day, to: day, label, file: `${day}.md`, single: true })
  if (w === 'today') return one(today, `今天 ${short(today)}`)
  if (w === 'yesterday') {
    const y = shiftDay(today, -1)
    return one(y, `昨天 ${short(y)}`)
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) {
    if (shiftDay(w, 0) !== w) return { kind: 'error', text: `沒有 ${w} 這一天。\n${USAGE}` }
    if (w > today) return { kind: 'error', text: `${w} 還沒到。` }
    return one(w, w)
  }
  if (w === 'month') {
    const from = `${today.slice(0, 7)}-01`
    return report({ from, to: today, label: `本月 ${short(from)}–${short(today)}`, file: `${today.slice(0, 7)}.md`, single: from === today })
  }
  const n = w.match(/^(\d{1,3})d$/)
  if (n) {
    const count = Number(n[1])
    if (count < 1 || count > 366) return { kind: 'error', text: '天數請填 1 到 366。' }
    const from = shiftDay(today, -(count - 1))
    // 檔名直接寫起訖日期，一看就知道是哪幾天
    return report({ from, to: today, label: `最近 ${count} 天 ${short(from)}–${short(today)}`, file: `${from}_${today}.md`, single: count === 1 })
  }
  return { kind: 'error', text: USAGE }
}

// 範圍裡的每一天
export function daysIn(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = shiftDay(d, 1)) out.push(d)
  return out
}

// 一個對話在報表裡需要的：摘要、專案、有沒有跑檢查、是不是用關鍵字推測的
export type Row = Session & { project: string; checked: boolean; guessed: boolean }

// 資料夾 cwd 屬於 project（同一個資料夾或它底下）
export const inProject = (cwd: string, project: string) => cwd === project || cwd.startsWith(`${project}/`)

// 從對話紀錄算出的每日、每專案總數，存進記帳檔的 tok 這一組（對話紀錄被清掉之後還看得到）
export function dailyTotals(rows: readonly Row[]): Record<string, Record<string, Counts>> {
  const out: Record<string, Record<string, Counts>> = {}
  for (const r of rows) {
    const t = ((out[r.day] ??= {})[r.project] ??= { sessions: 0, turns: 0, in: 0, out: 0, edited: 0, checked: 0 })
    t.sessions! += 1
    t.turns! += r.prompts
    t.in! += r.tokIn
    t.out! += r.tokOut
    if (r.edited) {
      t.edited! += 1
      if (r.checked) t.checked! += 1
    }
  }
  return out
}

// 對話紀錄的總數寫回記帳檔：只在比原本記的多（或一樣）時覆蓋，對話紀錄被清掉一部分時不會變少
export function snapshot(l: Ledger, totals: Record<string, Record<string, Counts>>) {
  for (const [day, projects] of Object.entries(totals)) {
    for (const [project, t] of Object.entries(projects)) {
      const g = ((l.days[day] ??= {})[project] ??= {})
      if ((g.tok?.sessions ?? 0) <= (t.sessions ?? 0)) g.tok = { ...t }
    }
  }
}

export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(n)
}

const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0)

function clockOf(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// 中文字算兩格寬，排欄位用
function width(s: string): number {
  let w = 0
  for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1
  return w
}
const padTo = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - width(s)))

// 專案顯示名稱：資料夾最後一層；同名時多帶上一層；不知道的是「（不明）」
export function projectNames(paths: readonly string[]): Map<string, string> {
  const last = (p: string, n: number) => p.split('/').filter(Boolean).slice(-n).join('/')
  const count = new Map<string, number>()
  for (const p of paths) if (p) count.set(last(p, 1), (count.get(last(p, 1)) ?? 0) + 1)
  return new Map(paths.map(p => [p, !p ? '（不明）' : (count.get(last(p, 1)) ?? 0) > 1 ? last(p, 2) : last(p, 1)]))
}

// 一個專案在這段期間的總數
type Totals = { sessions: number; turns: number; in: number; out: number; edited: number; checked: number; usd: number; costTurns: number }
const zero = (): Totals => ({ sessions: 0, turns: 0, in: 0, out: 0, edited: 0, checked: 0, usd: 0, costTurns: 0 })
const plus = (list: readonly Totals[]) =>
  list.reduce((a, t) => {
    for (const k of Object.keys(a) as (keyof Totals)[]) a[k] += t[k]
    return a
  }, zero())

export type ReportInput = {
  range: Range
  rows: readonly Row[] // 範圍內的對話（從對話紀錄讀到的；here 時只有這個專案的）
  ledger: Ledger
  project?: string // here：只看這個專案
  missing?: ReadonlySet<string> // 資料夾已經不在的專案
  oldestTranscript: string | null // 對話紀錄最舊是哪天；null：一個都沒有
}

// 排好版的報表（純文字，存檔時包進 Markdown）
export function render(input: ReportInput): string {
  const { range, ledger, rows, project } = input
  const missing = input.missing ?? new Set<string>()
  const days = daysIn(range.from, range.to)
  const span = days.length
  const prevDays = daysIn(shiftDay(range.from, -span), shiftDay(range.from, -1))
  const wanted = (p: string) => project === undefined || (p !== '' && inProject(p, project))
  // 某幾天裡、符合範圍的每個專案的各組次數
  const entries = (list: readonly string[]) => list.flatMap(d => Object.entries((ledger.days[d] ?? {}) as Day).filter(([p]) => wanted(p)))

  // 每個專案的總數：有對話紀錄的天用紀錄，沒有的天（被清掉了）用記帳檔存下的每日總數
  const live = new Set(rows.map(r => r.day))
  const totals = dailyTotals(rows)
  const per = new Map<string, Totals>()
  const of = (p: string) => per.get(p) ?? (per.set(p, zero()), per.get(p)!)
  let fromLedger = false
  for (const d of days) {
    const source: Record<string, Counts | undefined> = live.has(d)
      ? (totals[d] ?? {})
      : Object.fromEntries(Object.entries(ledger.days[d] ?? {}).map(([p, g]) => [p, g.tok]))
    for (const [p, t] of Object.entries(source)) {
      if (!t || !wanted(p)) continue
      if (!live.has(d)) fromLedger = true
      const x = of(p)
      x.sessions += t.sessions ?? 0
      x.turns += t.turns ?? 0
      x.in += t.in ?? 0
      x.out += t.out ?? 0
      x.edited += t.edited ?? 0
      x.checked += t.checked ?? 0
    }
  }
  // 花費：Claude Code 自己算的金額，裝 am-report 之後每輪結束記下來
  for (const [p, g] of entries(days)) {
    if (!g.cost) continue
    of(p).usd += g.cost.usd ?? 0
    of(p).costTurns += g.cost.turns ?? 0
  }
  const all = plus([...per.values()])
  const prev = entries(prevDays).filter(([, g]) => g.cost)
  const prevCost = prev.reduce((n, [, g]) => n + (g.cost?.usd ?? 0), 0)

  const paths = [...new Set([...per.keys(), ...rows.map(r => r.project), ...(project !== undefined ? [project] : [])])]
  const names = projectNames(paths)
  const nameOf = (p: string) => `${names.get(p) ?? p}${missing.has(p) ? '（已刪除）' : ''}`

  const out: string[] = []
  out.push(`AgentManners 報表 · ${range.label} · ${project !== undefined ? `專案 ${nameOf(project)}` : '全部專案'}`)
  out.push('')

  if (all.sessions === 0) {
    out.push('這段期間沒有對話紀錄。')
  } else {
    const minutes = rows.length ? Math.round(rows.reduce((n, r) => n + (r.end - r.start), 0) / rows.length / 60_000) : null
    out.push(`任務    ${all.sessions} 個對話 · 平均 ${(all.turns / all.sessions).toFixed(1)} 輪${minutes !== null ? ` · 平均 ${minutes} 分鐘` : ''}`)
    out.push(`Token   ↑ ${tokens(all.in)}  ↓ ${tokens(all.out)}`)
  }

  if (all.costTurns > 0) {
    let line = `花費    ${usd(all.usd)}`
    if (prev.length && prevCost > 0) {
      const diff = Math.round(((all.usd - prevCost) / prevCost) * 100)
      line += `（前 ${span} 天 ${usd(prevCost)}，${diff >= 0 ? '+' : ''}${diff}%）`
    }
    out.push(line)
    out.push('        換算成 API 價格的估計，不是實際帳單（訂閱方案不另外收費）')
  } else if (all.sessions > 0) {
    out.push('花費    —（裝 am-report 之後的對話才有金額）')
  }

  if (all.edited > 0) {
    out.push(`檢查    ${all.checked}/${all.edited} 個改了檔案的對話有跑 lint、typecheck 或 test（${pct(all.checked, all.edited)}%）`)
    const missed = rows.filter(r => r.edited && !r.checked)
    if (missed.length) {
      const list = missed.slice(-5).map(r => `${short(r.day)} ${r.title}`)
      out.push(`        沒跑：${list.join(' · ')}${missed.length > 5 ? ` 等 ${missed.length} 個` : ''}`)
    }
    const guessed = [...new Set(rows.filter(r => r.edited && r.guessed).map(r => r.project))]
    if (guessed.length) {
      out.push(`        推測：${guessed.slice(0, 4).map(nameOf).join('、')} 的 CLAUDE.md 沒有列出檢查指令，用關鍵字判斷；在那些專案跑 /init-project 會比較準`)
    }
  }

  // 各專案：只在看全部專案、而且不只一個專案時列；依花費、再依 Token 排，列前 5 個，其他合成一行
  const ranked = [...per.entries()]
    .filter(([, t]) => t.sessions > 0 || t.costTurns > 0)
    .sort((a, b) => b[1].usd - a[1].usd || b[1].in + b[1].out - (a[1].in + a[1].out))
  if (project === undefined && ranked.length > 1) {
    const lines: [string, Totals][] = ranked.slice(0, 5).map(([p, t]) => [nameOf(p), t])
    const rest = ranked.slice(5)
    if (rest.length) lines.push([`其他 ${rest.length} 個專案`, plus(rest.map(([, t]) => t))])
    const w = Math.min(28, Math.max(...lines.map(([name]) => width(name))))
    out.push('')
    out.push('各專案（依花費）')
    for (const [name, t] of lines) {
      const parts = [`${t.sessions} 個對話`, `↑ ${tokens(t.in)} ↓ ${tokens(t.out)}`, t.costTurns ? usd(t.usd) : '$—']
      if (t.edited) parts.push(`檢查 ${t.checked}/${t.edited}`)
      out.push(`  ${padTo(name, w)}  ${parts.join(' · ')}`)
    }
  }
  out.push('')

  // 守門
  const book = entries(days)
  const has = (group: string) => book.some(([, g]) => g[group])
  const n = (group: string, key: string) => book.reduce((s, [, g]) => s + (g[group]?.[key] ?? 0), 0)
  const guards: string[] = []
  if (has('secret-guard')) {
    const parts = [`遮掉金鑰 ${n('secret-guard', 'masked')} 次`]
    const env = n('secret-guard', 'env') // 舊版 secret-guard 的紀錄；0.4.0 起改成詢問
    if (env) parts.push(`擋下讀 .env ${env} 次`)
    const asked = n('secret-guard', 'asked')
    if (asked) parts.push(`機密外流前詢問 ${asked} 次（你擋下 ${n('secret-guard', 'blocked')}）`)
    guards.push(`  ${padTo('secret-guard', 16)} ${parts.join(' · ')}`)
  }
  if (has('blast-radius')) {
    guards.push(
      `  ${padTo('blast-radius', 16)} 攔下危險指令 ${n('blast-radius', 'held')} 次（放行 ${n('blast-radius', 'proceed')} · 取消 ${n('blast-radius', 'cancel')} · 逾時 ${n('blast-radius', 'timeout')}）`,
    )
  }
  if (has('context-guard')) {
    const parts = [`擋下整份讀大檔 ${n('context-guard', 'readBlocked')} 次（再要一次放行 ${n('context-guard', 'readAllowed')}）`]
    parts.push(`縮減長輸出 ${n('context-guard', 'trimmed')} 次（約省 ${n('context-guard', 'savedKb')} KB）`)
    const rerun = n('context-guard', 'rerun')
    if (rerun) parts.push(`重跑給全文 ${rerun} 次`)
    guards.push(`  ${padTo('context-guard', 16)} ${parts.join(' · ')}`)
  }
  if (has('auto-check')) {
    const parts = [`自動跑檢查 ${n('auto-check', 'runs')} 次（全過 ${n('auto-check', 'passed')}）`, `自動修好 ${n('auto-check', 'fixed')} 個檔案`]
    parts.push(`請 AI 修 ${n('auto-check', 'woke')} 次`)
    guards.push(`  ${padTo('auto-check', 16)} ${parts.join(' · ')}`)
  }
  out.push('守門')
  out.push(...(guards.length ? guards : ['  這段期間沒有擋下任何東西']))

  // 單日：每個對話一行；看全部專案時，行尾標出是哪個專案
  if (range.single && rows.length) {
    out.push('')
    out.push('對話')
    const titleWidth = Math.min(32, Math.max(...rows.map(r => width(r.title))))
    for (const r of rows) {
      const c = ledger.sessions[r.id]
      const check = !r.edited ? '沒改檔' : r.checked ? '✓ 有跑檢查' : '✗ 沒跑檢查'
      const where = project === undefined ? ` · ${nameOf(r.project)}` : ''
      out.push(`  ${clockOf(r.start)}  ${padTo(r.title, titleWidth)}  ${r.prompts} 輪 · ${c ? usd(c.usd) : '—'} · ${check}${where}`)
    }
  }

  // 資料來源的限制
  const notes: string[] = []
  if (range.single && !rows.length && fromLedger) notes.push('這天的對話紀錄已被 Claude Code 清掉，只剩每日總數，沒有逐筆對話。')
  else if (fromLedger && input.oldestTranscript) notes.push(`${short(input.oldestTranscript)} 以前的對話紀錄已被 Claude Code 清掉，那幾天只有每日總數。`)
  if (notes.length) {
    out.push('')
    out.push(...notes.map(t => `※ ${t}`))
  }
  return out.join('\n')
}

// 存檔用：Markdown 標題加上報表本體
export function toMarkdown(text: string, generatedAt: string): string {
  const [title, ...body] = text.split('\n')
  return `# ${title}\n\n產生時間：${generatedAt}\n\n\`\`\`text\n${body.join('\n').trim()}\n\`\`\`\n`
}

// here 時存檔名稱前面加上專案名稱，去掉檔名不能用的字
export function projectFile(name: string, file: string): string {
  const safe = name.replace(/[/\\:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
  return `${safe}_${file}`
}

// ---------------------------------------------------------------- forget

// 記帳檔裡出現過的所有專案（不含不明的）
export function knownProjects(l: Ledger): string[] {
  const out = new Set<string>()
  for (const book of [l.days, l.months]) for (const day of Object.values(book)) for (const p of Object.keys(day)) if (p) out.add(p)
  for (const s of Object.values(l.sessions)) if (s?.project) out.add(s.project)
  return [...out].sort()
}

// 用名稱或完整路徑找專案：完整路徑、顯示名稱、資料夾最後一層，都可以
export function findProjects(l: Ledger, query: string): string[] {
  const all = knownProjects(l)
  const q = query.replace(/\/+$/, '')
  if (all.includes(q)) return [q]
  const names = projectNames(all)
  const byName = all.filter(p => names.get(p) === q)
  if (byName.length) return byName
  return all.filter(p => p.split('/').filter(Boolean).pop() === q)
}

export type ForgetSummary = { days: number; months: number; usd: number; guards: number; sessions: number; projects: number }

// 這個專案（ALL：全部專案）在記帳檔裡有多少資料
export const ALL = null
export function forgetSummary(l: Ledger, project: string | typeof ALL): ForgetSummary {
  const sum: ForgetSummary = { days: 0, months: 0, usd: 0, guards: 0, sessions: 0, projects: 0 }
  const projects = new Set<string>()
  for (const book of [l.days, l.months]) {
    for (const day of Object.values(book)) {
      const list = Object.entries(day).filter(([p]) => project === ALL || p === project)
      if (list.length) sum[book === l.days ? 'days' : 'months'] += 1
      for (const [p, g] of list) {
        projects.add(p)
        sum.usd += g.cost?.usd ?? 0
        // 守門紀錄：遮掉／擋下／詢問的金鑰、攔下的危險指令、擋下的整份讀檔與縮過的輸出
        const c = (group: string, key: string) => g[group]?.[key] ?? 0
        sum.guards +=
          c('secret-guard', 'masked') + c('secret-guard', 'env') + c('secret-guard', 'asked') + c('blast-radius', 'held') + c('context-guard', 'readBlocked') + c('context-guard', 'trimmed')
      }
    }
  }
  sum.sessions = Object.values(l.sessions).filter(s => s && (project === ALL || s.project === project)).length
  sum.projects = projects.size
  return sum
}

// 從記帳檔刪掉這個專案，並記下刪除的時間：在這之前的對話紀錄不再算進報表，之後的新對話照常統計
export function forgetProject(l: Ledger, project: string, now: number, today: string) {
  for (const book of [l.days, l.months]) {
    for (const [key, day] of Object.entries(book)) {
      delete day[project]
      if (Object.keys(day).length === 0) delete book[key]
    }
  }
  for (const [id, s] of Object.entries(l.sessions)) if (s?.project === project) delete l.sessions[id]
  l.forgotten[project] = { day: today, at: now }
}

// 全部清掉、從現在重新計算：記帳資料全刪，記下清除的時間（"*"），在這之前的對話紀錄都不再算進報表
export function forgetAll(l: Ledger, now: number, today: string) {
  l.days = {}
  l.months = {}
  l.sessions = {}
  l.forgotten = { '*': { day: today, at: now } }
}

// 這個對話是不是在專案被刪掉（或全部清掉）之前的；報表不算它
export function isForgotten(l: Ledger, cwd: string, start: number): boolean {
  return Object.entries(l.forgotten).some(([p, f]) => f && (p === '*' || inProject(cwd, p)) && start <= f.at)
}

// 「32 天」「32 天、3 個月」：超過一年的資料已合併成每月一筆
export const spanText = (sum: ForgetSummary) => `${sum.days} 天${sum.months ? `、${sum.months} 個月` : ''}`
