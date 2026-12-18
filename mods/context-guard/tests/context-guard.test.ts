// 讀檔守門與輸出縮減。檔案系統是假的：files 裡的檔案存在，寫出的檔案記在 written。
import { describe, expect, test } from 'claude-code/testing'

import { dumpedFiles, isExempt, isFileView, outline } from '../hooks/read'
import { bytes, cleanLines, diffDigest, grepDigest, isErrorLine, jsonShape, pick, tidy } from '../hooks/trim'

type Opts = { stdout?: string; stderr?: string; isError?: boolean; extra?: Record<string, unknown>; scratch?: string | null; mcpText?: string }

function engine(on: any, files: Record<string, string> = {}, opts: Opts = {}) {
  const ran: string[] = []
  const written = new Map<string, string>()
  on('tool.run', (_$: any, e: any, next: any) => {
    if (!e.tool.startsWith('mcp__')) return next(e)
    ran.push(e.tool)
    const text = opts.mcpText ?? ''
    return { result: { content: [{ type: 'text', text }] }, text }
  })
  on('tool.call', (_$: any, e: any, next: any) => {
    if (e.tool.startsWith('mcp__')) return next(e)
    ran.push(e.command ?? e.file_path ?? e.tool)
    if (opts.isError) return { isError: true, result: 'Exit code 1', text: `Exit code 1\n${opts.stdout ?? ''}` }
    if (e.tool === 'Bash') return { result: { stdout: opts.stdout ?? '', stderr: opts.stderr ?? '', interrupted: false, ...opts.extra }, text: 'x' }
    return { result: { type: 'text', file: { filePath: e.file_path, content: 'x', numLines: 1, startLine: 1, totalLines: 1 } }, text: 'x' }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.info', () => ({ value: { transcriptPath: '/t.jsonl', ...(opts.scratch === null ? {} : { scratchpadDir: opts.scratch ?? '/scratch' }) } }))
  on('env.get', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1000 }))
  on('fs.exists', (_$: any, e: any) => ({ value: e.path in files }))
  on('fs.stat', (_$: any, e: any) => {
    const f = files[e.path]
    if (f === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: bytes(f), mtimeMs: 1, isLink: false, realPath: e.path } }
  })
  on('fs.read', (_$: any, e: any) => {
    const f = files[e.path]
    if (f === undefined) throw new Error('ENOENT')
    return { value: f }
  })
  on('fs.write', (_$: any, e: any) => {
    if (opts.scratch === 'broken') throw new Error('EACCES')
    written.set(e.path, e.text)
    return { value: undefined }
  })
  return { ran, written }
}

const big = (n: number, line = 'const value = compute(input) // ordinary line of code') => Array.from({ length: n }, (_, i) => `${line} ${i}`).join('\n')
const code = ['# Title', 'export function alpha() {', '  return 1', '}', 'export class Beta {}', big(600)].join('\n')
const bash = ($: any, command: string, description?: string) => $.tool.call({ tool: 'Bash', command, description } as any) as Promise<any>
const read = ($: any, file_path: string, more: Record<string, unknown> = {}) => $.tool.call({ tool: 'Read', file_path, ...more } as any) as Promise<any>
const prompt = ($: any, text: string) => $.prompt.submit({ text } as any).catch(() => undefined)

