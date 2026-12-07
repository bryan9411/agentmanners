import { expect, test } from 'claude-code/testing'

const REPLY = [
  '## 根因',
  '',
  '`fetchUser` 在 token 過期時回傳 null，**直接崩潰**。',
  '',
  '- `src/api/user.ts`：改丟 `AuthError`',
  '1. 第一步',
  '- [x] 已完成',
  '',
  '> 注意：會影響登入流程',
  '',
  '> 一般引用',
  '',
  '| 方案 | 缺點 |',
  '| --- | --- |',
  '| 記憶體 | 重啟清空 |',
  '',
  '```ts',
  'const a = 1',
  '```',
  '',
  '要繼續嗎？',
].join('\n')

const message = (text: string) => ({
  plugin: 'reply-style',
  component: 'AssistantMessage',
  props: { text, isFirstOfReply: true },
}) as const

async function texts(ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text?: unknown }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
}

test('terminal: headings, lists, callouts, tables and the closing question are restyled', async $ => {
  const ui = await $.ui.mount({ ...message(REPLY), surface: 'terminal' } as never)
  const shown = await texts(ui)
  expect(shown).toContain('▍根因')
  expect(shown).toContain(' fetchUser ')
  expect(shown).toContain('src/api/user.ts')
  expect(shown).toContain('• ')
  expect(shown).toContain('✔ ')
  expect(shown).toContain('⚠ 注意')
  expect(shown).toContain('會影響登入流程')
  expect(shown).toContain('▎ ')
  expect(shown).toContain('╭')
  expect(shown).toContain('記憶體')
  expect(shown).toContain('要繼續嗎？')
  expect(shown).not.toContain('**')
  expect(shown).not.toContain('## ')
  await ui.unmount()
})

test('terminal: a fenced block is left to Claude Code, its source untouched', async $ => {
  const ui = await $.ui.mount({ ...message('前言\n\n```md\n## 安裝\n> 注意：Node 20\n```'), surface: 'terminal' } as never)
  const shown = await texts(ui)
  expect(shown).toContain('前言')
  expect(shown).not.toContain('⚠ 注意')
  // 程式碼區塊交回 Claude Code 自己畫（測試裡顯示成 engine 節點）
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"engine"')
  await ui.unmount()
})

test('the desktop keeps Claude Code drawing', async $ => {
  const ui = await $.ui.mount({ ...message(REPLY), surface: 'desktop' } as never)
  expect(await texts(ui)).not.toContain('▍根因')
  await ui.unmount()
})
