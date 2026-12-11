import type { EngineInterface, Register } from 'claude-code'
import { loadTheme, themed, watchTheme } from './theme'

// 狀態列：模型 · effort │ 路徑 │ git 分支 │ ctx（到自動壓縮視窗 60% 或 200k 起加開新對話提醒）│ 5h／7d 用量 │ 花費（深色 Mocha、淺色 Latte 色塊，見 theme.ts）
// 狀態列這個元件只在終端機出現；保險起見仍判斷，其他介面一律照原樣。

const C = themed(p => ({
  crust: p.crust,
  surface0: p.surface,
  surface1: p.rule,
  mauve: p.mauve,
  blue: p.blue,
  green: p.green,
  yellow: p.yellow,
  red: p.red,
  peach: p.peach,
}))

// 把 token 數寫短：8123 → 8k、1000000 → 1M
function short(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(n)
}

// 模型代號轉成好讀的名字：claude-opus-5-5 → Opus 5.5；認不得就照原樣
function modelName(id: string): string {
  const m = id.match(/(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?!\d)/i)
  if (!m) return id
  const family = m[1] as string
  const name = family[0]?.toUpperCase() + family.slice(1).toLowerCase()
  return m[3] ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`
}

// effort 的來源
// - 每輪結束時，Claude Code 會告訴 mod 這一輪實際用的 effort（最準）
// - /effort 切換後會寫進設定（effortLevel），下一輪還沒跑之前先看這個
type Effort = { turn: string | null; settingsAtTurn: string | null }

async function settingsEffort($: EngineInterface): Promise<string | null> {
  try {
    const value = await $.settings.read({ key: 'effortLevel' })
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

async function effort($: EngineInterface, ef: Effort): Promise<string | null> {
  const fromSettings = await settingsEffort($)
  // 設定在上一輪之後沒變過：用上一輪實際的值；變過（剛用 /effort 切換）：用設定的值
  if (ef.turn && fromSettings === ef.settingsAtTurn) return ef.turn
  if (fromSettings) return fromSettings
  if (ef.turn) return ef.turn
  try {
    return (await $.env.get('CLAUDE_EFFORT')) || null
  } catch {
    return null
  }
}

// git 分支，以及有沒有還沒 commit 的修改（✓ 沒有、± 有）；不在 git 專案裡就不顯示
async function git($: EngineInterface, cwd: string): Promise<string | null> {
  try {
    const branch = await $.process.run(['git', 'branch', '--show-current'], { cwd, timeoutMs: 1000 })
    const name = branch.stdout.trim()
    if (branch.exitCode !== 0 || name === '') return null
    const status = await $.process.run(['git', 'status', '--porcelain', '--untracked-files=no'], { cwd, timeoutMs: 1000 })
    if (status.exitCode !== 0) return `⎇ ${name}`
    return `⎇ ${name} ${status.stdout.trim() === '' ? '✓' : '±'}`
  } catch {
    return null
  }
}

// 剩多久重設：90 分鐘 → 1h30、3 天又 4 小時 → 3d4h
function countdown(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h${String(minutes % 60).padStart(2, '0')}`
  return `${Math.floor(hours / 24)}d${hours % 24}h`
}

type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

// 方案用量：5h 42% ↻1h30；已經過了重設時間的舊資料不顯示
function limitText(w: RateLimit | undefined, label: string, now: number): { text: string; pct: number } | null {
  if (!w || !Number.isFinite(w.percentUsed)) return null
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN
  if (Number.isFinite(reset) && reset <= now) return null
  const pct = Math.round(w.percentUsed)
  const when = Number.isFinite(reset) ? ` ↻${countdown(reset - now)}` : ''
  return { text: `${label} ${pct}%${when}`, pct }
}

const pctColor = (pct: number) => (pct >= 80 ? C.red : pct >= 50 ? C.yellow : C.green)

// 提醒先 /handoff 再開新對話：用到自動壓縮視窗的 60%，或用到 200k，先到者為準；85% 起改紅色
// 比對自動壓縮視窗而非模型上限：1M 模型預設約 367k 就壓縮，比對 1M 的 60%（600k）永遠等不到
// 200k：長上下文超過這個量後品質明顯下降；存摘要本身也要用掉一些上下文
export const CTX_HINT_PCT = 60
export const CTX_HINT_TOKENS = 200_000
// 壓縮視窗用本機估算讀取（不呼叫 API），每 60 秒才重讀一次，跟上 /autocompact、/model 的變更
const WINDOW_TTL_MS = 60_000
const hintColor = (pct: number) => (pct >= 85 ? C.red : C.yellow)

// 自動壓縮視窗（token），0 表示讀不到；at 是上次讀取的時間
type CompactWindow = { at: number; max: number }

