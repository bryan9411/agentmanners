import { expect, test } from 'claude-code/testing'
import { commandStyle, endSegments, originLabel } from '../hooks/register'

const prompt = (requestId: string, text: string, isExpanded = false) => ({
  plugin: 'turn-cards',
  component: 'UserMessage',
  requestId,
  props: { text, origin: { kind: 'composer' }, isExpanded },
}) as const

const END = {
  plugin: 'turn-cards',
  component: 'TurnDuration',
  props: { word: 'Worked', durationMs: 21_000 },
} as const

const WELCOME = {
  plugin: 'turn-cards',
  component: 'Welcome',
  props: { version: '2.1.332', model: 'Opus 5.5', plan: 'Max', cwd: '~/Documents/agentmanners', agent: null, isLive: true },
} as const

const TOOL = {
  plugin: 'turn-cards',
  component: 'ToolUse',
  props: {
    tool_use_id: 't1', tool: 'Bash', input: { command: 'git status --short' },
    isRunning: false, isErrored: false, isInterrupted: false,
  },
} as const

// 測試環境沒有真的時鐘與 session，給固定值
type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

function stubs(on: TestOn) {
  const store = new Map<string, unknown>()
  on('clock.now', () => ({ value: 0 }))
  on('session.id', () => ({ value: 's1' }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
}

async function texts(ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text?: unknown }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('\n')
}

test('terminal: prompts become numbered cards, numbering continues', async ($, on) => {
  stubs(on)
  const first = await $.ui.mount({ ...prompt('m1', '第一個問題'), surface: 'terminal' })
  expect(await texts(first)).toContain(' 你 #1 ')
  await first.unmount()

  const second = await $.ui.mount({ ...prompt('m2', '第二個問題'), surface: 'terminal' })
  expect(await texts(second)).toContain(' 你 #2 ')
  await second.unmount()

  // 同一則問題重畫（例如 /resume）沿用原本的編號
  const again = await $.ui.mount({ ...prompt('m1', '第一個問題'), surface: 'terminal' })
  expect(await texts(again)).toContain(' 你 #1 ')
  await again.unmount()
})

test('terminal: the temporary card drawn right after sending is not counted', async ($, on) => {
  stubs(on)
  for (const [id, n] of [['placeholder', 1], ['m1', 1], ['placeholder', 2], ['m2', 2]] as const) {
    const ui = await $.ui.mount({ ...prompt(id, '問題'), surface: 'terminal' })
    expect(`${id}${await texts(ui)}`).toContain(` 你 #${n} `)
    await ui.unmount()
  }
})

test('terminal: a long prompt collapses, ctrl+o shows it all', async ($, on) => {
  stubs(on)
  const long = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join('\n')

  const collapsed = await $.ui.mount({ ...prompt('m3', long), surface: 'terminal' })
  const shown = await texts(collapsed)
  expect(shown).toContain('還有 4 行')
  expect(shown).not.toContain('第 10 行')
  expect(shown).toContain('第 6 行')
  await collapsed.unmount()

  const expanded = await $.ui.mount({ ...prompt('m3', long, true), surface: 'terminal' })
  const all = await texts(expanded)
  expect(all).toContain('第 10 行')
  expect(all).not.toContain('還有')
  await expanded.unmount()
})

test('terminal: the 展開 button opens only that prompt, 收合 folds it back', async ($, on) => {
  stubs(on)
  const long = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join('\n')

  const ui = await $.ui.mount({ ...prompt('m5', long), surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'toggle' })).toBeDefined()
  await ui.press({ key: 'toggle' })
  let shown = await texts(ui)
  expect(shown).toContain('第 10 行')
  expect(shown).not.toContain('還有')

  await ui.press({ key: 'toggle' })
  shown = await texts(ui)
  expect(shown).toContain('還有 4 行')
  expect(shown).not.toContain('第 10 行')
  await ui.unmount()

  // 另一則長問題不受影響，維持收合
  const other = await $.ui.mount({ ...prompt('m6', long), surface: 'terminal' })
  expect(await texts(other)).toContain('還有 4 行')
  await other.unmount()
})

