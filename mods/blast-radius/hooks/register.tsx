// 移植自 hamzafer/claude-code-mods 的 blast-radius 0.2.6（MIT 授權，見 ../LICENSE）。
// AgentManners 的改動：遞迴刪除的目標全部在系統暫存資料夾底下、而且路徑寫死時直接放行（見 inTempDir）；
// heredoc 裡要寫進檔案的文字不當成指令檢查（見 stripHeredocs）；
// 裝指定名稱的套件時先查套件註冊站、下載腳本直接交給 shell 時先攔（見 install.ts）。
// Blast Radius: holds risky Bash commands and shows what they would change.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HeldCommand } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'
import { type Checked, describe, findInstall, findPipeShell, type Install, parseNpmDownloads, parseNpmView, parsePypi, summarize } from './install'
import { tallyAll } from './stats'

const PANE = 'blast-radius'
const MAX_LISTED = 200
const DEFAULT_TIMEOUT_SECONDS = 300

// Held by the host, so the drawing redraws when a command is held or released.
const held = atom({ plugin: 'blast-radius', key: 'held' } as const, null as HeldCommand | null)

const MIGRATION =
  /\b(prisma\s+(migrate|db\s+push)|supabase\s+(db\s+(reset|push)|migration\s+up)|drizzle-kit\s+(push|migrate)|knex\s+migrate|sequelize(-cli)?\s+db:migrate|rails\s+db:(migrate|reset|drop)|alembic\s+(upgrade|downgrade)|typeorm\s+migration:run)\b/

type Risk = { risk: HeldCommand['risk']; cwd?: string; targets?: string[]; hasQuotes?: boolean; install?: Install; urls?: string[] }

const MAX_CHECKED = 5 // 一次最多查幾個套件

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = (on, options) => {
  // How long a held command waits for a press before it is cancelled; 0 waits forever.
  const timeoutSeconds = timeoutFrom(options.timeoutSeconds)
  // The press of a Button, by held command id.
  const decisions = new Map<string, 'proceed' | 'cancel'>()
  // The call holding the pane now. Checked and claimed in one step, so two waiting calls can't both take it.
  let holder: string | null = null

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const found = classify(e.command)
    if (!found) return next(e)

    // Nothing draws the session (a plain `claude -p` run): nobody can see the buttons, so refuse now.
    if ((await $.session.surfaces()).length === 0) {
      const measured = await measure($, found)
      return {
        deny:
          `blast-radius: cancelled this command because this session has no screen, so nobody can answer. ` +
          `It would have: ${measured.summary}.${detailsFor(found.risk, measured.details)} Ask the user to run it themselves.`,
      }
    }

    // One command is held at a time; a second waits its turn (the first one's timeout bounds the wait).
    for (;;) {
      // The call ended while it waited its turn: leave the held one alone.
      if (next.signal.aborted) return { deny: 'blast-radius: held this command, but the call was stopped before it was shown.' }
      if (holder === null && (await read($, held)) === null && holder === null) break
      await $.process.run(['sleep', '0.25'])
    }
    holder = e.tool_use_id
    try {
      const measured = await measure($, found)
      const one: HeldCommand = {
        id: e.tool_use_id,
        command: e.command,
        risk: found.risk,
        ...measured,
        where: 'pane',
        secondsLeft: timeoutSeconds > 0 ? timeoutSeconds : null,
      }
      await update($, held, () => one)

      const opened = await $.ui.open({ id: PANE, title: 'Blast Radius', focus: true })
      if (!opened.isPlaced) {
        await update($, held, h => (h ? { ...h, where: 'band' as const } : h)) // too narrow for a pane: draw above the prompt
      }

      // Time spent inside $ calls doesn't count against the hook's time limit.
      // Nobody pressing within the timeout counts as Cancel, so an unattended session never stalls.
      const deadline = timeoutSeconds > 0 ? (await $.clock.now()) + timeoutSeconds * 1000 : null
      let isTimedOut = false
      while (!decisions.has(one.id) && !next.signal.aborted) {
        if (deadline !== null) {
          const left = Math.ceil((deadline - (await $.clock.now())) / 1000)
          if (left <= 0) {
            isTimedOut = !decisions.has(one.id) // a press that landed at the deadline still counts
            break
          }
          if (left !== one.secondsLeft) {
            one.secondsLeft = left
            await update($, held, h => (h && h.id === one.id ? { ...h, secondsLeft: left } : h))
          }
        }
        await $.process.run(['sleep', '0.25'])
      }
      const decision = isTimedOut ? 'cancel' : (decisions.get(one.id) ?? 'cancel')
      decisions.delete(one.id)
      await update($, held, () => null)
      await $.ui.close({ id: PANE })
      // 有裝 am-report 時記一筆（攔下、放行／取消／逾時），給 /am-report 統計
      const outcome = decision === 'proceed' ? 'proceed' : isTimedOut ? 'timeout' : 'cancel'
      await tallyAll($, 'blast-radius', { held: 1, [outcome]: 1 })

      if (decision === 'proceed') return next(e) // runs as written
      if (isTimedOut) {
        return {
          deny:
            `blast-radius: held this command and nobody answered within ${timeoutSeconds} s, so it was cancelled. ` +
            `It would have: ${one.summary}. Don't retry it on your own: ask the user to run it, or run it again once they're back.`,
        }
      }
      return {
        deny: `blast-radius: the user pressed Cancel on this command. It would have: ${one.summary}.${detailsFor(one.risk, one.details)}`,
      }
    } finally {
      holder = null
      // If the hold failed partway, don't leave its command blocking the next call.
      await update($, held, h => (h && h.id === e.tool_use_id ? null : h)).catch(() => {})
    }
  })

  // The hook's loop picks the press up.
  const decide = (id: string, decision: 'proceed' | 'cancel') => {
    decisions.set(id, decision)
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const one = await read($, held)
    const { Text } = $.ui.resolve(e)
    if (!one) return <Text dimColor>Nothing held.</Text>
    return report($, e, one, decide)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const one = await read($, held)
    if (!one || one.where !== 'band' || e.props.hasSurvey) return next(e)
    // a held command takes the whole band until answered; the key lets the band order place it
    return stackBands(undefined, 'blast-radius', report($, e, one, decide), 'below', await (bandOrder ??= readBandOrder($).catch(() => [])))
  })

  // Claude Code 2.1.323+: the engine stacks each plugin's row; the band order sorts them here.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    bandOrder ??= readBandOrder($).catch(() => [])
    const rows = orderRows(e.props.rows, await bandOrder)
    return next(rows ? { ...e, props: { ...e.props, rows } } : e)
  })
}

