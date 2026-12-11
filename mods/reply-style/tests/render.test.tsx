import { expect, test } from 'claude-code/testing'
import { fitColumns, isSessionHint, segWidth, segments, wrapSegs } from '../hooks/register'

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

test('table widths count what is drawn: code gets a space on each side, links show their address', () => {
  // 「 info 」6 + 「 97、」5（頓號佔兩格）+「 warn 」6 +「 107」4
  expect(segWidth(segments('`info` 97、`warn` 107'))).toBe(21)
  expect(segWidth(segments('[文件](https://x.io)'))).toBe(4 + 1 + 'https://x.io'.length)
  expect(segWidth(segments('setup.sh'))).toBe(8)
})

test('a long cell wraps at 、 without splitting code, and a wide table shrinks its widest column', () => {
  const lines = wrapSegs(segments('`setup_colors` 75、`info` 97、`warn` 107、`die` 112'), 22)
  for (const line of lines) expect(segWidth(line)).toBeLessThanOrEqual(22)
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.flat().filter(g => g.kind === 'code').map(g => g.text)).toEqual([' setup_colors ', ' info ', ' warn ', ' die '])
  // 60 欄扣掉框線 3×2+1 = 53 格給內容
  expect(fitColumns([10, 80], 60)).toEqual([10, 43])
  expect(fitColumns([30, 30, 30, 30, 30, 30, 30, 30], 60)).toBe(null)
})

test('terminal: on a narrow screen long cells wrap, and every row is separated by a line', async $ => {
  const table = [
    '| 用途 | 主要函式 |',
    '|---|---|',
    '| 輸出與上色 | `setup_colors` 75、`info` 97、`warn` 107、`die` 112、`step` 123 |',
    '| 選單 | `checkbox_menu` 586、`select_tools` 708 |',
  ].join('\n')
  const ui = await $.ui.mount({ ...message(table), surface: 'terminal', viewport: { columns: 50, rows: 40 } } as never)
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toContain('├')
  const shown = await texts(ui)
  expect(shown).toContain(' setup_colors ')
  expect((shown.match(/├/g) ?? []).length).toBeGreaterThanOrEqual(2)
  await ui.unmount()
})

test('the line suggesting /handoff then /clear is marked; other mentions are not', async $ => {
  expect(isSessionHint('階段做完了，建議先 `/handoff` 存摘要，再 `/clear`，然後 `/handoff resume`。')).toBe(true)
  expect(isSessionHint('用 `/handoff done x` 刪掉摘要。')).toBe(false)
  const ui = await $.ui.mount({ ...message('改好了。\n\n建議先 `/handoff` 再 `/clear`。'), surface: 'terminal' } as never)
  const shown = await texts(ui)
  expect(shown).toContain('⚠ ')
  expect(shown).toContain('/clear')
  await ui.unmount()
})
