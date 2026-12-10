import { expect, mock, test } from 'claude-code/testing'
import { message, parseConfig, questionMessage, secretMessage, soundArgv, soundCommand, soundFile, taskOf } from '../hooks/register'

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
  expect(eng.sent).toEqual([{ title: '✓ 完成', text: '幫我跑 release.sh 發 v1.9.0' }])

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
  expect(eng.sent).toEqual([{ title: '✗ 沒完成', text: '修正登入錯誤（測試 2 個失敗）' }])

  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  results['npm test'] = { result: { stdout: 'Tests: 17 passed', stderr: '' } }
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete(complete(8_000))
  expect(eng.sent.length).toBe(1)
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
  const dflt = { sound: true, soundName: 'Glass', volume: 1 }
  expect(parseConfig(null)).toEqual({ enabled: true, seconds: 60, ...dflt })
  expect(parseConfig({ seconds: 90 })).toEqual({ enabled: true, seconds: 90, ...dflt })
  expect(parseConfig({ enabled: false })).toEqual({ enabled: false, seconds: 60, ...dflt })
  expect(parseConfig({ sound: false })).toEqual({ enabled: true, seconds: 60, ...dflt, sound: false })
  expect(parseConfig({ soundName: 'hero', volume: 2.5 })).toEqual({ enabled: true, seconds: 60, ...dflt, soundName: 'Hero', volume: 2.5 })
  expect(parseConfig({ soundName: 'Nope', volume: 99 })).toEqual({ enabled: true, seconds: 60, ...dflt })
  expect(parseConfig({ volume: 0 }).volume).toBe(1)

  // /notify-sound 的各種參數
  expect(soundCommand('', dflt)).toEqual({ next: { ...dflt, sound: false }, text: '🔕 通知提示音已關閉', preview: false })
  expect(soundCommand('', { ...dflt, sound: false }).next?.sound).toBe(true)
  expect(soundCommand(' ON ', { ...dflt, sound: false }).text).toBe('🔔 通知提示音已開啟（Glass，音量 1）')
  expect(soundCommand('off', dflt).next?.sound).toBe(false)
  expect(soundCommand('submarine', { ...dflt, sound: false })).toEqual({
    next: { sound: true, soundName: 'Submarine', volume: 1 }, text: '🔔 提示音換成 Submarine（音量 1），正在試聽', preview: true,
  })
  expect(soundCommand('volume 4', dflt)).toEqual({ next: { ...dflt, volume: 4 }, text: '🔊 音量改成 4（Glass），正在試聽', preview: true })
  expect(soundCommand('volume 0.5', dflt).next?.volume).toBe(0.5)
  for (const bad of ['volume', 'volume 0', 'volume 11', 'volume loud', 'volume 2 3']) {
    expect(soundCommand(bad, dflt).next).toBe(null)
    expect(soundCommand(bad, dflt).text).toContain('目前音量 1')
  }
  const list = soundCommand('list', dflt)
  expect(list.next).toBe(null)
  expect(list.text).toContain('Glass（目前）')
  expect(list.text).toContain('Submarine')
  expect(soundCommand('loud', dflt).next).toBe(null)
  expect(soundCommand('loud', dflt).text).toContain('找不到「loud」')
  expect(soundCommand('on off', dflt).next).toBe(null)

  // 音量 1 不加 -v；其他音量加上 -v
  expect(soundArgv(dflt)).toEqual(['afplay', '/System/Library/Sounds/Glass.aiff'])
  expect(soundArgv({ ...dflt, soundName: 'Hero', volume: 3 })).toEqual(['afplay', '-v', '3', '/System/Library/Sounds/Hero.aiff'])
  expect(taskOf('\n<pasted_content id="1">\n  log 內容\n</pasted_content>')).toBe('log 內容')
  expect(questionMessage('ExitPlanMode', {}, '重構登入')).toEqual({ title: '📋 計畫待確認', text: '重構登入' })
  expect(questionMessage('Read', {}, '')).toBe(null)
  expect(message({ task: '', files: 0, added: 0, removed: 0, bash: 0, tests: '', failures: [], answer: '查好了，原因是快取', isError: false }))
    .toEqual({ title: '✓ 完成', text: '查好了，原因是快取' })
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
  expect(sent).toEqual([{ title: '⚠ 需要你按確認', text: '有個刪除檔案的指令' }])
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