describe('讀檔守門', () => {
  test('整份讀大檔：擋下，告訴 AI 大小、大綱與替代做法', async ($, on) => {
    const { ran } = engine(on, { '/repo/src/app.ts': code, '/repo/.codegraph': '' })
    const r = await read($, 'src/app.ts')
    expect(r.deny).toMatch(/context-guard: src\/app\.ts is \d+\.\d KB \(\d+ lines\)/)
    expect(r.deny).toMatch(/offset and limit/)
    expect(r.deny).toMatch(/codegraph_explore/)
    expect(r.deny).toMatch(/2: export function alpha\(\)/)
    expect(r.deny).toMatch(/1: # Title/)
    expect(ran).toEqual([])
  })

  test('同一個檔案再要一次就放行（避免卡住）', async ($, on) => {
    const { ran } = engine(on, { '/repo/a.ts': code })
    await read($, 'a.ts')
    const r = await read($, 'a.ts')
    expect(r.deny).toBeUndefined()
    expect(ran).toEqual(['a.ts'])
  })

  test('有範圍、小檔、指示檔、使用者點名的檔案：放行', async ($, on) => {
    const { ran } = engine(on, { '/repo/a.ts': code, '/repo/small.ts': 'x', '/repo/CLAUDE.md': code, '/repo/notes.md': code })
    await read($, 'a.ts', { offset: 1, limit: 50 })
    await read($, 'small.ts')
    await read($, 'CLAUDE.md')
    await prompt($, '幫我看 notes.md 整份')
    await read($, 'notes.md')
    expect(ran).toEqual(['a.ts', 'small.ts', 'CLAUDE.md', 'notes.md'])
  })

  test('cat／jq . 整份印大檔也擋；有管線或範圍的放行', async ($, on) => {
    const { ran } = engine(on, { '/repo/big.log': big(800), '/repo/data.json': big(800) }, { stdout: 'ok' })
    expect((await bash($, 'cat big.log')).deny).toMatch(/whole-file dump/)
    expect((await bash($, 'jq . data.json')).deny).toMatch(/whole-file dump/)
    await bash($, 'cat big.log | head -n 20')
    await bash($, "sed -n '1,40p' big.log")
    await bash($, 'jq .items data.json')
    expect(ran).toEqual(['cat big.log | head -n 20', "sed -n '1,40p' big.log", 'jq .items data.json'])
  })

  test('lockfile：只建議搜尋，不給大綱', async ($, on) => {
    engine(on, { '/repo/package-lock.json': big(2000, '"name": "x",') })
    const r = await read($, 'package-lock.json')
    expect(r.deny).toMatch(/for searching, not reading: rg -n/)
    expect(r.deny).not.toMatch(/Outline/)
  })
})

describe('輸出縮減', () => {
  const testLog = [
    ...Array.from({ length: 400 }, (_, i) => `PASS src/module${i}.test.ts`),
    'FAIL src/login.test.ts',
    '  ● login › rejects a bad password',
    '    Error: expected 401, received 500',
    '      at Object.<anonymous> (src/login.test.ts:42:7)',
    '      at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ...Array.from({ length: 300 }, (_, i) => `PASS src/other${i}.test.ts`),
    'Tests: 1 failed, 700 passed, 701 total',
  ].join('\n')

  test('長輸出：留第一個錯誤（含 stack）、結尾總結，全文存檔', async ($, on) => {
    const { written } = engine(on, {}, { stdout: testLog })
    const r = await bash($, 'npm test', 'Run the login tests')
    const out: string = r.result.stdout
    expect(bytes(out)).toBeLessThan(bytes(testLog) / 3)
    expect(out).toMatch(/FAIL src\/login\.test\.ts/)
    expect(out).toMatch(/expected 401, received 500/)
    expect(out).toMatch(/at processTicksAndRejections/)
    expect(out).toMatch(/Tests: 1 failed, 700 passed/)
    expect(out).toMatch(/\[… lines \d+-\d+ omitted …\]/)
    const [path, saved] = [...written][0] as [string, string]
    expect(path).toMatch(/^\/scratch\/context-guard\/output-1000-\d+\.txt$/)
    expect(out).toContain(path)
    expect(saved).toBe(testLog)
  })

  test('省略行號對得上存下來的全文', async ($, on) => {
    const { written } = engine(on, {}, { stdout: testLog })
    const r = await bash($, 'npm test')
    const saved = ([...written][0] as [string, string])[1].split('\n')
    const m = /\[… lines (\d+)-(\d+) omitted …\]\n(.+)/.exec(r.result.stdout) as RegExpExecArray
    expect(saved[Number(m[2])]).toBe(m[3])
  })

  test('只是色碼、進度列、重複行造成的長度：整理後整段給，不存檔', async ($, on) => {
    const noisy = `${'\x1b[32mdownloading\x1b[0m 10%\r20%\r100%\n'.repeat(1)}${'same warning line\n'.repeat(900)}done`
    const { written } = engine(on, {}, { stdout: noisy })
    const r = await bash($, 'npm install')
    expect(r.result.stdout).toBe('100%\nsame warning line\n[previous line repeated 899 more times]\ndone')
    expect(written.size).toBe(0)
  })

  test('不動：失敗的指令、短輸出、head／tail 收尾、背景執行', async ($, on) => {
    engine(on, {}, { stdout: testLog, isError: true })
    const r = await bash($, 'npm test')
    expect(r.isError).toBe(true)
    expect(r.text).toContain('FAIL src/login.test.ts')
  })
  test('不動：head 收尾的指令', async ($, on) => {
    engine(on, {}, { stdout: testLog })
    expect((await bash($, 'npm test 2>&1 | tail -n 900')).result.stdout).toBe(testLog)
  })
  test('Claude Code 另存的長輸出：從全文挑重點，不只給開頭預覽', async ($, on) => {
    engine(on, { '/x': testLog }, { stdout: testLog.slice(0, 2000), extra: { persistedOutputPath: '/x' } })
    const r = await bash($, 'npm test')
    expect(r.result.stdout).toContain('[context-guard]')
    expect(r.result.stdout).toContain('FAIL src/login.test.ts')
    expect(r.result.persistedOutputPath).toBeUndefined()
  })

  test('不動：AI 刻意讀檔（sed -n、多個檔案的 cat、迴圈讀檔）', async ($, on) => {
    engine(on, {}, { stdout: testLog })
    for (const c of ["sed -n '1,900p' a.ts", 'cat a.ts b.ts c.ts', 'for f in a b; do cat $f; done', 'cd src && sed -n 5,600p x.ts', 'git show HEAD:src/a.ts'])
      expect((await bash($, c)).result.stdout).toBe(testLog)
  })

  test('grep 結果：先列每個檔案幾筆', async ($, on) => {
    const hits = Array.from({ length: 600 }, (_, i) => `src/file${i % 30}.ts:${i + 1}:  const token = getToken(user, ${i})`).join('\n')
    engine(on, {}, { stdout: hits })
    const out: string = (await bash($, 'rg -n getToken src')).result.stdout
    expect(out).toMatch(/600 matching lines in 30 files:/)
    expect(out).toMatch(/src\/file0\.ts: 20/)
  })

  test('同一個指令再跑：給全文', async ($, on) => {
    engine(on, {}, { stdout: testLog })
    expect((await bash($, 'npm test')).result.stdout).not.toBe(testLog)
    expect((await bash($, 'npm test')).result.stdout).toBe(testLog)
  })

  test('存檔失敗：不縮，避免指向不存在的檔案', async ($, on) => {
    engine(on, {}, { stdout: testLog, scratch: 'broken' })
    expect((await bash($, 'npm test')).result.stdout).toBe(testLog)
  })

  test('沒有 scratchpad：存到暫存資料夾', async ($, on) => {
    const { written } = engine(on, {}, { stdout: testLog, scratch: null })
    await bash($, 'npm test')
    expect([...written.keys()][0]).toMatch(/^\/tmp\/agentmanners-context-guard\/s1\/output-/)
  })

  test('git diff：30 KB 以內不縮', async ($, on) => {
    const diff = ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1 +1 @@', ...Array.from({ length: 300 }, (_, i) => `+added line number ${i}`)].join('\n')
    engine(on, {}, { stdout: diff })
    expect((await bash($, 'git diff')).result.stdout).toBe(diff)
  })

  test('JSON：給結構，不逐行切', async ($, on) => {
    const json = JSON.stringify({ items: Array.from({ length: 400 }, (_, i) => ({ id: i, name: `item ${i}`, tags: ['a', 'b'] })), total: 400 }, null, 2)
    engine(on, {}, { stdout: json })
    const out: string = (await bash($, 'curl -s https://api.example.com/items')).result.stdout
    expect(out).toMatch(/\.items: array\[400\]/)
    expect(out).toMatch(/\.items\[0\]\.name: "item 0"/)
    expect(out).toMatch(/\.total: 400/)
    expect(out).toMatch(/jq/)
  })

  test('設定的 MCP 工具：縮，但留下可以操作的元素 ref', { options: { mcpServers: 'playwright' } }, async ($, on) => {
    const snapshot = [
      ...Array.from({ length: 500 }, (_, i) => `- generic [ref=g${i}]: decorative text block number ${i}`),
      '- button "Sign in" [ref=e42]',
      '- textbox "Email" [ref=e43]',
    ].join('\n')
    engine(on, {}, { mcpText: snapshot })
    const r: any = await $.tool.call({ tool: 'mcp__playwright__browser_snapshot' } as any)
    expect(r.content?.[0]?.text ?? r.text).toMatch(/button "Sign in" \[ref=e42\]/)
    expect(bytes(r.content?.[0]?.text ?? r.text)).toBeLessThan(bytes(snapshot) / 2)
  })

  test('codegraph 與沒設定的 MCP：不動', async ($, on) => {
    const long = big(900)
    engine(on, {}, { mcpText: long })
    const a: any = await $.tool.call({ tool: 'mcp__codegraph__codegraph_explore', query: 'x' } as any)
    const b: any = await $.tool.call({ tool: 'mcp__supabase__list_tables' } as any)
    expect(a.text).toBe(long)
    expect(b.text).toBe(long)
  })

  test('關掉 trimOutput：長輸出照原樣', { options: { trimOutput: false } }, async ($, on) => {
    engine(on, {}, { stdout: testLog })
    expect((await bash($, 'npm test')).result.stdout).toBe(testLog)
  })

  test('關掉 readGuard：大檔照讀', { options: { readGuard: false } }, async ($, on) => {
    const { ran } = engine(on, { '/repo/a.ts': code })
    await read($, 'a.ts')
    expect(ran).toEqual(['a.ts'])
  })
})

describe('純函式', () => {
  test('錯誤行：抓得到常見錯誤，不把「0 errors」當錯誤', () => {
    for (const l of ['error TS2322: Type', 'FAIL src/a.test.ts', 'npm ERR! code E404', 'Traceback (most recent call last):', 'panic: runtime error', 'not ok 3 - adds']) expect(isErrorLine(l)).toBe(true)
    for (const l of ['Found 0 errors.', 'no errors', 'compiled successfully', 'failed: 0']) expect(isErrorLine(l)).toBe(false)
  })

  test('錯誤在中間、預算很小：第一個錯誤一定留下', () => {
    const lines = [...Array.from({ length: 2000 }, (_, i) => `line ${i}`), 'Error: the real cause', ...Array.from({ length: 2000 }, (_, i) => `tail ${i}`)]
    const out = pick(lines, { budget: 600 })
    expect(out).toContain('Error: the real cause')
  })

  test('cleanLines：去色碼、進度列只留最後一段、行數不變', () => {
    expect(cleanLines('\x1b[31mred\x1b[0m\n10%\r50%\r100%\nend\n')).toEqual(['red', '100%', 'end'])
    expect(tidy('a\n\n\n\nb')).toBe('a\n\nb')
  })

  test('diffDigest：列出每個檔案的增刪行數，放不下的標出來', () => {
    const file = (n: string, k: number) => [`diff --git a/${n} b/${n}`, `--- a/${n}`, `+++ b/${n}`, '@@ -1 +1 @@', ...Array.from({ length: k }, (_, i) => `+line ${i}`)]
    const out = diffDigest([...file('small.ts', 3), ...file('huge.ts', 3000)], 2000) as string
    expect(out).toMatch(/small\.ts {2}\+3 -0/)
    expect(out).toMatch(/huge\.ts {2}\+3000 -0/)
    expect(out).toMatch(/not shown: huge\.ts/)
  })

  test('jsonShape：不是 JSON 回 undefined', () => {
    expect(jsonShape('hello')).toBeUndefined()
    expect(jsonShape('[1,2]')).toBe('.: array[2]\n[0]: 1')
  })

  test('dumpedFiles：只抓一次印出整檔的指令', () => {
    expect(dumpedFiles('cat a.log')).toEqual(['a.log'])
    expect(dumpedFiles('cat -n a.log && less b.txt')).toEqual(['a.log', 'b.txt'])
    expect(dumpedFiles('cat a.log | grep x')).toEqual([])
    expect(dumpedFiles('cat a.log > b.log')).toEqual([])
    expect(dumpedFiles('cat $F')).toEqual([])
    expect(dumpedFiles('cat *.log')).toEqual([])
  })

  test('isFileView：讀檔指令 vs 產生輸出的指令', () => {
    for (const c of ['cat a b', "sed -n '1,5p' x", 'cd d && awk 1 x', 'for f in *; do nl $f; done', 'git show HEAD~1:a.ts', 'cd src && cat a.ts 2>&1', 'echo --- && cat a b']) expect(isFileView(c)).toBe(true)
    for (const c of ['npm test', 'git show HEAD', 'rg -n catalog src', 'ls -la', 'npx concat']) expect(isFileView(c)).toBe(false)
    // 先看腳本再執行：輸出主要是執行的結果，照常縮減
    for (const c of ['cat ./inventory.sh; echo ---; ./inventory.sh', 'cat build.sh && ./build.sh 2>&1', 'cat package.json | head -5; npm test']) expect(isFileView(c)).toBe(false)
  })

  test('grepDigest：不是 grep 格式回 undefined', () => {
    expect(grepDigest(Array.from({ length: 50 }, (_, i) => `plain line ${i}`), 1000)).toBeUndefined()
  })

  test('isExempt：指示檔、記憶、圖片', () => {
    for (const p of ['/r/CLAUDE.md', '/r/AGENTS.md', '/r/skills/x/SKILL.md', '/Users/a/.claude/projects/p/memory/x.md', '/r/a.png', '/r/doc.pdf']) expect(isExempt(p)).toBe(true)
    expect(isExempt('/r/src/a.ts')).toBe(false)
  })

  test('outline：超過上限時說還有幾個', () => {
    const text = Array.from({ length: 70 }, (_, i) => `function f${i}() {}`).join('\n')
    const out = outline(text, 60)
    expect(out.length).toBe(61)
    expect(out[60]).toBe('  … 10 more')
  })
})
