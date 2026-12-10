// AgentManners 加的：裝套件與「下載腳本直接交給 shell」的判斷，以及套件註冊站回應的解讀。
// 只有純函式；呼叫 npm、curl 的部分在 register.tsx（$ 只在那裡用）。

export type Ecosystem = 'npm' | 'pypi' | 'other'
export type Install = { eco: Ecosystem; manager: string; names: string[]; unchecked: string[] }

// 套件管理工具和「裝新套件」的子指令
const NPM_LIKE: Record<string, string[]> = { npm: ['install', 'i', 'add', 'in'], pnpm: ['add'], yarn: ['add'], bun: ['add', 'install', 'i'] }
const PY_LIKE: Record<string, string[]> = { pip: ['install'], pip3: ['install'], uv: ['add'], poetry: ['add'], pipenv: ['install'] }
const OTHER: Record<string, string[]> = { cargo: ['add'], gem: ['install'], go: ['get', 'install'], composer: ['require'] }
// 後面跟一個值的旗標：那個值不是套件名
const NPM_VALUE_FLAGS = new Set(['--registry', '--prefix', '--workspace', '--filter', '--cwd', '--tag'])
const PY_VALUE_FLAGS = new Set(['-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-i', '--index-url', '--extra-index-url', '-t', '--target', '--group'])

/** 這段指令（已拆成字）是不是在裝指定名稱的套件；只有 `npm install` 這種照 lockfile 裝的不算。 */
export function findInstall(raw: string[]): Install | null {
  // 跳過開頭的 sudo 和 FOO=bar
  const start = raw.findIndex(x => x !== 'sudo' && !/^\w+=/.test(x))
  const words = start < 0 ? [] : raw.slice(start)
  let [tool, sub, ...rest] = words
  if (!tool) return null
  // python -m pip install …、uv pip install …、yarn global add …
  if (/^python3?$/.test(tool) && sub === '-m' && rest[0]?.startsWith('pip')) [tool, sub, ...rest] = [rest[0]!, rest[1]!, ...rest.slice(2)]
  else if (tool === 'uv' && sub === 'pip') [tool, sub, ...rest] = ['pip', rest[0]!, ...rest.slice(1)]
  else if (tool === 'yarn' && sub === 'global') [sub, ...rest] = [rest[0]!, ...rest.slice(1)]
  const eco: Ecosystem | null = NPM_LIKE[tool]?.includes(sub!) ? 'npm' : PY_LIKE[tool]?.includes(sub!) ? 'pypi' : OTHER[tool]?.includes(sub!) ? 'other' : null
  if (!eco) return null
  const valueFlags = eco === 'npm' ? NPM_VALUE_FLAGS : eco === 'pypi' ? PY_VALUE_FLAGS : new Set<string>()
  const names: string[] = []
  const unchecked: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (/^([|<>]|\d?>)/.test(a)) break // 管線、導向：後面不是套件名
    if (a.startsWith('-')) {
      if (valueFlags.has(a)) i++
      continue
    }
    if (/^(\.{1,2}\/|\/|~\/|file:|\.$)/.test(a) || /\.(whl|tgz|tar\.gz|zip)$/.test(a)) continue // 本機路徑：不是從註冊站下載
    if (/^(git\+|git:|github:|gitlab:|bitbucket:|https?:\/\/)/.test(a) || (eco === 'npm' && !a.startsWith('@') && a.includes('/'))) {
      unchecked.push(a)
      continue
    }
    const name = eco === 'npm' ? npmName(a) : eco === 'pypi' ? (a.match(/^[A-Za-z0-9][A-Za-z0-9._-]*/)?.[0] ?? '') : a
    if (name) names.push(name)
  }
  return names.length || unchecked.length ? { eco, manager: tool, names, unchecked } : null
}

// zod@^4 → zod；@scope/pkg@1 → @scope/pkg
function npmName(spec: string): string {
  return (spec.startsWith('@') ? spec.match(/^@[^/@]+\/[^@]+/)?.[0] : spec.match(/^[^@]+/)?.[0]) ?? ''
}