// 音效：通知時在背景跑 afplay；/notify-sound 切換後立刻生效，並只改設定檔的 sound 欄位
function soundRig(on: TestOn, notifyJson: string | null) {
  const played: string[][] = []
  const writes: { path: string; text: string }[] = []
  let file = notifyJson
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/home/u' : undefined }) as never)
  on('fs.read', (_, e) => {
    if (file !== null && (e as { path?: unknown }).path === '/home/u/.config/agentmanners/notify.json') return { value: file } as never
    throw new Error('no such file')
  })
  on('fs.write', (_, e) => {
    const w = e as { path: string; text: string }
    writes.push({ path: w.path, text: w.text })
    file = w.text
    return { value: { version: 1 } } as never
  })
  on('command.register', () => ({ value: {} }) as never)
  on('process.run', (_, e) => {
    played.push((e as { argv: string[] }).argv)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  return { played, writes }
}

type TestEngine = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]

const run = async ($: TestEngine, args: string) =>
  ((await $.command.run({ command: 'notify-sound', args } as never)) as { text?: string }).text

test('a notification plays the sound by default', async ($, on) => {
  const eng = engine(on)
  const rig = soundRig(on, '{"seconds": 60}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent.length).toBe(1)
  expect(rig.played).toEqual([['afplay', soundFile('Glass')]])
})

test('sound: false in notify.json sends the notification without the sound', async ($, on) => {
  const eng = engine(on)
  const rig = soundRig(on, '{"sound": false}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(eng.sent.length).toBe(1)
  expect(rig.played).toEqual([])
})

test('/notify-sound off silences the next notification and keeps the other settings', async ($, on) => {
  const eng = engine(on)
  const rig = soundRig(on, '{"enabled": true, "seconds": 30}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect(await run($, 'off')).toBe('🔕 通知提示音已關閉')
  expect(rig.writes).toEqual([{ path: '/home/u/.config/agentmanners/notify.json', text: '{"enabled":true,"seconds":30,"sound":false,"soundName":"Glass","volume":1}\n' }])
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(40_000))
  expect(eng.sent.length).toBe(1)
  expect(rig.played).toEqual([])
  expect(await run($, '')).toBe('🔔 通知提示音已開啟（Glass，音量 1）')
  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.turn.complete(complete(40_000))
  expect(rig.played).toEqual([['afplay', soundFile('Glass')]])
  expect(await run($, 'loud')).toContain('用法')
  expect(rig.writes.length).toBe(2)
})

test('/notify-sound works without a notify.json and creates it', async ($, on) => {
  engine(on)
  const rig = soundRig(on, null)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect(await run($, 'off')).toBe('🔕 通知提示音已關閉')
  expect(rig.writes[0]?.text).toBe('{"sound":false,"soundName":"Glass","volume":1}\n')
})

test('/notify-sound Hero and volume 4 play a preview right away, save it, and later notifications use it', async ($, on) => {
  const eng = engine(on)
  const rig = soundRig(on, '{"seconds": 30}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect(await run($, 'Hero')).toBe('🔔 提示音換成 Hero（音量 1），正在試聽')
  expect(rig.played).toEqual([['afplay', soundFile('Hero')]])
  expect(await run($, 'volume 4')).toBe('🔊 音量改成 4（Hero），正在試聽')
  expect(rig.played.at(-1)).toEqual(['afplay', '-v', '4', soundFile('Hero')])
  expect(rig.writes.at(-1)?.text).toBe('{"seconds":30,"sound":true,"soundName":"Hero","volume":4}\n')
  expect(await run($, 'list')).toContain('Hero（目前）')
  expect(await run($, 'volume 50')).toContain('目前音量 4')
  expect(rig.writes.length).toBe(2)
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(40_000))
  expect(eng.sent.length).toBe(1)
  expect(rig.played.at(-1)).toEqual(['afplay', '-v', '4', soundFile('Hero')])
  expect(rig.played.length).toBe(3)
})

test('soundName and volume in notify.json are used from the start of a session', async ($, on) => {
  engine(on)
  const rig = soundRig(on, '{"soundName": "Funk", "volume": 2}')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.turn.complete(complete(90_000))
  expect(rig.played).toEqual([['afplay', '-v', '2', soundFile('Funk')]])
})
