// 邊界情況提醒：工具是假的，只看第幾次修改有附上清單、附的是哪一側。
import { describe, expect, test } from 'claude-code/testing'

import { checklist, sidesOf } from '../hooks/edges'

const MESSAGES = [{ role: 'user', text: 'hi', toolUses: [] }]

function engine(on: any, opts: { isError?: boolean; deny?: string; context?: string[] } = {}) {
  on('tool.call', () => {
    if (opts.deny) return { deny: opts.deny }
    if (opts.isError) return { isError: true, result: 'failed', text: 'failed' }
    return { result: { ok: true }, text: 'ok', ...(opts.context ? { context: opts.context } : {}) }
  })
  on('session.root', () => ({ value: '/tests/repo' }))
  on('session.start', () => ({ cwd: '/tests/repo' }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('session.compact', (_$: any, e: any) => (e.instructions === 'skip' ? { skip: 'no' } : { messages: MESSAGES }))
}

const edit = async ($: any, path: string, more: Record<string, unknown> = {}) => {
  const r = await $.tool.call({ tool: 'Edit', file_path: `/tests/repo/${path}`, old_string: 'a', new_string: 'b', ...more } as any)
  return ((r.context ?? []) as string[]).join('\n')
}

describe('判斷前端或後端', () => {
  test('看副檔名和資料夾', () => {
    expect(sidesOf('src/pages/Check.tsx')).toEqual(['ui'])
    expect(sidesOf('src/App.vue')).toEqual(['ui'])
    expect(sidesOf('resources/views/check.blade.php')).toEqual(['ui'])
    expect(sidesOf('src/hooks/useCheck.ts')).toEqual(['ui'])
    expect(sidesOf('app/Http/Controllers/CheckController.php')).toEqual(['server'])
    expect(sidesOf('main.go')).toEqual(['server'])
    expect(sidesOf('app/api/check/route.ts')).toEqual(['server'])
    expect(sidesOf('server.js')).toEqual(['server'])
  })

  test('分不出來就兩邊都給', () => {
    expect(sidesOf('src/lib/check.ts')).toEqual(['ui', 'server'])
    expect(sidesOf('src/pages/api/check.ts')).toEqual(['ui', 'server'])
  })

  test('文件、設定、樣式、測試不提醒', () => {
    for (const f of ['README.md', 'package.json', 'src/a.css', 'vite.config.ts', 'src/a.d.ts', 'src/a.test.ts', 'tests/a.py', 'test_a.py', '']) {
      expect(sidesOf(f)).toEqual([])
    }
  })
})

describe('清單內容', () => {
  test('只有改到的那一側；開頭說明是誰附的', () => {
    const ui = checklist(['ui'])
    expect(ui).toContain('[edge-guard]')
    expect(ui).toContain('no matching record, check your input')
    expect(ui).not.toContain('Server:')
    expect(checklist(['server'])).not.toContain('UI:')
    expect(ui.split('\n').filter(l => l.startsWith('- '))).toHaveLength(10)
  })
})

describe('什麼時候附上', () => {
  test('每一側只給一次', async ($, on) => {
    engine(on)
    expect(await edit($, 'src/pages/Check.tsx')).toContain('UI:')
    expect(await edit($, 'src/pages/Other.tsx')).toBe('')
    const server = await edit($, 'app/api/check/route.ts')
    expect(server).toContain('Server:')
    expect(server).not.toContain('UI:')
    expect(await edit($, 'src/lib/check.ts')).toBe('')
  })

  test('保留工具原本的結果和其他 mod 附的內容', async ($, on) => {
    engine(on, { context: ['from another mod'] })
    const r = await $.tool.call({ tool: 'Edit', file_path: '/tests/repo/main.go', old_string: 'a', new_string: 'b' } as any) as any
    expect(r.result).toEqual({ ok: true })
    expect(r.context[0]).toBe('from another mod')
    expect(r.context[1]).toContain('[edge-guard]')
  })

  test('子代理各自再給一次', async ($, on) => {
    engine(on)
    await edit($, 'main.go')
    expect(await edit($, 'main.go', { agentId: 'a1' })).toContain('Server:')
    expect(await edit($, 'main.go', { agentId: 'a1' })).toBe('')
  })

  test('壓縮後再給一次；取消的壓縮和預先計算不算', async ($, on) => {
    engine(on)
    await edit($, 'main.go')
    await $.session.compact({ trigger: 'precompute', messages: MESSAGES } as any)
    await $.session.compact({ trigger: 'manual', instructions: 'skip', messages: MESSAGES } as any)
    expect(await edit($, 'main.go')).toBe('')
    await $.session.compact({ trigger: 'auto', messages: MESSAGES } as any)
    expect(await edit($, 'main.go')).toContain('Server:')
  })

  test('專案外的檔案、只讀檔不提醒，也不算給過', async ($, on) => {
    engine(on)
    const outside = await $.tool.call({ tool: 'Write', file_path: '/tmp/a.py', content: 'x' } as any) as any
    expect(outside.context ?? []).toEqual([])
    const read = await $.tool.call({ tool: 'Read', file_path: '/tests/repo/main.go' } as any) as any
    expect(read.context ?? []).toEqual([])
    expect(await edit($, 'main.go')).toContain('Server:')
  })

  test('修改失敗不提醒', async ($, on) => {
    engine(on, { isError: true })
    expect(await edit($, 'main.go')).toBe('')
  })

  test('修改被擋下不提醒', async ($, on) => {
    engine(on, { deny: 'no' })
    expect(await edit($, 'main.go')).toBe('')
  })
})
