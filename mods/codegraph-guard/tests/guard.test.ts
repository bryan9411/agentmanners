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

test('each reminder counts as a blocked search; a new prompt resets the count', async ($, on) => {
  stubs(on, true)
  // 測試這一層代表 Claude Code 保管 $.state：記下 codegraph-guard 寫進去的值
  let blocked: unknown
  let version = 0
  on('state.get', () => ({ value: { value: blocked, version } }) as never)
  on('state.set', (_, e) => {
    blocked = (e as { value: unknown }).value
    version += 1
    return { value: { isSet: true, version } } as never
  })

  expect(await call($, { tool: 'Bash', command: 'rg createOrder' })).toBe('blocked')
  expect(blocked).toBe(1)
  expect(await call($, { tool: 'Bash', command: 'rg createOrder' })).toBe('allowed')
  expect(blocked).toBe(1)
  await $.prompt.submit({ text: 'next' } as never).catch(() => undefined)
  expect(blocked).toBe(0)
})

// 有裝 am-report（記帳資料夾存在）時，擋下一次就在記帳檔記一筆
function ledgerFs(on: TestOn, exists: (path: string) => boolean) {
  const files = new Map<string, { text: string; version: number }>()
  on('env.get', (_, e) => ({ value: (e as { name: string }).name === 'HOME' ? '/home/me' : undefined }) as never)
  on('clock.now', () => ({ value: new Date(2026, 11, 8, 10).getTime() }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.exists', (_, e) => {
    const path = (e as { path: string }).path
    return { value: exists(path) || files.has(path) } as never
  })
  on('fs.stat', (_, e) => {
    const f = files.get((e as { path: string }).path)
    if (!f) throw new Error('ENOENT')
    return { value: { kind: 'file', size: f.text.length, mtimeMs: 0, isLink: false, version: f.version } } as never
  })
  on('fs.read', (_, e) => ({ value: files.get((e as { path: string }).path)?.text ?? '' }) as never)
  on('fs.write', (_, e) => {
    const { path, text } = e as { path: string; text: string }
    const version = (files.get(path)?.version ?? 0) + 1
    files.set(path, { text, version })
    return { value: { isSet: true, version } } as never
  })
  return () => {
    const f = files.get('/home/me/.config/agentmanners/data/stats.json')
    return f ? (JSON.parse(f.text) as { days: Record<string, unknown> }).days : null
  }
}

test('with am-report installed, each reminder is counted in the ledger', async ($, on) => {
  on('tool.call', () => ({ result: { ran: true } }) as never)
  on('session.cwd', () => ({ value: '/proj/app' }))
  const days = ledgerFs(on, p => p === '/proj/.codegraph/codegraph.db' || p === '/home/me/.config/agentmanners/data')
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('blocked')
  expect(days()).toEqual({ '2026-12-08': { '/proj': { 'codegraph-guard': { blocked: 1 } } } })
})

test('without am-report nothing is written', async ($, on) => {
  on('tool.call', () => ({ result: { ran: true } }) as never)
  on('session.cwd', () => ({ value: '/proj/app' }))
  const days = ledgerFs(on, p => p === '/proj/.codegraph/codegraph.db')
  expect(await call($, { tool: 'Bash', command: 'rg -n createOrder src' })).toBe('blocked')
  expect(days()).toBe(null)
})

test('searches that only target dependencies, dot folders or config files are not reminded', async ($, on) => {
  stubs(on, true)
  for (const command of [
    'grep -rn isolatedDevBuild node_modules/next/dist/server',
    'grep -rn "vitest" .husky',
    'rg -n distDir next.config.ts package.json',
    'grep -rn TODO .github docs/README.md',
  ]) {
    expect(`${command} → ${await call($, { tool: 'Bash', command })}`).toBe(`${command} → allowed`)
  }
  expect(await call($, { tool: 'Bash', command: 'grep -rn createOrder node_modules src' })).toBe('blocked')
})

test('a search after cd into a project without an index is not reminded', async ($, on) => {
  stubs(on, true)
  expect(await call($, { tool: 'Bash', command: 'cd /other/repo && grep -rln createOrder mods' })).toBe('allowed')
})

test('a search after cd into a project with an index names that index', async ($, on) => {
  stubs(on, false, ['/other/repo/.codegraph/codegraph.db'])
  const r = (await $.tool.call({ tool: 'Bash', command: 'cd /other/repo && rg createOrder src' } as never)) as { deny?: string }
  expect(r.deny ?? '').toContain('/other/repo/.codegraph')
})

test('a search after cd ~/repo or cd $HOME/repo looks at the index under the home folder', async ($, on) => {
  stubs(on, false, ['/home/me/repo/.codegraph/codegraph.db'])
  on('env.get', (_, e) => ({ value: (e as { name: string }).name === 'HOME' ? '/home/me' : undefined }) as never)
  expect(await call($, { tool: 'Bash', command: 'cd ~/repo && rg createOrder src' })).toBe('blocked')
  await $.prompt.submit({ text: 'next' } as never).catch(() => undefined)
  expect(await call($, { tool: 'Bash', command: 'cd $HOME/repo && rg createOrder src' })).toBe('blocked')
})
