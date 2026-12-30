// edge-guard：AI 在對話裡第一次改到前端或後端程式時，把對應的邊界情況清單附在那次修改的結果後面。
// 只提醒，不擋任何操作。每個對話、每一側給一次；子代理看不到主對話的內容，所以各自再給一次。
import type { EngineInterface, Register } from 'claude-code'

import { checklist, sidesOf, type Side } from './edges'

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const MAIN = 'main'

// 專案外的檔案（筆記、暫存腳本）不提醒，回傳空字串
async function relativePath($: EngineInterface, path: string): Promise<string> {
  const root = (await $.session.root()).replace(/\/+$/, '')
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : ''
}

export const register: Register = on => {
  const given = new Map<string, Set<Side>>()

  on('session.start', async ($, e, next) => {
    given.clear()
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    given.clear()
    return next(e)
  }).catch(($, e, next) => next(e))

  // 壓縮後清單可能不在摘要裡，下次改程式再給一次；precompute 只是預先計算，對話還沒變
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.trigger !== 'precompute' && result.skip === undefined) given.delete(e.agentId ?? MAIN)
    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (!EDIT_TOOLS.has(e.tool) || result.deny !== undefined || result.isError) return result

    const input = e as { file_path?: unknown; notebook_path?: unknown }
    const path = input.file_path ?? input.notebook_path
    if (typeof path !== 'string') return result

    const relative = await relativePath($, path).catch(() => '')
    const loop = e.agentId ?? MAIN
    const seen = given.get(loop) ?? new Set<Side>()
    const sides = sidesOf(relative).filter(s => !seen.has(s))
    if (!sides.length) return result

    given.set(loop, new Set([...seen, ...sides]))
    return { ...result, context: [...(result.context ?? []), checklist(sides)] }
  }).catch(($, e, next) => next(e))
}