// curl … | sh、wget -qO- … | sudo bash、bash <(curl …)、sh -c "$(curl …)"
const PIPE_SHELL = [
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(env\s+)?(ba|z|da|k|fi)?sh\b/,
  /\b(ba|z)?sh\s+(-s\s+)?<\(\s*(curl|wget)\b/,
  /\b(ba|z)?sh\s+-c\s+["']?\$\(\s*(curl|wget)\b/,
]

/** 下載腳本直接交給 shell 執行時，回傳腳本網址（看不出網址時是空陣列）；不是就回傳 null。 */
export function findPipeShell(part: string): string[] | null {
  if (!PIPE_SHELL.some(re => re.test(part))) return null
  return part.match(/https?:\/\/[^\s'"|)]+/g) ?? []
}

const DAY = 24 * 60 * 60 * 1000
const NEW_DAYS = 30 // 發佈不到這麼久：可能是剛被搶註的名稱
const FEW_DOWNLOADS = 1000 // 每週下載少於這個數字

/** 一個套件的查詢結果寫成一行；found 為 false 時是註冊站上找不到。 */
export type Checked = { name: string; found: boolean | 'unknown'; version?: string; created?: string; latest?: string; weekly?: number }

/** `npm view <name> version time.created time.modified --json` 的輸出。 */
export function parseNpmView(name: string, stdout: string): Checked {
  try {
    const d = JSON.parse(stdout) as Record<string, unknown>
    const err = d.error as { code?: string } | undefined
    if (err) return { name, found: err.code === 'E404' ? false : 'unknown' }
    return { name, found: true, version: str(d.version), created: str(d['time.created']), latest: str(d['time.modified']) }
  } catch {
    return { name, found: 'unknown' }
  }
}

/** api.npmjs.org/downloads/point/last-week/<name> 的輸出；看不懂就 undefined。 */
export function parseNpmDownloads(stdout: string): number | undefined {
  try {
    const n = (JSON.parse(stdout) as { downloads?: unknown }).downloads
    return typeof n === 'number' ? n : undefined
  } catch {
    return undefined
  }
}

/** `curl -sS -w '\n%{http_code}' https://pypi.org/pypi/<name>/json` 的輸出（最後一行是 HTTP 狀態碼）。 */
export function parsePypi(name: string, stdout: string): Checked {
  const cut = stdout.lastIndexOf('\n')
  const code = stdout.slice(cut + 1).trim()
  if (code === '404') return { name, found: false }
  if (code !== '200') return { name, found: 'unknown' }
  try {
    const d = JSON.parse(stdout.slice(0, cut)) as { info?: { version?: string }; releases?: Record<string, { upload_time_iso_8601?: string }[]> }
    const version = d.info?.version
    const times = Object.values(d.releases ?? {}).flat().map(f => f.upload_time_iso_8601).filter((t): t is string => !!t).sort()
    const latest = version ? (d.releases?.[version] ?? []).map(f => f.upload_time_iso_8601).filter(Boolean).sort()[0] : undefined
    return { name, found: true, version, created: times[0], latest: latest ?? times[times.length - 1] }
  } catch {
    return { name, found: 'unknown' }
  }
}

const REGISTRY = { npm: 'npm', pypi: 'PyPI', other: 'the registry' }

/** 查詢結果的一行說明，可疑的地方標 ⚠。 */
export function describe(c: Checked, eco: Ecosystem, now: number): string {
  if (c.found === false) return `⚠ ${c.name}: not found on ${REGISTRY[eco]} (misspelled or made-up name?)`
  if (c.found === 'unknown') return `${c.name}: could not check ${REGISTRY[eco]} (offline or private registry?)`
  const parts = [c.version ? `${c.name} ${c.version}` : c.name]
  const created = c.created ? Date.parse(c.created) : NaN
  if (!Number.isNaN(created)) {
    const days = Math.floor((now - created) / DAY)
    parts.push(days < NEW_DAYS ? `⚠ first published ${days} day${days === 1 ? '' : 's'} ago` : `first published ${c.created!.slice(0, 10)}`)
  }
  if (c.latest) parts.push(`last ${c.latest.slice(0, 10)}`)
  if (c.weekly !== undefined) parts.push(c.weekly < FEW_DOWNLOADS ? `⚠ ${c.weekly} downloads/week` : `${c.weekly.toLocaleString('en-US')} downloads/week`)
  return parts.join(' · ')
}

/** 整體摘要：有找不到或可疑的套件時寫在前面。 */
export function summarize(found: Install, checked: Checked[], now: number): string {
  const total = found.names.length + found.unchecked.length
  const head = `install ${total} package${total === 1 ? '' : 's'} with ${found.manager}`
  if (found.eco === 'other') return `${head} (not checked here: confirm each name is the one you mean)`
  const missing = checked.filter(c => c.found === false).length
  if (missing) return `${head}: ${missing} not found on ${REGISTRY[found.eco]}`
  const flagged = checked.filter(c => c.found === true && describe(c, found.eco, now).includes('⚠')).length
  if (flagged) return `${head}: ${flagged} look new or little used, check before installing`
  return `${head} (check each name, date and download count)`
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}
