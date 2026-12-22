import { expect, test } from 'claude-code/testing'

import { checkCommands, ranCheck } from '../hooks/checks'
import { parseKeepDays } from '../hooks/register'
import { findProjects, parseArgs, projectFile, projectNames, render, type Row, snapshot } from '../hooks/report'
import { addCounts, compact, emptyLedger, type Ledger, parseLedger, shiftDay, statsDir } from '../hooks/stats'
import { oneLine, parseSession } from '../hooks/transcripts'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

const HOME = '/home/me'
const DIR = `${HOME}/.config/agentmanners/data`
const STATS = `${DIR}/stats.json`
const PROJECTS = `${HOME}/.claude/projects`
const APP = '/work/app'
const SITE = '/work/site'

// 測試這一層代表 Claude Code：一個記憶體裡的檔案系統（每個檔有版本號）、時鐘、花費
type File = { text: string; version: number; mtimeMs: number }
function engine(on: TestOn, opts: { now?: number; files?: Record<string, string>; usd?: () => number; conflicts?: number; root?: string } = {}) {
  const files = new Map<string, File>()
  let now = opts.now ?? new Date(2026, 11, 8, 15, 0).getTime()
  let conflicts = opts.conflicts ?? 0
  for (const [p, text] of Object.entries(opts.files ?? {})) files.set(p, { text, version: 1, mtimeMs: now })
  const has = (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`))
  on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? HOME : undefined }) as never)
  on('clock.now', () => ({ value: now }))
  on('clock.sleep', () => ({ value: undefined }) as never)
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: opts.root ?? '/work/app' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [], cost: { usd: opts.usd?.() ?? 0 } } }) as never)
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: has(e.path) }) as never)
  on('fs.stat', (_: unknown, e: { path: string }) => {
    const f = files.get(e.path)
    if (!f) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false, version: f.version } } as never
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    const f = files.get(e.path)
    if (!f) throw new Error(`read ${e.path} failed: ENOENT`)
    return { value: f.text } as never
  })
  on('fs.write', (_: unknown, e: { path: string; text: string; ifVersion?: number }) => {
    const cur = files.get(e.path)
    if (e.ifVersion !== undefined) {
      // 模擬另一個對話搶先寫了一次
      if (conflicts > 0) {
        conflicts -= 1
        if (cur) cur.version += 1
        return { value: { isSet: false, version: cur?.version ?? 0 } } as never
      }
      if ((cur?.version ?? 0) !== e.ifVersion) return { value: { isSet: false, version: cur?.version ?? 0 } } as never
    }
    const version = (cur?.version ?? 0) + 1
    files.set(e.path, { text: e.text, version, mtimeMs: now })
    return { value: e.ifVersion !== undefined ? { isSet: true, version } : undefined } as never
  })
  on('fs.rename', (_: unknown, e: { from: string; to: string }) => {
    const f = files.get(e.from)
    if (f) files.set(e.to, f)
    files.delete(e.from)
    return { value: undefined } as never
  })
  on('fs.remove', (_: unknown, e: { path: string }) => (files.delete(e.path), { value: undefined }) as never)
  on('fs.list', (_: unknown, e: { path: string }) => {
    const names = new Map<string, 'file' | 'dir'>()
    for (const p of files.keys()) {
      if (!p.startsWith(`${e.path}/`)) continue
      const rest = p.slice(e.path.length + 1)
      const [first, ...more] = rest.split('/')
      names.set(first!, more.length ? 'dir' : 'file')
    }
    if (!names.size && !has(e.path)) throw new Error('ENOENT')
    return {
      value: [...names].map(([name, kind]) => {
        const f = files.get(`${e.path}/${name}`)
        return { name, kind, size: f?.text.length ?? 0, mtimeMs: f?.mtimeMs ?? 0, isLink: false }
      }),
    } as never
  })
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_: unknown, e: { cwd: string }) => ({ sessionId: 'sess-1', cwd: e.cwd }) as never)
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: 'ok' }) as never)
  return {
    files,
    ledger: () => JSON.parse(files.get(STATS)!.text) as Ledger,
    at: (ms: number) => {
      now = ms
    },
  }
}

const run = async ($: { command: { run: (i: never) => Promise<unknown> } }, args: string) =>
  ((await $.command.run({ command: 'am-report', args } as never)) as { text?: string; isTextDisplayOnly?: boolean })

// 一輪主對話（或子代理）：開始、結束
async function turn($: { turn: { start: (i: never) => Promise<unknown>; complete: (i: never) => Promise<unknown> } }, id: string, agentId?: string) {
  await $.turn.start({ turnId: id, agentId, text: 'hi' } as never)
  await $.turn.complete({ turnId: id, agentId, answer: 'ok', durationMs: 5, isAborted: false, usage: null } as never)
}

// 對話紀錄的一行
const line = (o: Record<string, unknown>) => JSON.stringify(o)
const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m).toISOString()
function transcript(opts: { id?: string; cwd?: string; edit?: boolean; bash?: string[]; title?: string } = {}) {
  const cwd = opts.cwd ?? APP
  const sessionId = opts.id ?? 'sess-1'
  const rows = [
    line({ type: 'user', sessionId, cwd, timestamp: at(14, 10), message: { role: 'user', content: '修正登入錯誤，按下去沒反應' } }),
    line({ type: 'user', sessionId, cwd, timestamp: at(14, 10), isMeta: true, message: { role: 'user', content: 'meta' } }),
    line({ type: 'user', sessionId, cwd, timestamp: at(14, 10), message: { role: 'user', content: '<command-name>/clear</command-name>' } }),
  ]
  const tools = [
    ...(opts.edit ? [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: `${cwd}/a.ts` } }] : []),
    ...(opts.bash ?? []).map((command, i) => ({ type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command } })),
  ]
  const usage = { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 }
  // 同一則回覆拆成兩行：Token 只能算一次
  rows.push(line({ type: 'assistant', sessionId, cwd, timestamp: at(14, 11), message: { id: 'm1', content: [{ type: 'thinking' }], usage } }))
  rows.push(line({ type: 'assistant', sessionId, cwd, timestamp: at(14, 12), message: { id: 'm1', content: tools, usage } }))
  rows.push(line({ type: 'user', sessionId, cwd, timestamp: at(14, 13), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }))
  rows.push(line({ type: 'user', sessionId, cwd, timestamp: at(14, 20), message: { role: 'user', content: '再補一個測試' } }))
  if (opts.title) rows.push(line({ type: 'ai-title', sessionId, aiTitle: opts.title }))
  rows.push('{"type":"assistant","message":') // 寫到一半的最後一行
  return rows.join('\n')
}

// ---------------------------------------------------------------- 記帳檔

test('the data folder sits with the AgentManners settings', () => {
  expect(statsDir('/home/me/')).toBe('/home/me/.config/agentmanners/data')
  expect(statsDir(undefined)).toBe(undefined)
})

test('days shift across month ends; a broken ledger is null, an empty one is new', () => {
  expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30')
  expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
  expect(parseLedger('')).toEqual(emptyLedger())
  expect(parseLedger('{"v":1,"days":')).toBe(null)
  expect(parseLedger('{"v":2}')).toBe(null)
})

test('days older than a year fold into months, project by project; session costs older than 40 days go', () => {
  const l = emptyLedger()
  addCounts(l.days, '2025-11-03', APP, 'secret-guard', { masked: 2 })
  addCounts(l.days, '2025-11-20', APP, 'secret-guard', { masked: 3, env: 1 })
  addCounts(l.days, '2025-11-20', SITE, 'secret-guard', { masked: 1 })
  addCounts(l.days, '2026-12-01', APP, 'secret-guard', { masked: 1 })
  l.sessions.old = { day: '2026-10-01', usd: 1, project: APP }
  l.sessions.new = { day: '2026-12-01', usd: 2, project: APP }
  compact(l, '2026-12-08')
  expect(Object.keys(l.days)).toEqual(['2026-12-01'])
  expect(l.months['2025-11']).toEqual({ [APP]: { 'secret-guard': { masked: 5, env: 1 } }, [SITE]: { 'secret-guard': { masked: 1 } } })
  expect(Object.keys(l.sessions)).toEqual(['new'])
})

test('each main turn records what Claude Code says it cost, under the project; subagent turns do not', async ($, on) => {
  let usd = 1
  const w = engine(on, { usd: () => usd })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: APP } as never)
  expect(w.files.has(STATS)).toBe(true) // am-report 建好記帳檔
  await $.turn.start({ turnId: 't1', text: 'hi' } as never)
  usd = 1.25
  await $.turn.complete({ turnId: 't1', answer: 'ok', durationMs: 5, isAborted: false, usage: null } as never)
  await $.turn.start({ turnId: 'a1', agentId: 'sub', text: 'x' } as never)
  usd = 1.5
  await $.turn.complete({ turnId: 'a1', agentId: 'sub', answer: 'ok', durationMs: 5, isAborted: false, usage: null } as never)
  const l = w.ledger()
  expect(l.days['2026-12-08']).toEqual({ [APP]: { cost: { usd: 0.25, turns: 1 } } })
  expect(l.sessions['sess-1']).toEqual({ day: '2026-12-08', usd: 0.25, project: APP })
})

test('a write another session beat is read again and retried, so no amount is lost', async ($, on) => {
  let usd = 0
  const w = engine(on, { files: { [STATS]: '{"v":1,"days":{},"months":{},"sessions":{}}' }, conflicts: 3, usd: () => (usd += 0.5) })
  await turn($ as never, 't1')
  await turn($ as never, 't2')
  expect(w.ledger().days['2026-12-08']).toEqual({ [APP]: { cost: { usd: 1, turns: 2 } } })
})

test('a ledger that stays broken is kept aside as stats.json.bad and started over', async ($, on) => {
  let usd = 0
  const w = engine(on, { files: { [STATS]: 'not json' }, usd: () => (usd += 0.5) })
  await turn($ as never, 't1')
  expect(w.files.get(`${STATS}.bad`)?.text).toBe('not json')
  expect(w.ledger().days['2026-12-08']).toEqual({ [APP]: { cost: { usd: 0.5, turns: 1 } } })
})

test('nothing is recorded until am-report made the folder', async ($, on) => {
  let usd = 0
  const w = engine(on, { usd: () => (usd += 0.5) })
  await turn($ as never, 't1')
  expect(w.files.size).toBe(0)
})

// ---------------------------------------------------------------- 對話紀錄

test('a transcript becomes one session: prompts, deduped tokens, tools, AI title', () => {
  const s = parseSession(transcript({ edit: true, bash: ['pnpm lint'], title: '修正登入按鈕' }), 'file-id')!
  expect(s.id).toBe('sess-1')
  expect(s.cwd).toBe(APP)
  expect(s.day).toBe('2026-12-08')
  expect(s.prompts).toBe(2)
  expect(s.tokIn).toBe(1000)
  expect(s.tokOut).toBe(50)
  expect(s.edited).toBe(true)
  expect(s.commands).toEqual(['pnpm lint'])
  expect(s.title).toBe('修正登入按鈕')
  expect(s.end - s.start).toBe(10 * 60_000)
})

test('without an AI title the first prompt is the title; a session with no prompt is skipped', () => {
  expect(parseSession(transcript(), 'x')!.title).toBe('修正登入錯誤，按下去沒反應')
  expect(parseSession(line({ type: 'user', isMeta: true, timestamp: at(9), message: { content: 'x' } }), 'x')).toBe(null)
  expect(oneLine('a\n b   c')).toBe('a b c')
  expect([...oneLine('字'.repeat(40))].length).toBe(30)
})

// ---------------------------------------------------------------- 檢查指令

const CLAUDE_MD = `# App

## Commands

- Dev: \`pnpm dev\`
- Lint: \`pnpm lint\`
- Typecheck: \`pnpm tsc --noEmit\`
- Test (one file): \`pnpm vitest run <file>\`

\`\`\`bash
make check   # 全部檢查
\`\`\`

## Architecture
- \`pnpm test\` is mentioned here but is not in Commands
`

test('the Commands section lists the check commands, not dev or other sections', () => {
  expect(checkCommands(CLAUDE_MD)).toEqual(['pnpm lint', 'pnpm tsc --noEmit', 'pnpm vitest run <file>', 'make check'])
  expect(checkCommands('# App\n\nNo commands here.')).toBe(null)
})

test('listed commands decide; without them, keywords guess', () => {
  const listed = ['pnpm lint', 'make check']
  expect(ranCheck(['cd app && pnpm  lint'], listed)).toBe(true)
  expect(ranCheck(['npm test'], listed)).toBe(false)
  expect(ranCheck(['npm test'], null)).toBe(true)
  expect(ranCheck(['cargo clippy'], null)).toBe(true)
  expect(ranCheck(['ls -la', 'git status'], null)).toBe(false)
})

// ---------------------------------------------------------------- 範圍與排版

test('ranges: default 7 days, today, a date, month, Nd, here, save, clean', () => {
  const today = '2026-12-08'
  const r = (a: string) => parseArgs(a, today)
  expect(r('')).toEqual({ kind: 'report', save: false, here: false, range: { from: '2026-12-02', to: today, label: '最近 7 天 12/2–12/8', file: '2026-12-02_2026-12-08.md', single: false } })
  expect(r('today save')).toMatchObject({ kind: 'report', save: true, here: false, range: { from: today, to: today, file: '2026-12-08.md', single: true } })
  expect(r('here 30d')).toMatchObject({ here: true, range: { from: '2026-11-09', file: '2026-11-09_2026-12-08.md' } })
  expect(r('yesterday')).toMatchObject({ range: { from: '2026-12-07', single: true } })
  expect(r('2026-12-05')).toMatchObject({ range: { from: '2026-12-05', to: '2026-12-05' } })
  expect(r('month')).toMatchObject({ range: { from: '2026-12-01', file: '2026-12.md' } })
  expect(r('clean')).toEqual({ kind: 'clean' })
  expect(r('2026-12-09').kind).toBe('error')
  expect(r('2026-02-30').kind).toBe('error')
  expect(r('banana').kind).toBe('error')
})

test('project names are the last folder, with the one above when two share it', () => {
  const names = projectNames(['/a/web', '/b/web', '/c/api', ''])
  expect([...names.values()]).toEqual(['a/web', 'b/web', 'api', '（不明）'])
  expect(projectFile('my app', '2026-12-08.md')).toBe('my-app_2026-12-08.md')
})

// 報表範圍（測試裡一定是合法的參數）
const rangeOf = (args: string) => {
  const a = parseArgs(args, '2026-12-08')
  if (a.kind !== 'report') throw new Error(args)
  return a.range
}

const row = (over: Partial<Row> = {}): Row => ({
  id: 'sess-1',
  cwd: APP,
  project: APP,
  day: '2026-12-08',
  start: new Date(2026, 11, 8, 14, 10).getTime(),
  end: new Date(2026, 11, 8, 14, 16).getTime(),
  title: '修正登入錯誤',
  prompts: 6,
  tokIn: 3_200_000,
  tokOut: 410_000,
  edited: true,
  commands: [],
  checked: true,
  guessed: false,
  ...over,
})

// 兩個專案：app 花得多、site 沒跑檢查而且已經刪掉
function twoProjects() {
  const l = emptyLedger()
  addCounts(l.days, '2026-12-08', APP, 'cost', { usd: 3, turns: 4 })
  addCounts(l.days, '2026-12-08', SITE, 'cost', { usd: 1, turns: 2 })
  addCounts(l.days, '2026-11-30', APP, 'cost', { usd: 5, turns: 4 })
  addCounts(l.days, '2026-12-08', APP, 'secret-guard', { masked: 5, env: 3 })
  addCounts(l.days, '2026-12-08', SITE, 'blast-radius', { held: 4, proceed: 3, cancel: 1 })
  addCounts(l.days, '2026-12-08', APP, 'context-guard', { readBlocked: 6, readAllowed: 1, trimmed: 2, savedKb: 40 })
  const rows = [row(), row({ id: 's2', cwd: SITE, project: SITE, title: '調整表格寬度', checked: false, guessed: true, tokIn: 1000, tokOut: 10 })]
  return { l, rows }
}

test('all projects: totals, cost against the period before, checks, a per-project list and guards', () => {
  const { l, rows } = twoProjects()
  const text = render({ range: rangeOf(''), rows, ledger: l, missing: new Set([SITE]), oldestTranscript: '2026-12-08' })
  expect(text).toContain('AgentManners 報表 · 最近 7 天 12/2–12/8 · 全部專案')
  expect(text).toContain('任務    2 個對話 · 平均 6.0 輪 · 平均 6 分鐘')
  expect(text).toContain('Token   ↑ 3.2M  ↓ 410K')
  expect(text).toContain('花費    $4.00（前 7 天 $5.00，-20%）')
  expect(text).toContain('檢查    1/2 個改了檔案的對話有跑 lint、typecheck 或 test（50%）')
  expect(text).toContain('沒跑：12/8 調整表格寬度')
  expect(text).toContain('推測：site（已刪除） 的 CLAUDE.md')
  expect(text).toMatch(/各專案（依花費）\n {2}app +1 個對話 · ↑ 3\.2M ↓ 410K · \$3\.00 · 檢查 1\/1\n {2}site（已刪除） +1 個對話 · ↑ 1K ↓ 10 · \$1\.00 · 檢查 0\/1/)
  expect(text).toContain('遮掉金鑰 5 次 · 擋下讀 .env 3 次')
  expect(text).toContain('攔下危險指令 4 次（放行 3 · 取消 1 · 逾時 0）')
  expect(text).toContain('擋下整份讀大檔 6 次（再要一次放行 1） · 縮減長輸出 2 次（約省 40 KB）')
  expect(text).not.toContain('重跑給全文')
  expect(text).not.toContain('對話\n') // 多天的報表沒有逐筆清單
})

test('here: only that project, with no per-project list', () => {
  const { l, rows } = twoProjects()
  const text = render({ range: rangeOf(''), rows: rows.filter(r => r.project === APP), ledger: l, project: APP, oldestTranscript: '2026-12-08' })
  expect(text).toContain('· 專案 app')
  expect(text).toContain('任務    1 個對話')
  expect(text).toContain('花費    $3.00（前 7 天 $5.00，-40%）')
  expect(text).not.toContain('攔下危險指令') // site 的
  expect(text).not.toContain('各專案')
})

test('a single day lists each session with its project; days with no transcript use the saved daily totals', () => {
  const { l, rows } = twoProjects()
  l.sessions['sess-1'] = { day: '2026-12-08', usd: 0.82, project: APP }
  const day = render({ range: rangeOf('today'), rows, ledger: l, oldestTranscript: '2026-12-08' })
  expect(day).toMatch(/14:10 {2}修正登入錯誤 {2}6 輪 · \$0\.82 · ✓ 有跑檢查 · app/)
  expect(day).toMatch(/調整表格寬度 {2}6 輪 · — · ✗ 沒跑檢查 · site/)

  const old = emptyLedger()
  addCounts(old.days, '2026-10-01', APP, 'tok', { sessions: 3, turns: 9, in: 1000, out: 100, edited: 2, checked: 1 })
  const gone = render({ range: rangeOf('2026-10-01'), rows: [], ledger: old, oldestTranscript: null })
  expect(gone).toContain('任務    3 個對話 · 平均 3.0 輪')
  expect(gone).toContain('花費    —')
  expect(gone).toContain('只剩每日總數')
})

test('saved daily totals never shrink when older transcripts are cleaned away', () => {
  const l = emptyLedger()
  snapshot(l, { '2026-12-01': { [APP]: { sessions: 5, turns: 20 } } })
  snapshot(l, { '2026-12-01': { [APP]: { sessions: 2, turns: 4 }, [SITE]: { sessions: 1, turns: 1 } } })
  expect(l.days['2026-12-01']).toEqual({ [APP]: { tok: { sessions: 5, turns: 20 } }, [SITE]: { tok: { sessions: 1, turns: 1 } } })
})

test('keepDays comes from report.json, else 90', () => {
  expect(parseKeepDays({ keepDays: 30 })).toBe(30)
  expect(parseKeepDays({ keepDays: 0 })).toBe(90)
  expect(parseKeepDays(null)).toBe(90)
})

// ---------------------------------------------------------------- 整合：指令

test('/am-report today reads transcripts and CLAUDE.md, shows text for you only, save writes Markdown', async ($, on) => {
  const w = engine(on, {
    files: {
      [`${PROJECTS}/-work-app/sess-1.jsonl`]: transcript({ edit: true, bash: ['pnpm lint'] }),
      [`${PROJECTS}/-work-site/s2.jsonl`]: transcript({ id: 's2', cwd: SITE, edit: true }),
      [`${APP}/CLAUDE.md`]: CLAUDE_MD,
    },
  })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: APP } as never)
  const r = await run($ as never, 'today')
  expect(r.isTextDisplayOnly).toBe(true)
  expect(r.text).toContain('AgentManners 報表 · 今天 12/8 · 全部專案')
  expect(r.text).toContain('1/2 個改了檔案的對話有跑')
  expect(r.text).toContain('site（已刪除）') // /work/site 不存在
  expect(w.ledger().days['2026-12-08']![APP]!.tok).toMatchObject({ sessions: 1, turns: 2, edited: 1, checked: 1 })

  const saved = await run($ as never, 'today save')
  expect(saved.text).toContain(`已存檔：${DIR}/reports/2026-12-08.md`)
  expect(w.files.get(`${DIR}/reports/2026-12-08.md`)!.text).toMatch(/^# AgentManners 報表/)

  const here = await run($ as never, 'today here save')
  expect(here.text).toContain('· 專案 app')
  expect(here.text).toContain('1/1 個改了檔案的對話有跑')
  expect(w.files.has(`${DIR}/reports/app_2026-12-08.md`)).toBe(true)

  expect((await run($ as never, 'clean')).text).toContain('已刪掉 2 份')
  expect(w.files.has(`${DIR}/reports/2026-12-08.md`)).toBe(false)
  expect((await run($ as never, 'nope')).text).toContain('用法')
})

test('checks that auto-check ran count as run, and the guards list shows its totals', async ($, on) => {
  const w = engine(on, { files: { [`${PROJECTS}/-work-app/sess-1.jsonl`]: transcript({ edit: true }), [`${APP}/CLAUDE.md`]: CLAUDE_MD } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: APP } as never)
  expect((await run($ as never, 'today')).text).toContain('0/1 個改了檔案的對話有跑')
  const l = w.ledger()
  addCounts(l.days, '2026-12-08', APP, 'auto-check', { runs: 3, passed: 2, fixed: 4, woke: 1 })
  l.sessions['sess-1'] = { day: '2026-12-08', usd: 0, project: APP, checked: true }
  w.files.set(`${DIR}/stats.json`, { text: JSON.stringify(l), version: 9, mtimeMs: 0 })
  const { text } = await run($ as never, 'today')
  expect(text).toContain('1/1 個改了檔案的對話有跑')
  expect(text).toContain('自動跑檢查 3 次（全過 2） · 自動修好 4 個檔案 · 請 AI 修 1 次')
})

test('reports older than the keep days are removed on the next run', async ($, on) => {
  const w = engine(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: APP } as never)
  w.files.set(`${DIR}/reports/old.md`, { text: 'x', version: 1, mtimeMs: new Date(2026, 7, 1).getTime() })
  w.files.set(`${DIR}/reports/new.md`, { text: 'x', version: 1, mtimeMs: new Date(2026, 11, 1).getTime() })
  await run($ as never, 'today')
  expect(w.files.has(`${DIR}/reports/old.md`)).toBe(false)
  expect(w.files.has(`${DIR}/reports/new.md`)).toBe(true)
})