// The band order file, as the claude-code-mods checklist saves it; [] on any error.
async function readBandOrder($: EngineInterface): Promise<string[]> {
  const file = bandsFile(await $.env.get('CLAUDE_CONFIG_DIR'), await $.env.get('HOME'))
  return file && (await $.fs.exists(file)) ? parseOrder(await $.fs.read(file)) : []
}

// Forgets the cached band order, for tests.
export function resetBandOrder() {
  bandOrder = undefined
}

function report(
  $: EngineInterface,
  e: Parameters<EngineInterface['ui']['resolve']>[0],
  one: HeldCommand,
  decide: (id: string, d: 'proceed' | 'cancel') => void,
) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const label = {
    delete: 'Deletes files',
    'force-push': 'Force push',
    migration: 'Database migration',
    install: 'Installs packages',
    'pipe-shell': 'Runs a downloaded script',
  }[one.risk]
  const shown = one.where === 'band' ? one.details.slice(0, 5) : one.details
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text>
        <Text color="red" bold>{'⚠ Blast Radius held a command '}</Text>
        <Text dimColor>{`(${label})`}</Text>
      </Text>
      <Text color="yellow" wrap="truncate-end">{`$ ${one.command}`}</Text>
      <Text bold>{one.summary}</Text>
      {shown.map(line => (
        <Text dimColor wrap="truncate-end">{`  ${line}`}</Text>
      ))}
      {one.details.length > shown.length && <Text dimColor>{`  … ${one.details.length - shown.length} more`}</Text>}
      <Box flexDirection="row" gap={1}>
        <Button key="cancel" label="Cancel (n)" hotkey="n" variant="primary" autoFocus onPress={() => decide(one.id, 'cancel')} />
        <Button key="proceed" label="Proceed (y)" hotkey="y" onPress={() => decide(one.id, 'proceed')} />
        {one.secondsLeft != null && (
          <Text key="countdown" color={one.secondsLeft <= 10 ? 'yellow' : undefined} dimColor={one.secondsLeft > 10}>
            {`auto-cancels in ${one.secondsLeft} s`}
          </Text>
        )}
      </Box>
    </Box>
  )
}

