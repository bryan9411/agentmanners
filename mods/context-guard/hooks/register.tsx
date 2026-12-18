// context-guard：大東西不要整包進 AI 的上下文。終端機與桌面版的 Code 分頁都會生效：
//   read.ts   讀檔守門：整份讀大檔（Read、cat、jq .）先擋下，給檔案大小與大綱（用 shell.ts 拆解指令）
//   trim.ts   輸出縮減：Bash 與指定 MCP 工具的長輸出，先整理、再挑重點，全文存檔
//   ai-runs.ts AI 測試守門：要啟動其他 AI 對話（claude -p）時，單次的第一次放行，其他都先問使用者
//   stats.ts  記帳給 am-report（共用檔）
// 不加任何工具或系統提示，開著不增加固定的 token 成本。
import type { EngineInterface, Register } from 'claude-code'

import { aiRuns, CHOICES, denyAiRuns, hasLoop, launchesInScript, makeRecipe, npmScript, questionFor } from './ai-runs'
import { denyText, dumpedFiles, isExempt, isFileView, isNamedByUser, isSearchOnly, outline } from './read'
import { parseShell } from './shell'
import { tallyAll } from './stats'
import { bytes, cleanLines, diffDigest, grepDigest, hintWords, isErrorLine, jsonShape, kb, pick, tidy } from './trim'

const MAX_SCAN = 2 * 1024 * 1024 // 做大綱最多讀這麼多
const MAX_SCRIPT = 256 * 1024 // 找 AI 啟動指令時，腳本最多讀這麼多
const MAX_LOOKUPS = 20 // 一個指令最多查幾個腳本、幾個 npm／make 工作
const MAX_TASK_DEPTH = 3 // npm run a 裡又呼叫 npm run b，最多往下查幾層
const DIFF_TRIGGER = 32 * 1024 // git diff／show 要拿來審查，門檻放寬
const DIFF_BUDGET = 12 * 1024
const STDERR_WHOLE = 2 * 1024 // stderr 在這以內整段保留
// 一律不縮：輸出本身就有上限、而且是要拿來改程式的原始碼
const NEVER_TRIM_SERVERS = /codegraph/i
// Playwright／瀏覽器工具裡可以操作的元素，AI 要用 ref 點擊或填寫
const INTERACTIVE = /\[ref=[^\]]+\]/

type BashResult = {
  stdout: string
  stderr: string
  interrupted?: boolean
  isImage?: boolean
  backgroundTaskId?: string
  persistedOutputPath?: string
  structuredContent?: unknown[]
}

// 只放在記憶體；重新載入 mod 時從頭來過
type Memory = {
  prompt: string // 使用者最後一句話
  deniedOnce: Set<string> // 這一輪擋過的檔案：再要一次就放行
  aiRuns: 'first' | 'ask' | 'allowed' // 啟動其他 AI：還沒啟動過、每次都問、使用者允許整段對話
  trimmed: Set<string> // 縮過的指令（資料夾 + 指令）：同一個指令再跑就給全文
  seq: number
}

type Shrink = { limit: number; budget: number; hints: string[]; isDiff: boolean; label: string; keep?: RegExp }

