// 看實際狀況，決定 danger.ts 找到的操作會不會讓東西救不回來。只讀狀態，不改任何檔案。
// 原則：git 找得回來的、能重新產生的（node_modules、dist、快取）、系統暫存資料夾裡的、
// AI 這次對話自己建立而且沒再改過的檔案，都不算損失，不用問。
import { destructiveSql, findDanger, type Op, type Risk, TOP } from './danger'

// 跑指令、讀檔都經過這裡；register.tsx 接上 $，測試接上真的程式
export type Host = {
  home: string
  cwd: string
  run(argv: string[], init?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> }): Promise<{ exitCode: number; stdout: string }>
  env(name: string): Promise<string | undefined>
  stat(path: string): Promise<{ realPath: string; mtimeMs: number } | undefined>
  read(path: string): Promise<string | undefined>
}

// what：會失去什麼；names：檔名或提交；why：為什麼救不回來；en：告訴 AI 的原因
export type Loss = { risk: Risk; isCritical: boolean; title: string; what: string; names: string[]; why: string; en: string }

/** AI 這次對話建立的檔案：實際路徑 → 最後一次寫入時的修改時間。 */
export type Created = Map<string, number>

const MAX_PATHS = 5000
const MAX_OWN = 5
const UNSURE = '看不出會刪到哪裡，沒辦法先檢查'

/** 會救不回來的項目（最嚴重的在前面），以及這個指令用 heredoc 寫出的檔案。 */
export async function findLosses(command: string, host: Host, created: Created): Promise<{ losses: Loss[]; writes: string[] }> {
  const env = new Map<string, string | undefined>([['HOME', host.home]])
  let found = findDanger(command, host.cwd, env)
  // 指令用到還不知道值的環境變數：查到後再看一次（值裡又有變數的情況很少，兩輪就夠）
  for (let i = 0; i < 2 && found.missing.length > 0; i++) {
    for (const name of found.missing.slice(0, 20)) env.set(name, await (name.startsWith(TOP) ? topOf(host, name.slice(TOP.length)) : host.env(name)).catch(() => undefined))
    found = findDanger(command, host.cwd, env)
  }
  const losses: Loss[] = []
  // 不用檢查的先看，最嚴重的才不會被下面的上限擠掉
  const ops = [...found.ops].sort((a, b) => Number(b.kind === 'sure') - Number(a.kind === 'sure'))
  for (const op of ops) {
    const one = await lossOf(op, host, created)
    if (one) losses.push(one)
    if (losses.length >= 5) break // 已經要問了，不用全部查完
  }
  return { losses: losses.sort((a, b) => Number(b.isCritical) - Number(a.isCritical)), writes: found.writes }
}

async function topOf(host: Host, cwd: string): Promise<string | undefined> {
  return (await git(host, cwd, 'rev-parse', '--show-toplevel')).stdout.trim() || undefined
}

async function lossOf(op: Op, host: Host, created: Created): Promise<Loss | null> {
  try {
    if (op.kind === 'sure') return sureLoss(op.risk, op.what, op.why)
    if (op.kind === 'sqlfile') {
      const sql = destructiveSql((await host.read(op.path)) ?? '')
      return sql ? { ...sureLoss('database', sql, '資料刪了就沒了，除非你有備份'), names: [base(op.path)] } : null
    }
    if (op.kind === 'delete') return await deleteLoss(op, host, created)
    return await gitLoss(op, host)
  } catch {
    // git 太慢或沒回應：看不到狀況就問
    const what = op.kind === 'git' ? `git ${op.sub} ${op.args.join(' ')}` : '要刪除的檔案'
    return { risk: op.kind === 'git' ? 'git' : 'delete', isCritical: false, title: '沒辦法檢查會失去什麼', what, names: [], why: '檢查時沒有回應，不確定救不救得回來', en: 'could not check what it would destroy' }
  }
}

