// 讀檔守門：整份讀進一個大檔之前擋下，告訴 AI 檔案多大、大綱在哪幾行，讓它只讀需要的那段。
// 判斷只看路徑與大小；指令拆解用 shell.ts。實際讀檔、記錄擋過哪些檔案在 register.tsx。
import { parseShell, UNKNOWN } from './shell'

const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? p

// 一律整份放行：給 AI 的指示檔、記憶與規則
const INSTRUCTION_NAMES = /^(?:CLAUDE(?:\.local)?\.md|AGENTS\.md|GEMINI\.md|SKILL\.md|MEMORY\.md|\.cursorrules|copilot-instructions\.md)$/i
const INSTRUCTION_DIRS = /\/\.claude\/(?:projects\/[^/]+\/memory|rules|skills|agents|commands)\/|\/\.cursor\/rules\//
// Read 另外處理、不是一行一行文字的檔案
const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|svg|pdf|ipynb|zip|gz|tgz|wasm|woff2?|ttf|mp[34]|mov)$/i
// 只用搜尋就好的檔案：lockfile、壓縮過的程式、source map
const SEARCH_ONLY = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock)$|\.min\.(?:js|css)$|\.map$/

export function isExempt(path: string): boolean {
  return INSTRUCTION_NAMES.test(base(path)) || INSTRUCTION_DIRS.test(path) || NOT_TEXT.test(path)
}

export const isSearchOnly = (path: string) => SEARCH_ONLY.test(path)

// 使用者這一輪點名的檔案：訊息裡出現檔名（含副檔名）或路徑
export function isNamedByUser(path: string, prompt: string): boolean {
  const name = base(path)
  return prompt !== '' && (prompt.includes(path) || (name.includes('.') && name.length >= 4 && prompt.includes(name)))
}

// 一次把整個檔案印出來的指令：cat a.log、less x、jq . big.json；有管線、導向或範圍的不算
const DUMPERS = new Set(['cat', 'bat', 'batcat', 'less', 'more', 'nl', 'tac', 'jq', 'yq'])
export function dumpedFiles(command: string): string[] {
  const files: string[] = []
  for (const pipeline of parseShell(command)) {
    if (pipeline.length !== 1) continue
    const cmd = pipeline[0]
    if (!cmd || cmd.outs.length || cmd.group) continue
    const words = cmd.words.map(w => w.text)
    const name = base(words[0] ?? '')
    if (!DUMPERS.has(name)) continue
    const args = words.slice(1).filter(w => !w.startsWith('-'))
    if (name === 'jq' || name === 'yq') {
      // 只有「原樣印出」的 filter（. 或沒寫）才算整份印
      if (args.length === 2 && args[0] === '.') files.push(args[1] as string)
      continue
    }
    for (const a of args) if (!a.includes(UNKNOWN) && !a.includes('$') && !/[*?[]/.test(a)) files.push(a)
  }
  return files
}

// AI 刻意讀檔案內容（cat、sed -n、awk、git show rev:path、迴圈裡讀檔）：照原樣給，切掉會讀錯。
// 太大的單一檔案由讀檔守門處理
const FILE_VIEW = /(?:^|[;&|({]\s*|\b(?:do|then|else)\s+)(?:cat|sed|head|tail|nl|awk|bat|batcat|less|more|tac)\b|\bgit\s+(?:-C\s+\S+\s+)?show\s+\S*:\S/
const READER = /^(?:cat|sed|head|tail|nl|awk|bat|batcat|less|more|tac)$/
// 不跑程式、輸出也不多的指令與 shell 語法；變數設定（F=…）也算
const QUIET = /^(?:cd|echo|printf|pwd|true|false|export|set|test|\[|ls|wc|for|while|if|done|fi|esac|[)}]+|\w+=.*)$/
export function isFileView(command: string): boolean {
  if (!FILE_VIEW.test(command)) return false
  // 每一段都是讀檔才算；有一段在跑程式（cat build.sh; ./build.sh），輸出主要是程式的結果，照常縮減
  return command
    .replace(/\d*>&\d*/g, ' ')
    .split(/[;&|\n]+/)
    .every(seg => {
      const s = seg.trim().replace(/^(?:do|then|else)\s+/, '').replace(/^[({]\s*/, '')
      const w = s.split(/\s+/)[0] ?? ''
      return w === '' || READER.test(w) || QUIET.test(w) || /^git\s+(?:-C\s+\S+\s+)?show\s+\S*:\S/.test(s)
    })
}

const OUTLINE: RegExp[] = [
  /^#{1,4} \S/, // Markdown 標題
  /^\s{0,4}(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|namespace|module)\s+[\w$]/,
  /^\s{0,2}(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/,
  /^\s{0,4}(?:async\s+)?def\s+\w|^\s{0,4}class\s+\w/, // Python
  /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod)\b/, // Rust
  /^func\s|^type\s+\w+\s+(?:struct|interface)/, // Go
  /^\s{0,4}(?:public|private|protected|internal)\s+(?:static\s+)?(?:final\s+)?[\w<>[\], ]+\s+\w+\s*\(/, // Java/C#/Kotlin
  /^[\w-]+\s*\(\)\s*\{|^function\s+[\w-]+/, // shell
  /^\s{0,2}[\w-]+:\s*$/, // YAML 頂層
]

// 大綱：每列「行號: 內容」，最多 limit 列
export function outline(text: string, limit = 60): string[] {
  const out: string[] = []
  let total = 0
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as string
    if (!OUTLINE.some(r => r.test(l))) continue
    total++
    if (out.length < limit) out.push(`  ${i + 1}: ${l.trim().slice(0, 100)}`)
  }
  if (total > limit) out.push(`  … ${total - limit} more`)
  return out
}

export type Denial = { path: string; size: number; lines: string; outline: string[]; isSearchOnly: boolean; hasCodegraph: boolean }

export function denyText(d: Denial, via: 'Read' | 'Bash'): string {
  const head = `context-guard: ${d.path} is ${(d.size / 1024).toFixed(1)} KB (${d.lines} lines), so the whole-file ${via === 'Read' ? 'Read' : 'dump'} was not run to save context.`
  const ways = d.isSearchOnly
    ? [`This kind of file is for searching, not reading: rg -n '<pattern>' ${d.path}`]
    : [
        'Read only the part you need:',
        `- Read with offset and limit (line numbers below)`,
        `- rg -n '<pattern>' ${d.path}`,
        ...(d.hasCodegraph ? ['- codegraph_explore with the symbol names, for code'] : []),
      ]
  const again = 'If you need the whole file (for example the user asked for it), repeat the same call once and it will run.'
  const map = d.outline.length ? ['Outline (line: text):', ...d.outline] : []
  return [head, ...ways, again, ...map].join('\n')
}
