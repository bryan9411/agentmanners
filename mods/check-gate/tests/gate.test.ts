import { expect, test } from 'claude-code/testing'

import { checkCommands } from '../hooks/commands'
import { kindOf, newLines, fingerprints, pick, provenChecks } from '../hooks/gate'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]
type Out = { exitCode: number; stdout?: string }

const ROOT = '/proj'
const RULES = '# Commands\n- Typecheck: `pnpm tsc --noEmit`\n- Lint: `pnpm lint`\n- Test one file: `pnpm vitest run path/to/file.test.ts`\n'

// results：指令 → 每次執行依序回傳的結果（用完就一直回最後一個）
// bash：Claude 用 Bash 跑的指令 → 工具回傳的結果（沒列的就是成功）
function stubs(on: TestOn, rules: string | null, results: Record<string, Out[]>, bash: Record<string, object> = {}) {
  const ran: string[] = []
  const logs: string[] = []
  const store = new Map<string, unknown>()
  on('session.start', (_, e) => ({ cwd: (e as { cwd: string }).cwd }) as never)
  on('session.root', () => ({ value: ROOT }) as never)
  on('session.cwd', () => ({ value: ROOT }) as never)
  on('fs.read', (_, e) => {
    const path = (e as { path: string }).path
    return { value: path === `${ROOT}/CLAUDE.md` && rules !== null ? rules : null } as never
  })
  on('process.run', (_, e) => {
    const cmd = (e as { argv: string[] }).argv[2]!
    ran.push(cmd)
    const list = results[cmd] ?? [{ exitCode: 0 }]
    const r = list.length > 1 ? list.shift()! : list[0]!
    return { value: { exitCode: r.exitCode, stdout: r.stdout ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('tool.call', (_, e) => {
    const c = e as { tool: string; command?: string }
    if (c.tool === 'Bash') return (bash[c.command ?? ''] ?? { result: { stdout: '', stderr: '', interrupted: false } }) as never
    return { result: { ok: true } } as never
  })
  on('classic.Stop', () => ({}) as never)
  on('prompt.submit', (_, e) => ({ text: (e as { text: string }).text }) as never)
  on('store.get', (_, e) => ({ value: store.get((e as { key: string }).key) }) as never)
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    store.set(key, value)
    return { value: undefined } as never
  })
  on('ui.log', (_, e) => {
    logs.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('env.get', () => ({ value: undefined }) as never)
  return { ran, logs }
}

async function start($: { session: { start: (e: never) => Promise<unknown> } }) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: ROOT } as never)
}
async function edit($: { tool: { call: (e: never) => Promise<unknown> } }, file = `${ROOT}/src/a.ts`) {
  await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'a', new_string: 'b' } as never)
}
async function bash($: { tool: { call: (e: never) => Promise<unknown> } }, command: string, extra: object = {}) {
  await $.tool.call({ tool: 'Bash', command, ...extra } as never)
}
async function stop($: { classic: { Stop: (e: never) => Promise<unknown> } }) {
  return (await $.classic.Stop({ stop_hook_active: false } as never)) as { block?: string }
}

const TSC_ERR = (n: number) => `src/a.ts(${n},5): error TS2322: Type 'string' is not assignable to type 'number'.`

test('a turn without edits runs no checks', async ($, on) => {
  const s = stubs(on, RULES, {})
  await start($)
  const before = s.ran.length
  expect((await stop($)).block).toBeUndefined()
  expect(s.ran.length).toBe(before)
})

test('an error the edit introduced sends Claude back; once fixed it finishes', async ($, on) => {
  const s = stubs(on, RULES, {
    'pnpm tsc --noEmit': [{ exitCode: 0 }, { exitCode: 2, stdout: TSC_ERR(3) }, { exitCode: 0 }],
  })
  await start($)
  await edit($)
  const first = await stop($)
  expect(first.block).toContain('TS2322')
  expect(first.block).toContain('attempt 1 of 3')
  expect(first.block).toContain('after 2 fix attempts, stop and ask the user')
  expect(s.logs.some(l => l.includes('檢查已通過'))).toBe(false)
  expect((await stop($)).block).toBeUndefined()
  expect(s.logs.some(l => l.includes('退回 1 次後，檢查已通過'))).toBe(true)
})