const TITLES: Record<Risk, string> = {
  delete: '要刪掉救不回來的檔案',
  discard: '要丟掉還沒 commit 的修改',
  'force-push': '要覆蓋遠端的提交',
  git: '要清掉 git 的救援紀錄',
  database: '要清掉資料庫的資料',
  cloud: '要刪除遠端的資源',
  disk: '要清除整顆磁碟',
  system: '要刪除系統資料',
  install: '要安裝新套件',
  'pipe-shell': '要執行沒看過內容的網路腳本',
}

const sureLoss = (risk: Risk, what: string, why: string): Loss => ({ risk, isCritical: true, title: TITLES[risk], what, names: [], why, en: `permanently destroy data (${what})` })

// ---------------------------------------------------------------------------
// 刪檔案
// ---------------------------------------------------------------------------

const TEMP_ROOTS = ['/tmp/', '/private/tmp/', '/var/tmp/', '/private/var/tmp/', '/var/folders/', '/private/var/folders/']
export const isTemp = (p: string) => TEMP_ROOTS.some(r => p.startsWith(r) && p.length > r.length)

// 名稱就看得出能重新產生的資料夾
const GENERATED = new Set([
  'node_modules', '__pycache__', '.venv', 'venv', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.vite', '.angular', '.expo', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nox',
  '.gradle', '.dart_tool', '.nyc_output', 'htmlcov', '.ipynb_checkpoints', '.cache', '.eslintcache', '.stylelintcache', 'DerivedData', 'Pods', 'bower_components', '.terraform', '.serverless', '.wrangler', '.vercel', '.netlify',
])
// 在專案裡才算：別的地方可能是你自己取的資料夾名稱
const OUTPUT = new Set(['dist', '.output', 'coverage', 'storybook-static', 'playwright-report', 'test-results', 'lib-cov'])
// git 有忽略才算：沒忽略的話可能是手寫的內容
const MAYBE_OUTPUT = new Set(['build', 'out', 'target', 'tmp', 'temp', '.tmp', '.temp', 'bin', 'obj', 'logs', 'vendor', 'public', 'generated'])
const LOCKFILE = /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|uv\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|Gemfile\.lock|composer\.lock|go\.sum|Podfile\.lock|next-env\.d\.ts)$/
const TEMP_FILE = /\.(?:log|tmp|temp|py[co]|sw[op]|tsbuildinfo|pid|lcov)$|\.egg-info$|^\.(?:DS_Store|eslintcache|stylelintcache|coverage)$|^npm-debug\.log|^Thumbs\.db$/
// 家目錄裡的快取
const HOME_CACHES = ['.cache/', 'Library/Caches/', '.npm/', '.gradle/caches/', '.cargo/registry/', '.bun/install/cache/', 'Library/Developer/Xcode/DerivedData/', 'Library/pnpm/store/', '.local/share/pnpm/store/', 'go/pkg/mod/']

const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? p

// 專案裡的一個路徑（相對於專案）能不能重新產生
function isGenerated(rel: string, isIgnored: boolean): boolean {
  const parts = rel.replace(/\/$/, '').split('/')
  return parts.some(x => GENERATED.has(x) || OUTPUT.has(x) || (isIgnored && MAYBE_OUTPUT.has(x)) || x.endsWith('.egg-info')) || [TEMP_FILE, LOCKFILE].some(re => re.test(parts[parts.length - 1] as string))
}

