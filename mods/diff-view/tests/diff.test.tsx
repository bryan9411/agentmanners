import { expect, test } from 'claude-code/testing'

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
  expect(shown).toContain('ctrl+o 展開')
  expect(shown).not.toContain('裝好之後')
  await ui.unmount()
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
    expect(await texts(ui)).not.toContain('ctrl+o 展開')
    await ui.unmount()
  }
})