test('terminal: pasted content markers and blank lines are not shown', async ($, on) => {
  stubs(on)
  const pasted = '\n\n<pasted_content id="24f8">\n幫我排序：\nbanana\napple\n</pasted_content>\n'
  const ui = await $.ui.mount({ ...prompt('m4', pasted), surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).not.toContain('pasted_content')
  expect(shown).toContain('幫我排序：')
  expect(shown).toContain('apple')
  expect(shown).not.toContain('還有')
  await ui.unmount()
})

test('terminal: the end-of-turn line does not list the files changed this turn', async ($, on) => {
  stubs(on)
  on('session.cwd', () => ({ value: '/proj' }))
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)

  await $.tool.call({ tool: 'Write', file_path: '/proj/hello.js', content: 'x' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/proj/README.md', old_string: 'a', new_string: 'b' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/proj/hello.js', old_string: 'x', new_string: 'y' } as never)
  await $.turn.complete({ answer: 'done' } as never)

  const ui = await $.ui.mount({ ...END, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain('✓ 完成 21s')
  expect(shown).not.toContain('hello.js')
  await ui.unmount()
})

test('terminal: the end-of-turn line shows this turn\'s tokens and estimated cost', async ($, on) => {
  stubs(on)
  let usd = 1.2
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [], cost: { usd } } }) as never)
  on('turn.start', () => ({ turnId: 't1' }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)

  await $.turn.start({ text: '問題', turnId: 't1' } as never)
  usd = 1.62
  await $.turn.complete({
    answer: 'done', turnId: 't1',
    usage: { input_tokens: 2000, output_tokens: 3200, cache_read_input_tokens: 110_000, cache_creation_input_tokens: 8000, model: 'claude-opus-5-5' },
  } as never)

  const ui = await $.ui.mount({ ...END, requestId: 'end-usage', surface: 'terminal' })
  expect(await texts(ui)).toContain('✓ 完成 21s · ↑120k −99k · 約 $0.42')
  await ui.unmount()
})

test('terminal: welcome box and tool row draw', async $ => {
  const welcome = await $.ui.mount({ ...WELCOME, surface: 'terminal' })
  expect(await texts(welcome)).toContain('Welcome to Claude Code!')
  await welcome.unmount()

  const tool = await $.ui.mount({ ...TOOL, surface: 'terminal' })
  expect(await texts(tool)).toContain('Bash')
  await tool.unmount()
})

test('desktop: everything stays as Claude Code draws it', async ($, on) => {
  stubs(on)
  for (const site of [prompt('m9', '桌面版問題'), END, TOOL]) {
    const ui = await $.ui.mount({ ...site, surface: 'desktop' })
    const shown = await texts(ui)
    expect(shown).not.toContain(' 你 #')
    expect(shown).not.toContain('✓ 完成')
    await ui.unmount()
  }
})

test('terminal: while working, the spinner line counts reads, searches, commands and edits', async ($, on) => {
  stubs(on)
  on('session.cwd', () => ({ value: '/proj' }))
  on('tool.call', () => ({ result: {} }) as never)
  // 測試這一層代表 Claude Code：記下 turn-cards 交給它的 suffix
  let suffix = ''
  on('ui.render', { component: 'Spinner' }, (_, e, next) => {
    suffix = String((e as { props: { suffix: unknown } }).props.suffix)
    return next(e)
  })

  const spinner = {
    plugin: 'turn-cards', component: 'Spinner', requestId: 'main', surface: 'terminal',
    props: { word: 'Sauteing', message: null, suffix: '…', mode: 'tool-use' },
  } as const
  const idle = await $.ui.mount(spinner as never)
  expect(suffix).toBe('…')
  await idle.unmount()

  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'x' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/proj/a.ts', old_string: 'a', new_string: 'b' } as never)

  const busy = await $.ui.mount(spinner as never)
  expect(suffix).toBe('… · 讀 2 檔 · 搜 1 · 跑 1 指令 · 改 1 檔')
  await busy.unmount()
})