async function compactWindow($: EngineInterface, cw: CompactWindow, now: number): Promise<number> {
  if (now - cw.at < WINDOW_TTL_MS) return cw.max
  cw.at = now
  cw.max = await $.session
    .usage({ breakdown: 'summary' })
    .then(u => u.context?.breakdown?.rawMaxTokens ?? 0)
    .catch(() => 0)
  return cw.max
}

export const register: Register = on => {
  const ef: Effort = { turn: null, settingsAtTurn: null }
  const cw: CompactWindow = { at: -Infinity, max: 0 }

  // 只在有終端機的時候，每 5 秒重畫一次狀態列：/effort 切換、git 狀態變化能及時反映
  // 換主題立刻跟上
  watchTheme(on)
  // 開始對話時讀主題（這支已有 session.start，不另用 useTheme 以免重複註冊）
  on('session.start', async ($, e, next) => {
    await loadTheme($).catch(() => undefined)
    const result = await next(e)
    try {
      if ((await $.session.surfaces()).includes('terminal')) {
        $.clock.every(5000, () => $.ui.invalidate('ui.render'))
      }
    } catch {
      // 不影響其他功能
    }
    return result
  })

  // 每輪結束：記下這一輪實際用的 effort
  on('classic.Stop', async ($, e, next) => {
    const level = (e as { effort?: { level?: unknown } }).effort?.level
    if (typeof level === 'string' && level !== '') {
      ef.turn = level
      ef.settingsAtTurn = await settingsEffort($)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    // 只在終端機；使用者自己設定了 statusLine 指令、或由管理者設定時，尊重原本的
    if (e.surface !== 'terminal' || e.props.isManaged || e.props.text !== null) return next(e)

    const [model, level, cwd, usage] = await Promise.all([
      $.session.model().then(modelName).catch(() => ''),
      effort($, ef),
      $.session.cwd(),
      $.session.usage().catch(() => null),
    ])
    const branch = await git($, cwd)

    const home = cwd.match(/^\/Users\/[^/]+|^\/home\/[^/]+/)?.[0]
    const dir = home ? `~${cwd.slice(home.length)}` : cwd

    const now = await $.clock.now().catch(() => Date.now())

    // ctx：目前用掉的上下文 token / 模型上限；顏色、提醒看離自動壓縮視窗多近（讀不到就用模型上限）
    const ctx = usage?.context
    const tokens = ctx?.tokens ?? 0
    const cwMax = ctx ? await compactWindow($, cw, now) : 0
    const limit = ctx ? (cwMax > 0 ? Math.min(cwMax, ctx.window) : ctx.window) : 0
    const pct = cwMax > 0 && limit > 0 ? Math.round((tokens / limit) * 100) : (ctx?.percent ?? 0)
    const ctxColor = pctColor(pct)
    const ctxText = ctx ? `ctx ${short(tokens)}/${short(ctx.window)}` : null
    const ctxHint =
      ctx && (pct >= CTX_HINT_PCT || tokens >= CTX_HINT_TOKENS) ? '⚠ 建議 /handoff 後開新對話' : null
    // 方案的 5 小時、7 天用量（API key 等沒有方案限制的情況就不顯示）
    const limits = (usage?.rateLimits ?? []) as readonly RateLimit[]
    const five = limitText(limits.find(w => w.kind === 'five_hour'), '5h', now)
    const seven = limitText(limits.find(w => w.kind === 'seven_day'), '7d', now)
    const cost = usage?.cost ? `$${usage.cost.usd.toFixed(2)}` : null

    // 其他 mod 也可能在狀態列畫東西，放在我們這一行下面，不蓋掉
    const beneath = await next(e)

    const { Box, Text } = $.ui.resolve(e)
    const seg = (text: string, bg: string, fg: string, bold = false) => (
      <Text backgroundColor={bg} color={fg} bold={bold}>{` ${text} `}</Text>
    )

    return (
      <Box flexDirection="column">
        <Text>
          {model ? seg(level ? `${model} · ${level}` : model, C.mauve, C.crust, true) : null}
          {seg(dir, C.surface0, C.blue)}
          {branch ? seg(branch, C.surface1, C.green) : null}
          {ctxText ? seg(ctxText, C.surface0, ctxColor) : null}
          {ctxHint ? seg(ctxHint, hintColor(pct), C.crust, true) : null}
          {five ? seg(five.text, C.surface1, pctColor(five.pct)) : null}
          {seven ? seg(seven.text, C.surface0, pctColor(seven.pct)) : null}
          {cost ? seg(cost, C.surface1, C.peach) : null}
        </Text>
        {beneath}
      </Box>
    )
  })
}