test('a turn that passes on the first try logs nothing', async ($, on) => {
  const s = stubs(on, RULES, {})
  await start($)
  await edit($)
  expect((await stop($)).block).toBeUndefined()
  expect(s.logs).toEqual([])
})

test('errors that were already there before the edit do not block, even when line numbers move', async ($, on) => {
  stubs(on, RULES, {
    'pnpm tsc --noEmit': [{ exitCode: 2, stdout: TSC_ERR(3) }, { exitCode: 2, stdout: TSC_ERR(9) }],
  })
  await start($)
  await edit($)
  expect((await stop($)).block).toBeUndefined()
})

test('after 3 send-backs it lets Claude finish and tells the person', async ($, on) => {
  const s = stubs(on, RULES, {
    'pnpm tsc --noEmit': [{ exitCode: 0 }, { exitCode: 2, stdout: TSC_ERR(3) }],
  })
  await start($)
  await edit($)
  for (let i = 1; i <= 3; i++) {
    expect((await stop($)).block).toContain(`attempt ${i} of 3`)
    await edit($) // Claude 試著修，但沒修好
  }
  expect((await stop($)).block).toBeUndefined()
  expect(s.logs.some(l => l.includes('已退回 3 次'))).toBe(true)
})

test('when Claude edits nothing after a send-back, it is not sent back again', async ($, on) => {
  const s = stubs(on, RULES, {
    'pnpm tsc --noEmit': [{ exitCode: 0 }, { exitCode: 2, stdout: TSC_ERR(3) }],
  })
  await start($)
  await edit($)
  expect((await stop($)).block).toContain('attempt 1 of 3')
  expect((await stop($)).block).toBeUndefined()
  expect(s.logs.some(l => l.includes('沒有再修改'))).toBe(true)
})

test('without a Commands section it never blocks and hints /init-project once per project', async ($, on) => {
  const s = stubs(on, null, {})
  await start($)
  await edit($)
  expect((await stop($)).block).toBeUndefined()
  await edit($)
  expect((await stop($)).block).toBeUndefined()
  expect(s.logs.filter(l => l.includes('/init-project')).length).toBe(1)
})

test('a command that does not exist (exit 127) is not blamed on Claude', async ($, on) => {
  stubs(on, RULES, { 'pnpm lint': [{ exitCode: 0 }, { exitCode: 127, stdout: 'sh: pnpm: command not found' }] })
  await start($)
  await edit($)
  expect((await stop($)).block).toBeUndefined()
})

test('only typecheck and lint run by default; fixers and placeholder paths never run', () => {
  const cmds = ['pnpm tsc --noEmit', 'pnpm lint', 'pnpm lint --fix', 'pnpm test', 'pnpm vitest run path/to/file.test.ts', 'pnpm dev']
  expect(pick(cmds, false)).toEqual(['pnpm tsc --noEmit', 'pnpm lint'])
  expect(pick(cmds, true)).toEqual(['pnpm tsc --noEmit', 'pnpm lint', 'pnpm test'])
  expect(kindOf('mypy .')).toBe('typecheck')
  expect(kindOf('ruff check .')).toBe('lint')
})

test('new lines ignore numbers that only moved', () => {
  const base = fingerprints(`${TSC_ERR(3)}\nFound 1 error in 0.8s`)
  expect(newLines(`${TSC_ERR(7)}\nFound 1 error in 1.2s`, base)).toEqual([])
  expect(newLines(`src/b.ts(1,1): error TS2304: Cannot find name 'x'.`, base).length).toBe(1)
})