// 展開萬用字元，列出每個真的存在的目標：種類、實際位置、所屬 git 專案、旁邊有沒有專案設定檔
// 種類：d 資料夾、r 資料夾而且是 git 專案、f 有內容的檔案。連結、空檔案刪了不會失去內容，不列
const LIST = `
shopt -s nullglob
export CDPATH= GIT_OPTIONAL_LOCKS=0
mode=$1; n=$2; shift 2
last=; n_out=0
emit() {
  local p=$1 t real dir
  [ -L "$p" ] && return
  if [ -d "$p" ]; then t=d; real=$(cd "$p" 2>/dev/null && pwd -P) || real=$p; [ -e "$p/.git" ] && t=r
  elif [ -f "$p" ] && [ -s "$p" ]; then t=f; real=
  else return; fi
  if [ "$t" = f ]; then dir=\${p%/*}; else dir=\${real%/*}; fi
  dir=\${dir:-/}
  if [ "$dir" != "$last" ]; then
    last=$dir; rdir=$(cd "$dir" 2>/dev/null && pwd -P) || rdir=$dir
    top=$(git -C "$rdir" rev-parse --show-toplevel 2>/dev/null); mark=-
    for m in package.json pyproject.toml setup.py Cargo.toml go.mod pom.xml build.gradle build.gradle.kts composer.json Gemfile Makefile CMakeLists.txt deno.json pubspec.yaml; do [ -e "$rdir/$m" ] && mark=m && break; done
  fi
  [ "$t" = f ] && real="\${rdir%/}/\${p##*/}"
  printf '%s\\t%s\\t%s\\t%s\\n' "$t" "$mark" "$real" "$top"
  n_out=$((n_out + 1)); [ $n_out -ge ${MAX_PATHS} ] && exit 0
}
IFS=
roots=()
for t in "\${@:1:n}"; do
  if [ "$mode" = literal ]; then roots+=("$t")
  elif [ "\${t#*\\*\\*}" != "$t" ]; then
    while read -r f; do roots+=("$f"); done < <(find "\${t%%\\**}" -path "\${t//\\*\\*\\//*}" -prune -print 2>/dev/null | head -n ${MAX_PATHS})
  else for p in $t; do roots+=("$p"); done; fi
done
shift "$n"
if [ "$mode" = find ]; then
  flags=(); while [ "$1" != -- ]; do flags+=("$1"); shift; done; shift
  [ \${#roots[@]} -eq 0 ] && exit 0
  while read -r f; do emit "$f"; done < <(find "\${flags[@]}" "\${roots[@]}" "$@" 2>/dev/null | head -n ${MAX_PATHS})
else for p in "\${roots[@]}"; do emit "$p"; done; fi
exit 0
`

type Target = { type: 'd' | 'r' | 'f'; hasMark: boolean; real: string; top: string }
type Lost = { path: string; how: 'untracked' | 'modified' | 'outside' | 'history' }

async function list(host: Host, mode: 'glob' | 'literal' | 'find', paths: string[], find: string[] = []): Promise<Target[]> {
  if (paths.length === 0) return []
  const r = await host.run(['bash', '-c', LIST, 'blast-radius', mode, String(paths.length), ...paths, ...find], { timeoutMs: 20_000 })
  return r.stdout.split('\n').flatMap(line => {
    const [type, mark, real, top] = line.split('\t')
    return real && /^[drf]$/.test(type as string) ? [{ type: type as Target['type'], hasMark: mark === 'm', real: real.replace(/(?<=.)\/+$/, ''), top: top ?? '' }] : []
  })
}