// The timeoutSeconds option as whole seconds: a number or a numeric string, 0 to wait forever.
export function timeoutFrom(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return DEFAULT_TIMEOUT_SECONDS
  return Math.ceil(n) // a positive fraction stays a timeout, never 0 (wait forever)
}

// Which risky kind a command is, if any, looking at each part of a compound command.
export function classify(command: string): Risk | null {
  let cwd: string | undefined
  for (const part of stripHeredocs(command).split(/&&|\|\||;|\n/)) {
    const words = split(part.trim())
    if (words[0] === 'cd' && words[1]) cwd = words[1]
    const at = words.findIndex(w => w === 'rm')
    if (at !== -1 && (at === 0 || words[at - 1] === 'sudo')) {
      const args = words.slice(at + 1)
      const flags = args.filter(a => a.startsWith('-'))
      const isRecursive = flags.some(f => f === '--recursive' || (/^-[a-zA-Z]+$/.test(f) && /[rR]/.test(f)))
      // Quotes are gone after split: remember they were there, so '~' or '$HOME' are not expanded as if bare.
      const targets = args.filter(a => !a.startsWith('-'))
      // 只刪系統暫存資料夾裡的東西：不用攔，看下一段
      if (isRecursive && targets.length > 0 && targets.every(t => inTempDir(t, cwd))) continue
      if (isRecursive) return { risk: 'delete', cwd, targets, ...(/['"\\]/.test(command) ? { hasQuotes: true } : {}) }
    }
    if (words[0] === 'git' && words.includes('push') && words.some(w => w === '-f' || w.startsWith('--force') || /^\+/.test(w))) {
      return { risk: 'force-push', cwd }
    }
    if (MIGRATION.test(part)) return { risk: 'migration', cwd }
    const urls = findPipeShell(part)
    if (urls) return { risk: 'pipe-shell', cwd, urls }
    const install = findInstall(words)
    if (install) return { risk: 'install', cwd, install }
  }
  return null
}

// 接收 heredoc 後會把內容當指令執行的程式：這些的 heredoc 內容照樣檢查
const RUNS_INPUT = /(^|[\s(])(sudo\s+)?(bash|sh|zsh|dash|ksh|fish|ssh|eval|xargs|source|\.)(\s|$)/

// heredoc（<<EOF 到 EOF 之間）是交給 cat、python 這類程式的文字，不是要執行的指令：檢查前先拿掉。
// 交給 shell（bash、sh、ssh…）的 heredoc 會被執行，照樣保留檢查。<<< 不是 heredoc，不處理。
export function stripHeredocs(command: string): string {
  const lines = command.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    out.push(line)
    const docs: { end: string; tabs: boolean; keep: boolean }[] = []
    for (const m of line.matchAll(/(?<!<)<<(-?)[ \t]*(['"]?)([A-Za-z_][\w.-]*)\2/g)) {
      const receiver = line.slice(0, m.index).split(/&&|\|\||;|\|/).pop() ?? ''
      docs.push({ end: m[3]!, tabs: m[1] === '-', keep: RUNS_INPUT.test(receiver) })
    }
    for (const d of docs) {
      for (i++; i < lines.length; i++) {
        const l = lines[i]!
        if ((d.tabs ? l.replace(/^\t+/, '') : l) === d.end) break
        if (d.keep) out.push(l)
      }
    }
  }
  return out.join('\n')
}

// 系統暫存資料夾：macOS 的 /tmp（就是 /private/tmp）與 /var/folders（$TMPDIR 所在），Linux 的 /tmp
const TEMP_ROOTS = ['/tmp/', '/private/tmp/', '/var/folders/', '/private/var/folders/']

// 這個刪除目標是否確定在暫存資料夾「底下」（不是暫存資料夾本身）。
// 只認寫死的路徑：用了變數（$）、指令替換（`）、~、反斜線、..、結尾斜線（可能跟著連結刪到別處）都不算。
// 相對路徑要看前面 cd 到的資料夾，那個資料夾也要寫死、在暫存資料夾裡。
export function inTempDir(target: string, cwd: string | undefined): boolean {
  const literal = (p: string) => p !== '' && !/[$`~\\]/.test(p) && !p.split('/').includes('..')
  if (!literal(target) || target.endsWith('/')) return false
  const full = target.startsWith('/') ? target : cwd && cwd.startsWith('/') && literal(cwd) ? `${cwd.replace(/\/+$/, '')}/${target}` : ''
  if (!full) return false
  const path = full.replace(/\/{2,}/g, '/').replace(/\/\.(?=\/|$)/g, '')
  return TEMP_ROOTS.some(root => path.startsWith(root) && path.length > root.length && path.slice(root.length) !== '*')
}

// What the command would touch, from the tools' own commands.
// Paths the preview can't resolve without running the command: shell variables, command substitution, ~user.
// git in a folder the command names, before any prompt: never run that repo's own fsmonitor hook.
const GIT = ['git', '-c', 'core.fsmonitor=false', '--no-optional-locks']
const UNRESOLVED = /[$`]|^~[^/]/
const UNRESOLVED_QUOTED = /[$`~]/ // with quotes around, even ~ and $HOME are unknown

async function measure($: EngineInterface, found: Risk): Promise<Pick<HeldCommand, 'summary' | 'details'>> {
  // ~ and $HOME are expanded here; anything else with a variable is reported as unknown, never as "nothing".
  const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
  // With quotes in the command we can't tell '~' (literal) from ~ (home): don't expand, report it instead.
  const expand = (p: string) => (home && !found.hasQuotes ? p.replace(/^~(?=\/|$)/, home).replace(/\$\{HOME\}|\$HOME\b/g, home) : p)
  const cwd = found.cwd ? expand(found.cwd) : undefined
  const unresolved = found.hasQuotes ? UNRESOLVED_QUOTED : UNRESOLVED
  const init = cwd && !unresolved.test(cwd) ? { cwd, timeoutMs: 10_000 } : { timeoutMs: 10_000 }
  try {
    if (found.risk === 'delete') {
      const targets = (found.targets ?? []).map(expand)
      const unknown = targets.filter(t => unresolved.test(t))
      if (unknown.length > 0 || (cwd !== undefined && unresolved.test(cwd))) {
        const list = unknown.length > 0 ? unknown : [`cd ${found.cwd}`]
        return { summary: `can't preview: ${list.length === 1 ? 'a path uses' : `${list.length} paths use`} a shell variable, check by hand`, details: list.slice(0, MAX_LISTED) }
      }
      // Unquoted $t expands globs, and nothing else, without running the command. A name starting with `-`
      // (a file called `-delete` matched by `*`) goes in as `./-delete`, so du and find never read it as a flag.
      const script =
        'shopt -s nullglob; for t in "$@"; do for p in $t; do [ -e "$p" ] || continue; case $p in -*) p=./$p ;; esac; ' +
        'echo "S $(du -sk -- "$p" | cut -f1)"; find "$p" -type f | head -n 5000 | sed "s/^/F /"; done; done'
      const r = await $.process.run(['bash', '-c', script, 'blast-radius', ...targets], init)
      const lines = r.stdout.split('\n')
      const files = lines.filter(l => l.startsWith('F ')).map(l => short(l.slice(2), targets))
      const kb = lines.filter(l => l.startsWith('S ')).reduce((sum, l) => sum + Number(l.slice(2)), 0)
      if (files.length === 0 && kb === 0) return { summary: 'delete nothing that exists right now', details: [] }
      return {
        summary: `delete ${files.length >= 5000 ? '5000+' : files.length} file${files.length === 1 ? '' : 's'} (${size(kb)})`,
        details: files.slice(0, MAX_LISTED),
      }
    }
    if (found.risk === 'pipe-shell') {
      const urls = found.urls ?? []
      return {
        summary: 'run a script straight from the internet, unread: open the URL and read it first',
        details: urls.length ? urls.map(u => `from ${u}`) : ['the script URL is not written out in the command'],
      }
    }
    if (found.risk === 'install' && found.install) {
      const inst = found.install
      const names = inst.eco === 'other' ? [] : inst.names.slice(0, MAX_CHECKED)
      const checked = await Promise.all(names.map(n => check($, inst, n, init)))
      const now = await $.clock.now()
      const skipped = inst.eco === 'other' ? [] : inst.names.slice(MAX_CHECKED)
      const details = [
        ...(inst.eco === 'other' ? inst.names : checked.map(c => describe(c, inst.eco, now))),
        ...skipped.map(n => `${n}: not checked (only the first ${MAX_CHECKED} are)`),
        ...inst.unchecked.map(u => `${u}: not from the registry, check the source`),
      ]
      return { summary: summarize(inst, checked, now), details: details.slice(0, MAX_LISTED) }
    }
    if (found.risk === 'force-push') {
      const lost = await $.process.run([...GIT, 'log', '--oneline', 'HEAD..@{u}'], init)
      const ahead = await $.process.run([...GIT, 'log', '--oneline', '@{u}..HEAD'], init)
      const gone = lost.stdout.split('\n').filter(Boolean)
      const added = ahead.stdout.split('\n').filter(Boolean)
      return {
        summary: `overwrite the remote branch: ${gone.length} remote commit${gone.length === 1 ? '' : 's'} lost, ${added.length} pushed (as of the last fetch)`,
        details: [...gone.map(c => `lost   ${c}`), ...added.map(c => `pushed ${c}`)].slice(0, MAX_LISTED),
      }
    }
    const status = await $.process.run([...GIT, 'status', '--porcelain'], init)
    const touched = status.stdout.split('\n').filter(l => /migrat|schema|prisma|supabase|drizzle/i.test(l))
    return {
      summary: 'change the database schema (not previewable here)',
      details: touched.map(l => `uncommitted ${l.trim()}`).slice(0, MAX_LISTED),
    }
  } catch {
    return { summary: `run a risky ${found.risk} command (could not measure it)`, details: [] }
  }
}

// 到套件註冊站查一個套件：npm 用專案自己的 npm 設定（私有 registry 照樣能查），PyPI 用公開 API。
async function check($: EngineInterface, inst: Install, name: string, init: { cwd?: string; timeoutMs: number }): Promise<Checked> {
  try {
    if (inst.eco === 'npm') {
      const view = await $.process.run(['npm', 'view', name, 'version', 'time.created', 'time.modified', '--json'], init)
      const c = parseNpmView(name, view.stdout)
      if (c.found !== true) return c
      const dl = await $.process.run(['curl', '-fsS', '--max-time', '5', `https://api.npmjs.org/downloads/point/last-week/${name}`], { timeoutMs: 8_000 })
      return { ...c, weekly: parseNpmDownloads(dl.stdout) }
    }
    const r = await $.process.run(['curl', '-sS', '--max-time', '8', '-w', '\n%{http_code}', `https://pypi.org/pypi/${encodeURIComponent(name)}/json`], { timeoutMs: 10_000 })
    return parsePypi(name, r.stdout)
  } catch {
    return { name, found: 'unknown' }
  }
}

// 裝套件、下載腳本被擋時，把每個套件的查詢結果（或腳本網址）一併告訴 AI，它才知道是哪個名稱有問題
function detailsFor(risk: HeldCommand['risk'], details: string[]): string {
  if ((risk !== 'install' && risk !== 'pipe-shell') || details.length === 0) return ''
  return ` Details: ${details.slice(0, 5).join('; ')}${details.length > 5 ? `; … ${details.length - 5} more` : ''}.`
}

// Shell-like words: quotes kept together, the quotes themselves dropped.
function split(text: string) {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^["']|["']$/g, ''))
}

// A path from the folder being deleted (build/chunk-1.js), not the whole path.
function short(file: string, targets: string[]) {
  for (const t of targets) {
    const base = t.replace(/\/+$/, '')
    const parent = base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : ''
    if (parent && file.startsWith(parent)) return file.slice(parent.length)
  }
  return file
}

function size(kb: number) {
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`
  return `${kb} KB`
}
