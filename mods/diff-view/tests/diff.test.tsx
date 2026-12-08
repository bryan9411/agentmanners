import { expect, mock, test } from 'claude-code/testing'
import { LATTE, MOCHA, pickTheme } from '../hooks/theme'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

const EDIT_OUTPUT = {
  filePath: '/proj/README.md',
  oldString: 'Skills。',
  newString: 'Skills 和 mod。',
  originalFile: null,
  structuredPatch: [
    {
      oldStart: 25, oldLines: 5, newStart: 25, newLines: 5,
      lines: [' ```', ' ', '-要裝哪些選用 Skills。', '+要裝哪些選用 Skills 和 mod。', ' ', ' 裝好之後要開新對話。'],
    },
    { oldStart: 80, oldLines: 1, newStart: 80, newLines: 2, lines: [' a', '+b'] },
  ],
  userModified: false,
  replaceAll: false,
}

const edit = (isExpanded: boolean, output: unknown = EDIT_OUTPUT) => ({
  plugin: 'diff-view',
  component: 'ToolResult',
  props: { tool_use_id: 't1', tool: 'Edit', output, isErrored: false, isExpanded },
}) as const

const WRITE_NEW = {
  plugin: 'diff-view',
  component: 'ToolResult',
  props: {
    tool_use_id: 't2', tool: 'Write', isErrored: false, isExpanded: false,
    output: { type: 'create', filePath: '/proj/mods/.gitignore', content: 'a\nb\n', structuredPatch: [], originalFile: null },
  },
} as const

function stubs(on: TestOn) {
  on('session.cwd', () => ({ value: '/proj' }))
}

async function texts(ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text?: unknown }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
}

test('terminal: an edit folds into a one-line summary', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({ ...edit(false), surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain('+2')
  expect(shown).toContain('−1')
  expect(shown).toContain('2 處修改（第 27、81 行）')
  expect(shown).not.toContain('裝好之後')
  expect(await ui.find({ type: 'Button', key: 'toggle' })).toBeDefined()
  await ui.unmount()
})

test('terminal: 展開 opens only that diff, 收合 folds it back', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({ ...edit(false), requestId: 'r1', surface: 'terminal' } as never)
  await ui.press({ key: 'toggle' })
  let shown = await texts(ui)
  expect(shown).toContain('⋯ 第 25–29 行')
  expect(shown).toContain('裝好之後要開新對話。')

  await ui.press({ key: 'toggle' })
  shown = await texts(ui)
  expect(shown).not.toContain('裝好之後')
  await ui.unmount()

  const other = await $.ui.mount({ ...edit(false), requestId: 'r2', surface: 'terminal' } as never)
  expect(await texts(other)).not.toContain('裝好之後')
  await other.unmount()
})

test('terminal: a finished tool group gets its own 展開 button', async ($, on) => {
  stubs(on)
  const group = {
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g1', surface: 'terminal',
    props: { calls: [], isActive: false, isExpanded: false },
  } as const
  const ui = await $.ui.mount(group as never)
  const labelOf = (b: unknown) => {
    const el = b as { label?: unknown; props?: { label?: unknown } } | undefined
    return String(el?.props?.label ?? el?.label)
  }
  expect(labelOf(await ui.find({ type: 'Button', key: 'toggle' }))).toBe('展開')
  await ui.press({ key: 'toggle' })
  expect(labelOf(await ui.find({ type: 'Button', key: 'toggle' }))).toBe('收合')
  await ui.unmount()

  // 還在執行中的群組不加按鈕
  const live = await $.ui.mount({ ...group, requestId: 'g2', props: { ...group.props, isActive: true } } as never)
  expect(await live.find({ type: 'Button', key: 'toggle' })).toBeUndefined()
  await live.unmount()
})

test('terminal: a new file folds into its line count', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({ ...WRITE_NEW, surface: 'terminal' })
  expect(await texts(ui)).toContain('新檔案 · 2 行')
  await ui.unmount()
})