export const register: Register = (on, options) => {
  const isReadGuard = options.readGuard !== false
  const isTrim = options.trimOutput !== false
  const readLimit = kbOption(options.readLimitKb, 16)
  const trigger = kbOption(options.trimKb, 8)
  const servers = String(options.mcpServers ?? '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
  const mem: Memory = { prompt: '', deniedOnce: new Set(), aiRuns: 'first', trimmed: new Set(), seq: 0 }

  on('prompt.submit', async ($, e, next) => {
    mem.prompt = e.text ?? ''
    mem.deniedOnce.clear()
    return next(e)
  }).catch(($, e, next) => next(e))

  if (isReadGuard) {
    on('tool.call', { tool: 'Read' }, async ($, e, next) => {
      if (e.offset !== undefined || e.limit !== undefined || e.pages || e.allow_large) return next(e)
      const why = await guard($, mem, e.file_path, 'Read', readLimit)
      return why === undefined ? next(e) : { deny: why }
    }).catch(($, e, next) => next(e))
  }

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (isReadGuard) {
      for (const f of dumpedFiles(e.command)) {
        const why = await guard($, mem, f, 'Bash', readLimit)
        if (why !== undefined) return { deny: why }
      }
    }
    if (mem.aiRuns !== 'allowed') {
      const why = await guardAi($, mem, e.command)
      if (why !== undefined) return { deny: why }
    }
    const r = await next(e)
    if (!isTrim || r.deny !== undefined || r.isError) return r
    const res = r.result as BashResult | undefined
    if (!res || typeof res.stdout !== 'string' || typeof res.stderr !== 'string') return r
    if (res.interrupted || res.isImage || res.backgroundTaskId || res.structuredContent) return r
    if (isBounded(e.command) || isFileView(e.command)) return r
    // Claude Code 另存的長輸出只給 AI 開頭 2KB 預覽，錯誤常在後面：改從全文挑重點
    const stdout = (await persisted($, res)) ?? res.stdout
    const isDiff = DIFF_COMMAND.test(e.command)
    const limit = isDiff ? Math.max(DIFF_TRIGGER, trigger) : trigger
    const before = bytes(stdout) + bytes(res.stderr)
    if (before <= limit) return r
    const key = `${await $.session.cwd().catch(() => '')}\n${e.command}`
    if (mem.trimmed.has(key)) {
      await tallyAll($, 'context-guard', { rerun: 1 })
      return r
    }
    const hints = hintWords(e.description, mem.prompt)
    const out = await shrink($, mem, stdout, { limit, budget: isDiff ? DIFF_BUDGET : Math.round(trigger / 2), hints, isDiff, label: 'stdout' })
    const err = await shrink($, mem, res.stderr, { limit: STDERR_WHOLE, budget: Math.round(trigger / 4), hints, isDiff: false, label: 'stderr' })
    if (out === undefined || err === undefined) return r // 存檔失敗：不縮，避免指向不存在的檔案
    const after = bytes(out) + bytes(err)
    if (after >= before) return r
    mem.trimmed.add(key)
    await tallyAll($, 'context-guard', { trimmed: 1, savedKb: Math.round((before - after) / 1024) })
    return { result: { ...res, stdout: out, stderr: err, persistedOutputPath: undefined }, context: r.context } as typeof r
  }).catch(($, e, next) => next(e))

  // MCP 工具（只處理設定裡列的伺服器）：要在 tool.run 才能換掉 AI 讀到的內容
  on('tool.run', async ($, e, next) => {
    const server = /^mcp__(.+?)__/.exec(e.tool)?.[1]?.toLowerCase()
    if (!isTrim || !server || NEVER_TRIM_SERVERS.test(server) || !servers.some(s => server.includes(s))) return next(e)
    const r = await next(e)
    if (r.deny !== undefined || r.isError || typeof r.text !== 'string' || hasNonText(r.result)) return r
    const before = bytes(r.text)
    if (before <= trigger) return r
    const text = await shrink($, mem, r.text, { limit: trigger, budget: Math.round(trigger / 2), hints: hintWords(mem.prompt), isDiff: false, label: 'result', keep: INTERACTIVE })
    if (text === undefined || bytes(text) >= before) return r
    await tallyAll($, 'context-guard', { trimmed: 1, savedKb: Math.round((before - bytes(text)) / 1024) })
    return { result: r.result, content: [{ type: 'text', text }], context: r.context } as typeof r
  }).catch(($, e, next) => next(e))
}

const DIFF_COMMAND = /^\s*git\s+(?:-C\s+\S+\s+)?(?:diff|show)\b|^\s*git\s+(?:-C\s+\S+\s+)?log\b.*\s(?:-p|--patch)\b/