test('terminal: the end-of-turn line shows CodeGraph queries', async ($, on) => {
  stubs(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)

  await $.tool.call({ tool: 'mcp__codegraph__codegraph_explore', query: 'x', projectPath: '/proj' } as never)
  await $.tool.call({ tool: 'Bash', command: 'codegraph explore "y"' } as never)
  await $.turn.complete({ answer: 'done' } as never)

  const ui = await $.ui.mount({ ...END, requestId: 'end-cg', surface: 'terminal' })
  expect(await texts(ui)).toContain('CodeGraph 2 次')
  await ui.unmount()
})

const fromElsewhere = (requestId: string, origin: Record<string, unknown>) => ({
  plugin: 'turn-cards',
  component: 'UserMessage',
  requestId,
  props: { text: 'Background command "npm test" completed', origin, isExpanded: false },
}) as const

test('terminal: a message you did not type gets a small label saying where it came from, content untouched', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({ ...fromElsewhere('o1', { kind: 'task-notification' }), surface: 'terminal' } as never)
  const shown = await texts(ui)
  expect(shown).toContain('🔔 背景任務完成')
  expect(shown).not.toContain(' 你 #')
  // 內容交給 Claude Code 原樣畫
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"engine"')
  await ui.unmount()

  const other = await $.ui.mount({ ...fromElsewhere('o2', { kind: 'sdk' }), surface: 'terminal' } as never)
  expect(await texts(other)).not.toContain('🔔')
  await other.unmount()

  const desktop = await $.ui.mount({ ...fromElsewhere('o3', { kind: 'task-notification' }), surface: 'desktop' } as never)
  expect(await texts(desktop)).not.toContain('背景任務完成')
  await desktop.unmount()
})

test('origin labels', () => {
  expect(originLabel({ kind: 'scheduled-trigger' })).toContain('排程')
  expect(originLabel({ kind: 'channel', server: 'slack' })).toBe('💬 從 slack 頻道傳來')
  expect(originLabel({ kind: 'plugin', name: 'turn-notify' })).toBe('🧩 turn-notify 送出')
  expect(originLabel({ kind: 'composer' })).toBe(null)
  expect(originLabel({ kind: 'unclassified' })).toBe(null)
})

const command = (requestId: string, name: string, text: string, isErrored = false) => ({
  plugin: 'turn-cards',
  component: 'CommandOutput',
  requestId,
  props: { command: name, args: '', text, isErrored },
}) as const

test('terminal: slash command output gets a frame or a name, colored output and the desktop stay as they are', async $ => {
  const multi = await $.ui.mount({ ...command('c1', 'reload-plugins', 'Reloaded: 16 plugins\nturn-cards re-read'), surface: 'terminal' } as never)
  expect(await texts(multi)).toContain('/reload-plugins')
  expect(JSON.stringify(await multi.drawn())).toContain('"type":"engine"')
  await multi.unmount()

  const one = await $.ui.mount({ ...command('c2', 'model', 'Kept model as `Opus 5.5`'), surface: 'terminal' } as never)
  const line = await texts(one)
  expect(line).toContain('/model › ')
  expect(line).toContain('Kept model as Opus 5.5')
  await one.unmount()

  const failed = await $.ui.mount({ ...command('c3', 'foo', 'Unknown command', true), surface: 'terminal' } as never)
  expect(await texts(failed)).toContain('✗ /foo 失敗')
  await failed.unmount()

  const desktop = await $.ui.mount({ ...command('c4', 'model', 'Kept model as Opus 5.5'), surface: 'desktop' } as never)
  expect(await texts(desktop)).not.toContain('/model ›')
  await desktop.unmount()
})

test('command output styles', () => {
  expect(commandStyle('\u001b[1mContext usage\u001b[22m\n⛁ ⛁', false)).toBe('keep')
  expect(commandStyle('   ', false)).toBe('keep')
  expect(commandStyle('a\nb\n', false)).toBe('box')
  expect(commandStyle('one line\n', false)).toBe('line')
  expect(commandStyle('boom', true)).toBe('error')
})

test('end-of-turn segments: old records without cache data still show, no savings guessed', () => {
  const texts = endSegments({ at: 0, files: [], tok: { in: 5000, out: 200 }, usd: 0.1 }).map(g => g.text)
  expect(texts.some(t => t.startsWith('−'))).toBe(false)
  expect(texts).toContain('約 $0.10')
  expect(texts).toContain('↑5k')
})