test('terminal: ctrl+o shows the diff with file name, line numbers and the changed words', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({ ...edit(true), surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain('README.md')
  expect(shown).toContain('⋯ 第 25–29 行')
  expect(shown).toContain('27 − ')
  expect(shown).toContain('27 + ')
  expect(shown).toContain(' 和 mod') // 改了的字單獨一段
  expect(shown).toContain('裝好之後要開新對話。')
  await ui.unmount()
})

test('desktop, errors and staged edits stay as Claude Code draws them', async ($, on) => {
  stubs(on)
  for (const site of [
    { ...edit(false), surface: 'desktop' as const },
    { ...edit(false), props: { ...edit(false).props, isErrored: true }, surface: 'terminal' as const },
    { ...edit(false, { ...EDIT_OUTPUT, staged: true }), surface: 'terminal' as const },
  ]) {
    const ui = await $.ui.mount(site as never)
    expect(await ui.find({ type: 'Button', key: 'toggle' })).toBeUndefined()
    await ui.unmount()
  }
})

test('terminal: a finished command group says ✓ with test counts, or ✗ with exit code and reason', async ($, on) => {
  stubs(on)
  const group = (requestId: string, calls: unknown[]) => ({
    plugin: 'diff-view', component: 'ToolGroup', requestId, surface: 'terminal',
    props: { calls, isActive: false, isExpanded: false },
  }) as never
  const bash = (output: unknown, isErrored = false) => ({
    tool_use_id: 'b', tool: 'Bash', input: { command: 'npm test' }, isRunning: false, isErrored, isInterrupted: false, output,
  })

  const ok = await $.ui.mount(group('g1', [bash({ stdout: 'Tests: 48 passed, 48 total', stderr: '', interrupted: false })]))
  expect(await texts(ok)).toContain('✓ 48 通過')
  await ok.unmount()

  const bad = await $.ui.mount(group('g2', [bash('Exit code 1\nFAIL src/auth.test.ts > login', true)]))
  const shown = await texts(bad)
  expect(shown).toContain('✗ 失敗 · exit 1')
  expect(shown).toContain('FAIL src/auth.test.ts > login')
  await bad.unmount()

  // 沒有指令的群組（只讀檔、搜尋）不標
  const reads = await $.ui.mount(group('g3', [{ tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false }]))
  expect(await texts(reads)).not.toContain('✓')
  await reads.unmount()
})

test('terminal: a failed command on its own gets a red frame with exit code and test counts', async ($, on) => {
  stubs(on)
  const failed = {
    plugin: 'diff-view', component: 'ToolResult', surface: 'terminal',
    props: { tool_use_id: 'b1', tool: 'Bash', output: 'Exit code 1\n2 failed, 46 passed in 1.2s', isErrored: true, isExpanded: false },
  } as const
  const ui = await $.ui.mount(failed as never)
  expect(await texts(ui)).toContain('✗ 指令失敗 · exit 1 · 46 通過 · 2 失敗')
  await ui.unmount()

  const desktop = await $.ui.mount({ ...failed, surface: 'desktop' } as never)
  expect(await texts(desktop)).not.toContain('✗')
  await desktop.unmount()
})

const BASH_EDIT = {
  stdout: 'syntax-ok', stderr: '', interrupted: false,
  bashEditDiff: {
    files: [
      { filePath: '/proj/setup.sh', hunks: [{ oldStart: 18, oldLines: 2, newStart: 18, newLines: 4, lines: [' a', '+b', '+c', ' d'] }] },
      { filePath: '/proj/new.txt', created: true, hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+x', '+y'] }] },
      { filePath: '/proj/old.txt', deleted: true, hunks: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, lines: ['-z'] }] },
      { filePath: '/proj/four.txt', hunks: [] },
    ],
    moreFiles: 2,
  },
}

