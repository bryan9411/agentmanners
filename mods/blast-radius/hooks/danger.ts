// 從一個 Bash 指令找出「可能救不回來」的操作。只看指令文字，不讀檔案、不執行；
// 檔案與 git 的操作到底救不救得回來，由 loss.ts 看實際狀況決定。
// 規則參考 cc-safety-net（kenryu42，MIT）與 destructive_command_guard（Dicklesworthstone）的清單，程式是自己寫的。
import { type Cmd, LITERAL_DOLLAR, parseShell, type Pipeline, type Word } from './shell'

export type Risk = 'install' | 'pipe-shell' | 'delete' | 'discard' | 'force-push' | 'git' | 'database' | 'cloud' | 'disk' | 'system'
export type Op =
  // 刪檔案：paths 可以有萬用字元；unknown 是看不出實際位置的路徑；find 是改用 find 列出要刪的檔案
  | { kind: 'delete'; paths: string[]; unknown: string[]; isRecursive: boolean; cwd: string | null; find?: string[] }
  | { kind: 'git'; sub: string; args: string[]; cwd: string | null; isUnsure: boolean }
  | { kind: 'sqlfile'; path: string; cwd: string | null }
  // 看指令就知道救不回來：what 給人看，why 說明原因
  | { kind: 'sure'; risk: Risk; what: string; why: string }

// missing：要先知道值才能判斷的環境變數；writes：用 heredoc 寫出來的檔案（內容就在指令裡）
export type Found = { ops: Op[]; missing: string[]; writes: string[] }

type Where = 'here' | 'remote' | 'container'
type Ctx = { cwd: string | null; vars: Map<string, string[] | null>; where: Where; host: string; depth: number; out: Found; saved: { by: '' | 'stash' | 'commit'; isAllAdded: boolean } }

const MAX_VALUES = 200
export const TOP = 'git-top:' // 要查的不是環境變數，是這個資料夾的 git 專案根目錄

/** env：已經查到的環境變數；cwd：指令開始時的資料夾。 */
export function findDanger(command: string, cwd: string, env: ReadonlyMap<string, string | undefined>): Found {
  const out: Found = { ops: [], missing: [], writes: [] }
  const vars = new Map<string, string[] | null>()
  for (const [k, v] of env) vars.set(k, v === undefined ? null : [v])
  walk(parseShell(command), { cwd, vars, where: 'here', host: '', depth: 0, out, saved: { by: '', isAllAdded: false } })
  return out
}

function walk(list: readonly Pipeline[], c: Ctx) {
  if (c.depth > 6) return
  for (const pipe of list) pipe.forEach((cmd, i) => visit(cmd, pipe, i, c))
}

// ---------------------------------------------------------------------------
// 路徑與變數
// ---------------------------------------------------------------------------

const literal = (s: string) => s.split(LITERAL_DOLLAR).join('$')

// 一個字展開後的所有可能；null 的部分換成 \0（不知道是什麼）
function values(w: Word, c: Ctx): string[] {
  let done = ['']
  const add = (parts: string[]) => {
    done = done.length * parts.length > MAX_VALUES ? ['\0'] : done.flatMap(a => parts.map(b => a + b))
  }
  let at = 0
  for (const m of w.text.matchAll(/\$\{([^{}]*)\}/g)) {
    add([literal(w.text.slice(at, m.index))])
    at = m.index + m[0].length
    const body = m[1] as string
    const named = /^([A-Za-z_]\w*)(?::?-(.*))?$/s.exec(body)
    if (body.startsWith('@')) add(substitution(w.subs[Number(body.slice(1))]?.list, c))
    else if (named) {
      const name = named[1] as string
      const known = lookup(name, c)
      add(known ?? (named[2] !== undefined ? [named[2]] : ['\0']))
    } else add(['\0'])
  }
  add([literal(w.text.slice(at))])
  return done
}

function lookup(name: string, c: Ctx): string[] | null {
  if (name === 'PWD') return c.cwd === null ? null : [c.cwd]
  if (c.vars.has(name)) return c.vars.get(name) ?? null
  if (c.where === 'here' && !c.out.missing.includes(name)) c.out.missing.push(name)
  return null
}

