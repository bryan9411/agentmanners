import type { EngineInterface, Register } from 'claude-code'

// 共用配色：每支畫面類 mod 各放一份一模一樣的 theme.ts（release 會檢查是否一致）。
// Mocha 是深色（預設，和以前的寫死色碼完全相同），Latte 是淺色，字色調深到淺底上看得清楚。
// 用途對照：accent=mauve、info=blue、success=green、error=red、warn=yellow、highlight=peach、
// muted=次要文字、border=框線、surface=按鈕底、base=背景、crust=狀態列底。

export type Palette = {
  text: string
  subtext: string
  overlay: string
  muted: string
  border: string
  rule: string
  surface: string
  header: string
  base: string
  crust: string
  red: string
  green: string
  redText: string
  greenText: string
  wordText: string
  blue: string
  sky: string
  teal: string
  mauve: string
  peach: string
  yellow: string
  rosewater: string
}

export type ThemeName = 'mocha' | 'latte'

export const MOCHA: Palette = {
  text: '#cdd6f4',
  subtext: '#a6adc8',
  overlay: '#6c7086',
  muted: '#7f849c',
  border: '#585b70',
  rule: '#45475a',
  surface: '#313244',
  header: '#181825',
  base: '#1e1e2e',
  crust: '#11111b',
  red: '#f38ba8',
  green: '#a6e3a1',
  redText: '#f2cdcd',
  greenText: '#d9f2d4',
  wordText: '#ffffff',
  blue: '#89b4fa',
  sky: '#89dceb',
  teal: '#94e2d5',
  mauve: '#cba6f7',
  peach: '#fab387',
  yellow: '#f9e2af',
  rosewater: '#f5e0dc',
}

export const LATTE: Palette = {
  text: '#4c4f69',
  subtext: '#5c5f77',
  overlay: '#7c7f93',
  muted: '#6c6f85',
  border: '#acb0be',
  rule: '#bcc0cc',
  surface: '#ccd0da',
  header: '#e6e9ef',
  base: '#eff1f5',
  crust: '#dce0e8',
  red: '#c8102e',
  green: '#2f7d1f',
  redText: '#8f1022',
  greenText: '#23601a',
  wordText: '#1e1e2e',
  blue: '#1e56d6',
  sky: '#0b6e99',
  teal: '#0f766e',
  mauve: '#8839ef',
  peach: '#c2410c',
  yellow: '#9a5b00',
  rosewater: '#8a4b3c',
}

// 目前用的配色；載入主題前是 Mocha
export const T: Palette = { ...MOCHA }

// 各 mod 用 themed() 建自己的色表，換主題時一起重算
const refreshers: Array<() => void> = []

export function themed<X extends object>(map: (p: Palette) => X): X {
  const obj = map(T)
  refreshers.push(() => Object.assign(obj, map(T)))
  return obj
}

// 目前套用的是哪一套；換成同一套時不重算、不重畫
let current: ThemeName = 'mocha'

export function applyTheme(name: ThemeName): boolean {
  if (name === current) return false
  current = name
  Object.assign(T, name === 'latte' ? LATTE : MOCHA)
  for (const refresh of refreshers) refresh()
  return true
}

// 選配色：自己的設定優先（mocha／latte），auto 跟著 Claude Code 的主題；
// Claude Code 沒指定深淺色時看終端機的 COLORFGBG（背景 7、15 是淺色），都沒有就用深色
export function pickTheme(setting: unknown, claudeTheme: unknown, colorFgBg: string | undefined): ThemeName {
  if (setting === 'mocha' || setting === 'latte') return setting
  if (typeof claudeTheme === 'string') {
    if (claudeTheme.startsWith('light')) return 'latte'
    if (claudeTheme.startsWith('dark')) return 'mocha'
  } else if (claudeTheme === undefined) {
    return 'mocha'
  }
  const bg = colorFgBg?.split(';').pop()
  return bg === '7' || bg === '15' ? 'latte' : 'mocha'
}

async function readJson($: EngineInterface, file: string): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(await $.fs.read(file))
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

// Claude Code 目前的主題：優先問設定選單（/config 的 theme 列），問不到再讀 ~/.claude.json
async function claudeTheme($: EngineInterface, home: string): Promise<unknown> {
  try {
    const row = (await $.config.list()).find(r => r.key === 'theme')
    if (row && typeof row.value === 'string') return row.value
  } catch {
    // 舊版沒有設定選單的介面
  }
  const custom = (await $.env.get('CLAUDE_CONFIG_DIR'))?.replace(/\/+$/, '')
  return (await readJson($, `${custom || home}/.claude.json`)).theme
}

// 選出配色並套用；有換配色就重畫畫面。claude 有給就用它（換主題當下的新值）
export async function loadTheme($: EngineInterface, claude?: unknown): Promise<ThemeName> {
  const home = ((await $.env.get('HOME')) ?? '').replace(/\/+$/, '')
  const mine = await readJson($, `${home}/.config/my-ai-workflow/theme.json`)
  const theme = claude !== undefined ? claude : await claudeTheme($, home)
  const name = pickTheme(mine.theme, theme, await $.env.get('COLORFGBG'))
  if (applyTheme(name)) $.ui.invalidate('ui.render')
  return name
}

// 用 /theme 或 /config 換主題時，立刻換配色並重畫，不必重新載入 mod
export function watchTheme(on: Parameters<Register>[0]): void {
  on('config.set', { key: 'theme' }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined) await loadTheme($, result.value).catch(() => undefined)
    return result
  })
}

// 每次開始對話（含重新載入 mod）讀一次主題，之後換主題立刻跟上
export function useTheme(on: Parameters<Register>[0]): void {
  on('session.start', async ($, e, next) => {
    await loadTheme($).catch(() => undefined)
    return next(e)
  })
  watchTheme(on)
}
