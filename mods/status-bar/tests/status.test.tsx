import { expect, test } from 'claude-code/testing'

const BAR = {
  plugin: 'status-bar',
  component: 'StatusLine',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

// 測試環境沒有真的 session，給固定值；effortLevel 可以在測試中途改
function stubs(on: TestOn, settings: { effortLevel?: string }) {
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.cwd', () => ({ value: '/Users/someone/Documents/Baton' }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 39_000, window: 1_000_000, percent: 4 }, rateLimits: [], cost: { usd: 0.15 } },
  }) as never)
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

test('a statusLine command of your own is left as it is', async ($, on) => {
  stubs(on, { effortLevel: 'medium' })
  const ui = await $.ui.mount({ ...BAR, props: { ...BAR.props, text: 'my own line' }, surface: 'terminal' })
  expect(await texts(ui)).not.toContain('Opus 5.5')
  await ui.unmount()
})
