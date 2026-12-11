import { expect, test } from 'claude-code/testing'

const BAR = {
  plugin: 'status-bar',
  component: 'StatusLine',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

const NOW = Date.parse('2026-12-07T10:00:00Z')

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

// 測試環境沒有真的 session，給固定值；effortLevel 可以在測試中途改
// rawMaxTokens：自動壓縮視窗，只在呼叫帶 breakdown 時回傳；不給就當讀不到
function stubs(on: TestOn, settings: { effortLevel?: string }, rateLimits: unknown[] = [], context = { tokens: 39_000, window: 1_000_000, percent: 4 }, rawMaxTokens?: number) {
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.cwd', () => ({ value: '/Users/someone/Documents/Baton' }))
  on('session.usage', (_, e) => {
    const asked = (e as { breakdown?: unknown } | undefined)?.breakdown !== undefined
    const breakdown = asked && rawMaxTokens !== undefined ? { rawMaxTokens } : undefined
    return { value: { startedAt: 0, context: { ...context, breakdown }, rateLimits, cost: { usd: 0.15 } } } as never
  })
  on('clock.now', () => ({ value: NOW }) as never)
  on('settings.read', () => ({ value: { ...settings } }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    const stdout = argv.includes('branch') ? 'dev\n' : ' M hello.js\n'
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
}

async function texts(ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text?: unknown }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
}

test('terminal: draws model, folder, branch, ctx and cost', async ($, on) => {
  stubs(on, { effortLevel: 'medium' })
  const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain(' Opus 5.5 · medium ')
  expect(shown).toContain(' ~/Documents/Baton ')
  expect(shown).toContain(' ⎇ dev ± ')
  expect(shown).toContain(' ctx 39k/1M ')
  expect(shown).not.toContain('建議 /handoff')
  expect(shown).toContain(' $0.15 ')
  await ui.unmount()
})

test('effort: the turn that just ran wins; a later /effort switch shows at once', async ($, on) => {
  const settings = { effortLevel: 'medium' }
  stubs(on, settings)
  on('classic.Stop', () => ({}) as never)

  // 這一輪實際用 high（例如用 --effort high 啟動），設定檔是 medium
  await $.classic.Stop({ stop_hook_active: false, effort: { level: 'high' } } as never)
  let ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  expect(await texts(ui)).toContain(' Opus 5.5 · high ')
  await ui.unmount()

  // 接著用 /effort 切到 low：設定改了，還沒跑下一輪也要顯示 low
  settings.effortLevel = 'low'
  ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  expect(await texts(ui)).toContain(' Opus 5.5 · low ')
  await ui.unmount()
})

test('plan usage: 5h and 7d with reset countdown; stale windows hidden', async ($, on) => {
  const limits = [
    { kind: 'five_hour', percentUsed: 42.4, resetsAt: '2026-12-07T11:30:00Z' },
    { kind: 'seven_day', percentUsed: 85, resetsAt: '2026-12-10T14:00:00Z' },
  ]
  stubs(on, { effortLevel: 'medium' }, limits)
  let ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  let shown = await texts(ui)
  expect(shown).toContain(' 5h 42% ↻1h30 ')
  expect(shown).toContain(' 7d 85% ↻3d4h ')
  await ui.unmount()

  // 重設時間已經過了：舊數字不顯示
  limits.splice(0, limits.length, { kind: 'five_hour', percentUsed: 99, resetsAt: '2026-12-07T09:00:00Z' })
  ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  shown = await texts(ui)
  expect(shown).not.toContain('5h')
  await ui.unmount()
})

test('a statusLine command of your own is left as it is', async ($, on) => {
  stubs(on, { effortLevel: 'medium' })
  const ui = await $.ui.mount({ ...BAR, props: { ...BAR.props, text: 'my own line' }, surface: 'terminal' })
  expect(await texts(ui)).not.toContain('Opus 5.5')
  await ui.unmount()
})

test('context at 60% or more: suggests /handoff then a new conversation', async ($, on) => {
  stubs(on, { effortLevel: 'medium' }, [], { tokens: 620_000, window: 1_000_000, percent: 62 })
  const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain(' ctx 620k/1M ')
  expect(shown).toContain(' ⚠ 建議 /handoff 後開新對話 ')
  await ui.unmount()
})

test('1M model compacting at 400k: measures against the compaction window', async ($, on) => {
  stubs(on, { effortLevel: 'medium' }, [], { tokens: 250_000, window: 1_000_000, percent: 25 }, 400_000)
  const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain(' ctx 250k/1M ')
  expect(shown).toContain(' ⚠ 建議 /handoff 後開新對話 ')
  await ui.unmount()
})

test('200k or more tokens: suggests /handoff even under 60% of the window', async ($, on) => {
  stubs(on, { effortLevel: 'medium' }, [], { tokens: 210_000, window: 1_000_000, percent: 21 }, 1_000_000)
  const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain(' ctx 210k/1M ')
  expect(shown).toContain(' ⚠ 建議 /handoff 後開新對話 ')
  await ui.unmount()
})

test('200k model under 60%: no suggestion', async ($, on) => {
  stubs(on, { effortLevel: 'medium' }, [], { tokens: 100_000, window: 200_000, percent: 50 }, 200_000)
  const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain(' ctx 100k/200k ')
  expect(shown).not.toContain('建議 /handoff')
  await ui.unmount()
})