// AI 測試守門：要擋就回傳給 AI 的說明，放行回傳 undefined
async function guardAi($: EngineInterface, mem: Memory, command: string): Promise<string | undefined> {
  const kind = await aiKind($, command)
  if (kind === 'none') return undefined
  if (kind === 'single' && mem.aiRuns === 'first') {
    mem.aiRuns = 'ask'
    return undefined
  }
  // 關掉視窗或沒有人可以問（claude -p）會丟例外；自己打字回答不算同意
  const answer = await $.ui.ask(questionFor(command, kind === 'batch'), { options: Object.values(CHOICES), header: '額度保護' }).catch(() => null)
  if (answer !== CHOICES.once && answer !== CHOICES.session) return denyAiRuns(answer !== null)
  mem.aiRuns = answer === CHOICES.session ? 'allowed' : 'ask'
  return undefined
}

// 指令會不會啟動其他 AI 對話、會不會啟動多次
async function aiKind($: EngineInterface, command: string): Promise<'none' | 'single' | 'batch'> {
  const count = await countAi($, command, [await $.session.cwd()], 0)
  return count > 1 ? 'batch' : count === 1 ? 'single' : 'none'
}

// 大約啟動幾次，2 代表可能多次；腳本檔、package.json、Makefile 要讀內容才知道，讀不到就當作不會
async function countAi($: EngineInterface, command: string, from: string[], depth: number): Promise<number> {
  const { launches, isBatch, scripts, tasks, dirs } = aiRuns(command)
  if (isBatch) return 2
  const folders = [...from, ...dirs.map(d => absolute(d, from[0] ?? ''))]
  const read = async (path: string) => {
    const text = await $.fs.read(path, { offset: 0, length: MAX_SCRIPT }).catch(() => '')
    return typeof text === 'string' ? text : ''
  }
  let count = launches
  for (const s of scripts.slice(0, MAX_LOOKUPS)) {
    for (const path of new Set(folders.map(f => absolute(s, f)))) {
      const text = await read(path)
      if (!launchesInScript(text)) continue
      count += hasLoop(text) || hasLoop(command) ? 2 : 1
      break
    }
    if (count > 1) return 2
  }
  if (depth >= MAX_TASK_DEPTH) return count
  for (const t of tasks.slice(0, MAX_LOOKUPS)) {
    for (const f of new Set(folders.map(x => (t.dir === undefined ? x : absolute(t.dir, x))))) {
      let body = ''
      for (const file of t.tool === 'npm' ? ['package.json'] : ['GNUmakefile', 'makefile', 'Makefile']) {
        const text = await read(`${f}/${file}`)
        body = t.tool === 'npm' ? npmScript(text, t.name) : makeRecipe(text, t.name)
        if (body !== '') break
      }
      const inner = body === '' ? 0 : await countAi($, body, [f], depth + 1)
      if (inner === 0) continue
      count += hasLoop(command) ? 2 : inner
      break
    }
    if (count > 1) return 2
  }
  return count
}

// 讀檔守門：要擋就回傳給 AI 的說明，放行回傳 undefined
async function guard($: EngineInterface, mem: Memory, raw: string, via: 'Read' | 'Bash', readLimit: number): Promise<string | undefined> {
  const cwd = await $.session.cwd()
  const path = absolute(raw, cwd)
  if (isExempt(path) || isNamedByUser(path, mem.prompt) || isNamedByUser(raw, mem.prompt)) return undefined
  const st = await $.fs.stat(path).catch(() => undefined)
  if (!st || st.kind !== 'file' || st.size <= readLimit) return undefined
  if (mem.deniedOnce.has(path)) {
    mem.deniedOnce.delete(path)
    await tallyAll($, 'context-guard', { readAllowed: 1 })
    return undefined
  }
  mem.deniedOnce.add(path)
  const text = await $.fs.read(path, { offset: 0, length: Math.min(st.size, MAX_SCAN) }).catch(() => '')
  const body = typeof text === 'string' ? text : ''
  const root = await $.session.root().catch(() => cwd)
  const hasCodegraph = await $.fs.exists(`${root}/.codegraph`).catch(() => false)
  const count = body.split('\n').length
  const lines = st.size > MAX_SCAN ? `${count}+` : String(count)
  const searchOnly = isSearchOnly(path)
  await tallyAll($, 'context-guard', { readBlocked: 1 })
  return denyText({ path: raw, size: st.size, lines, outline: searchOnly ? [] : outline(body), isSearchOnly: searchOnly, hasCodegraph }, via)
}