test('continuation lines of an old tsc error are not new, even when their text changes', () => {
  const head = `src/auth.ts(66,19): error TS2322: Type 'A' is not assignable to type 'B'.`
  const base = fingerprints(`${head}\n  Type '{ user: U; } | { orders: O; }' is not assignable to type 'S'.`)
  expect(newLines(`${head}\n  Type '{ orders: O; } | { user: U; }' is not assignable to type 'S'.`, base)).toEqual([])
  // 新的 tsc 錯誤，連同縮排的說明行都算新的
  const fresh = `src/new.ts(1,1): error TS2322: Type 'X' is not assignable to type 'Y'.\n  Property 'z' is missing.`
  expect(newLines(fresh, base).length).toBe(2)
})

test('eslint errors under a file that already had errors are still new', () => {
  const base = fingerprints('/proj/src/a.ts\n  3:1  error  Unexpected var  no-var')
  expect(newLines('/proj/src/a.ts\n  9:1  error  x is not defined  no-undef', base).length).toBe(1)
})

test('Commands lines without backticks are read; plain prose is not', () => {
  const md = '## Commands\n- Typecheck: pnpm tsc --noEmit\n- Lint: pnpm lint\n- Tests: run them before you commit\n'
  expect(checkCommands(md)).toEqual(['pnpm tsc --noEmit', 'pnpm lint'])
})

test('provenChecks only trusts plain && chains whose exit code is the check itself', () => {
  const checks = ['pnpm tsc --noEmit', 'pnpm lint']
  expect(provenChecks('pnpm tsc --noEmit', checks, ROOT)).toEqual(['pnpm tsc --noEmit'])
  expect(provenChecks('pnpm tsc --noEmit && pnpm lint', checks, ROOT)).toEqual(checks)
  expect(provenChecks('cd /proj && pnpm  tsc --noEmit 2>&1', checks, ROOT)).toEqual(['pnpm tsc --noEmit'])
  expect(provenChecks('pnpm tsc --noEmit | tail -5', checks, ROOT)).toEqual([])
  expect(provenChecks('pnpm tsc --noEmit || true', checks, ROOT)).toEqual([])
  expect(provenChecks('pnpm tsc --noEmit; echo done', checks, ROOT)).toEqual([])
  expect(provenChecks('cd packages/web && pnpm tsc --noEmit', checks, ROOT)).toEqual([])
  expect(provenChecks('npx tsc --noEmit', checks, ROOT)).toEqual([])
})

test('a check Claude already passed after its last edit is not run again', async ($, on) => {
  const s = stubs(on, RULES, {})
  await start($)
  await edit($)
  await bash($, 'pnpm tsc --noEmit && pnpm lint')
  const before = s.ran.length
  expect((await stop($)).block).toBeUndefined()
  expect(s.ran.length).toBe(before)
})

test('only the checks Claude passed are skipped; the rest still run', async ($, on) => {
  const s = stubs(on, RULES, {})
  await start($)
  await edit($)
  await bash($, 'pnpm tsc --noEmit')
  const before = s.ran.length
  await stop($)
  expect(s.ran.slice(before)).toEqual(['pnpm lint'])
})

test('an edit after the check makes it count as not run', async ($, on) => {
  const s = stubs(on, RULES, {})
  await start($)
  await edit($)
  await bash($, 'pnpm tsc --noEmit && pnpm lint')
  await edit($)
  const before = s.ran.length
  await stop($)
  expect(s.ran.slice(before)).toEqual(['pnpm tsc --noEmit', 'pnpm lint'])
})

test('a failed, piped or background check run does not count', async ($, on) => {
  const s = stubs(on, RULES, {}, {
    'pnpm tsc --noEmit': { isError: true, result: { stdout: '', stderr: 'x', interrupted: false } },
  })
  await start($)
  await edit($)
  await bash($, 'pnpm tsc --noEmit')
  await bash($, 'pnpm lint | tail')
  await bash($, 'pnpm lint', { run_in_background: true })
  const before = s.ran.length
  await stop($)
  expect(s.ran.slice(before)).toEqual(['pnpm tsc --noEmit', 'pnpm lint'])
})
