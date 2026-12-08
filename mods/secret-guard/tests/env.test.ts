import { expect, test } from 'claude-code/testing'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

// 工具真的執行時回傳 ran，被擋下時回傳 deny
function bottom(on: TestOn) {
  on('tool.call', () => ({ result: { ran: true } }) as never)
}

async function call($: { tool: { call: (input: never) => Promise<unknown> } }, input: Record<string, unknown>) {
  const r = (await $.tool.call(input as never)) as { deny?: string }
  return r.deny ? 'blocked' : 'allowed'
}

test('reading .env files is blocked, templates are allowed', async ($, on) => {
  bottom(on)
  expect(await call($, { tool: 'Read', file_path: '/proj/.env' })).toBe('blocked')
  expect(await call($, { tool: 'Read', file_path: '/proj/config/.env.local' })).toBe('blocked')
  expect(await call($, { tool: 'Edit', file_path: '/proj/.env.production', old_string: 'a', new_string: 'b' })).toBe('blocked')
  expect(await call($, { tool: 'Read', file_path: '/proj/.env.example' })).toBe('allowed')
  expect(await call($, { tool: 'Read', file_path: '/proj/src/env.ts' })).toBe('allowed')
  expect(await call($, { tool: 'Read', file_path: '/proj/.envrc' })).toBe('allowed')
})

test('shell commands that print secrets are blocked', async ($, on) => {
  bottom(on)
  for (const command of [
    'cat .env',
    'cat ./config/.env.local',
    'grep API_KEY .env',
    'head -5 .env.production',
    'source .env && npm start',
    'printenv',
    'env',
    'env | grep TOKEN',
    'export -p',
    'sudo cat /app/.env',
    'cp .env /tmp/leak.txt',
  ]) {
    expect(`${command} → ${await call($, { tool: 'Bash', command })}`).toBe(`${command} → blocked`)
  }
})

test('ordinary commands still run', async ($, on) => {
  bottom(on)
  for (const command of [
    'cat .env.example',
    'cp .env.example .env',
    'ls -la',
    'npm test',
    'env NODE_ENV=test npm test',
    'grep -rn "dotenv" src',
    'git status',
  ]) {
    expect(`${command} → ${await call($, { tool: 'Bash', command })}`).toBe(`${command} → allowed`)
  }
})

// 有裝 am-report（記帳資料夾存在）時，擋下讀 .env 就在記帳檔記一筆
test('with am-report installed, a blocked .env read is counted', async ($, on) => {
  bottom(on)
  const files = new Map<string, { text: string; version: number }>()
  on('env.get', (_, e) => ({ value: (e as { name: string }).name === 'HOME' ? '/home/me' : undefined }) as never)
  on('session.root', () => ({ value: '/proj' }))
  on('clock.now', () => ({ value: new Date(2026, 11, 8, 10).getTime() }))
  on('fs.exists', (_, e) => ({ value: (e as { path: string }).path === '/home/me/.config/agentmanners/data' }) as never)
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('fs.write', (_, e) => {
    const { path, text } = e as { path: string; text: string }
    files.set(path, { text, version: 1 })
    return { value: { isSet: true, version: 1 } } as never
  })
  expect(await call($, { tool: 'Read', file_path: '/proj/.env' })).toBe('blocked')
  const f = files.get('/home/me/.config/agentmanners/data/stats.json')!
  expect(JSON.parse(f.text).days['2026-12-08']).toEqual({ '/proj': { 'secret-guard': { env: 1 } } })
})