// $(pwd)、$(mktemp -d) 看得懂；其他不明
function substitution(list: readonly Pipeline[] | undefined, c: Ctx): string[] {
  const words = list?.length === 1 && list[0]?.length === 1 ? (list[0][0] as Cmd).words.map(w => w.text) : []
  if (words[0] === 'pwd' && c.cwd !== null) return [c.cwd]
  if (words.join(' ') === 'git rev-parse --show-toplevel' && c.cwd !== null) return lookup(`${TOP}${c.cwd}`, c) ?? ['\0']
  if (words[0] === 'mktemp' && !words.some(x => /^(?:-p|--tmpdir)/.test(x)) && !words.slice(1).some(x => x.includes('/') && !/^\/(?:private\/)?tmp\//.test(x))) return ['/tmp/mktemp.new']
  return ['\0']
}

// {a,b} 展開（bash 在萬用字元之前做）
function braces(s: string): string[] {
  let all = [s]
  for (;;) {
    let isDone = true
    all = all.flatMap(one => {
      const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(one)
      if (!m) return [one]
      isDone = false
      return (m[2] as string).split(',').map(x => `${m[1]}${x}${m[3]}`)
    })
    if (all.length > MAX_VALUES) return ['\0'] // 太多：當成看不出來，不能默默漏掉後面的
    if (isDone) return all
  }
}

function join(cwd: string, p: string) {
  return p.startsWith('/') ? p : `${cwd.replace(/\/+$/, '')}/${p}`
}

// 字 → 絕對路徑（可含萬用字元）；看不出位置的放 unknown
function paths(words: readonly Word[], c: Ctx): { paths: string[]; unknown: string[] } {
  const known: string[] = []
  const unknown: string[] = []
  for (const w of words) {
    for (const value of values(w, c).flatMap(braces)) {
      if (value === '') continue
      const shown = value.split('\0').join('…')
      let p = value
      if (/^~(?=\/|$)/.test(p)) {
        const home = lookup('HOME', c)?.[0]
        if (!home) {
          unknown.push(shown)
          continue
        }
        p = home + p.slice(1)
      } else if (p.startsWith('~')) {
        unknown.push(shown)
        continue
      }
      const cut = p.indexOf('\0')
      if (cut >= 0) {
        // 前面有寫死的資料夾：不明的部分當成萬用字元，看整批會不會出事；/tmp/x-$i 這樣就不用問
        const dir = p.slice(0, cut).replace(/[^/]*$/, '')
        if (dir === '' || dir === '/' || /\.\.(?:\/|$)/.test(p)) {
          unknown.push(shown)
          continue
        }
        // 結尾整段不明（dir/$x）：變數是空的時候會刪到 dir 本身
        p = new RegExp(`^${escape(dir)}\\0+/*$`).test(p) ? dir.replace(/\/+$/, '') : p.replace(/\0+/g, '*')
      }
      if (!p.startsWith('/') && c.cwd === null) unknown.push(shown)
      else known.push(join(c.cwd ?? '/', p))
    }
  }
  return { paths: known, unknown }
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 給人看的文字：變數寫回 $NAME
const show = (w: Word) => literal(w.text.replace(/\$\{@\d+\}/g, '$(…)').replace(/\$\{\?\}/g, '$…').replace(/\$\{(\w+)[^}]*\}/g, '$$$1'))

// ---------------------------------------------------------------------------
// 一個指令
// ---------------------------------------------------------------------------

const KEYWORDS = new Set(['{', '}', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', 'time', 'esac', 'exec', 'command', 'builtin', 'nohup', 'sudo', 'doas', 'env', 'nice', 'ionice', 'timeout', 'gtimeout', 'caffeinate', 'stdbuf', 'setsid', 'noglob'])
// 包裝指令裡後面帶一個值的旗標
const WRAP_VALUE: Record<string, RegExp> = { sudo: /^-[ugCDhpRrTU]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, nice: /^-n$/, ionice: /^-[cnp]$/, timeout: /^-[ks]$/, gtimeout: /^-[ks]$/, stdbuf: /^-[ioe]$/, caffeinate: /^-[tw]$/ }
const RUNNERS: Record<string, RegExp> = { npx: /^/, bunx: /^/, pnpx: /^/, pnpm: /^(?:exec|dlx)$/, npm: /^(?:exec|x)$/, yarn: /^(?:exec|dlx|run)$/, bun: /^x$/, uv: /^run$/, poetry: /^run$/, pipenv: /^run$/, bundle: /^exec$/, dotenv: /^/, 'env-cmd': /^/ }

const LOCAL_BINS = /^(?:prisma|supabase|drizzle-kit|sequelize(?:-cli)?|typeorm|knex|rimraf|wrangler|vercel|netlify|firebase|cdk|sst|serverless)$/

function visit(cmd: Cmd, pipe: Pipeline, index: number, c: Ctx) {
  for (const w of [...cmd.words, ...cmd.ins, ...cmd.outs, ...(cmd.here ? [cmd.here] : [])]) {
    for (const s of w.subs) walk(s.list, { ...c, depth: c.depth + 1 })
  }
  if (cmd.here && cmd.outs.length > 0 && c.where === 'here') c.out.writes.push(...paths(cmd.outs, c).paths.filter(p => !/[*?[]/.test(p)))
  if (cmd.group) walk(cmd.group, { ...c, vars: new Map(c.vars), depth: c.depth + 1 }) // 子 shell 的 cd 不影響外面

  let words = cmd.words
  const local = new Map<string, string>() // NODE_ENV=test 指令
  // 關鍵字、包裝指令、FOO=bar 一層層拿掉
  for (;;) {
    const head = words[0]?.text
    if (head === undefined) break
    const assign = /^([A-Za-z_]\w*)=(.*)$/s.exec(head)
    if (assign) {
      const w = words[0] as Word
      const value = values({ ...w, text: assign[2] as string }, c)
      if (words.length === 1 || words.every(x => /^[A-Za-z_]\w*=/.test(x.text))) c.vars.set(assign[1] as string, value.some(v => v.includes('\0')) ? null : value)
      local.set(assign[1] as string, value[0] ?? '')
      words = words.slice(1)
      continue
    }
    if (head === 'for' && words[2]?.text === 'in') {
      const all = words.slice(3).flatMap(w => values(w, c).flatMap(braces))
      c.vars.set((words[1] as Word).text, all.length > MAX_VALUES || all.some(v => v.includes('\0')) ? null : all)
      return
    }
    if (!KEYWORDS.has(head)) break
    const valued = WRAP_VALUE[head]
    let i = 1
    if (valued || head === 'exec' || head === 'command') {
      while (words[i]?.text.startsWith('-')) i += valued?.test((words[i] as Word).text) ? 2 : 1
      if (head === 'timeout' || head === 'gtimeout') i += 1
    }
    words = words.slice(i)
  }
  if (words.length === 0) {
    if (cmd.outs.length > 0) overwrite(cmd.outs, c)
    return
  }

  let name = base((words[0] as Word).text)
  // yarn prisma …、pnpm prisma …：不寫 exec 也會跑專案裡的工具
  if (/^(?:yarn|pnpm)$/.test(name) && LOCAL_BINS.test(words[1]?.text ?? '')) {
    words = words.slice(1)
    name = (words[0] as Word).text
  }
  const runner = RUNNERS[name]
  if (runner && (runner.source === '^' || runner.test(words[1]?.text ?? ''))) {
    let i = runner.source === '^' ? 1 : 2
    while (words[i] && ((words[i] as Word).text.startsWith('-') || /^\w+=/.test((words[i] as Word).text))) i += /^(?:-p|--package|-e|--env-file|-f)$/.test((words[i] as Word).text) ? 2 : 1
    if (words[i]) {
      words = words.slice(i)
      name = base((words[0] as Word).text.replace(/(?<=.)@[^/]*$/, ''))
    }
  }
  const args = words.slice(1)
  const text = args.map(a => literal(a.text))

  for (const w of cmd.outs) if (/^\/dev\/(?:r?disk|sd[a-z]|nvme|hd[a-z]|vd[a-z]|mmcblk)/.test(w.text)) sure(c, 'disk', `寫入磁碟 ${w.text}`, '會直接蓋掉磁碟上的資料')

  if (name === 'export' || name === 'declare' || name === 'local' || name === 'readonly' || name === 'typeset') {
    for (const a of args) visit({ ...cmd, words: /^[A-Za-z_]\w*=/.test(a.text) ? [{ ...a, subs: [] , text: a.text }] : [], outs: [], group: null, here: null }, pipe, index, c)
    return
  }
  if (name === 'read') {
    for (const a of args) if (/^[A-Za-z_]\w*$/.test(a.text)) c.vars.set(a.text, null)
    return
  }
  if (name === 'cd' || name === 'pushd') {
    const to = args.find(a => !/^-[LPe]?$/.test(a.text) && a.text !== '--')
    if (!to) c.cwd = text.includes('-') || name === 'pushd' ? null : (lookup('HOME', c)?.[0] ?? null)
    else {
      const r = paths([to], c)
      c.cwd = r.unknown.length === 0 && r.paths.length === 1 && !/[*?[]/.test(r.paths[0] as string) ? (r.paths[0] as string) : null
    }
    return
  }
  if (name === 'popd') {
    c.cwd = null
    return
  }

  // 會把文字當指令執行的：看裡面的內容
  if (/^(?:ba|z|da|k|fi)?sh$/.test(name)) {
    const i = text.findIndex(t => /^-[a-z]*c$/.test(t))
    const body = i >= 0 ? args[i + 1] : args.some(a => !a.text.startsWith('-')) ? null : (cmd.here ?? piped(pipe, index))
    if (body) nested(body, c)
    return
  }
  if (name === 'eval' || name === 'trap') {
    const body = name === 'eval' ? text.join(' ') : (text[0] ?? '')
    walk(parseShell(body, c.depth + 1), { ...c, depth: c.depth + 1 })
    return
  }
  if (name === 'ssh') {
    let i = 0
    while (args[i]?.text.startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test((args[i] as Word).text) ? 2 : 1
    const inner = { ...c, cwd: null, vars: new Map(), where: 'remote' as const, host: text[i] ?? '', depth: c.depth + 1 }
    const body = text.slice(i + 1).join(' ') || (cmd.here ? literal(cmd.here.text) : '')
    if (body) walk(parseShell(body, inner.depth), inner)
    return
  }
  if (/^(?:docker|podman|nerdctl|kubectl|docker-compose)$/.test(name) && text.includes('exec')) {
    // 容器裡的檔案重建就有，只看資料庫這類操作
    const i = text.indexOf('exec')
    const at = args.findIndex((a, j) => j > i && (RUNS_IN_CONTAINER.test(base(a.text))))
    if (at > 0) visit({ ...cmd, words: args.slice(at), outs: [], group: null }, pipe, index, { ...c, cwd: null, vars: new Map(), where: 'container', depth: c.depth + 1 })
    return
  }
  if (name === 'xargs' || name === 'parallel') return xargs(args, pipe, index, cmd, c)

  check(name, args, text, cmd, pipe, index, c, local)
}

const RUNS_IN_CONTAINER = /^(?:(?:ba|z|da)?sh|psql|dropdb|mysql|mysqladmin|mariadb|mongosh?|redis-cli|sqlite3|clickhouse-client|cqlsh|python3?|php|rails|rake|npx|bundle)$/
const base = (s: string) => s.split('/').pop() ?? s

function nested(body: Word, c: Ctx) {
  walk(parseShell(literal(body.text), c.depth + 1), { ...c, depth: c.depth + 1 })
}

// echo "…" | bash 的內容
function piped(pipe: Pipeline, index: number): Word | null {
  const from = pipe[index - 1]
  if (!from || index === 0) return null
  if (/^(?:echo|printf)$/.test(from.words[0]?.text ?? '')) return { text: from.words.slice(1).map(w => w.text).join(' '), vars: [], subs: [] }
  return from.words[0]?.text === 'cat' ? from.here : null
}

function xargs(args: readonly Word[], pipe: Pipeline, index: number, cmd: Cmd, c: Ctx) {
  let i = 0
  while (args[i]?.text.startsWith('-')) i += /^-[IiLnPsdEaJR]$/.test((args[i] as Word).text) ? 2 : 1
  const run = args.slice(i)
  const name = base(run[0]?.text ?? '')
  if (/^(?:rm|unlink|rimraf|shred)$/.test(name)) {
    const isRecursive = name === 'rimraf' || run.some(w => isFlag(w.text, 'rR', '--recursive'))
    // find … | xargs rm：用同一個 find 列出會刪到什麼
    const find = pipe.find(x => x.words[0]?.text === 'find')
    const isOnlyFind = find && pipe.indexOf(find) === index - 1
    if (isOnlyFind) return void findDelete(find.words.slice(1), isRecursive, c)
    remove({ paths: [], unknown: ['（前一個指令列出的檔案）'] }, isRecursive, c)
  } else if (/^(?:ba|z)?sh$/.test(name)) {
    const at = run.findIndex(w => /^-[a-z]*c$/.test(w.text))
    if (run[at + 1]) nested({ ...(run[at + 1] as Word), text: (run[at + 1] as Word).text.replace(/\{\}/g, '"$1"') }, c)
  } else if (run.length > 0) {
    // 補一個不明的參數，其他指令照一般方式看（例如 xargs git branch -D）
    visit({ ...cmd, words: [...run, { text: '${?}', vars: [], subs: [] }], group: null, outs: [] }, pipe, index, { ...c, depth: c.depth + 1 })
  }
}

function sure(c: Ctx, risk: Risk, what: string, why: string) {
  c.out.ops.push({ kind: 'sure', risk, what: c.host ? `${what}（主機 ${c.host}）` : what, why })
}

// 短旗標可以合併（-rf）；長旗標要完整
function isFlag(t: string, short: string, ...long: string[]) {
  return (/^-[A-Za-z]+$/.test(t) && [...short].some(s => t.includes(s))) || long.some(l => t === l || t.startsWith(`${l}=`))
}
const has = (text: readonly string[], short: string, ...long: string[]) => text.some(t => isFlag(t, short, ...long))

// ---------------------------------------------------------------------------
// 刪檔案
// ---------------------------------------------------------------------------

const TEMP = /^\/(?:private\/)?(?:tmp|var\/tmp|var\/folders)\/(?!\.{1,2}(?:\/|$))[^/*]/

function remove(p: { paths: string[]; unknown: string[] }, isRecursive: boolean, c: Ctx, find?: string[]) {
  if (c.where === 'container') return
  if (c.where === 'remote') {
    const left = [...p.paths.filter(x => !TEMP.test(x) || x.includes('..')), ...p.unknown]
    if (left.length > 0) sure(c, 'delete', `刪除遠端的 ${left.slice(0, 3).join('、')}`, '檔案在別台主機，這裡看不到有沒有備份')
    return
  }
  if (p.paths.length + p.unknown.length > 0) c.out.ops.push({ kind: 'delete', ...p, isRecursive, cwd: c.cwd, ...(find ? { find } : {}) })
}

// 會把檔案內容清空的寫法：: > 檔案、truncate
function overwrite(outs: readonly Word[], c: Ctx) {
  remove(paths(outs.filter(w => !w.text.startsWith('/dev/')), c), false, c)
}

// 參數裡的一般字（-- 之後全部都是）
function operands(args: readonly Word[]): Word[] {
  const end = args.findIndex(a => a.text === '--')
  return end < 0 ? args.filter(a => !a.text.startsWith('-')) : [...args.slice(0, end).filter(a => !a.text.startsWith('-')), ...args.slice(end + 1)]
}

// find 裡只負責篩選、不會執行東西的條件；數字是後面帶幾個值
const FIND_TESTS: Record<string, number> = {
  '-name': 1, '-iname': 1, '-path': 1, '-ipath': 1, '-wholename': 1, '-regex': 1, '-iregex': 1, '-type': 1, '-mtime': 1, '-mmin': 1, '-atime': 1, '-amin': 1, '-ctime': 1, '-cmin': 1,
  '-size': 1, '-maxdepth': 1, '-mindepth': 1, '-newer': 1, '-user': 1, '-group': 1, '-perm': 1, '-empty': 0, '-not': 0, '!': 0, '-o': 0, '-or': 0, '-a': 0, '-and': 0, '(': 0, ')': 0, '-prune': 0, '-depth': 0, '-d': 0, '-xdev': 0, '-print': 0, '-print0': 0,
}

// find … -delete、-exec rm、| xargs rm：拿掉動作，只留條件，讓 loss.ts 列出會刪到的檔案
function findDelete(args: readonly Word[], isRecursive: boolean, c: Ctx) {
  let i = 0
  while (args[i] && /^-[EHLPXdsx]+$/.test((args[i] as Word).text)) i += 1
  const flags = args.slice(0, i).map(a => a.text)
  const roots: Word[] = []
  while (args[i] && !/^[-(!]/.test((args[i] as Word).text)) roots.push(args[i++] as Word)
  const where = paths(roots.length > 0 ? roots : [{ text: '.', vars: [], subs: [] }], c)
  const tests: string[] = []
  let isClear = true
  for (; i < args.length; i++) {
    const t = (args[i] as Word).text
    if (t === '-delete' || t === '-print' || t === '-print0') continue
    if (/^-(?:exec|execdir|ok|okdir)$/.test(t)) {
      while (i < args.length && !/^[;+]$/.test((args[i] as Word).text)) i += 1
      continue
    }
    const n = FIND_TESTS[t]
    const rest = args.slice(i + 1, i + 1 + (n ?? 0)).map(a => values(a, c))
    if (n === undefined || rest.some(v => v.length !== 1 || (v[0] as string).includes('\0'))) {
      isClear = false // 有看不懂的條件：當成整個資料夾都會刪
      break
    }
    tests.push(t, ...rest.map(v => v[0] as string))
    i += n
  }
  // -delete 會自動先處理子資料夾；-prune 搭配 -delete 沒有作用，照樣列出來比較保守
  remove(where, isRecursive || !isClear, c, isClear ? [...flags, '--', ...tests] : undefined)
}

// python -c、node -e 裡寫死路徑的刪除；路徑是變數的不猜（多半是刪自己建的暫存檔）
function inlineScript(code: string, c: Ctx) {
  const lit = String.raw`\(\s*(['"])((?:(?!\1)[^\\\n])+)\1`
  const word = (text: string): Word => ({ text: text.split('$').join(LITERAL_DOLLAR), vars: [], subs: [] })
  for (const m of code.matchAll(new RegExp(String.raw`(?:shutil\.rmtree|\brmSync|\brmdirSync|FileUtils\.rm_rf?|\brimraf(?:Sync)?|fs\.(?:promises\.)?rm)${lit}`, 'g'))) remove(paths([word(m[2] as string)], c), true, c)
  for (const m of code.matchAll(new RegExp(String.raw`(?:os\.(?:remove|unlink)|unlinkSync|File\.delete|fs\.(?:promises\.)?unlink)${lit}`, 'g'))) remove(paths([word(m[2] as string)], c), false, c)
  for (const m of code.matchAll(new RegExp(String.raw`(?:os\.system|execSync|subprocess\.(?:run|call|check_call))${lit}`, 'g'))) walk(parseShell(m[2] as string, c.depth + 1), { ...c, depth: c.depth + 1 })
  const sql = destructiveSql(code)
  if (sql && /\.execute|\.query|executescript/.test(code)) sure(c, 'database', sql, DB_WHY)
}

// ---------------------------------------------------------------------------
// 資料庫
// ---------------------------------------------------------------------------

const DB_WHY = '資料刪了就沒了，除非你有備份'
const TEST_DB = /(?:^|[_-])(?:test|tests|testing|ci|e2e|tmp|temp)(?:$|[_\d-])/i

/** SQL 裡會清掉資料的語句；沒有就 null。測試資料庫、最後 ROLLBACK 的不算。 */
export function destructiveSql(raw: string): string | null {
  const sql = raw.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''")
  if (/\bROLLBACK\b[\s;"']*$/i.test(sql) && !/\bCOMMIT\b/i.test(sql)) return null
  for (const part of sql.split(';')) {
    const s = part.replace(/\s+/g, ' ').trim()
    const drop = /\bDROP (DATABASE|SCHEMA|TABLE|KEYSPACE|COLLECTION|DATASET)\b(?: IF EXISTS)? ?["'`[]*([\w.-]*)/i.exec(s)
    if (drop) {
      if (/^(?:DATABASE|SCHEMA)$/i.test(drop[1] as string) && TEST_DB.test(drop[2] as string)) continue
      return `DROP ${(drop[1] as string).toUpperCase()} ${drop[2]}`.trim()
    }
    const alter = /\bALTER TABLE (?:IF EXISTS )?["`]?([\w.]+)["`]?.* DROP COLUMN (?:IF EXISTS )?["`]?(\w+)/i.exec(s)
    if (alter) return `刪除欄位 ${alter[1]}.${alter[2]}`
    const truncate = /(?:^|\W)TRUNCATE (?:TABLE )?["`]?([a-z_][\w.]*)/i.exec(s)
    if (truncate) return `清空資料表 ${truncate[1]}`
    const del = /\bDELETE FROM ["`]?([\w.]+)/i.exec(s)
    if (del && (!/\bWHERE\b/i.test(s) || /\bWHERE (?:1 ?= ?1|true)\b/i.test(s))) return `刪除 ${del[1]} 的全部資料`
    const update = /(?:^|["' ])UPDATE ["`]?([\w.]+)["`]? SET\b/i.exec(s)
    if (update && !/\bWHERE\b/i.test(s)) return `改掉 ${update[1]} 的全部資料`
  }
  return null
}

const SQL_TOOLS = /^(?:psql|mysql|mariadb|sqlite3|duckdb|clickhouse-client|clickhouse|cqlsh|sqlcmd|bq|snow|snowsql|usql|pgcli|mycli|litecli|turso|cockroach)$/

// ORM／migration 工具裡會清空資料的子指令；一般往前跑的 migration 不算
const DB_RESETS: readonly [RegExp, RegExp, string][] = [
  [/^prisma$/, /^migrate reset\b|^db push\b.*--(?:force-reset|accept-data-loss)/, '清空並重建資料庫'],
  [/^supabase$/, /^db reset\b/, '清空並重建資料庫'],
  [/^drizzle-kit$/, /^(?:push\b.*--force|drop\b)/, '強制改資料庫結構，可能刪掉欄位或資料表'],
  [/^(?:rails|rake)$/, /\bdb:(?:drop|reset|purge|truncate_all|migrate:reset|schema:load)\b/, '清空資料庫'],
  [/^(?:manage\.py|django-admin)$/, /^(?:flush|reset_db)\b/, '清空資料庫'],
  [/^artisan$/, /^(?:migrate:(?:fresh|refresh|reset)|db:wipe)\b/, '清空資料庫'],
  [/^sequelize(?:-cli)?$/, /^db:(?:drop|migrate:undo:all)\b/, '清空資料庫'],
  [/^typeorm$/, /\bschema:drop\b/, '刪除所有資料表'],
  [/^knex$/, /^migrate:rollback\b.*--all/, '退回所有 migration，資料表會被刪掉'],
  [/^alembic$/, /^downgrade\b/, '退回 migration，可能刪掉欄位或資料表'],
  [/^flyway$/, /\bclean\b/, '清空資料庫'],
  [/^liquibase$/, /\bdrop-?all\b/i, '刪除所有資料表'],
  [/^mongorestore$/, /--drop\b/, '先刪掉現有資料再還原'],
  [/^pg_restore$/, /(?:--clean|^-c|\s-c)\b/, '先刪掉現有資料表再還原'],
]

// ---------------------------------------------------------------------------
// 雲端與服務
// ---------------------------------------------------------------------------

const CLOUD_WHY = '在雲端或遠端刪除，本機沒有副本可以還原'

// 工具 → 子指令；比對「去掉旗標前的整串參數」
const CLOUD: readonly [RegExp, RegExp][] = [
  [/^(?:terraform|tofu|terragrunt)$/, /^(?:-\S+ )*(?:run-all )?(?:destroy\b|apply\b.*(?:-auto-approve|-destroy))/],
  [/^pulumi$/, /^(?:destroy|stack rm)\b/],
  [/^(?:cdk|cdktf|sam|amplify)$/, /^(?:destroy|delete)\b/],
  [/^(?:serverless|sls|sst)$/, /^remove\b/],
  [/^aws$/, /(?:^|\s)(?:delete-[\w-]+|terminate-[\w-]+|purge-queue|s3 (?:rm|rb)\b|s3 sync\b.*--delete|schedule-key-deletion)/],
  [/^(?:gcloud|az)$/, /(?:^|\s)(?:delete|purge|delete-batch|storage rm)(?:\s|$)/],
  [/^gsutil$/, /^(?:-\S+ )*(?:rm|rb|rsync\b.* -d)\b/],
  [/^bq$/, /(?:^|\s)rm\b/],
  [/^(?:kubectl|oc|k)$/, /(?:^|\s)delete\s(?:.*\s)?(?:ns|namespaces?|pvc?|persistentvolume(?:claim)?s?|crds?|customresourcedefinitions?|secrets?|statefulsets?|sts|-f|-k|--filename|--all|--all-namespaces)(?:[\s/=]|$)/],
  [/^helm$/, /^(?:uninstall|delete|del|un)\b/],
  [/^(?:docker|podman|nerdctl)$/, /^(?:volume (?:rm|remove|prune)|system prune\b.*--volumes|compose\b.* down\b.*(?:\s-v\b|--volumes)|compose\b.* rm\b.*\s-\w*v)/],
  [/^docker-compose$/, /\bdown\b.*(?:\s-v\b|--volumes)/],
  [/^gh$/, /^(?:repo|release|gist|secret|variable|project|issue|codespace|environment) delete\b|^api\b.*(?:-X|--method)[ =]?DELETE\b/],
  [/^glab$/, /^(?:repo|project|release|variable|issue|mr) delete\b|^api\b.*(?:-X|--method)[ =]?DELETE\b/],
  [/^heroku$/, /^(?:apps:(?:destroy|delete)|destroy|pg:reset|addons:destroy|pg:backups:delete)\b/],
  [/^(?:fly|flyctl)$/, /(?:^|\s)(?:destroy|delete)\b/],
  [/^railway$/, /^(?:delete|volume delete|environment delete)\b/],
  [/^vercel$/, /^(?:remove|rm|projects? (?:rm|remove)|env rm|blob (?:del|delete))\b/],
  [/^netlify$/, /^(?:sites:delete|blobs:delete|env:unset)\b/],
  [/^(?:firebase|doctl|neonctl|neon|pscale|turso|linode-cli|hcloud|scw)$/, /(?:^|[\s:])(?:delete|destroy|rm|drop)\b/],
  [/^wrangler$/, /(?:^|\s)(?:delete|bulk delete|purge)\b/],
  [/^supabase$/, /^(?:projects|branches|functions|storage|secrets)\s+(?:delete|rm|unset)\b/],
  [/^rclone$/, /^(?:delete|purge|sync|move)\b/],
  [/^npm$/, /^unpublish\b/],
  [/^vault$/, /(?:^|\s)(?:delete|destroy|disable)\b/],
  [/^redis-cli$/, /\bFLUSH(?:ALL|DB)\b/i],
  [/^mongo(?:sh)?$/, /dropDatabase\s*\(|\.drop\s*\(|\.(?:deleteMany|remove)\s*\(\s*(?:\{\s*\})?\s*\)/],
]
const CLOUD_DRY = /(?:^|\s)(?:--dry-?run(?:=(?!none)\S+)?|--help|--what-if|--no-execute-changeset)(?=\s|$)/i

const LOCAL_URL = /^(?:https?:\/\/)?(?:localhost|127\.|0\.0\.0\.0|\[::1\]|[\w.-]+\.(?:local|test|localhost)(?=[:/]|$))/i

// ---------------------------------------------------------------------------
// 總表
// ---------------------------------------------------------------------------

function check(name: string, args: readonly Word[], text: readonly string[], cmd: Cmd, pipe: Pipeline, index: number, c: Ctx, local: ReadonlyMap<string, string>) {
  const line = text.join(' ')
  const full = `${name} ${args.map(show).join(' ')}`.replace(/\s+/g, ' ').trim()

  switch (name) {
    case 'rm':
      if (text.includes('--help')) return
      return remove(paths(operands(args), c), has(text, 'rR', '--recursive'), c)
    case 'unlink':
    case 'srm':
    case 'shred':
      return remove(paths(operands(args), c), name === 'srm', c)
    case 'rimraf':
    case 'del-cli':
    case 'del':
      return remove(paths(operands(args), c), true, c)
    case 'truncate': {
      const i = text.findIndex(t => t === '-s' || t === '-r')
      return remove(paths(operands(args.filter((_, j) => i < 0 || (j !== i && j !== i + 1))), c), false, c)
    }
    case 'true':
    case ':':
      return cmd.outs.length > 0 ? overwrite(cmd.outs, c) : undefined
    case 'find': {
      const i = args.findIndex(a => /^-(?:exec|execdir|ok|okdir)$/.test(a.text))
      const run = i >= 0 ? args.slice(i + 1) : []
      const isRm = /^(?:rm|unlink|shred|rimraf)$/.test(base(run[0]?.text ?? ''))
      if (text.includes('-delete') || isRm) return findDelete(args, isRm && run.some(w => isFlag(w.text, 'rR', '--recursive')), c)
      if (/^(?:ba|z)?sh$/.test(base(run[0]?.text ?? '')) && run[2]) nested({ ...(run[2] as Word), text: (run[2] as Word).text.replace(/\{\}/g, '"$1"') }, c)
      return
    }
    case 'rsync': {
      if (!text.some(t => /^--del(?:ete(?:-\w+)*)?$/.test(t)) || has(text, 'n', '--dry-run')) return
      const to = operands(args).pop()
      if (!to) return
      if (/^[^/]+:/.test(to.text)) return sure(c, 'delete', `同步時刪除 ${show(to)} 多出來的檔案`, '檔案在別台主機，這裡看不到有沒有備份')
      return remove(paths([to], c), true, c)
    }
    case 'git':
      return git(args, c)
    case 'dd': {
      const of = text.find(t => t.startsWith('of='))?.slice(3) ?? ''
      if (/^\/dev\/(?!null|zero|stdout|stderr|fd|tty)/.test(of)) sure(c, 'disk', `寫入磁碟 ${of}`, '會直接蓋掉磁碟上的資料')
      return
    }
    case 'diskutil':
      if (/^(?:erase\w+|partitionDisk|zeroDisk|randomDisk|secureErase|apfs delete\w+|reformat)/i.test(line)) sure(c, 'disk', `清除磁碟：${full}`, '磁碟上的資料會全部消失')
      return
    case 'wipefs':
    case 'fdisk':
    case 'sfdisk':
    case 'parted':
    case 'lvremove':
    case 'vgremove':
    case 'pvremove':
      if (!/(?:^|\s)(?:-l|--list|print|-n)(?:\s|$)/.test(line) && text.length > 0) sure(c, 'disk', `清除磁碟：${full}`, '磁碟上的資料會全部消失')
      return
    case 'crontab':
      if (has(text, 'r')) sure(c, 'system', '刪除所有排程（crontab）', '系統不會留備份')
      return
    case 'security':
      if (/^delete-/.test(line)) sure(c, 'system', `刪除鑰匙圈項目：${full}`, '刪掉的密碼或金鑰找不回來')
      return
    case 'tmutil':
      if (/^delete/.test(line)) sure(c, 'system', '刪除 Time Machine 備份', '備份本身沒有備份')
      return
    case 'gpg':
    case 'gpg2':
      if (/--delete-secret/.test(line)) sure(c, 'system', '刪除 GPG 私鑰', '私鑰刪了就找不回來')
      return
    case 'curl':
    case 'xh':
    case 'http':
    case 'https': {
      const url = args.flatMap(a => values(a, c)).find(t => /^https?:\/\//.test(t)) ?? args.flatMap(a => values(a, c)).find(t => /^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)|^localhost/.test(t)) ?? ''
      if (url && LOCAL_URL.test(url)) return
      const isDelete = /(?:^|\s)(?:-\w*X|--request)[ =]?DELETE\b/.test(line) || (name !== 'curl' && text[0] === 'DELETE')
      const graphql = /\bmutation\b[^]*?\b(\w*(?:delete|destroy|remove|wipe)\w*)/i.exec(line)
      if (isDelete || graphql) sure(c, 'cloud', `對 ${site(url)} 送出刪除${graphql ? `（${graphql[1]}）` : ''}`, CLOUD_WHY)
      return
    }
    case 'dropdb':
      if (operands(args).some(a => TEST_DB.test(a.text)) || text.includes('--help')) return
      return sure(c, 'database', `刪除整個資料庫 ${operands(args).map(show).pop() ?? ''}`.trim(), DB_WHY)
    case 'mysqladmin':
      if (/\bdrop\b/.test(line)) sure(c, 'database', '刪除整個資料庫', DB_WHY)
      return
  }
  if (/^mkfs(?:\.|$)|^newfs/.test(name)) return sure(c, 'disk', `格式化磁碟 ${text[text.length - 1] ?? ''}`, '磁碟上的資料會全部消失')

  if (/^(?:python[\d.]*|node|bun|deno|ruby|perl|php)$/.test(name)) {
    const i = text.findIndex(t => /^-(?:c|e|p|pe|r)$|^--eval$|^eval$/.test(t))
    const script = text.find(t => !t.startsWith('-'))
    if (i >= 0 && text[i + 1]) inlineScript(text[i + 1] as string, c)
    else if (cmd.here && (!script || script === '-')) inlineScript(literal(cmd.here.text), c)
    // python manage.py flush、php artisan migrate:fresh
    else if (script && /^(?:manage\.py|artisan)$/.test(base(script))) check(base(script), args.slice(text.indexOf(script) + 1), text.slice(text.indexOf(script) + 1), cmd, pipe, index, c, local)
    return
  }

  if (SQL_TOOLS.test(name)) {
    // sqlite3 /tmp/x.db、:memory: 不用問
    if (/^(?:sqlite3|duckdb|litecli)$/.test(name)) {
      const db = operands(args)[0]
      if (!db || db.text === ':memory:') return
      const p = paths([db], c)
      if (p.unknown.length === 0 && p.paths.every(x => TEMP.test(x) && !x.includes('..'))) return
    }
    const sql = destructiveSql([...text, cmd.here ? literal(cmd.here.text) : '', literal(piped(pipe, index)?.text ?? '')].join(' ;\n'))
    if (sql) return sure(c, 'database', sql, DB_WHY)
    const at = text.findIndex(t => /^(?:-f|--file)$/.test(t))
    const files = [...(at >= 0 && args[at + 1] ? [args[at + 1] as Word] : []), ...cmd.ins]
    if (c.where === 'here') for (const f of paths(files, c).paths) c.out.ops.push({ kind: 'sqlfile', path: f, cwd: c.cwd })
  }

  const isTestEnv = ['NODE_ENV', 'RAILS_ENV', 'RACK_ENV', 'APP_ENV', 'DJANGO_ENV'].some(k => /^test/.test(local.get(k) ?? ''))
  for (const [tool, sub, what] of DB_RESETS) {
    if (tool.test(name) && sub.test(line) && !isTestEnv && !CLOUD_DRY.test(line)) return sure(c, 'database', `${what}（${name} ${text[0] ?? ''}${/^(?:db|migrate)$/.test(text[0] ?? '') ? ` ${text[1] ?? ''}` : ''}）`, DB_WHY)
  }

  if (name === 'wrangler' && /\bd1 execute\b/.test(line)) {
    const sql = destructiveSql(line)
    if (sql && !/--local\b/.test(line)) return sure(c, 'database', sql, DB_WHY)
  }
  for (const [tool, sub] of CLOUD) {
    if (!tool.test(name) || !sub.test(line) || CLOUD_DRY.test(line) || (name === 'aws' && /--dryrun\b/.test(line))) continue
    const isDb = /^(?:redis-cli|mongo(?:sh)?)$/.test(name)
    const isVolume = /^(?:docker|podman|nerdctl|docker-compose)$/.test(name)
    if (isVolume) return sure(c, 'database', `刪除容器的資料（volume）：${full}`, 'volume 裡的資料（例如資料庫）沒有其他副本')
    if (/^(?:terraform|tofu|terragrunt)$/.test(name) && !/destroy/.test(line)) return sure(c, 'cloud', `直接套用雲端變更：${full}`, '不會再讓你確認，計畫裡如果有刪除資源就救不回來')
    return sure(c, isDb ? 'database' : 'cloud', `${isDb ? '清空資料庫' : '刪除遠端資源'}：${full}`, isDb ? DB_WHY : CLOUD_WHY)
  }
}

const site = (url: string) => url.replace(/^https?:\/\/(?:[^@/]*@)?/, '').replace(/[/?#].*$/, '') || '外部網站'

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

const GIT_SUBS = new Set(['reset', 'checkout', 'switch', 'restore', 'clean', 'stash', 'push', 'reflog', 'gc', 'prune', 'filter-repo', 'worktree', 'rm'])

function git(args: readonly Word[], c: Ctx) {
  let cwd = c.cwd
  let i = 0
  while (args[i]?.text.startsWith('-')) {
    const t = (args[i] as Word).text
    if (t === '-C' && args[i + 1]) {
      const p = paths([args[i + 1] as Word], { ...c, cwd })
      cwd = p.unknown.length === 0 && p.paths.length === 1 ? (p.paths[0] as string) : null
    }
    i += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(t) ? 2 : 1
  }
  const sub = args[i]?.text ?? ''
  const rest = args.slice(i + 1).flatMap(a => values(a, c))
  if (sub === 'add') c.saved.isAllAdded ||= has(rest, 'Au', '--all', '--update') || rest.includes('.')
  if (sub === 'commit' && (c.saved.isAllAdded || has(rest, 'a', '--all'))) c.saved.by = 'commit'
  if (sub === 'stash' && (rest.length === 0 || /^(?:push|save|-u|--include-untracked|-a|--all|-m)$/.test(rest[0] as string)) && !rest.includes('--')) c.saved.by = 'stash'
  if (!GIT_SUBS.has(sub)) return
  if (!mayLose(sub, rest)) return
  if (c.saved.by && /^(?:reset|checkout|switch|restore|rm)$/.test(sub)) return // 修改已經存進 stash 或 commit
  const shown = rest.map(r => r.split('\0').join('…'))
  if (c.where !== 'here') {
    if (c.where === 'remote') sure(c, 'git', `在遠端執行 git ${sub} ${shown.join(' ')}`, '檔案在別台主機，這裡看不到會失去什麼')
    return
  }
  c.out.ops.push({ kind: 'git', sub, args: shown, cwd, isUnsure: rest.some(r => r.includes('\0')) || (sub === 'stash' && c.saved.by === 'stash') })
}

// 光看參數就知道不會丟東西的先放行（git checkout main、git reset HEAD~1、git clean -n）
function mayLose(sub: string, a: readonly string[]): boolean {
  switch (sub) {
    case 'reset':
      return a.some(x => /^--(?:hard|merge)$/.test(x))
    case 'switch':
      return has(a, 'f', '--force', '--discard-changes')
    case 'checkout':
      if (has(a, 'f', '--force')) return true
      if (a.some(x => /^(?:-p|--patch|--ours|--theirs|--detach|--orphan|--track|-t|-d)$/.test(x)) || a.some(x => /^-[bB]/.test(x))) return false
      return a.some(x => !x.startsWith('-'))
    case 'restore':
      return !(has(a, 'p', '--patch', '--ours', '--theirs') || (has(a, 'S', '--staged') && !has(a, 'W', '--worktree')))
    case 'clean':
      return has(a, 'f', '--force') && !has(a, 'n', '--dry-run')
    case 'stash':
      return a[0] === 'drop' || a[0] === 'clear'
    case 'push':
      return !has(a, 'n', '--dry-run') && (has(a, 'fd', '--force', '--delete', '--mirror', '--prune') || a.some(x => /^\+|^:./.test(x)))
    case 'reflog':
      return a[0] === 'expire' || a[0] === 'delete'
    case 'gc':
      return a.some(x => /^--prune=(?:now|all)/.test(x))
    case 'prune':
      return !has(a, 'n', '--dry-run')
    case 'filter-repo':
      return !a.includes('--dry-run') && !a.includes('--analyze')
    case 'worktree':
      return a[0] === 'remove' && has(a, 'f', '--force')
    case 'rm':
      return has(a, 'f', '--force') && !a.includes('--cached') && !has(a, 'n', '--dry-run')
  }
  return false
}