test('terminal: files a shell command changed fold into one line each, 展開 draws the diff', async ($, on) => {
  stubs(on)
  // 測試這一層代表 Claude Code：記下交給它畫的 output
  let drawn: unknown
  on('ui.render', { component: 'ToolResult' }, (_, e, next) => {
    drawn = (e as { props: { output: unknown } }).props.output
    return next(e)
  })
  const result = {
    plugin: 'diff-view', component: 'ToolResult', requestId: 'b1', surface: 'terminal',
    props: { tool_use_id: 'b1', tool: 'Bash', output: BASH_EDIT, isErrored: false, isExpanded: false },
  } as const

  const ui = await $.ui.mount(result as never)
  expect(drawn).not.toHaveProperty('bashEditDiff')
  expect(drawn).toHaveProperty('stdout', 'syntax-ok')
  let shown = await texts(ui)
  expect(shown).toContain('setup.sh')
  expect(shown).toContain('新檔案 · 2 行')
  expect(shown).toContain('已刪除 · 1 行')
  expect(shown).not.toContain('four.txt')
  expect(shown).toContain('還有 3 個檔')
  expect(shown).not.toContain('  ⋯ 第 18–21 行')

  await ui.press({ key: 'toggle' })
  shown = await texts(ui)
  expect(shown).toContain('⋯ 第 18–21 行')
  expect(shown).toContain('four.txt')
  expect(shown).toContain('還有 2 個檔')
  await ui.unmount()

  // ctrl+o：照 Claude Code 原樣
  const full = await $.ui.mount({ ...result, requestId: 'b2', props: { ...result.props, isExpanded: true } } as never)
  expect(drawn).toHaveProperty('bashEditDiff')
  await full.unmount()
})

test('terminal: exit 0 but tests failed (npm test | tail) is marked failed, not ✓', async ($, on) => {
  stubs(on)
  const output = { stdout: 'Tests: 2 failed, 46 passed, 48 total', stderr: '', interrupted: false, hiddenRunFailure: 'tests' }

  const group = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g9', surface: 'terminal',
    props: {
      calls: [{ tool_use_id: 'b', tool: 'Bash', input: { command: 'npm test | tail' }, isRunning: false, isErrored: false, isInterrupted: false, output }],
      isActive: false, isExpanded: false,
    },
  } as never)
  let shown = await texts(group)
  expect(shown).toContain('✗ 測試失敗 · 46 通過 · 2 失敗')
  expect(shown).not.toContain('✓')
  await group.unmount()

  const alone = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolResult', requestId: 'b3', surface: 'terminal',
    props: { tool_use_id: 'b3', tool: 'Bash', output, isErrored: false, isExpanded: false },
  } as never)
  shown = await texts(alone)
  expect(shown).toContain('✗ 測試失敗 · exit 0 · 46 通過 · 2 失敗')
  await alone.unmount()
})

test('terminal: commands in a group opened with 展開 draw compact rows; ctrl+o rows stay full', async ($, on) => {
  stubs(on)
  const calls = [
    {
      tool_use_id: 'c1', tool: 'Bash', isRunning: false, isErrored: false, isInterrupted: false,
      input: { command: `echo ${'x'.repeat(300)}\nseq 1 40`, description: 'Print numbers' },
      output: { stdout: Array.from({ length: 40 }, (_, i) => String(i + 1)).join('\n'), stderr: '', interrupted: false },
    },
    {
      tool_use_id: 'c2', tool: 'Bash', isRunning: false, isErrored: true, isInterrupted: false,
      input: { command: 'npm test' }, output: 'Exit code 1\nFAIL src/a.test.ts',
    },
  ]
  const group = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g20', surface: 'terminal',
    props: { calls, isActive: false, isExpanded: false },
  } as never)
  await group.press({ key: 'toggle' })
  await group.unmount()

  const row = (id: string, isExpanded = true) => ({
    plugin: 'diff-view', component: 'ToolUse', requestId: id, surface: 'terminal',
    props: { ...calls.find(c => c.tool_use_id === id), isExpanded },
  }) as never

  const ok = await $.ui.mount(row('c1'))
  let shown = await texts(ok)
  expect(shown).toContain('Print numbers')
  expect(shown).toContain('（共 2 行）')
  expect(shown).toContain('│ ')
  expect(shown).toContain('⋯ 還有 34 行（ctrl+o 看全部）')
  expect(shown).not.toContain('40')
  await ok.unmount()

  const bad = await $.ui.mount(row('c2'))
  shown = await texts(bad)
  expect(shown).toContain('✗ 失敗 · exit 1')
  expect(shown).toContain('FAIL src/a.test.ts')
  await bad.unmount()

  // 不是按鈕打開的群組（ctrl+o）：照原樣
  const other = await $.ui.mount({ ...(row('c1') as object), requestId: 'zz' } as never)
  expect(await texts(other)).not.toContain('Print numbers')
  await other.unmount()
})