// ---------------------------------------------------------------- forget

test('forget takes a project name (case and spaces kept) and an optional confirm', () => {
  expect(parseArgs('forget My App', '2026-12-08')).toEqual({ kind: 'forget', query: 'My App', confirm: false })
  expect(parseArgs('forget /work/site confirm', '2026-12-08')).toEqual({ kind: 'forget', query: '/work/site', confirm: true })
  expect(parseArgs('forget', '2026-12-08').kind).toBe('error')
})

test('a project is found by full path, shown name or last folder; two of the same name need the path', () => {
  const l = emptyLedger()
  addCounts(l.days, '2026-12-08', '/a/web', 'cost', { usd: 1, turns: 1 })
  addCounts(l.days, '2026-12-08', '/b/web', 'cost', { usd: 1, turns: 1 })
  addCounts(l.days, '2026-12-08', APP, 'cost', { usd: 1, turns: 1 })
  expect(findProjects(l, APP)).toEqual([APP])
  expect(findProjects(l, 'app')).toEqual([APP])
  expect(findProjects(l, 'a/web')).toEqual(['/a/web'])
  expect(findProjects(l, 'web')).toEqual(['/a/web', '/b/web'])
  expect(findProjects(l, 'nope')).toEqual([])
})

test('/am-report forget lists what goes, confirm deletes it, and older transcripts stop counting', async ($, on) => {
  const l = emptyLedger()
  addCounts(l.days, '2026-12-07', SITE, 'cost', { usd: 2.5, turns: 3 })
  addCounts(l.days, '2026-12-08', SITE, 'blast-radius', { held: 2, proceed: 2 })
  addCounts(l.days, '2026-12-08', APP, 'cost', { usd: 1, turns: 1 })
  l.sessions.s2 = { day: '2026-12-08', usd: 2.5, project: SITE }
  const w = engine(on, {
    files: {
      [STATS]: JSON.stringify(l),
      [`${DIR}/reports/site_2026-12-08.md`]: '# site',
      [`${DIR}/reports/2026-12-08.md`]: '# all',
      [`${PROJECTS}/-work-site/s2.jsonl`]: transcript({ id: 's2', cwd: SITE, edit: true }),
      [`${PROJECTS}/-work-app/sess-1.jsonl`]: transcript({ edit: true }),
    },
  })

  const preview = (await run($ as never, 'forget site')).text!
  expect(preview).toContain('要刪掉專案「site」（/work/site）的統計')
  expect(preview).toContain('2 天的記帳資料（花費 $2.50、守門紀錄 2 次）')
  expect(preview).toContain('1 份這個專案的存檔報告')
  expect(preview).toContain('/am-report forget site confirm')
  expect(w.ledger().days['2026-12-07']).toBeDefined() // 還沒刪

  const done = (await run($ as never, 'forget site confirm')).text!
  expect(done).toContain('已刪掉專案「site」的統計：2 天的記帳資料、1 份報告')
  const after = w.ledger()
  expect(after.days['2026-12-07']).toBeUndefined()
  expect(Object.keys(after.days['2026-12-08']!)).toEqual([APP])
  expect(after.sessions.s2).toBeUndefined()
  expect(after.forgotten[SITE]?.day).toBe('2026-12-08')
  expect(w.files.has(`${DIR}/reports/site_2026-12-08.md`)).toBe(false)
  expect(w.files.has(`${DIR}/reports/2026-12-08.md`)).toBe(true) // 其他報告不動

  // 對話紀錄還在，但刪除前的對話不再算進報表，也不會被存回記帳檔
  const report = (await run($ as never, 'today')).text!
  expect(report).toContain('任務    1 個對話')
  expect(report).not.toContain('site')
  expect(Object.keys(w.ledger().days['2026-12-08']!)).toEqual([APP])

  expect((await run($ as never, 'forget nope')).text).toContain('找不到專案「nope」。記帳裡有的專案：app')
})

