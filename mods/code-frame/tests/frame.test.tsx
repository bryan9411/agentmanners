import { expect, test } from 'claude-code/testing'

const SOURCE = 'export function total(items, discount = 0) {\n  const sum = items.reduce((s, i) => s + i.price, 0)\n  return Math.max(0, sum - discount)\n}\n'

const block = (props: Partial<{ language: string; source: string; isClosed: boolean }> = {}) => ({
  plugin: 'code-frame',
  component: 'CodeBlock',
  props: { language: 'ts', source: SOURCE, isClosed: true, ...props },
}) as const

async function texts(ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text?: unknown }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
}

test('terminal: a finished code block gets a frame with language and line count', async $ => {
  const ui = await $.ui.mount({ ...block(), surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain('ts')
  expect(shown).toContain('4 行')
  await ui.unmount()
})

test('terminal: a bare fence shows only the line count', async $ => {
  const ui = await $.ui.mount({ ...block({ language: '' }), surface: 'terminal' })
  expect(await texts(ui)).toContain('4 行')
  await ui.unmount()
})

test('a block still being written, and the desktop, stay as Claude Code draws them', async $ => {
  for (const site of [
    { ...block({ isClosed: false }), surface: 'terminal' as const },
    { ...block(), surface: 'desktop' as const },
  ]) {
    const ui = await $.ui.mount(site as never)
    expect(await texts(ui)).not.toContain('4 行')
    await ui.unmount()
  }
})