test('terminal: other tools in a group opened with 展開 draw compact rows too', async ($, on) => {
  stubs(on)
  const calls = [
    {
      tool_use_id: 'w1', tool: 'Write', isRunning: false, isErrored: false, isInterrupted: false,
      input: { file_path: '/proj/project/canvas.json', content: 'a\nb\n' },
      output: { type: 'create', filePath: '/proj/project/canvas.json', content: 'a\nb\n', structuredPatch: [], originalFile: null },
    },
    {
      tool_use_id: 'r1', tool: 'Read', isRunning: false, isErrored: false, isInterrupted: false,
      input: { file_path: '/proj/setup.sh', offset: 10, limit: 20 },
      output: { type: 'text', file: { filePath: '/proj/setup.sh', content: '', numLines: 20, startLine: 10, totalLines: 1500 } },
    },
    {
      tool_use_id: 'm1', tool: 'mcp__claude-artifacts__edit_version', isRunning: false, isErrored: true, isInterrupted: false,
      input: { slug: 'b03e', base_version: '1' }, output: 'conflict: base_version is not live',
    },
  ]
  const group = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g30', surface: 'terminal',
    props: { calls, isActive: false, isExpanded: false },
  } as never)
  await group.press({ key: 'toggle' })
  await group.unmount()

  const row = (id: string) => ({
    plugin: 'diff-view', component: 'ToolUse', requestId: id, surface: 'terminal',
    props: { ...calls.find(c => c.tool_use_id === id), isExpanded: true },
  }) as never

  const write = await $.ui.mount(row('w1'))
  let shown = await texts(write)
  expect(shown).toContain('Write ')
  expect(shown).toContain('project/canvas.json')
  expect(shown).toContain('新檔案 · 2 行')
  await write.unmount()

  const read = await $.ui.mount(row('r1'))
  shown = await texts(read)
  expect(shown).toContain('setup.sh')
  expect(shown).toContain('第 10–29 行（共 1500 行）')
  await read.unmount()

  const mcp = await $.ui.mount(row('m1'))
  shown = await texts(mcp)
  expect(shown).toContain('claude-artifacts · edit version')
  expect(shown).toContain('✗ 失敗')
  expect(shown).toContain('conflict: base_version is not live')
  await mcp.unmount()
})

