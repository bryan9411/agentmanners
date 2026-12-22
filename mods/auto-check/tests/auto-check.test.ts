// 自動檢查：檔案系統與指令都是假的。files 是專案裡的檔案，commands 決定每個指令的結果。
import { describe, expect, test } from 'claude-code/testing'

import { problemLines, problems, signature } from '../hooks/errors'
import { isCode, makePlan, promptText } from '../hooks/plan'

type Run = { exitCode?: number; stdout?: string; stderr?: string; rewrites?: string[]; throws?: boolean }

const RULES = '# App\n\n## Commands\n- Lint: `npm run lint`\n- Test: `npm run test`\n'
const PACKAGE = JSON.stringify({ scripts: { lint: 'eslint .', test: 'vitest run' }, devDependencies: { eslint: '9', prettier: '3' } })
const ESLINT = '\n/repo/src/a.ts\n  12:5  error  \'x\' is not defined  no-undef\n  14:1  warning  Unexpected console  no-console\n\n✖ 2 problems\n'
const VITEST = ' FAIL  src/a.test.ts > adds\nAssertionError: expected 3 to be 4 // Object.is equality\n ❯ src/a.test.ts:5:18\n\n Test Files  1 failed (1)\n'

function engine(on: any, opts: { files?: Record<string, string>; commands?: Record<string, Run>; headless?: boolean; gitChanged?: string[] } = {}) {
  const files: Record<string, string> = opts.files ?? { 'CLAUDE.md': RULES, 'package.json': PACKAGE }
  const commands = opts.commands ?? {}
  const ran: string[] = []
  const sent: string[] = []
  const statuses: (string | undefined)[] = []
  const contexts: string[] = []
  const versions = new Map<string, number>()
  const eng = { ran, sent, statuses, contexts, onRun: undefined as undefined | ((command: string) => Promise<void>) }
  const value = (v: unknown) => () => ({ value: v })
  on('session.start', () => ({ cwd: '/repo' }))
  on('session.root', value('/repo'))
  on('session.id', value('s1'))
  on('session.surfaces', value(opts.headless ? [] : ['terminal']))
  on('env.get', value(undefined))
  on('clock.now', value(1000))
  on('fs.read', (_$: any, e: any) => {
    const text = files[String(e.path).replace('/repo/', '')]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.list', (_$: any, e: any) => {
    const names = String(e.path).endsWith('.bin') ? ['eslint', 'prettier'] : Object.keys(files)
    return { value: names.map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })) }
  })
  on('fs.stat', (_$: any, e: any) => ({ value: { kind: 'file', size: 1, mtimeMs: 2000 + (versions.get(e.path) ?? 0), isLink: false } }))
  on('process.run', async (_$: any, e: any) => {
    const argv = (e.argv as string[]).map(a => a.replace('/repo/node_modules/.bin/', ''))
    const command = argv.join(' ')
    if (argv[0] === 'git') return { value: { exitCode: 0, stdout: (opts.gitChanged ?? []).join('\0'), stderr: '' } }
    ran.push(command)
    await eng.onRun?.(command)
    const r = commands[command] ?? commands[argv[0]!] ?? {}
    if (r.throws) throw new Error('timed out')
    for (const f of r.rewrites ?? []) versions.set(f, (versions.get(f) ?? 0) + 1)
    return { value: { exitCode: r.exitCode ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.status', (_$: any, e: any) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_$: any, e: any) => {
    if (e.origin?.kind === 'plugin') sent.push(e.text)
    else contexts.push((e.context ?? []).join('\n'))
    return { text: e.text }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  on('turn.start', (_$: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('tool.call', (_$: any, e: any) => ({ result: e.tool === 'Bash' ? { stdout: '', stderr: '', interrupted: false } : {}, text: 'x' }))
  return eng
}

let turns = 0
const start = ($: any) => $.turn.start({ text: 'x', turnId: `t${(turns += 1)}` })
const edit = ($: any, path = '/repo/src/a.ts') => $.tool.call({ tool: 'Write', file_path: path, content: 'x' })
const bash = ($: any, command: string) => $.tool.call({ tool: 'Bash', command })
const settle = () => new Promise<void>(resolve => {
  let n = 0
  const tick = () => ((n += 1) > 400 ? resolve() : void Promise.resolve().then(tick))
  tick()
})
const finish = async ($: any, extra: Record<string, unknown> = {}) => {
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: `t${turns}`, reason: 'answer', ...extra })
  await settle()
}
const open = ($: any) => $.session.start({ cwd: '/repo', source: 'startup' })
const say = ($: any, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

const COMPOSE = { model: 'claude-x', promptModel: 'claude-x', surfaces: [], tools: [], outputStyle: null, traits: [] } as never
const FAILING_LINT = { 'npm run lint': { exitCode: 1, stdout: ESLINT } }

describe('回答結束後自動檢查（claude -p 模式，會等檢查跑完）', () => {
  test('全部通過：修過的檔案才傳給修復工具，不叫醒 AI', async ($, on) => {
    const eng = engine(on, { headless: true })
    await open($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.ran).toEqual(['eslint --fix /repo/src/a.ts', 'prettier --write --ignore-unknown /repo/src/a.ts', 'npm run lint', 'npm run test'])
    expect(eng.sent).toEqual([])
    expect(eng.statuses[eng.statuses.length - 1]).toBe('✓ 自動檢查通過：npm run lint、npm run test')
  })

  test('排版自動修好：不叫醒 AI，狀態列說修了幾個檔案', async ($, on) => {
    const eng = engine(on, { headless: true, commands: { prettier: { rewrites: ['/repo/src/a.ts'] } } })
    await open($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.sent).toEqual([])
    expect(eng.statuses[eng.statuses.length - 1]).toContain('自動修好 1 個檔案')
  })

  test('修不掉：只送出檔案、行號、原因；警告不送', async ($, on) => {
    const eng = engine(on, { headless: true, commands: { ...FAILING_LINT, 'npm run test': { exitCode: 1, stdout: VITEST } } })
    await open($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.sent.length).toBe(1)
    expect(eng.sent[0]).toContain("- src/a.ts:12 'x' is not defined no-undef")
    expect(eng.sent[0]).toContain('- src/a.test.ts:5 src/a.test.ts > adds — AssertionError: expected 3 to be 4')
    expect(eng.sent[0]).not.toContain('no-console')
  })

  test('專案沒有指令：什麼都不跑，也不加系統提示', async ($, on) => {
    const eng = engine(on, { headless: true, files: { 'README.md': '# x' } })
    await open($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.ran).toEqual([])
    const { sections } = await $.prompt.compose(COMPOSE)
    expect(sections.length).toBe(1)
  })

  test('同一個錯誤最多請 AI 修兩次；你再說話才重新計算', async ($, on) => {
    const eng = engine(on, { headless: true, commands: FAILING_LINT })
    await open($)
    for (let i = 0; i < 4; i++) {
      await start($)
      await edit($)
      await finish($)
    }
    expect(eng.sent.length).toBe(2)
    expect(eng.statuses[eng.statuses.length - 1]).toContain('不再自動請 Claude 修')
  })

  test('AI 收到錯誤後沒有改檔（判斷和這次無關）：之後不再為同一個錯誤叫醒它', async ($, on) => {
    const eng = engine(on, { headless: true, commands: FAILING_LINT })
    await open($)
    await start($)
    await edit($)
    await finish($)
    await start($)
    await finish($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.sent.length).toBe(1)
  })

  test('lint 只有沒改過的檔案出錯：不叫醒 AI', async ($, on) => {
    const eng = engine(on, { headless: true, commands: FAILING_LINT })
    await open($)
    await start($)
    await edit($, '/repo/src/b.ts')
    await finish($)
    expect(eng.sent).toEqual([])
    expect(eng.statuses[eng.statuses.length - 1]).toContain('其他檔案原本就有錯誤')
  })

  test('逾時或指令不存在：不叫醒 AI', async ($, on) => {
    const eng = engine(on, { headless: true, commands: { 'npm run lint': { exitCode: 127, stderr: 'sh: eslint: command not found' }, 'npm run test': { throws: true } } })
    await open($)
    await start($)
    await edit($)
    await finish($)
    expect(eng.sent).toEqual([])
    expect(eng.statuses[eng.statuses.length - 1]).toContain('沒跑完：npm run lint、npm run test')
  })

  test('不該跑的時候不跑：沒改檔、只改文件、專案外的檔案、被中斷、子代理結束', async ($, on) => {
    const eng = engine(on, { headless: true })
    await open($)
    await start($)
    await finish($)
    await start($)
    await edit($, '/repo/README.md')
    await finish($)
    await start($)
    await edit($, '/tmp/a.ts')
    await finish($)
    await start($)
    await edit($)
    await finish($, { isAborted: true, reason: 'aborted' })
    await finish($, { agentId: 'sub1' })
    expect(eng.ran).toEqual([])
  })

  test('用指令改的檔案也算；commit 前先排版', async ($, on) => {
    const eng = engine(on, { headless: true, gitChanged: ['src/c.ts'] })
    await open($)
    await start($)
    await bash($, "sed -i '' s/a/b/ src/c.ts")
    await finish($)
    expect(eng.ran[0]).toBe('eslint --fix /repo/src/c.ts')
    eng.ran.length = 0
    await start($)
    await edit($)
    await bash($, 'git add -A && git commit -m x')
    expect(eng.ran).toEqual(['eslint --fix /repo/src/a.ts', 'prettier --write --ignore-unknown /repo/src/a.ts'])
  })
})

describe('終端機（背景執行）', () => {
  test('結果和被改寫的檔案附在你下一則訊息，只附一次', async ($, on) => {
    const eng = engine(on, { commands: { prettier: { rewrites: ['/repo/src/a.ts'] } } })
    await open($)
    await start($)
    await edit($)
    await finish($)
    await say($, '下一件事')
    await say($, '再下一件事')
    expect(eng.contexts[0]).toContain('passed: npm run lint, npm run test')
    expect(eng.contexts[0]).toContain('read again before editing): src/a.ts')
    expect(eng.contexts[1]).toBe('')
  })

  test('檢查到一半開始新的一輪：放棄舊結果，新的一輪結束後再檢查', async ($, on) => {
    const eng = engine(on, { commands: FAILING_LINT })
    await open($)
    await start($)
    await edit($)
    let isFirst = true
    eng.onRun = async command => {
      if (command !== 'npm run lint' || !isFirst) return
      isFirst = false
      await start($)
    }
    await finish($)
    expect(eng.sent).toEqual([])
    expect(eng.ran).not.toContain('npm run test')
    await finish($)
    expect(eng.ran).toContain('npm run test')
  })
})

test('關掉測試：不跑測試，也不叫 AI 別跑', { options: { runTests: false } }, async ($, on) => {
  const eng = engine(on, { headless: true })
  await open($)
  await start($)
  await edit($)
  await finish($)
  expect(eng.ran).not.toContain('npm run test')
  const { sections } = await $.prompt.compose(COMPOSE)
  expect(sections[1]!.text).toContain('npm run lint')
  expect(sections[1]!.text).not.toContain('npm run test')
})

describe('挑指令', () => {
  const plan = (rules: string[], pkg: object | null, files: string[] = [], runTests = true) =>
    makePlan({ rules, packageJson: pkg && JSON.stringify(pkg), files: new Set(files), bins: new Set(['eslint', 'prettier']) }, runTests)
  const labels = (p: ReturnType<typeof plan>) => p.checks.map(c => c.label)

  test('有條件的、監看模式、e2e、要填參數或需要 shell 的指令留給 AI', () => {
    const md = [
      '## Commands',
      '- Test: `pnpm test`',
      '- Lint: `pnpm lint`',
      '- Typecheck: `pnpm tsc --noEmit`',
      '- Install test (run when changing setup.sh): `bash scripts/test-install.sh`',
      '- Single test: `pnpm vitest run <file>`',
      '- Watch: `pnpm test --watch`',
      '- E2E: `pnpm test:e2e`',
      '- All: `pnpm lint && pnpm test`',
    ].join('\n')
    expect(labels(plan([md], null))).toEqual(['pnpm lint', 'pnpm tsc --noEmit', 'pnpm test'])
  })

  test('沒有 Commands 區塊就看 package.json，用專案的套件管理工具；預設的空 test 不算', () => {
    expect(labels(plan([], { scripts: { lint: 'eslint .', test: 'vitest' } }, ['pnpm-lock.yaml']))).toEqual(['pnpm run lint', 'pnpm run test'])
    expect(labels(plan([], { scripts: { test: 'echo "Error: no test specified" && exit 1' } }))).toEqual([])
    expect(labels(plan([], { scripts: { test: 'jest --watch' } }))).toEqual([])
  })

  test('專案沒用到的工具不拿來修', () => {
    expect(plan([], { scripts: {}, devDependencies: { eslint: '9' } }).fixers.map(f => f.bin)).toEqual(['eslint'])
    expect(promptText(plan([], null))).toBe('')
  })

  test('文件和圖片不算程式', () => {
    expect([isCode('a.ts'), isCode('a.css'), isCode('package.json'), isCode('a.md'), isCode('a.png')]).toEqual([true, true, true, false, false])
  })
})

describe('錯誤縮成檔案、行號、原因', () => {
  const lines = (kind: 'lint' | 'typecheck' | 'test', text: string) => problemLines(problems(kind, text, '/repo'))

  test('tsc、prettier、go、pytest、jest', () => {
    expect(lines('typecheck', "src/a.ts(3,7): error TS2322: Type 'string' is not assignable")).toBe("- src/a.ts:3 TS2322: Type 'string' is not assignable")
    expect(lines('lint', 'Checking formatting...\n[warn] src/a.ts\n[warn] Code style issues found')).toBe('- src/a.ts not formatted')
    expect(lines('test', '--- FAIL: TestAdd (0.00s)\n    add_test.go:9: got 3, want 4\nFAIL')).toContain('add_test.go:9 got 3, want 4')
    expect(lines('test', '>       assert add(1, 2) == 4\nE       assert 3 == 4\n\ntests/test_a.py:5: AssertionError')).toContain('assert 3 == 4')
    expect(lines('test', '  ● adds\n\n    expect(received).toBe(expected)\n\n    Expected: 4\n    Received: 3\n\n      at Object.<anonymous> (src/a.test.js:4:21)')).toBe(
      '- src/a.test.js:4 adds — expect(received).toBe(expected) — Expected: 4 — Received: 3',
    )
  })

  test('看不懂的格式給最像錯誤的幾行；很多錯誤只列前 8 個', () => {
    expect(lines('lint', 'step 1\nfatal error in config\nbye')).toBe('- fatal error in config')
    const many = Array.from({ length: 30 }, (_, i) => `src/a.ts(${i + 1},1): error TS1: bad ${i}`).join('\n')
    expect(lines('typecheck', many).split('\n').length).toBe(9)
  })

  test('行號變了仍是同一個錯誤', () => {
    expect(signature('l', { file: 'a.ts', line: 3, message: 'x' })).toBe(signature('l', { file: 'a.ts', line: 9, message: 'x' }))
  })
})
