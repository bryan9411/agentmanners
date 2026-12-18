// AI 測試守門：看出指令會不會啟動另一個 AI 對話（claude -p、codex exec）。每次啟動都要重新載入規則、重讀檔案，很耗額度。
import { parseShell, type Cmd, type Pipeline } from './shell'

const INTERPRETER = /^(?:python[\d.]*|node|bun|deno|tsx|ts-node|ruby|perl|bash|sh|zsh)$/
const SCRIPT = /\.(?:py|[cm]?[jt]s|sh|bash|zsh|rb|pl)$/
// 腳本內容裡的啟動寫法：claude -p …、['claude', '-p', …]、codex exec
const IN_SCRIPT = /\bclaude(?=['" \t,])[^\n;|]*?['" \t](?:-p|--print)\b|\bcodex\b['"]?[ \t,]+['"]?exec\b/

const base = (w: string) => w.slice(w.lastIndexOf('/') + 1)

function allCmds(list: Pipeline[]): Cmd[] {
  return list.flatMap(p => p.flatMap(c => [c, ...(c.group ? allCmds(c.group) : []), ...c.words.flatMap(w => w.subs.flatMap(s => allCmds(s.list)))]))
}

type Vars = Map<string, string>

// 換掉指令裡設定過的變數（S=/tmp/x; bash $S/run.sh）；沒設定過的留著，之後會讀不到檔案
function resolve(text: string, vars: Vars): string {
  return text.replace(/\$\{([A-Za-z_]\w*)(?::?-([^}]*))?\}/g, (all, name: string, fallback?: string) => vars.get(name) ?? fallback ?? (name === 'HOME' ? '~' : all))
}

function assign(word: string, vars: Vars): void {
  const m = /^([A-Za-z_]\w*)=(.*)$/s.exec(word)
  if (m) vars.set(m[1] as string, m[2] as string)
}

// 包裝指令：後面接的才是真正執行的東西（npx tsx a.ts、uv run a.py）
const WRAPPER = /^(?:(?:npx|bunx|uvx)|(?:uv|poetry|pipenv|rye|hatch) run|(?:npm|pnpm|yarn) (?:exec|dlx|x)|bun x)(?: |$)/
const WRAPPER_VALUE_FLAG = /^(?:-p|--package|--python|--with|--with-requirements|--project|--directory|--env-file|--extra|--group)$/

function unwrap(w: string[]): string[] | undefined {
  const m = WRAPPER.exec(`${base(w[0] ?? '')} ${w[1] ?? ''}`)
  if (!m) return undefined
  let i = m[0].trim().includes(' ') ? 2 : 1
  while (w[i]?.startsWith('-')) i += WRAPPER_VALUE_FLAG.test(w[i] as string) ? 2 : 1
  return w.slice(i)
}

// 拿掉前面的 do、then、變數指定、timeout 60、npx 之類，留下真正執行的指令
function argv(c: Cmd, vars: Vars): string[] {
  let w = c.words.map(x => resolve(x.text, vars))
  while (w.length > 0) {
    const first = w[0] ?? ''
    const inner = unwrap(w)
    if (inner) w = inner
    else if (/^\w+=/.test(first)) {
      assign(first, vars)
      w.shift()
    } else if (/^(?:do|then|else|if|while|time|env|nohup|command|exec|!|\{)$/.test(first)) w.shift()
    else if (first === 'timeout') w.splice(0, 2)
    else break
  }
  return w
}

// npm run x、make x：實際指令寫在 package.json、Makefile 裡；name 空白代表 make 的預設目標
export type Task = { tool: 'npm' | 'make'; name: string; dir?: string }

const DIR_FLAG = /^(?:--prefix|-C|--dir|--cwd|--directory)$/

function tasksOf(bin: string, args: string[]): Task[] {
  if (!/^(?:npm|pnpm|yarn|bun|make|gmake)$/.test(bin)) return []
  const names: string[] = []
  let dir: string | undefined
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const a = args[i] as string
    if (DIR_FLAG.test(a)) dir = args[++i]
    else if (!a.startsWith('-') && !/^\w+=/.test(a)) names.push(a)
  }
  const at = dir === undefined ? {} : { dir }
  if (bin.endsWith('make')) {
    if (args.some(a => a === '-n' || a === '--dry-run')) return []
    return (names.length > 0 ? names : ['']).map(name => ({ tool: 'make', name, ...at }))
  }
  const [sub = '', script] = names
  if (/^run(?:-script)?$/.test(sub)) return script ? [{ tool: 'npm', name: script, ...at }] : []
  const name = sub === 't' ? 'test' : sub
  // npm 只有 test、start 可以省略 run；bun test 是內建的測試指令，不是 package.json 的 script
  const isShort = bin === 'npm' ? /^(?:test|start)$/.test(name) : name !== '' && !(bin === 'bun' && name === 'test')
  return isShort ? [{ tool: 'npm', name, ...at }] : []
}

// 從 package.json 找出 npm run x 實際執行的指令（含 pre、post）
export function npmScript(text: string, name: string): string {
  try {
    const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {}
    return [`pre${name}`, name, `post${name}`].map(k => scripts[k]).filter(v => typeof v === 'string').join('\n')
  } catch {
    return ''
  }
}

// 從 Makefile 找出 make x 實際執行的指令（含前置目標），簡單的 make 變數會換成值
export function makeRecipe(text: string, name: string): string {
  const vars: Vars = new Map()
  const rules = new Map<string, { deps: string[]; lines: string[] }>()
  let current: { deps: string[]; lines: string[] }[] = []
  const expand = (t: string) => t.replace(/\$[({](\w+)[)}]/g, (all, v: string) => vars.get(v) ?? all)
  for (const line of text.replace(/\\\r?\n[ \t]*/g, ' ').split(/\r?\n/)) {
    if (line.startsWith('\t')) {
      for (const r of current) r.lines.push(line.replace(/^\s*[@+-]*\s*/, ''))
      continue
    }
    const set = /^(?:export\s+)?(\w+)\s*(?:::?|\?)?=\s*(.*)$/.exec(line)
    if (set) vars.set(set[1] as string, expand(set[2] as string))
    const rule = set ? null : /^([^\s#:][^:#=]*?)\s*::?(?!=)\s*([^;#]*)(?:;(.*))?/.exec(line)
    if (!rule) continue
    current = (rule[1] as string).split(/\s+/).map(target => {
      const r = rules.get(target) ?? { deps: [], lines: [] }
      r.deps.push(...expand(rule[2] as string).split(/\s+/).filter(Boolean))
      if (rule[3]) r.lines.push(rule[3])
      rules.set(target, r)
      return r
    })
  }
  const seen = new Set<string>()
  const collect = (target: string): string[] => {
    const r = rules.get(target)
    if (!r || seen.has(target)) return []
    seen.add(target)
    return [...r.deps.flatMap(collect), ...r.lines]
  }
  const target = name || [...rules.keys()].find(k => !k.startsWith('.')) || ''
  return collect(target).map(l => expand(l).split('$$').join('$')).join('\n')
}

export const launchesInScript = (text: string): boolean => IN_SCRIPT.test(text)
// 有迴圈或平行執行的寫法：一個指令可能啟動很多次
export const hasLoop = (text: string): boolean => /\b(?:for|while|until|xargs|parallel|map|forEach|starmap|gather)\b|Promise\.all/.test(text)

// launches：指令本身啟動幾次；scripts：要再讀內容才知道的腳本檔，執行幾次就列幾次；tasks：要再查 package.json、Makefile 的；dirs：指令裡 cd 過的資料夾
export function aiRuns(command: string): { launches: number; isBatch: boolean; scripts: string[]; tasks: Task[]; dirs: string[] } {
  const cmds = allCmds(parseShell(command))
  const scripts: string[] = []
  const tasks: Task[] = []
  const vars: Vars = new Map()
  const dirs: string[] = []
  let launches = 0
  let runsScript = false
  for (const c of cmds) {
    const [name = '', ...args] = argv(c, vars)
    const bin = base(name)
    if (bin === 'export') for (const a of args) assign(a, vars)
    // for f in a.sh b.sh：用第一個值去讀檔，次數由 hasLoop 判斷
    if (name === 'for' && args[1] === 'in' && args[0] && args[2]) vars.set(args[0], args[2])
    if (bin === 'cd' && args[0]) dirs.push(args[0])
    if (bin === 'claude' && args.some(a => a === '-p' || a === '--print')) launches++
    if (bin === 'codex' && args[0] === 'exec') launches++
    if (bin === 'xargs' && launchesInScript(args.join(' '))) launches++
    if (INTERPRETER.test(bin)) {
      runsScript = true
      const i = args.findIndex(a => /^-\w*[ce]$/.test(a))
      if (i >= 0 && launchesInScript(args[i + 1] ?? '')) launches++
      const file = args.find(a => SCRIPT.test(a))
      if (file) scripts.push(file)
      else tasks.push(...tasksOf(bin, args))
    } else if (SCRIPT.test(name)) {
      runsScript = true
      scripts.push(name)
    } else tasks.push(...tasksOf(bin, args))
  }
  if (runsScript && cmds.some(c => c.here !== null && launchesInScript(c.here.text))) launches++
  return { launches, isBatch: launches > 1 || (launches > 0 && hasLoop(command)), scripts, tasks, dirs }
}

export const CHOICES = { block: '不要執行', once: '只允許這次', session: '這次對話都允許' }

export function questionFor(command: string, isBatch: boolean): string {
  const line = command.trim().split('\n')[0] ?? ''
  const shown = line.length > 80 ? `${line.slice(0, 80)}…` : line
  return `AI 要再啟動其他 AI${isBatch ? '，而且可能啟動多次' : ''}，每次都會另外消耗額度。要執行嗎？（${shown}）`
}

// 沒有執行時給 AI 看的說明
export function denyAiRuns(isAnswered: boolean): string {
  return `context-guard: ${isAnswered ? 'the user declined this command' : 'nobody could confirm this command'}, so it was not run. It starts other AI sessions, and each one uses up the user's quota. Don't look for another way to do it. Tell the user how many runs you need, the estimated usage and why, and let them decide. To check that something works, plan a single run on one case first.`
}