test('terminal: a command still running shows a short two-line row with elapsed time', async ($, on) => {
  stubs(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  let tick: unknown
  let version = 0
  on('state.get', () => ({ value: { value: tick, version } }) as never)
  on('state.set', (_, e) => {
    tick = (e as { value: unknown }).value
    version += 1
    return { value: { isSet: true, version } } as never
  })
  // 指令開始：記下開始時間（測試這一層的工具呼叫不會結束，模擬「還在跑」）
  const pending: { finish: ((v: unknown) => void) | null } = { finish: null }
  on('tool.call', () => new Promise(r => { pending.finish = r }) as never)
  const running = $.tool.call({ tool: 'Bash', command: 'echo start\nsleep 30\necho end', tool_use_id: 'run1' } as never)
  // 等 diff-view 記下開始時間（它的 hook 先問一次時鐘）
  await clock.settle()
  await clock.advance(37_000)
  const group = {
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g40', surface: 'terminal',
    props: {
      calls: [{
        tool_use_id: 'run1', tool: 'Bash', isRunning: true, isErrored: false, isInterrupted: false,
        input: { command: 'echo start\nsleep 30\necho end', description: 'Run release.sh' },
      }],
      isActive: true, isExpanded: false,
    },
  } as const
  const ui = await $.ui.mount(group as never)
  const shown = await texts(ui)
  expect(shown).toContain('Run release.sh')
  expect(shown).toContain(' · 37s')
  expect(shown).toContain('$ echo start …（共 3 行）')
  expect(shown).not.toContain('sleep 30')
  await ui.unmount()

  pending.finish?.({ result: { stdout: '', stderr: '', interrupted: false } })
  await running
})

test('terminal: standalone Skill / MCP rows get a short title, their results fold into one line', async ($, on) => {
  stubs(on)
  const use = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolUse', requestId: 's1', surface: 'terminal',
    props: { tool_use_id: 's1', tool: 'mcp__claude_ai_Claude_Docs__read', input: { id: 'doc-42' }, isRunning: false, isErrored: false, isInterrupted: false },
  } as never)
  expect(await texts(use)).toContain('Claude Docs · read')
  expect(await texts(use)).toContain('doc-42')
  await use.unmount()

  const result = {
    plugin: 'diff-view', component: 'ToolResult', requestId: 's2', surface: 'terminal',
    props: { tool_use_id: 's2', tool: 'Skill', output: { success: true, commandName: 'plugin-authoring' }, isErrored: false, isExpanded: false },
  } as const
  const ui = await $.ui.mount(result as never)
  expect(await texts(ui)).toContain('載入 /plugin-authoring')
  await ui.press({ key: 'toggle' })
  expect(await texts(ui)).not.toContain('載入 /plugin-authoring')
  await ui.unmount()

  // 問答這類不收
  const ask = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolResult', requestId: 's3', surface: 'terminal',
    props: { tool_use_id: 's3', tool: 'AskUserQuestion', output: 'answered', isErrored: false, isExpanded: false },
  } as never)
  expect(await ask.find({ type: 'Button', key: 'toggle' })).toBeUndefined()
  await ask.unmount()
})

test('terminal: a failed edit gets a red frame; a rejection by the user does not', async ($, on) => {
  stubs(on)
  const failed = (requestId: string, output: string) => ({
    plugin: 'diff-view', component: 'ToolResult', requestId, surface: 'terminal',
    props: { tool_use_id: requestId, tool: 'Edit', output, isErrored: true, isExpanded: false },
  }) as never
  const bad = await $.ui.mount(failed('e1', 'String to replace not found in file.'))
  expect(await texts(bad)).toContain('✗ 改檔失敗')
  await bad.unmount()

  const no = await $.ui.mount(failed('e2', "The user doesn't want to proceed with this tool use."))
  expect(await texts(no)).not.toContain('✗')
  await no.unmount()
})

test('terminal: a folded group of calls reads as a Chinese summary', async ($, on) => {
  stubs(on)
  const call = (tool: string, input: unknown, output?: unknown) => ({ tool_use_id: tool, tool, input, output, isRunning: false, isErrored: false, isInterrupted: false })
  const ui = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g50', surface: 'terminal',
    props: {
      isActive: false, isExpanded: false, isCallsOnly: true,
      calls: [
        call('Write', { file_path: '/proj/a.json' }, { type: 'create', filePath: '/proj/a.json', content: 'x\ny\n', structuredPatch: [] }),
        call('Edit', { file_path: '/proj/b.md' }, EDIT_OUTPUT),
        call('mcp__claude-artifacts__publish_files', { slug: 's' }),
        call('mcp__claude-artifacts__edit_version', { slug: 's' }),
        call('Bash', { command: 'ls' }, { stdout: 'a', stderr: '', interrupted: false }),
      ],
    },
  } as never)
  const shown = await texts(ui)
  expect(shown).toContain('改 2 檔 +4 −1 · claude-artifacts 2 次 · 跑 1 指令')
  expect(shown).toContain('✓')
  await ui.unmount()
})

