import { expect, test } from 'claude-code/testing'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

function stubs(on: TestOn, hasIndex: boolean, otherPaths: string[] = []) {
  on('tool.call', () => ({ result: { ran: true } }) as never)
  on('session.cwd', () => ({ value: '/proj/app' }))
  on('fs.exists', (_, e) => {
    const path = (e as { path: string }).path
    return { value: (hasIndex && path === '/proj/.codegraph/codegraph.db') || otherPaths.includes(path) } as never
  })
  on('prompt.submit', (_, e) => ({ text: (e as { text: string }).text }) as never)
}

async function call($: { tool: { call: (input: never) => Promise<unknown> } }, input: Record<string, unknown>) {
  const r = (await $.tool.call(input as never)) as { deny?: string }
  return r.deny ? 'blocked' : 'allowed'
}

test('a code search before codegraph is reminded once, then goes through', async ($, on) => {
  stubs(on, true)
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('blocked')
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('allowed')
})

test('after codegraph is used, searches go through', async ($, on) => {
  stubs(on, true)
  expect(await call($, { tool: 'mcp__codegraph__codegraph_explore', query: 'createOrder' })).toBe('allowed')
  expect(await call($, { tool: 'Bash', command: 'grep -rn createOrder src' })).toBe('allowed')
})

test('a new prompt starts a new turn', async ($, on) => {
  stubs(on, true)
  expect(await call($, { tool: 'Bash', command: 'rg createOrder' })).toBe('blocked')
  await $.prompt.submit({ text: 'next' } as never).catch(() => undefined)
  expect(await call($, { tool: 'Bash', command: 'rg createOrder' })).toBe('blocked')
})

test('literal strings, piped greps and single-file greps are not reminded', async ($, on) => {
  stubs(on, true)
  for (const command of [
    'rg "結帳按鈕"',
    'grep -rn "Something went wrong" src',
    'git log --oneline | grep fix',
    'grep -n createOrder src/order.ts',
    'ls -la',
  ]) {
    expect(`${command} → ${await call($, { tool: 'Bash', command })}`).toBe(`${command} → allowed`)
  }
})

test('a .codegraph folder without codegraph.db (like ~/.codegraph, the install folder) is not an index', async ($, on) => {
  stubs(on, false, ['/.codegraph', '/proj/.codegraph'])
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('allowed')
})

test('projects without .codegraph are never reminded', async ($, on) => {
  stubs(on, false)
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('allowed')
})
