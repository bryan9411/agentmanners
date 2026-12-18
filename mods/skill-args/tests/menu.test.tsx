import { expect, test } from 'claude-code/testing'
import { actionOf, commandOf, itemsFor } from '../hooks/register'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

const HANDOFF = { name: 'handoff', description: 'Save a summary of the current session so work can continue', source: 'user' }
const REPORT = { name: 'am-report', description: 'AgentManners 報表', source: 'plugin' }
const texts = (name: string, text: string) => itemsFor(name, text).map(i => i.text)

// 測試這一層代表 Claude Code：輸入框、指令清單、原本的按鍵處理
function engine(on: TestOn, commands: unknown[] = [HANDOFF, REPORT]) {
  on('command.list', () => ({ value: commands }) as never)
  on('prompt.edit', (_, e) => {
    const text = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)
    return { text, cursor: e.start + e.inputText.length }
  })
  on('prompt.change', () => ({}) as never)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
}

const band = (extra: Record<string, unknown> = {}) =>
  ({ plugin: 'skill-args', component: 'AbovePrompt', requestId: 'band', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {}, ...extra } }) as never
const typed = (text: string) =>
  ({ origin: { kind: 'composer' }, text: '', cursor: 0, start: 0, end: 0, inputText: text }) as never

async function lines($: any, extra?: Record<string, unknown>): Promise<string[]> {
  const ui = await $.ui.mount(band(extra))
  const all = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return all.map((t: { text: string }) => t.text)
}

test('only a supported command followed by a space has a list', () => {
  expect(commandOf('/handoff ', 9)).toBe('handoff')
  expect(commandOf('/am-report today ', 17)).toBe('am-report')
  expect(commandOf('/handoff', 8)).toBe(null)
  expect(commandOf('/handoff ', 3)).toBe(null)
  expect(commandOf('/constructor ', 13)).toBe(null)
  expect(commandOf('run /handoff ', 13)).toBe(null)
})

test('rows narrow as you type and go away once a word is complete', () => {
  expect(texts('handoff', '/handoff ')).toEqual(['resume', 'list', 'done', 'full'])
  expect(texts('handoff', '/handoff r')).toEqual(['resume'])
  expect(texts('handoff', '/handoff resume')).toEqual([])
  expect(texts('handoff', '/handoff resume ')).toEqual([])
  expect(texts('stage', '/stage ')).toEqual(['start', 'end'])
})

test('am-report offers here and save after a range, never twice, and not after forget', () => {
  expect(texts('am-report', '/am-report today ')).toEqual(['here', 'save'])
  expect(texts('am-report', '/am-report 7d here ')).toEqual(['save'])
  expect(texts('am-report', '/am-report forget ')).toEqual([])
})

test('arrows move and wrap, Enter or Tab fills without sending', () => {
  const rows = itemsFor('handoff', '/handoff ')
  const press = (key: string, at: number) => actionOf({ key }, '/handoff ', rows, at)
  expect(press('down', -1)).toEqual({ kind: 'move', selected: 0 })
  expect(press('down', 3)).toEqual({ kind: 'move', selected: 0 })
  expect(press('up', -1)).toEqual({ kind: 'move', selected: 3 })
  expect(press('up', 0)).toEqual({ kind: 'move', selected: 3 })
  expect(press('return', 1)).toEqual({ kind: 'fill', text: '/handoff list ' })
  expect(press('tab', -1)).toEqual({ kind: 'fill', text: '/handoff resume ' })
  expect(press('escape', 1)).toEqual({ kind: 'close' })
})

test('filling replaces only the word being typed', () => {
  const text = '/am-report today he'
  expect(actionOf({ key: 'tab' }, text, itemsFor('am-report', text), -1)).toEqual({ kind: 'fill', text: '/am-report today here ' })
})

test('Enter with nothing chosen, modified keys, letters and an empty list go to Claude Code', () => {
  const rows = itemsFor('handoff', '/handoff ')
  expect(actionOf({ key: 'return' }, '/handoff ', rows, -1)).toBe(null)
  expect(actionOf({ key: 'tab', shift: true }, '/handoff ', rows, 0)).toBe(null)
  expect(actionOf({ key: 'r' }, '/handoff ', rows, 0)).toBe(null)
  expect(actionOf({ key: 'down' }, '/handoff x', [], -1)).toBe(null)
})

test('the list is drawn above the prompt, and yields to a survey or a collapsed band', async ($, on) => {
  engine(on)
  await $.prompt.edit(typed('/handoff '))
  // 最後一行是測試裡代表 Claude Code 的那一層
  expect((await lines($)).slice(0, -1)).toEqual(['    resume   從摘要接著做', '    list     列出這個專案的摘要', '    done     刪掉已完成的摘要', '    full     存完整版摘要'])
  expect(await lines($, { isCollapsed: true })).toEqual(['engine'])
  expect(await lines($, { hasSurvey: true })).toEqual(['engine'])
})

test('a missing command, or another one of the same name, has no list', async ($, on) => {
  engine(on, [{ name: 'stage', description: 'Stage git hunks', source: 'user' }])
  await $.prompt.edit(typed('/stage '))
  expect(await lines($)).toEqual(['engine'])
  await $.prompt.edit(typed('/handoff '))
  expect(await lines($)).toEqual(['engine'])
})
