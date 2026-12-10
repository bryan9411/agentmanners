import { expect, mock, test } from 'claude-code/testing'
import { commandName, iconOf, message, parseConfig, questionMessage, secretMessage, taskOf } from '../hooks/register'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]
type Sent = { text: string; title?: string }

// 測試這一層代表 Claude Code：時鐘、工作資料夾、工具結果，並記下送出的通知
function engine(on: TestOn, results: Record<string, unknown> = {}) {
  const sent: Sent[] = []
  let now = 0
  on('clock.now', () => ({ value: now }))
  on('session.cwd', () => ({ value: '/Users/u/agentmanners' }))
  on('turn.start', (_, e) => ({ turnId: (e as { turnId?: string }).turnId ?? 't' }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('tool.call', (_, e) => {
    const r = results[String((e as { command?: unknown }).command ?? e.tool)]
    return (r ?? { result: {} }) as never
  })
  on('ui.notify', (_, e) => {
    sent.push({ text: e.text, title: e.title })
    return { value: { isSent: true, channel: 'iterm2' } } as never
  })
  return { sent, at: (ms: number) => { now = ms } }
}

const complete = (durationMs: number, extra: Record<string, unknown> = {}) =>
  ({ answer: '改好了', durationMs, isAborted: false, turnId: 't1', reason: 'answer', ...extra }) as never

test('a turn of 60s or more notifies with what it did; a shorter one does not', async ($, on) => {
  const eng = engine(on, {
    Write: { result: { structuredPatch: [{ lines: ['+a', '+b', '-c'] }] } },
    'npm test': { result: { stdout: 'Tests: 17 passed', stderr: '' } },
  })
  await $.turn.start({ text: '幫我跑 release.sh 發 v1.9.0\n細節…', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Write', file_path: '/p/a.ts', content: 'a' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete(complete(134_000))
  expect(eng.sent).toEqual([{ title: '✅ 完成 · 1 檔 +2 −1', text: '幫我跑 release.sh 發 v1…' }])

  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.turn.complete(complete(20_000))
  expect(eng.sent.length).toBe(1)
})

test('a short turn whose command still fails notifies; one fixed later in the turn does not', async ($, on) => {
  const results: Record<string, unknown> = {
    'npm test': { isError: true, result: 'Exit code 1\nTests: 2 failed, 15 passed' },
  }
  const eng = engine(on, results)
  await $.turn.start({ text: '修正登入錯誤', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent).toEqual([{ title: '❌ 沒完成 · 測試 2 個失敗', text: '修正登入錯誤' }])

  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  results['npm test'] = { result: { stdout: 'Tests: 17 passed', stderr: '' } }
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent.length).toBe(1)
})

test('a non-check command that fails midway and is followed by successful work is not a failure', async ($, on) => {
  const eng = engine(on, {
    'rsync -a src/ dst/': { isError: true, result: 'Exit code 1\nsome diff' },
    'git push': { isError: true, result: 'Exit code 1\nrejected' },
  })
  await $.turn.start({ text: 'OK', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'rsync -a src/ dst/' } as never)
  await $.tool.call({ tool: 'Bash', command: 'rsync -a src/ other/' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent).toEqual([{ title: '✅ 完成', text: 'OK' }])

  // 最後一個指令失敗就停下：仍然是沒完成
  await $.turn.start({ text: '幫我發新版', turnId: 't2' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git push' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent[1]).toEqual({ title: '❌ 沒完成 · git 指令失敗', text: '幫我發新版' })
})

test('a failed check stays a failure even if other commands succeed after it', async ($, on) => {
  const eng = engine(on, {
    'npm test': { isError: true, result: 'Exit code 1\nTests: 2 failed, 15 passed' },
    'bash scripts/test-config.sh': { isError: true, result: 'Exit code 1\n✗ --config 測試有失敗' },
  })
  await $.turn.start({ text: '修正登入錯誤', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git status' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent).toEqual([{ title: '❌ 沒完成 · 測試 2 個失敗', text: '修正登入錯誤' }])

  await $.turn.start({ text: '改選單', turnId: 't2' } as never)
  await $.tool.call({ tool: 'Bash', command: 'bash scripts/test-config.sh' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git diff' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent[1]).toEqual({ title: '❌ 沒完成 · bash 指令失敗', text: '改選單' })
})

test('an interrupted turn and a subagent turn do not notify', async ($, on) => {
  const eng = engine(on)
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(300_000, { isAborted: true, reason: 'aborted' }))
  await $.turn.complete(complete(300_000, { agentId: 'a1' }))
  expect(eng.sent.length).toBe(0)
})

test('a question after 60s notifies once; one asked right away does not', async ($, on) => {
  const eng = engine(on)
  const ask = { tool: 'AskUserQuestion', questions: [{ question: '要用哪個資料庫？' }] }
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.tool.call(ask as never)
  expect(eng.sent.length).toBe(0)

  eng.at(90_000)
  await $.tool.call(ask as never)
  await $.tool.call(ask as never)
  expect(eng.sent).toEqual([{ title: '❓ 在問你', text: '要用哪個資料庫？' }])
})

test('settings, durations and texts', () => {
  expect(parseConfig(null)).toEqual({ enabled: true, seconds: 60, rich: true })
  expect(parseConfig({ seconds: 90 })).toEqual({ enabled: true, seconds: 90, rich: true })
  expect(parseConfig({ enabled: false })).toEqual({ enabled: false, seconds: 60, rich: true })
  expect(parseConfig({ rich: false })).toEqual({ enabled: true, seconds: 60, rich: false })
  expect(taskOf('\n<pasted_content id="1">\n  log 內容\n</pasted_content>')).toBe('log 內容')
  expect(questionMessage('ExitPlanMode', {}, '重構登入')).toEqual({ title: '📋 計畫待確認', text: '重構登入' })
  expect(questionMessage('Read', {}, '')).toBe(null)
  expect(message({ task: '', files: 0, added: 0, removed: 0, bash: 0, tests: '', failures: [], answer: '查好了，原因是快取', isError: false }))
    .toEqual({ title: '✅ 完成', text: '查好了，原因是快取' })
  expect(message({ task: '', files: 0, added: 0, removed: 0, bash: 0, tests: '', failures: [], answer: '', isError: true }))
    .toEqual({ title: '⚠️ 出錯停下', text: '回到終端機查看' })
})

function session(on: TestOn, surface: string, notifyJson: string | null) {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: [surface] }) as never)
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/home/u' : undefined }) as never)
  on('fs.read', (_, e) => {
    if (notifyJson !== null && (e as { path?: unknown }).path === '/home/u/.config/agentmanners/notify.json') return { value: notifyJson } as never
    throw new Error('no such file')
  })
}

test('desktop: nothing is sent, the app has its own notifications', async ($, on) => {
  const eng = engine(on)
  session(on, 'desktop', null)
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(300_000))
  expect(eng.sent.length).toBe(0)
})

test('notify.json changes the threshold, or turns notifications off', async ($, on) => {
  const eng = engine(on)
  session(on, 'terminal', '{"seconds": 120}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent.length).toBe(0)
  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.turn.complete(complete(150_000))
  expect(eng.sent.length).toBe(1)
})

test('a command Blast Radius holds is notified right away, once', async ($, on) => {
  const sent: Sent[] = []
  let held: unknown = null
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.cwd', () => ({ value: '/Users/u/agentmanners' }))
  on('turn.start', (_, e) => ({ turnId: (e as { turnId?: string }).turnId ?? 't' }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('state.get', (_, e) => {
    const ref = e as { plugin?: string; key?: string }
    const value = ref.plugin === 'blast-radius' && ref.key === 'held' ? held : undefined
    return { value: { value, version: 1 } } as never
  })
  on('ui.notify', (_, e) => {
    sent.push({ text: e.text, title: e.title })
    return { value: { isSent: true, channel: 'iterm2' } } as never
  })

  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  clock.advance(3_000)
  await clock.settle()
  expect(sent.length).toBe(0)

  held = { id: 'h1', command: 'rm -rf build\nls', summary: 'Deletes files', risk: 'delete', secondsLeft: 60 }
  clock.advance(1_000)
  await clock.settle()
  clock.advance(5_000)
  await clock.settle()
  expect(sent).toEqual([{ title: '⚠️ 需要你按確認', text: '有個刪除檔案的指令' }])
  await $.turn.complete(complete(10_000))
})

test('secret-guard asking for a decision is notified right away, once per ask', async ($, on) => {
  const sent: Sent[] = []
  let asking: unknown = null
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.cwd', () => ({ value: '/Users/u/agentmanners' }))
  on('turn.start', (_, e) => ({ turnId: (e as { turnId?: string }).turnId ?? 't' }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('state.get', (_, e) => {
    const ref = e as { plugin?: string; key?: string }
    const value = ref.plugin === 'secret-guard' && ref.key === 'asking' ? asking : undefined
    return { value: { value, version: 1 } } as never
  })
  on('ui.notify', (_, e) => {
    sent.push({ text: e.text, title: e.title })
    return { value: { isSent: true, channel: 'iterm2' } } as never
  })

  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  clock.advance(2_000)
  await clock.settle()
  expect(sent.length).toBe(0)

  asking = { id: 'ask-1', why: 'git commit adds a GitHub token. More detail here.' }
  clock.advance(1_000)
  await clock.settle()
  clock.advance(3_000)
  await clock.settle()
  expect(sent).toEqual([{ title: '🔐 secret-guard 在等你確認', text: 'git commit adds a GitHub token.' }])

  asking = null
  clock.advance(1_000)
  await clock.settle()
  asking = { id: 'ask-2', why: 'Write adds an AWS key.' }
  clock.advance(1_000)
  await clock.settle()
  expect(sent.length).toBe(2)
  await $.turn.complete(complete(10_000))
})

test('secret-guard message falls back when the reason is empty', () => {
  expect(secretMessage({ why: '' })).toEqual({ title: '🔐 secret-guard 在等你確認', text: '掃到疑似金鑰' })
})

test('a failed command is named by its program, not pasted whole', () => {
  expect(commandName('git status --short; git log -5')).toBe('git')
  expect(commandName('cd /p && NODE_ENV=test /usr/local/bin/npm test')).toBe('npm')
  expect(commandName('cd /p')).toBe('')
  const failure = (command: string) => ({ command, code: 1, reason: '' })
  const base = { task: '幫我發新版', files: 0, added: 0, removed: 0, bash: 1, tests: '', answer: '', isError: false }
  expect(message({ ...base, failures: [failure('git status --short; git log -5')] }))
    .toEqual({ title: '❌ 沒完成 · git 指令失敗', text: '幫我發新版' })
  expect(message({ ...base, failures: [failure('cd /p')] })).toEqual({ title: '❌ 沒完成 · 指令失敗', text: '幫我發新版' })
})

test('the task is cut to 20 characters so the reason is not pushed out of the banner', () => {
  expect(taskOf('幫我發新版，另外我剛嘗試發一次 ci 跑太久了，如果秒數太10秒一下是不是建議改')).toBe('幫我發新版，另外我剛嘗試發一次 ci …')
})

test('each title gets its status picture', () => {
  expect(iconOf('✅ 完成 · 1 檔 +2 −1')).toBe('ok')
  expect(iconOf('❌ 沒完成 · git 指令失敗')).toBe('fail')
  expect(iconOf('❓ 在問你')).toBe('ask')
  expect(iconOf('📋 計畫待確認')).toBe('ask')
  expect(iconOf('⚠️ 需要你按確認')).toBe('warn')
  expect(iconOf('🔐 secret-guard 在等你確認')).toBe('warn')
})

// iTerm2 豐富通知：env 決定在不在 iTerm2、tmux；process.run 記下送出的參數，可以讓它失敗
function richSession(on: TestOn, env: Record<string, string>, opts: { notifyJson?: string; runFails?: boolean; channel?: string } = {}) {
  const runs: string[][] = []
  const written: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('env.get', (_, e) => ({ value: { HOME: '/home/u', ...env }[(e as { name: string }).name] }) as never)
  on('settings.read', () => ({ value: opts.channel ? { preferredNotifChannel: opts.channel } : {} }) as never)
  on('fs.read', (_, e) => {
    if (opts.notifyJson && (e as { path?: unknown }).path === '/home/u/.config/agentmanners/notify.json') return { value: opts.notifyJson } as never
    throw new Error('no such file')
  })
  on('fs.write', (_, e) => {
    written.push((e as { path: string }).path)
    return { value: undefined } as never
  })
  on('process.run', (_, e) => {
    runs.push((e as { argv: string[] }).argv)
    if (opts.runFails) throw new Error('cannot start')
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  return { runs, written }
}

const ITERM = { TERM_PROGRAM: 'iTerm.app' }

test('in iTerm2 the notification goes out as a rich one: title, project, task, status picture', async ($, on) => {
  const eng = engine(on)
  const s = richSession(on, ITERM)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect(s.written).toEqual(['ok', 'fail', 'warn', 'ask'].map(k => `/home/u/.config/agentmanners/turn-notify/${k}.png`))
  await $.turn.start({ text: '修正登入錯誤', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent.length).toBe(0)
  expect(s.runs.length).toBe(1)
  expect(s.runs[0]!.slice(4)).toEqual(['✅ 完成', 'agentmanners', '修正登入錯誤', '/home/u/.config/agentmanners/turn-notify/ok.png'])
  expect(s.runs[0]![2]).toContain('1337;Notification=')
})

test('a rich notification that cannot be sent falls back to the normal one', async ($, on) => {
  const eng = engine(on)
  richSession(on, ITERM, { runFails: true })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: '修正登入錯誤', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent).toEqual([{ title: '✅ 完成', text: '修正登入錯誤' }])
})

const NOT_RICH: [string, Record<string, string>, { notifyJson?: string; channel?: string }][] = [
  ['inside tmux', { ...ITERM, TMUX: '/tmp/tmux-501/default,1,0' }, {}],
  ['in another terminal', { TERM_PROGRAM: 'Apple_Terminal' }, {}],
  ['with rich turned off in notify.json', ITERM, { notifyJson: '{"rich": false}' }],
  ['when Claude Code notifications are turned off', ITERM, { channel: 'notifications_disabled' }],
]
for (const [name, env, opts] of NOT_RICH) {
  test(`no rich notification ${name}: the normal one is sent`, async ($, on) => {
    const eng = engine(on)
    const s = richSession(on, env, opts)
    await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
    await $.turn.start({ text: 'x', turnId: 't1' } as never)
    await $.turn.complete(complete(90_000))
    expect(s.runs.length).toBe(0)
    expect(eng.sent).toEqual([{ title: '✅ 完成', text: 'x' }])
  })
}

// 用 ; 串起來的指令，exit code 來自最後一段：要用那段的程式命名；引號裡的 ; 不是分隔符號
test('a ; list is named by its last part, and a ; inside quotes does not split', () => {
  const cmd = `sed -i '' 's|a|b|; s|c|d|' plugin.json && claude plugin validate x; ls mods/tsconfig.json 2>/dev/null && (cd mods && npx tsc | grep y | head -5)`
  expect(commandName(cmd)).toBe('ls')
  expect(commandName(`sed -i '' 's/a/b/; s/c/d/' f`)).toBe('sed')
  expect(commandName('npm test; echo "done; really"')).toBe('echo')
  expect(commandName(["python3 - <<'EOF'", 'print(1); print(2)', 'EOF'].join('\n'))).toBe('python3')
  expect(commandName(["cat > a.md <<'EOF'", 'x', 'EOF', 'npm test'].join('\n'))).toBe('npm')
})
