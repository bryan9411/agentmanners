import type { EngineInterface, Register } from 'claude-code'

// 狀態列：模型 · effort │ 路徑 │ git 分支 │ ctx │ 花費（Catppuccin Mocha 色塊）
// 狀態列這個元件只在終端機出現；保險起見仍判斷，其他介面一律照原樣。

const C = {
  crust: '#11111b',
  surface0: '#313244',
  surface1: '#45475a',
  mauve: '#cba6f7',
  blue: '#89b4fa',
  green: '#a6e3a1',
  yellow: '#f9e2af',
  red: '#f38ba8',
  peach: '#fab387',
}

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

export const register: Register = on => {
  const ef: Effort = { turn: null, settingsAtTurn: null }

  // 只在有終端機的時候，每 5 秒重畫一次狀態列：/effort 切換、git 狀態變化能及時反映
  on('session.start', async ($, e, next) => {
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

    // ctx：目前用掉的上下文 token / 模型上限；顏色看離自動壓縮多近
    const ctx = usage?.context
    const pct = ctx?.percent ?? 0
    const ctxColor = pct >= 80 ? C.red : pct >= 50 ? C.yellow : C.green
    const ctxText = ctx ? `ctx ${short(ctx.tokens ?? 0)}/${short(ctx.window)}` : null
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
          {cost ? seg(cost, C.surface1, C.peach) : null}
        </Text>
        {beneath}
      </Box>
    )
  })
}