test('terminal: a group whose edit failed is marked ✗ even when its commands passed', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolGroup', requestId: 'g60', surface: 'terminal',
    props: {
      isActive: false, isExpanded: false, isCallsOnly: false,
      calls: [
        { tool_use_id: 'b', tool: 'Bash', input: { command: 'ls' }, output: { stdout: 'a', stderr: '', interrupted: false }, isRunning: false, isErrored: false, isInterrupted: false },
        { tool_use_id: 'e', tool: 'Edit', input: { file_path: '/proj/a.txt' }, output: 'String to replace not found in file.', isRunning: false, isErrored: true, isInterrupted: false },
      ],
    },
  } as never)
  const shown = await texts(ui)
  expect(shown).toContain('✗ 改檔失敗')
  expect(shown).toContain('String to replace not found in file.')
  expect(shown).not.toContain('✓')
  await ui.unmount()
})

test('theme: own setting wins, auto follows Claude Code, then COLORFGBG, else dark', () => {
  expect(pickTheme('latte', 'dark', undefined)).toBe('latte')
  expect(pickTheme('mocha', 'light', undefined)).toBe('mocha')
  expect(pickTheme('auto', 'light-daltonized', undefined)).toBe('latte')
  expect(pickTheme(undefined, 'dark-ansi', '0;15')).toBe('mocha')
  expect(pickTheme(undefined, undefined, '0;15')).toBe('mocha')
  expect(pickTheme(undefined, 'auto', '0;15')).toBe('latte')
  expect(pickTheme(undefined, 'auto', '15;0')).toBe('mocha')
})