test('/am-report forget all lists everything, confirm clears it all and counting starts over from now', async ($, on) => {
  const l = emptyLedger()
  addCounts(l.days, '2026-12-07', SITE, 'cost', { usd: 2.5, turns: 3 })
  addCounts(l.days, '2026-12-08', APP, 'cost', { usd: 1, turns: 1 })
  addCounts(l.days, '2026-12-08', APP, 'secret-guard', { masked: 2, env: 1 })
  addCounts(l.months, '2025-11', APP, 'cost', { usd: 4, turns: 5 })
  l.sessions['sess-1'] = { day: '2026-12-08', usd: 1, project: APP }
  let usd = 1
  const w = engine(on, {
    usd: () => usd,
    files: {
      [STATS]: JSON.stringify(l),
      [`${DIR}/reports/2026-12-08.md`]: '# all',
      [`${DIR}/reports/app_2026-12-08.md`]: '# app',
      [`${PROJECTS}/-work-app/sess-1.jsonl`]: transcript({ edit: true }),
    },
  })

  const preview = (await run($ as never, 'forget all')).text!
  expect(preview).toContain('要清掉 am-report 的全部統計，從現在開始重新計算')
  expect(preview).toContain('2 個專案、2 天、1 個月的記帳資料（花費 $7.50、守門紀錄 3 次）')
  expect(preview).toContain('2 份存過的報告')
  expect(preview).toContain('/am-report forget all confirm')
  expect(w.ledger().days['2026-12-07']).toBeDefined() // 還沒刪

  const done = (await run($ as never, 'forget ALL confirm')).text!
  expect(done).toContain('已清掉全部統計：2 個專案、2 天、1 個月的記帳資料、2 份報告')
  const after = w.ledger()
  expect(after.days).toEqual({})
  expect(after.months).toEqual({})
  expect(after.sessions).toEqual({})
  expect(Object.keys(after.forgotten)).toEqual(['*'])
  expect(w.files.has(`${DIR}/reports/2026-12-08.md`)).toBe(false)

  // 以前的對話紀錄不再算進報表；清除之後的新一輪照常記
  expect((await run($ as never, 'today')).text).toContain('這段期間沒有對話紀錄')
  await $.turn.start({ turnId: 't9', text: 'hi' } as never)
  usd = 1.4
  await $.turn.complete({ turnId: 't9', answer: 'ok', durationMs: 5, isAborted: false, usage: null } as never)
  expect(w.ledger().days['2026-12-08']).toEqual({ [APP]: { cost: { usd: 0.4, turns: 1 } } })
})

