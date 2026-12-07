import type { Register } from 'claude-code'

// 擋下讀取或印出 .env 類檔案與環境變數；.env.example 這類範本照常可讀。
// 這是行為上的保護，終端機與桌面版的 Code 分頁都會生效。

const DENY =
  'env-guard: .env files and environment variables may hold secrets, so reading or printing them is blocked. ' +
  'Use .env.example (or ask the user for the specific non-secret value) instead.'

// 範本檔可以讀
const TEMPLATE = /\.(example|sample|template|dist)$/i

// 路徑的檔名是不是 .env 類（.env、.env.local、.env.production…），範本除外
function isEnvFile(path: string): boolean {
  const name = path.split('/').pop() ?? ''
  return /^\.env(\..+)?$/.test(name) && !TEMPLATE.test(name)
}

// 指令裡出現的 .env 類檔名
const ENV_TOKEN = /(?:^|[\s'"=<>/])(\.env(?:\.[A-Za-z0-9_.-]+)?)(?=$|[\s'";|&)<>])/g

function mentionsEnvFile(segment: string): boolean {
  for (const m of segment.matchAll(ENV_TOKEN)) {
    if (!TEMPLATE.test(m[1] as string)) return true
  }
  return false
}

// 會把檔案內容讀出來的指令
const READERS = new Set([
  'cat', 'less', 'more', 'head', 'tail', 'bat', 'nl', 'tac', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'awk', 'sed',
  'cut', 'sort', 'uniq', 'xxd', 'od', 'hexdump', 'strings', 'source', '.', 'diff', 'cmp', 'vi', 'vim', 'nano',
  'code', 'open', 'base64', 'openssl', 'jq', 'yq', 'python', 'python3', 'node', 'ruby', 'perl', 'curl',
])

// 複製類：只有來源是 .env 才算讀出來；.env 當目的地（例如用範本建立 .env）照常
const COPIERS = new Set(['cp', 'scp', 'rsync', 'install'])

// 一段指令的動詞：跳過 sudo、VAR=value 這類前綴
function verbOf(segment: string): { verb: string; rest: string } {
  const words = segment.trim().split(/\s+/)
  let i = 0
  while (i < words.length && (words[i] === 'sudo' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] as string))) i += 1
  return { verb: words[i] ?? '', rest: words.slice(i + 1).join(' ') }
}

export function blocksCommand(command: string): boolean {
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const { verb, rest } = verbOf(segment)
    const name = verb.split('/').pop() ?? ''
    if (name === 'printenv') return true
    if (name === 'env' && (rest === '' || /^-[0iu]*$/.test(rest))) return true
    if (name === 'export' && /^-p\b/.test(rest)) return true
    if (READERS.has(name) && mentionsEnvFile(segment)) return true
    if (COPIERS.has(name)) {
      const args = rest.split(/\s+/).filter(a => a !== '' && !a.startsWith('-'))
      if (args.slice(0, -1).some(a => mentionsEnvFile(` ${a}`))) return true
    }
    if (/\/proc\/[^\s]*\/environ\b/.test(segment)) return true
  }
  return false
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'NotebookEdit'])

export const register: Register = on => {
  on('tool.call', ($, e, next) => {
    const input = e as unknown as { tool: string; file_path?: unknown; notebook_path?: unknown; path?: unknown; command?: unknown }

    if (FILE_TOOLS.has(input.tool)) {
      const path = input.file_path ?? input.notebook_path
      if (typeof path === 'string' && isEnvFile(path)) return { deny: DENY }
    }
    if (input.tool === 'Grep' && typeof input.path === 'string' && isEnvFile(input.path)) {
      return { deny: DENY }
    }
    if (input.tool === 'Bash' && typeof input.command === 'string' && blocksCommand(input.command)) {
      return { deny: DENY }
    }
    return next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'env-guard: the check failed, so the call was blocked to be safe.' }))
}