async function deleteLoss(op: { paths: string[]; unknown: string[]; isRecursive: boolean; find?: string[] }, host: Host, created: Created, isLiteral = false): Promise<Loss | null> {
  if (op.unknown.length > 0) {
    return { risk: 'delete', isCritical: false, title: '看不出會刪掉什麼', what: op.unknown.slice(0, 3).join('、'), names: [], why: op.unknown[0]?.startsWith('（') ? UNSURE : `${UNSURE}；變數是空的會刪錯地方`, en: 'delete paths that cannot be resolved before running (write the literal path instead)' }
  }
  // /etc 這類在 macOS 是連結，列目標時會略過，所以先看寫出來的路徑
  for (const p of op.isRecursive ? op.paths : []) {
    const critical = criticalOf({ type: 'd', hasMark: false, real: p.replace(/(?<=.)\/+$/, ''), top: '' }, host)
    if (critical && !/\/\.\.?(?:\/|$)|[*?[]/.test(p) && !p.includes('/.git')) return critical
  }
  const targets = await list(host, op.find ? 'find' : isLiteral ? 'literal' : 'glob', op.paths, op.find)
  if (targets.length >= MAX_PATHS) return { risk: 'delete', isCritical: false, title: '一次要刪掉非常多檔案', what: `${MAX_PATHS} 個以上的檔案`, names: [], why: '數量太多，沒辦法逐一檢查', en: `delete more than ${MAX_PATHS} files at once` }
  const left: Target[] = []
  for (const t of targets) {
    if (t.type !== 'f' && !op.isRecursive) continue // rm 沒有 -r 刪不掉資料夾
    const critical = criticalOf(t, host)
    if (critical) return critical
    if (isTemp(t.real) || HOME_CACHES.some(c => t.real.startsWith(`${host.home}/${c}`))) continue
    const name = base(t.real)
    if (/\/\.git\/(?:.*\/)?[^/]+\.lock$/.test(t.real)) continue // 當掉後留下的 index.lock
    if (GENERATED.has(name) && t.type !== 'r') continue
    if (!t.top && (TEMP_FILE.test(name) || (t.hasMark && (OUTPUT.has(name) || MAYBE_OUTPUT.has(name))))) continue
    left.push(t)
  }
  const lost = await ownLost(await lostFiles(left, host), host, created)
  if (lost.length === 0) return null
  return lossOfFiles(lost, host, 'delete')
}

// 不管內容是什麼，刪掉就是大事的位置
function criticalOf(t: Target, host: Host): Loss | null {
  const p = t.real
  const say = (what: string, why: string): Loss => ({ risk: 'delete', isCritical: true, title: '要刪掉非常重要的資料夾', what, names: [], why, en: `delete ${p}` })
  if (p === '/' || /^\/(?:System|Library|Applications|Users|home|usr|etc|bin|sbin|var|opt|private|boot|lib|root|Volumes)$/.test(p) || /^\/(?:System|usr|etc|bin|sbin|boot|private\/etc)\//.test(p)) return say(p === '/' ? '整台電腦的檔案（/）' : `系統資料夾 ${p}`, '電腦可能無法正常使用')
  if (p === host.home || host.home.startsWith(`${p}/`)) return say(`整個家目錄 ${p}`, '文件、設定、所有專案都會一起消失')
  if (/\/\.git(?:\/|$)/.test(p) && !p.endsWith('.lock')) return say(`git 的歷史資料 ${short(p, host)}`, '沒推上遠端的提交、分支、stash 都會消失')
  if (!isTemp(p) && (p === host.cwd || host.cwd.startsWith(`${p}/`))) return say(`目前所在的整個資料夾 ${short(p, host)}`, '沒推上遠端的內容會全部消失')
  return null
}

const GIT = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '--no-optional-locks']
const C_LOCALE = { LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes -oConnectTimeout=5' }

async function git(host: Host, cwd: string, ...args: string[]) {
  return host.run([...GIT, ...args], { cwd, timeoutMs: 15_000, env: C_LOCALE })
}

type Entry = { x: string; y: string; path: string }

// git status 的結果；不是 git 專案時是 null
async function status(host: Host, cwd: string, args: string[], isLiteral = false): Promise<Entry[] | null> {
  const r = await git(host, cwd, ...(isLiteral ? ['--literal-pathspecs'] : []), 'status', '--porcelain=v1', '-z', ...args)
  if (r.exitCode !== 0) return null
  const parts = r.stdout.split('\0')
  const out: Entry[] = []
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i] as string
    if (s.length < 4) continue
    out.push({ x: s[0] as string, y: s[1] as string, path: s.slice(3) })
    if (/[RC]/.test(s.slice(0, 2))) i += 1 // 改名：下一段是舊檔名
  }
  return out
}