// 有畫面時，forget 直接跳出「刪除／取消」對話框，不用再打 confirm
function dialog(on: TestOn, answer: string | null) {
  const asked: string[] = []
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('tool.call', { tool: 'AskUserQuestion' }, (_: unknown, e: { questions: { question: string; options: { label: string }[] }[] }) => {
    const q = e.questions[0]!
    asked.push(`${q.question}｜${q.options.map(o => o.label).join('/')}`)
    if (answer === null) throw new Error('dismissed')
    return { result: { questions: e.questions, answers: { [q.question]: answer } }, text: '' } as never
  })
  return asked
}

function siteLedger() {
  const l = emptyLedger()
  addCounts(l.days, '2026-12-07', SITE, 'cost', { usd: 2.5, turns: 3 })
  addCounts(l.days, '2026-12-08', APP, 'cost', { usd: 1, turns: 1 })
  return JSON.stringify(l)
}

test('on a screen, forget asks 刪除／取消 in a dialog; 刪除 deletes at once', async ($, on) => {
  const w = engine(on, { files: { [STATS]: siteLedger() } })
  const asked = dialog(on, '刪除')
  const r = (await run($ as never, 'forget site')).text!
  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('要刪掉專案「site」（/work/site）的統計')
  expect(asked[0]).toContain('確定要刪除嗎？｜刪除/取消')
  expect(r).toContain('已刪掉專案「site」的統計')
  expect(w.ledger().days['2026-12-07']).toBeUndefined()
})

test('取消 in the dialog deletes nothing', async ($, on) => {
  const w = engine(on, { files: { [STATS]: siteLedger() } })
  dialog(on, '取消')
  expect((await run($ as never, 'forget all')).text).toBe('已取消，沒有刪除任何東西。')
  expect(w.ledger().days['2026-12-07']).toBeDefined()
})

test('a dismissed dialog deletes nothing and shows the command to type instead', async ($, on) => {
  const w = engine(on, { files: { [STATS]: siteLedger() } })
  dialog(on, null)
  const r = (await run($ as never, 'forget site')).text!
  expect(r).toContain('確定的話請輸入：/am-report forget site confirm')
  expect(w.ledger().days['2026-12-07']).toBeDefined()
})

test('the report ends with a hint of what else it takes; a saved file does not include it', async ($, on) => {
  const w = engine(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: APP } as never)
  const r = (await run($ as never, 'today save')).text!
  expect(r).toMatch(/還可以：today · yesterday · 2026-12-05 · 30d · month · here（只看這個專案）· save（存檔）· forget <專案> · forget all$/)
  expect(w.files.get(`${DIR}/reports/2026-12-08.md`)!.text).not.toContain('還可以')
})