// 一段輸出：整理後放得下就整段給；放不下就存全文、給重點。存檔失敗回 undefined
async function shrink($: EngineInterface, mem: Memory, text: string, o: Shrink): Promise<string | undefined> {
  if (text === '') return ''
  const neat = tidy(text)
  if (bytes(neat) <= o.limit) return neat
  const lines = cleanLines(text)
  const file = await save($, mem, lines.join('\n'))
  if (file === undefined) return undefined
  const errors = lines.filter(isErrorLine).length
  const body = (o.isDiff && diffDigest(lines, o.budget)) || jsonDigest(neat, lines, o.budget) || grepDigest(lines, o.budget, o.hints) || pick(lines, { budget: o.budget, hints: o.hints, keep: o.keep })
  const head = [
    `[context-guard] ${o.label} was ${kb(bytes(text))} / ${lines.length} lines${errors ? `, ${errors} lines look like errors` : ''}; showing the parts most likely needed.`,
    `Full text (same line numbers): ${file}`,
    `Read more with: sed -n 'A,Bp' ${file}   or   rg -n '<pattern>' ${file}`,
  ]
  return `${head.join('\n')}\n\n${body}`
}

function jsonDigest(neat: string, lines: string[], budget: number): string | undefined {
  const shape = jsonShape(neat)
  if (shape === undefined) return undefined
  const start = pick(lines.slice(0, 40), { budget: Math.round(budget / 3) })
  return `JSON structure (path: type):\n${shape}\n\nStart of the JSON:\n${start}\n\nQuery it with jq instead of reading it whole.`
}

// 全文存到這個對話的 scratchpad；沒有 scratchpad 就放暫存資料夾
async function save($: EngineInterface, mem: Memory, text: string): Promise<string | undefined> {
  try {
    const info = await $.session.info()
    let dir = info.scratchpadDir ? `${info.scratchpadDir}/context-guard` : undefined
    if (!dir) {
      const tmp = ((await $.env.get('TMPDIR').catch(() => undefined)) ?? '/tmp').replace(/\/+$/, '')
      dir = `${tmp}/agentmanners-context-guard/${await $.session.id()}`
    }
    const path = `${dir}/output-${await $.clock.now()}-${++mem.seq}.txt`
    await $.fs.write(path, text)
    return path
  } catch {
    return undefined
  }
}

// Claude Code 另存的全文；比 stdout 長才用（stdout 只是預覽時），讀不到回 undefined
async function persisted($: EngineInterface, res: BashResult): Promise<string | undefined> {
  if (!res.persistedOutputPath) return undefined
  const full = await $.fs.read(res.persistedOutputPath).catch(() => undefined)
  return typeof full === 'string' && bytes(full) > bytes(res.stdout) ? full : undefined
}

function kbOption(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return (Number.isFinite(n) && n > 0 ? n : fallback) * 1024
}

function absolute(path: string, cwd: string): string {
  if (path.startsWith('/') || path.startsWith('~/')) return path // ~ 交給 fs.stat；讀不到就放行
  return `${cwd.replace(/\/+$/, '')}/${path.replace(/^\.\//, '')}`
}

// 指令自己限制了輸出量：最後一段是 head、tail、wc
function isBounded(command: string): boolean {
  return parseShell(command).some(p => p.length > 1 && /^(?:head|tail|wc)$/.test(p[p.length - 1]?.words[0]?.text ?? ''))
}

// MCP 結果裡有圖片之類的非文字內容：不動，避免弄丟
function hasNonText(result: unknown): boolean {
  const content = (result as { content?: unknown } | null)?.content
  return Array.isArray(content) && content.some(b => (b as { type?: string })?.type !== 'text')
}