// 這些目標裡，git 找不回來的檔案
async function lostFiles(targets: readonly Target[], host: Host): Promise<Lost[]> {
  const lost: Lost[] = []
  const groups = new Map<string, Target[]>()
  for (const t of targets) {
    if (t.type === 'r') {
      lost.push(...(await repoLost(t.real, host)))
      continue
    }
    groups.set(t.top, [...(groups.get(t.top) ?? []), t])
  }
  for (const [top, group] of groups) {
    for (let i = 0; i < group.length; i += 200) {
      const part = group.slice(i, i + 200).map(t => t.real)
      if (top) lost.push(...(await statusLost(top, part, host)))
      else {
        const prune = [...GENERATED].flatMap(n => ['-o', '-name', n]).slice(1)
        const r = await host.run(['find', ...part, '(', ...prune, ')', '-prune', '-o', '-name', '.git', '-prune', '-print', '-o', '-type', 'f', '-size', '+0c', '-print'], { timeoutMs: 15_000 })
        for (const path of r.stdout.split('\n').filter(Boolean)) if (!TEMP_FILE.test(base(path))) lost.push({ path, how: base(path) === '.git' ? 'history' : 'outside' })
      }
    }
  }
  return lost
}

async function statusLost(top: string, paths: string[], host: Host): Promise<Lost[]> {
  const entries = await status(host, top, ['-uall', '--ignored=matching', '--', ...paths], true)
  if (entries === null) throw new Error('git status failed')
  return entries.flatMap((e): Lost[] => {
    const isIgnored = e.x === '!'
    if (isIgnored || e.x === '?') return isGenerated(e.path, isIgnored) ? [] : [{ path: `${top}/${e.path}`, how: 'untracked' }]
    return e.y === 'D' || (e.x === 'D' && e.y === ' ') || LOCKFILE.test(base(e.path)) ? [] : [{ path: `${top}/${e.path}`, how: 'modified' }]
  })
}

// 刪掉整個 git 專案：都推上遠端、也沒有其他檔案，重新 clone 就有
async function repoLost(dir: string, host: Host): Promise<Lost[]> {
  const files = await statusLost(dir, ['.'], host)
  const isWorktree = (await git(host, dir, 'rev-parse', '--git-common-dir')).stdout.trim() !== '.git'
  if (isWorktree) return files // 提交都還在主要的資料夾
  const remote = (await git(host, dir, 'remote')).stdout.trim()
  const local = (await git(host, dir, 'log', '--oneline', '-n', '1', '--branches', 'HEAD', '--not', '--remotes')).stdout.trim()
  const stash = (await git(host, dir, 'stash', 'list')).stdout.trim()
  return !remote || local || stash ? [{ path: `${dir}/.git`, how: 'history' }, ...files] : files
}

// 扣掉 AI 這次對話自己建立、之後沒人改過的檔案：內容還在對話紀錄裡。一次刪很多個時可能是整批成果，照樣問
async function ownLost(lost: Lost[], host: Host, created: Created): Promise<Lost[]> {
  if (created.size === 0 || lost.length > MAX_OWN) return lost
  const out: Lost[] = []
  for (const one of lost) {
    const at = one.how === 'history' || one.path.endsWith('/') ? undefined : await host.stat(one.path).catch(() => undefined)
    if (!at || created.get(at.realPath) !== at.mtimeMs) out.push(one)
  }
  return out
}

function short(p: string, host: Host) {
  if (p.startsWith(`${host.cwd}/`)) return p.slice(host.cwd.length + 1)
  return p.startsWith(`${host.home}/`) ? `~/${p.slice(host.home.length + 1)}` : p
}