test('terminal: with a light Claude Code theme, the diff draws in Latte colors', async ($, on) => {
  stubs(on)
  // Claude Code 設成淺色主題：mod 開始對話時讀 ~/.claude.json
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/home/u' : undefined }) as never)
  on('fs.read', (_, e) => {
    if ((e as { path?: unknown }).path === '/home/u/.claude.json') return { value: '{"theme":"light"}' } as never
    throw new Error('no such file')
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({
    plugin: 'diff-view', component: 'ToolResult', requestId: 'theme1', surface: 'terminal',
    props: {
      tool_use_id: 'w', tool: 'Write', input: { file_path: '/proj/a.txt', content: 'x' }, isErrored: false, isExpanded: true,
      output: { type: 'create', filePath: '/proj/a.txt', content: 'x', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+x'] }] },
    },
  } as never)
  const colors = (await ui.findAll({ type: 'Text' })).map(t => String((t as { props?: { color?: unknown } }).props?.color ?? ''))
  expect(colors).toContain(LATTE.greenText)
  expect(colors).not.toContain(MOCHA.greenText)
  await ui.unmount()
})

test('terminal: switching to a light theme mid-session redraws in Latte right away', async ($, on) => {
  stubs(on)
  on('env.get', () => ({ value: undefined }) as never)
  on('fs.read', () => {
    throw new Error('no such file')
  })
  on('config.set', (_, e) => ({ value: e.value }))
  const write = {
    plugin: 'diff-view', component: 'ToolResult', surface: 'terminal',
    props: {
      tool_use_id: 'w', tool: 'Write', input: { file_path: '/proj/a.txt', content: 'x' }, isErrored: false, isExpanded: true,
      output: { type: 'create', filePath: '/proj/a.txt', content: 'x', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+x'] }] },
    },
  }
  const colorsOf = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly unknown[]> }) =>
    (await ui.findAll({ type: 'Text' })).map(t => String((t as { props?: { color?: unknown } }).props?.color ?? ''))

  const before = await $.ui.mount({ ...write, requestId: 'live1' } as never)
  expect(await colorsOf(before)).toContain(MOCHA.greenText)
  await before.unmount()

  await $.config.set({ key: 'theme', value: 'light' } as never)
  const after = await $.ui.mount({ ...write, requestId: 'live2' } as never)
  expect(await colorsOf(after)).toContain(LATTE.greenText)
  await after.unmount()
})

test('terminal: a running subagent shows what it is doing, its elapsed time and what it has read and run', async ($, on) => {
  stubs(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  let tick: unknown
  let version = 0
  on('state.get', () => ({ value: { value: tick, version } }) as never)
  on('state.set', (_, e) => {
    tick = (e as { value: unknown }).value
    version += 1
    return { value: { isSet: true, version } } as never
  })
  on('agent.spawn', () => ({ model: 'm', agentId: 'sub1' }) as never)
  // Agent 那一列的呼叫一直不結束（模擬子代理還在跑）；子代理裡的呼叫馬上結束
  const pending: { finish: ((v: unknown) => void) | null } = { finish: null }
  on('tool.call', (_, e) => (e.tool === 'Agent' ? new Promise(r => { pending.finish = r }) : { result: {} }) as never)

  const running = $.tool.call({ tool: 'Agent', tool_use_id: 'ag1', description: '查 API 呼叫端', prompt: 'x', subagent_type: 'Explore' } as never)
  await clock.settle()
  await $.agent.spawn({ tool_use_id: 'ag1', prompt: 'x', description: '查 API 呼叫端', subagentType: 'Explore' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'sub1' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts', agentId: 'sub1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'sub1' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'fetchUser', agentId: 'sub1' } as never)
  await clock.advance(42_000)

  const row = {
    plugin: 'diff-view', component: 'ToolUse', requestId: 'ag1', surface: 'terminal',
    props: {
      tool_use_id: 'ag1', tool: 'Agent', isRunning: true, isErrored: false, isInterrupted: false,
      input: { description: '查 API 呼叫端', prompt: 'x', subagent_type: 'Explore' },
    },
  }
  const ui = await $.ui.mount(row as never)
  const shown = await texts(ui)
  expect(shown).toContain('子代理（Explore）')
  expect(shown).toContain('查 API 呼叫端')
  expect(shown).toContain('42s · 讀 2 檔 · 搜 1 · 跑 1 指令')
  expect(shown).toContain('⎿  Grep fetchUser')
  await ui.unmount()

  // 桌面版照原樣
  const desktop = await $.ui.mount({ ...row, requestId: 'ag1d', surface: 'desktop' } as never)
  expect(await texts(desktop)).not.toContain('子代理')
  await desktop.unmount()

  pending.finish?.({ result: {} })
  await running
})

test('terminal: a background subagent stays shown as running until its own turn ends', async ($, on) => {
  stubs(on)
  mock.clock(on, { now: 1_000_000 })
  let tick: unknown
  let version = 0
  on('state.get', () => ({ value: { value: tick, version } }) as never)
  on('state.set', (_, e) => {
    tick = (e as { value: unknown }).value
    version += 1
    return { value: { isSet: true, version } } as never
  })
  on('agent.spawn', () => ({ model: 'm', agentId: 'bg1' }) as never)
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)

  // Agent 那一列的呼叫馬上回來（背景執行），子代理還在讀檔
  await $.tool.call({ tool: 'Agent', tool_use_id: 'ag2', description: '數測試', prompt: 'x' } as never)
  await $.agent.spawn({ tool_use_id: 'ag2', prompt: 'x', description: '數測試', subagentType: 'Explore', background: true } as never)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'bg1' } as never)

  const row = {
    plugin: 'diff-view', component: 'ToolUse', surface: 'terminal',
    props: { tool_use_id: 'ag2', tool: 'Agent', isRunning: false, isErrored: false, isInterrupted: false, input: { description: '數測試', prompt: 'x' } },
  }
  const busy = await $.ui.mount({ ...row, requestId: 'bgr1' } as never)
  const shown = await texts(busy)
  expect(shown).toContain('子代理 · 背景')
  expect(shown).toContain('讀 1 檔')
  await busy.unmount()

  // 子代理自己那一輪結束：回到完成的一行標題
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', agentId: 'bg1' } as never)
  const done = await $.ui.mount({ ...row, requestId: 'bgr2' } as never)
  const after = await texts(done)
  expect(after).toContain('子代理')
  expect(after).not.toContain('背景')
  expect(after).not.toContain('讀 1 檔')
  await done.unmount()
})
