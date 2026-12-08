// 讀 Claude Code 的對話紀錄（<設定資料夾>/projects/<專案>/<對話 id>.jsonl），每個檔整理成一筆對話摘要。
// 只取報表需要的：時間、資料夾、標題、你發了幾則、Token、跑過的 Bash 指令、有沒有改檔。不讀也不存回答內容。
import type { EngineInterface } from 'claude-code'

import { dayKey } from './stats'

export type Session = {
  id: string
  cwd: string
  day: string // 第一則訊息那天
  start: number
  end: number
  title: string
  prompts: number // 你發了幾則（輪數）
  tokIn: number
  tokOut: number
  edited: boolean
  commands: string[] // 跑過的 Bash 指令
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const CHUNK = 4 * 1024 * 1024 - 4096 // $.fs.read 一次最多 4 MiB

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
type Block = { type?: string; name?: string; input?: { command?: unknown } }
type Row = {
  type?: string
  timestamp?: string
  cwd?: string
  sessionId?: string
  isMeta?: boolean
  isSidechain?: boolean
  aiTitle?: string
  message?: { id?: string; content?: unknown; usage?: Usage }
}

// 一則你打的訊息：純文字、不是系統補的、不是斜線指令的紀錄（<command-name>…）
function promptText(r: Row): string | null {
  if (r.type !== 'user' || r.isMeta || r.isSidechain) return null
  const c = r.message?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) && c.every((b: Block) => b?.type === 'text') ? c.map((b: { text?: string }) => b.text ?? '').join('\n') : null
  if (text === null) return null
  const t = text.trim()
  return t === '' || t.startsWith('<') ? null : t
}

export function parseSession(text: string, fallbackId: string): Session | null {
  const s: Session = { id: fallbackId, cwd: '', day: '', start: 0, end: 0, title: '', prompts: 0, tokIn: 0, tokOut: 0, edited: false, commands: [] }
  const seen = new Set<string>()
  let firstPrompt = ''
  let aiTitle = ''
  for (const line of text.split('\n')) {
    // 先用字串篩掉大部分用不到的紀錄，省下 JSON.parse
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"type":"ai-title"')) continue
    let r: Row
    try {
      r = JSON.parse(line) as Row
    } catch {
      continue // 寫到一半的最後一行
    }
    if (r.type === 'ai-title') {
      if (typeof r.aiTitle === 'string' && r.aiTitle.trim()) aiTitle = r.aiTitle.trim()
      continue
    }
    if (r.type !== 'user' && r.type !== 'assistant') continue
    if (!s.cwd && typeof r.cwd === 'string') s.cwd = r.cwd
    if (typeof r.sessionId === 'string' && s.id === fallbackId) s.id = r.sessionId
    const at = r.timestamp ? Date.parse(r.timestamp) : NaN
    if (r.type === 'user') {
      const p = promptText(r)
      if (p === null) continue
      s.prompts += 1
      if (!firstPrompt) firstPrompt = p
      if (Number.isFinite(at)) {
        if (!s.start) s.start = at
        s.end = Math.max(s.end, at)
      }
      continue
    }
    // AI 的回覆：同一則回覆會拆成好幾行紀錄，用 message.id 去重，Token 才不會重複算
    if (Number.isFinite(at) && s.start) s.end = Math.max(s.end, at)
    const m = r.message
    if (m?.usage && m.id && !seen.has(m.id)) {
      seen.add(m.id)
      const u = m.usage
      s.tokIn += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      s.tokOut += u.output_tokens ?? 0
    }
    if (Array.isArray(m?.content)) {
      for (const b of m.content as Block[]) {
        if (b?.type !== 'tool_use' || !b.name) continue
        if (EDIT_TOOLS.has(b.name)) s.edited = true
        if (b.name === 'Bash' && typeof b.input?.command === 'string') s.commands.push(b.input.command)
      }
    }
  }
  if (s.prompts === 0 || !s.start) return null // 只有 /clear 之類、沒有真的問過問題
  s.day = dayKey(s.start)
  s.title = oneLine(aiTitle || firstPrompt)
  return s
}

// 標題縮成一行，最多 30 個字
export function oneLine(text: string, max = 30): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return [...t].length > max ? `${[...t].slice(0, max - 1).join('')}…` : t
}

// 讀整個檔案：超過 4 MiB 的分段讀
async function readWhole($: EngineInterface, path: string, size: number): Promise<string> {
  if (size <= CHUNK) return String(await $.fs.read(path))
  let out = ''
  for (let offset = 0; offset < size; offset += CHUNK) out += String(await $.fs.read(path, { offset, length: CHUNK }))
  return out
}

// 修改時間在 sinceMs 之後的對話紀錄，每個整理成一筆摘要；讀不到的檔案略過
export async function loadSessions($: EngineInterface, projectsDir: string, sinceMs: number): Promise<Session[]> {
  const out: Session[] = []
  const projects = await $.fs.list(projectsDir).catch(() => [])
  for (const p of projects) {
    if (p.kind !== 'dir') continue
    const dir = `${projectsDir}/${p.name}`
    const files = await $.fs.list(dir).catch(() => [])
    for (const f of files) {
      if (f.kind !== 'file' || !f.name.endsWith('.jsonl') || f.mtimeMs < sinceMs) continue
      const text = await readWhole($, `${dir}/${f.name}`, f.size).catch(() => null)
      const s = text === null ? null : parseSession(text, f.name.replace(/\.jsonl$/, ''))
      if (s) out.push(s)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}