async function lossOfFiles(lost: Lost[], host: Host, risk: 'delete' | 'discard'): Promise<Loss> {
  const history = lost.find(l => l.how === 'history')
  const n = lost.length
  const size = history ? '' : await sizeOf(lost, host)
  const hows = new Set(lost.map(l => l.how))
  const why = history
    ? '有提交還沒推上遠端，刪掉就沒有了'
    : hows.has('untracked') && hows.has('modified')
      ? '有些 git 沒有追蹤，有些修改還沒 commit'
      : hows.has('untracked')
        ? 'git 沒有追蹤這些檔案，刪掉就找不回來'
        : hows.has('modified')
          ? '修改還沒 commit，git 沒有留底'
          : '不在 git 專案裡，rm 也不會放進垃圾桶'
  const count = `${n >= MAX_PATHS ? `${MAX_PATHS} 個以上` : `${n} 個`}`
  const what = history ? `git 專案 ${short(history.path.replace(/\/\.git$/, ''), host)}（包含歷史）` : risk === 'discard' ? `${count}檔案的修改` : `${count}檔案${size}`
  const names = lost.filter(l => l.how !== 'history').map(l => short(l.path, host))
  return { risk, isCritical: !!history, title: TITLES[risk], what, names, why, en: `${risk === 'discard' ? 'discard uncommitted changes in' : 'permanently delete'} ${n} file${n === 1 ? '' : 's'} git cannot restore (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''})` }
}

async function sizeOf(lost: Lost[], host: Host): Promise<string> {
  if (lost.length > 500) return ''
  const r = await host.run(['du', '-ck', ...lost.map(l => l.path)], { timeoutMs: 5_000 }).catch(() => null)
  const kb = Number(/(\d+)\s+total\s*$/.exec(r?.stdout ?? '')?.[1] ?? 0)
  if (kb < 1024) return kb > 0 ? `（${kb} KB）` : ''
  return kb >= 1024 * 1024 ? `（${(kb / 1024 / 1024).toFixed(1)} GB）` : `（${(kb / 1024).toFixed(1)} MB）`
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

const plain = (args: readonly string[]) => {
  const end = args.indexOf('--')
  return end < 0 ? args.filter(a => !a.startsWith('-')) : [...args.slice(0, end).filter(a => !a.startsWith('-')), ...args.slice(end + 1)]
}

async function gitLoss(op: { sub: string; args: string[]; cwd: string | null; isUnsure: boolean }, host: Host): Promise<Loss | null> {
  const { sub, args, isUnsure } = op
  const cwd = op.cwd
  if (cwd === null) {
    return { risk: 'git', isCritical: false, title: '看不出會影響哪個專案', what: `git ${sub} ${args.join(' ')}`, names: [], why: '指令用變數切換資料夾，沒辦法先檢查', en: 'run a destructive git command in a folder that cannot be resolved beforehand' }
  }
  if (sub !== 'push' && isTemp(cwd) && !isTemp(host.cwd)) return null // 暫存資料夾裡的練習專案
  if ((await git(host, cwd, 'rev-parse', '--git-dir')).exitCode !== 0) return null // 不是 git 專案（或資料夾還不存在）：指令會失敗

  if (sub === 'push') return pushLoss(args, cwd, isUnsure, host)
  if (sub === 'stash') {
    const all = (await git(host, cwd, 'stash', 'list', '--format=%gd %s')).stdout.split('\n').filter(Boolean)
    if (all.length === 0 && !isUnsure) return null
    const which = /^\d+$/.test(args[1] ?? '') ? `stash@{${args[1]}}` : (args[1] ?? 'stash@{0}')
    const names = args[0] === 'clear' ? all : all.filter(l => l.startsWith(`${which} `))
    if (args[0] === 'drop' && names.length === 0 && !isUnsure) return null
    return { risk: 'discard', isCritical: false, title: '要刪掉 stash 裡的修改', what: args[0] === 'clear' ? `全部 ${Math.max(all.length, 1)} 筆 stash` : '1 筆 stash', names, why: 'stash 沒有其他備份，刪掉後 git 不會再列出來', en: 'drop stashed changes' }
  }
  if (sub === 'clean') {
    // 同樣的條件改成只列出：git clean -n
    const flags = args.filter(a => a !== '--force' && a !== '-f' && a !== '-q' && a !== '--quiet').map(a => (/^-[a-zA-Z]+$/.test(a) ? a.replace(/[fq]/g, '') : a)).filter(a => a !== '-')
    const r = await git(host, cwd, 'clean', '-n', ...(isUnsure ? flags.filter(f => /^-[dxX]+$/.test(f)) : flags))
    const paths = r.stdout.split('\n').flatMap(l => (l.startsWith('Would remove ') ? [`${cwd}/${unquote(l.slice(13)).replace(/\/$/, '')}`] : []))
    return deleteLoss({ paths, unknown: [], isRecursive: true }, host, new Map(), true)
  }
  if (sub === 'worktree') {
    const dir = plain(args.slice(1))[0]
    if (!dir) return null
    const path = dir.startsWith('/') ? dir : `${cwd}/${dir}`
    if (isTemp(path)) return null
    const lost = await statusLost(path, ['.'], host).catch(() => [])
    return lost.length > 0 ? lossOfFiles(lost, host, 'delete') : null
  }
  if (/^(?:reflog|gc|prune|filter-repo)$/.test(sub)) {
    return { risk: 'git', isCritical: true, title: TITLES.git, what: `git ${sub} ${args.join(' ')}`.trim(), names: [], why: sub === 'filter-repo' ? '會改寫整個歷史，原本的提交會被清掉' : '誤刪的提交、分支、stash 都靠這些紀錄救回來', en: `run git ${sub}, which removes the data git uses to recover commits` }
  }

  // 剩下的會丟掉還沒 commit 的修改：reset、checkout、switch、restore、rm
  let only: string[] = []
  let isFromIndex = false // 從暫存區還原：已經 git add 的內容不會丟
  if (sub === 'checkout' && !args.some(a => a === '--force' || /^-[a-z]*f/.test(a))) {
    const end = args.indexOf('--')
    const before = (end < 0 ? args : args.slice(0, end)).filter(a => !a.startsWith('-'))
    const first = before[0]
    const isRef = first !== undefined && !isUnsure && (await git(host, cwd, 'rev-parse', '--verify', '-q', `${first}^{commit}`)).exitCode === 0
    only = end >= 0 ? args.slice(end + 1) : isRef ? before.slice(1) : before
    if (only.length === 0) return null // 只是切換分支：會蓋掉修改時 git 自己會拒絕
    isFromIndex = end >= 0 ? before.length === 0 : !isRef
  }
  if (sub === 'restore') {
    const source = args.findIndex(a => a === '-s' || a === '--source')
    only = plain(args.filter((_, i) => source < 0 || (i !== source && i !== source + 1)))
    isFromIndex = !args.some(a => a === '--staged' || a === '-S' || a === '-SW' || a === '-WS')
  }
  if (sub === 'rm') only = plain(args)
  const entries = await status(host, cwd, ['-uno', ...(only.length > 0 && !isUnsure ? ['--', ...only] : [])])
  if (!entries) return null
  const top = (await git(host, cwd, 'rev-parse', '--show-toplevel')).stdout.trim()
  const lost = entries.flatMap((e): Lost[] => {
    if (e.y === 'D' || (e.x === 'D' && e.y === ' ') || (isFromIndex && e.y === ' ') || LOCKFILE.test(base(e.path))) return []
    return [{ path: `${top}/${e.path}`, how: 'modified' }]
  })
  return lost.length > 0 ? lossOfFiles(lost, host, 'discard') : null
}

// git 會把特殊檔名寫成 "a\tb"
function unquote(s: string) {
  if (!s.startsWith('"')) return s
  try {
    return JSON.parse(s) as string
  } catch {
    return s.slice(1, -1)
  }
}

// 強推、刪遠端分支：遠端有、但之後沒有任何地方留著的提交才算損失
async function pushLoss(args: string[], cwd: string, isUnsure: boolean, host: Host): Promise<Loss | null> {
  const say = (what: string, names: string[], why: string): Loss => ({ risk: 'force-push', isCritical: true, title: TITLES['force-push'], what, names, why, en: `overwrite or delete remote commits (${names.slice(0, 5).join('; ') || what})` })
  const value = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo'])
  const words = args.filter((a, i) => !a.startsWith('-') && !value.has(args[i - 1] ?? ''))
  if (args.includes('--mirror') || args.includes('--prune')) return say('遠端所有跟本機不同的分支與標籤', [], '本機沒有的分支會直接從遠端消失')
  const isForce = args.some(a => a === '--force' || /^-[a-z]*f/.test(a))
  const isDelete = args.some(a => a === '--delete' || /^-[a-z]*d/.test(a))
  const branch = (await git(host, cwd, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim()
  const remote = words[0] ?? ((await git(host, cwd, 'config', `branch.${branch}.remote`)).stdout.trim() || 'origin')
  if (isUnsure) return say('遠端的分支', [], '分支名稱是變數，沒辦法先檢查')

  const specs = words.slice(1)
  if (specs.length === 0) {
    if (args.some(a => a === '--all' || a === '--tags' || a === '--branches')) return isForce ? say('遠端的所有分支或標籤', [], '遠端較新的提交會被本機的版本蓋掉') : null
    const merge = (await git(host, cwd, 'config', `branch.${branch}.merge`)).stdout.trim().replace(/^refs\/heads\//, '')
    specs.push(`${branch}:${merge || branch}`)
  }
  const tips = new Map<string, string>()
  const all = await git(host, cwd, 'ls-remote', remote).catch(() => null) // 問遠端現在的狀態，本機記得的可能是舊的
  const isFresh = all?.exitCode === 0
  if (isFresh) for (const l of all.stdout.split('\n')) tips.set(l.split('\t')[1] ?? '', l.split('\t')[0] as string)

  for (const spec of specs) {
    const isPlus = spec.startsWith('+')
    const [from = '', to = ''] = spec.replace(/^\+/, '').includes(':') ? spec.replace(/^\+/, '').split(':') : isDelete ? ['', spec] : [spec.replace(/^\+/, ''), spec.replace(/^\+/, '')]
    const isGone = isDelete || from === ''
    if (!isGone && !isForce && !isPlus) continue
    const name = (to === 'HEAD' ? branch : to).replace(/^refs\/(?:heads|tags)\//, '')
    const tip = isFresh ? (tips.get(`refs/heads/${name}`) ?? tips.get(`refs/tags/${name}`)) : (await git(host, cwd, 'rev-parse', '-q', '--verify', `refs/remotes/${remote}/${name}`)).stdout.trim()
    if (!tip) {
      if (isFresh) continue // 遠端沒有這個分支：不會蓋掉東西
      return say(`遠端分支 ${name}`, [], '連不上遠端，沒辦法確認會不會蓋掉別人的提交')
    }
    if ((await git(host, cwd, 'cat-file', '-e', `${tip}^{commit}`)).exitCode !== 0) return say(`遠端分支 ${name} 的新提交`, [], '遠端有你本機沒有的提交，可能是別人推的，蓋掉就沒了')
    if (isGone) {
      const kept = (await git(host, cwd, 'for-each-ref', '--contains', tip, '--format=%(refname)')).stdout.split('\n').filter(r => r && r !== `refs/remotes/${remote}/${name}`)
      if (kept.length > 0) continue // 其他分支還留著這些提交
    }
    const lost = (await git(host, cwd, 'log', '--oneline', '-n', '200', tip, '--not', ...(isGone ? [`--exclude=refs/remotes/${remote}/${name}`, '--all'] : [from === 'HEAD' ? 'HEAD' : from]))).stdout.split('\n').filter(Boolean)
    if (lost.length > 0) return say(isGone ? `遠端分支 ${name}（${lost.length} 個提交）` : `遠端分支 ${name} 的 ${lost.length} 個提交`, lost, isGone ? '沒有其他分支留著這些提交' : '遠端的版本會被本機的蓋掉，別人也會受影響')
  }
  return null
}
