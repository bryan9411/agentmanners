// 移植自 hamzafer/claude-code-mods 的 secret-guard 0.1.3（MIT 授權，見 ../LICENSE），由 register.tsx 呼叫 registerSecrets。
// 機密要進入 AI 對話或離開這台電腦前，先問使用者：
//   1. 讀取與送出：讀機密檔、印出環境變數、上傳、帶金鑰連外部網站（判斷在 env.ts），執行前先問。
//   2. 寫檔：Write／Edit 新增金鑰到 git 會收的檔案時先問；git 忽略的檔案只通知。
//   3. Git：commit、push 先掃會帶上去的內容，有金鑰或新加入的機密檔就問。
//   4. 使用者訊息：自己貼了金鑰或用 @ 附上機密檔，送出前先問。
//   5. 其他工具輸出：金鑰自動換成標籤，不用問（最後一道，接住前面沒料到的情況）。
// 沒有畫面可以問時一律不放行。偵測用內建規則，有裝 gitleaks 再加上它的；都在本機執行。
// 詢問和通知只寫金鑰的種類或檔名，不寫內容。
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import { type Ask, card, cardOf, type Choice, type ChoiceId, CHOICES as C, codeOf, describeZh, hideCard, showCard, whatZh, withDescriptions } from './card'
import { accessRisks, isOutbound, isSecretPath, mentionedSecrets, type Risk, setTrusted } from './env'
import { addedLines, builtin as builtinAll, describe, type Finding, hideSecrets, mapStrings, MARKER, maskValues, newFiles, redact, unique } from './rules'
import { tally } from './stats'

// `git`, then any global options (`-c k=v`, `-C dir`, `--no-pager`), then the subcommand.
// The three option forms can't match the same text, so a long run of them can't backtrack.
const GIT = String.raw`\bgit(?:[ \t]+(?:-[cC][ \t]+[^\s-]\S*|--[\w-]+(?:=\S+)?|-[^\s-cC]\S*))*[ \t]+`
const GIT_COMMIT = new RegExp(`${GIT}commit\\b`)
const GIT_ADD = new RegExp(`${GIT}add\\b`)
const GIT_INIT = new RegExp(`${GIT}init\\b`)
const GIT_PUSH = new RegExp(`${GIT}push\\b`)
// A commit or push with its global options, matched on the bare command (quotes filled, same
// length), so the options' place in the real command is known and a `-C` read from there.
const GIT_STEP = /\bgit((?:[ \t]+(?:-[cC][ \t]+[^\s-]\S*|--[\w-]+(?:=\S+)?|-[^\s-cC]\S*))*)[ \t]+(commit|push)\b/dg
const GIT_SAFE = ['git', '-c', 'core.fsmonitor=false', '--no-pager'] as const
// Tools whose results are the person's own words or Claude's: nothing to hide from Claude.
const SKIP = new Set(['AskUserQuestion', 'TodoWrite', 'ExitPlanMode', 'EnterPlanMode'])
const WRITES = new Set(['Write', 'Edit', 'NotebookEdit', 'MultiEdit'])
const GITLEAKS_MAX = 2_000_000 // a diff
const TRUNCATED = '\n[secret-guard: cut at 4 MiB]'
const GITLEAKS_OUTPUT_MAX = 512_000 // a tool's output: bigger outputs get the built-in rules only, to stay fast

const CHECK_FAILED = 'secret-guard: its check failed, so the call was blocked to be safe. Tell the user; they can turn secret-guard off in /plugin.'

// 這次對話裡使用者的決定，只放在記憶體：說過「不是機密」的值、選過遮蔽版的檔案、允許過的登入（變數＋網站）
const notSecret = new Set<string>()
const maskedOk = new Set<string>()
const authOk = new Set<string>()
const builtin = (text: string) => builtinAll(text).filter(f => !notSecret.has(f.secret))

type Stats = { hidden: Map<string, number>; held: number; blocked: number }
const stats: Stats = { hidden: new Map(), held: 0, blocked: 0 }
// undefined: not looked for yet; null: not installed (looked for again after 5 minutes).
let gitleaks: string | null | undefined
let gitleaksCheckedAt = 0

// 擋下、遮掉、詢問時，有裝 am-report 就記一筆次數（不記內容），給 /am-report 統計
async function count($: EngineInterface, key: string, n = 1) {
  await tally($, 'secret-guard', key, n)
}

export const registerSecrets: Register = (on, options) => {
  const redactOutput = options.redactOutput !== false
  const useGitleaks = options.useGitleaks !== false
  setTrusted(options.trustedFiles)

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command
      .register({ name: 'secret-guard', description: '看 secret-guard 這次對話遮掉、詢問了什麼，以及用哪一套偵測規則' })
      .catch(() => {}) // a name Claude Code already has is refused: start anyway
    return r
  })

  on('command.run', { command: 'secret-guard' }, async $ => ({ text: await report($, useGitleaks) }))

  // 詢問視窗：上方畫資訊卡，選項補上說明（$.ui.ask 只收選項文字）
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const ask = cardOf(e.props.questions)
    if (!ask) return next(e)
    return card(ask, $.ui.resolve(e), await next({ ...e, props: { ...e.props, questions: withDescriptions(e.props.questions, ask) } }))
  })

  // 2. Writes.
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const denied = await checkWrite($, e.file_path, e.content, useGitleaks)
    return denied ? { deny: denied } : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: CHECK_FAILED }))
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const denied = await checkWrite($, e.file_path, e.new_string, useGitleaks, e.old_string)
    return denied ? { deny: denied } : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: CHECK_FAILED }))
  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const denied = await checkWrite($, e.notebook_path, e.new_source ?? '', useGitleaks)
    return denied ? { deny: denied } : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: CHECK_FAILED }))

  // 3. Git, before it runs.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const shell = bare(e.command)
    const commit = GIT_COMMIT.test(shell)
    const push = GIT_PUSH.test(shell)
    if (!commit && !push) return next(e)
    // Each commit and push call, in its own folder: `git -C a commit && git -C b commit` checks both.
    const seen = new Set<string>()
    for (const { step, dir: c, at, rest } of gitSteps(e.command)) {
      const revs = step === 'push' ? pushRevs(rest) : []
      if (revs === null || /(?:^|\s)--dry-run(?:\s|$)/.test(rest)) continue // 什麼都不會送出去
      const cwd = await runDir($, e.command, c, at)
      if (seen.has(`${step} ${cwd}`)) continue
      seen.add(`${step} ${cwd}`)
      // A commit with its own `git -C` runs elsewhere than the add: scan every untracked file there.
      let diff = await gitDiff($, cwd, step, GIT_ADD.test(shell) ? (c ? [] : addPaths(e.command)) : null, revs)
      // `git init && git add . && git commit`: no repo yet, so git can't answer. The folder's
      // files are what the first commit takes; a folder the command makes has none yet.
      // Only when git says the folder is no repo: a timeout in a big repo still asks.
      if (diff === null && step === 'commit' && GIT_INIT.test(shell) && (await notARepo($, cwd))) diff = await folderFiles($, cwd)
      if (diff === null) {
        // git couldn't say what goes in (not a repo, a timeout): ask rather than wave it through.
        stats.held++
        await count($, 'asked')
        if (await allow($, { title: `這次 ${step} 沒辦法檢查`, question: `讀不到這次 ${step} 的內容，沒辦法檢查有沒有機密。仍要執行嗎？`, rows: [['資料夾', short(cwd)], ['原因', 'git 沒有回應']], tone: 'keep', code: await shown($, e.command, [], 2, useGitleaks) }, step === 'push' ? C.pushOnce : C.commitOnce)) continue
        stats.blocked++
        await count($, 'blocked')
        return { deny: `secret-guard: the user blocked this ${step}: secret-guard couldn't read what it adds, so it wasn't checked for keys.` }
      }
      const found = await findInDiff($, diff, useGitleaks)
      for (const file of newFiles(diff)) if (isSecretPath(file) && !notSecret.has(file)) found.push({ finding: { kind: 'secret file', secret: file }, file })
      if (found.length === 0 && diff.endsWith(TRUNCATED)) {
        // Over 4 MiB of changes: the rest wasn't read, so say so instead of passing it as clean.
        stats.held++
        await count($, 'asked')
        if (await allow($, { title: `這次 ${step} 太大，只檢查了一部分`, question: `這次 ${step} 太大，檢查過的部分沒有機密，其餘沒看到。仍要執行嗎？`, rows: [['資料夾', short(cwd)]], tone: 'keep', code: await shown($, e.command, [], 2, useGitleaks) }, step === 'push' ? C.pushOnce : C.commitOnce)) continue
        stats.blocked++
        await count($, 'blocked')
        return { deny: `secret-guard: the user blocked this ${step}: it was too big for secret-guard to check whole.` }
      }
      if (found.length === 0) continue
      const what = `${describe(found.map(f => f.finding))} in ${[...new Set(found.map(f => f.file))].slice(0, 3).join(', ')}`
      stats.held++
      await count($, 'asked')
      // A cut diff with a key in its start: one ask says both, so allowing it once can't skip the cut.
      const files = [...new Set(found.map(f => f.file))].slice(0, 3).join('、')
      const kinds = describeZh(found.map(f => f.finding))
      const cut: [string, string][] = diff.endsWith(TRUNCATED) ? [['注意', '內容太大，只檢查了一部分']] : []
      if (await allow($, { title: `${step} 帶到機密`, question: `這次 ${step} 會帶上${gap(kinds).trimEnd()}（${files}）${cut.length > 0 ? '，而且內容太大只檢查了一部分' : ''}。要繼續嗎？`, rows: [['內容', kinds], ['檔案', files], ['去向', step === 'push' ? '遠端的 git 儲存庫' : 'git 歷史'], ...cut], tone: step === 'push' ? 'send' : 'keep', code: await shown($, e.command, [], 3 + cut.length, useGitleaks) }, step === 'push' ? C.pushOnce : C.commitOnce, found.map(f => f.finding))) continue
      stats.blocked++
      await count($, 'blocked')
      return {
        deny: `secret-guard: the user blocked this ${step}: it adds what looks like ${what}. Take the secret out of the code (read it from an environment variable or a git-ignored file), ${step === 'push' ? 'rewrite the commit that added it, ' : 'unstage it, '}then try again. If the key was real, tell the user to rotate it.`,
      }
    }
    return next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: CHECK_FAILED }))

  // 4. 使用者自己貼的金鑰、用 @ 附上的機密檔
  if (options.checkPrompts !== false) {
    on('prompt.submit', async ($, e, next) => {
      const found = await scan($, e.text, useGitleaks)
      const files = mentionedSecrets(e.text)
      if (found.length === 0 && files.length === 0) return next(e)
      const what = [...(found.length > 0 ? [describeZh(found)] : []), ...files].join('、')
      // 指令（/xxx）的內容改不了；附上的檔案也遮不了：只能擋下或照送
      const canMask = files.length === 0 && e.command === undefined
      // 通知、排程、別的對話送來的訊息：沒有人在等著回答，直接遮掉
      const isPerson = !['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message'].includes(e.origin?.kind)
      stats.held++
      await count($, 'asked')
      const pick = isPerson
        ? await choose($, { title: '你的訊息裡有機密', question: `你的訊息帶有${gap(what).trimEnd()}，會送到模型服務商。要怎麼處理？`, rows: [['內容', what], ['去向', 'AI 對話（模型服務商）']], tone: 'send', choices: canMask ? [C.dontSend, C.sendMasked, C.sendAsIs, C.notSecret] : [C.dontSend, C.sendAsIs] })
        : null
      if (pick === 'notSecret') for (const f of found) notSecret.add(f.secret)
      if (pick === 'notSecret' || pick === 'once') return next(e)
      if (canMask && (pick === 'masked' || pick === null)) {
        for (const f of found) stats.hidden.set(f.kind, (stats.hidden.get(f.kind) ?? 0) + 1)
        return next({ ...e, text: redact(e.text, found) })
      }
      stats.blocked++
      await count($, 'blocked')
      return { drop: `secret-guard：訊息沒有送出，因為裡面有${gap(what).trimEnd()}。` }
    }).catch(($, e, next) => (next.called ? next(e) : { drop: 'secret-guard：沒辦法檢查這則訊息有沒有機密，所以沒有送出。可以到 /plugin 關掉這項檢查。' }))
  }

  // 1 與 5. 執行前先問，執行後遮掉輸出裡的金鑰
  on('tool.call', async ($, e, next) => {
    const gate = await checkAccess($, e, useGitleaks)
    if (gate.deny !== undefined) return { deny: gate.deny }
    if (gate.show === 'masked') return maskResult(await next(e)) as never
    if (gate.show === 'raw') return next(e) // 使用者允許這一次看原文
    const r = await next(e)
    if (!redactOutput || SKIP.has(e.tool) || r.deny !== undefined || typeof r.text !== 'string') return r
    // The tool's own record is scanned, string by string: the text the model reads is mapped
    // from it (Read adds line numbers, an MCP mapper may escape), so a secret found in that
    // text may not be a substring of the record. The record is what gets rewritten.
    // Write and Edit records hold the whole file (originalFile, the patch) that Claude never
    // reads: there only the text Claude reads is scanned.
    const leaves: string[] = []
    if (!WRITES.has(e.tool)) mapStrings(r.result, s => (leaves.push(s), s))
    const context = r.context ?? []
    const found = await scanAll($, [...leaves, ...context], useGitleaks)
    // What the model reads but the record doesn't spell the same way (a mapper that adds or
    // reshapes text): withheld whole, redacted. A kind already found in the record is covered.
    const kinds = new Set(found.map(f => f.kind))
    const left = unique(builtin(r.text)).filter(f => !kinds.has(f.kind) && !leaves.some(l => l.includes(f.secret)))
    if (found.length === 0 && left.length === 0) return r
    const all = [...found, ...left]
    for (const f of all) stats.hidden.set(f.kind, (stats.hidden.get(f.kind) ?? 0) + 1)
    await count($, 'masked', all.length)
    $.ui.toast(`secret-guard：已遮掉 ${e.tool} 輸出裡的${gap(describeZh(all)).trimEnd()}`)
    // Context entries other hooks attached can't be rewritten or dropped, only withheld with the
    // result: so a secret there, an error, or one only the mapped text shows withholds it all.
    const inContext = context.some(c => all.some(f => c.includes(f.secret)))
    if (r.isError || left.length > 0 || inContext) return { deny: redact([r.text, ...context].join('\n'), all) }
    return { result: mapStrings(r.result, s => redact(s, found)), context: r.context } as typeof r
  }).catch(() => ({ deny: CHECK_FAILED }))
}

// 執行前：有風險就問。回傳擋下的原因，或結果要怎麼給 AI 看
async function checkAccess($: EngineInterface, e: { tool: string }, useGitleaks: boolean): Promise<{ deny?: string; show?: 'raw' | 'masked' }> {
  const input = e as Record<string, unknown> & { tool: string }
  const { risks, net, to = [] } = accessRisks(e)
  // 檔名看不出來的捷徑（symlink）：看它真正指到哪裡
  if (input.tool === 'Read' && risks.length === 0 && typeof input.file_path === 'string') {
    const real = await $.fs.stat(input.file_path).then(s => s.realPath, () => undefined)
    if (real && real !== input.file_path && isSecretPath(real)) risks.push({ way: 'read', what: short(real) })
  }
  // 指令或參數裡直接寫著金鑰、又會連到外部
  let typed: Finding[] = []
  if (net) {
    const texts: string[] = []
    if (isOutbound(input.tool)) mapStrings(input, s => (texts.push(s), s))
    else if (typeof input.command === 'string') texts.push(input.command)
    typed = await scanAll($, texts, useGitleaks)
  }
  const left = risks.filter(r => !(r.way === 'auth' && authOk.has(authKey(r))))
  if (left.length === 0 && typed.length === 0) return {}

  const names = (way: Risk['way']) => [...new Set(left.filter(r => r.way === way).map(r => r.what))].slice(0, 3).join(', ')
  const zh = (way: Risk['way']) => [...new Set(left.filter(r => r.way === way).map(r => whatZh(r.what)))].slice(0, 3).join('、')
  const via = isOutbound(input.tool) ? `${input.tool} 工具` : input.tool === 'Read' ? '讀取檔案' : '執行指令'
  const isSend = left.some(r => r.way === 'send') || typed.length > 0
  const code = async (infoRows: number) => (typeof input.command === 'string' ? { code: await shown($, input.command, left.map(r => r.what), infoRows, useGitleaks) } : {})
  const denied = async (why: string) => {
    stats.blocked++
    await count($, 'blocked')
    return { deny: `secret-guard: the user blocked this: ${why} Don't try another way to get or send it. Use .env.example or variable names only, or ask the user.` }
  }

  if (!isSend && left.every(r => r.way === 'read')) {
    const what = names('read')
    const isBackground = input.run_in_background === true || input.tool === 'Monitor' // 輸出不會從這裡回來，遮不到
    if (!isBackground && maskedOk.has(what)) return { show: 'masked' }
    stats.held++
    await count($, 'asked')
    const pick = await choose($, { title: 'AI 要讀取機密', question: `AI 要讀取${gap(zh('read')).trimEnd()}，內容會送到模型服務商。要怎麼處理？`, rows: [['內容', zh('read')], ['方式', via], ['去向', 'AI 對話（模型服務商）']], tone: 'read', ...(await code(3)), choices: isBackground ? [C.block, C.readOnce] : [C.block, C.masked, C.readOnce] })
    if (pick === 'once') return { show: 'raw' }
    if (pick !== 'masked') return denied(`reading ${what}.`)
    maskedOk.add(what)
    return { show: 'masked' }
  }

  stats.held++
  await count($, 'asked')
  if (!isSend && left.every(r => r.way === 'auth')) {
    const hosts = [...new Set(left.map(r => r.host))].join(', ')
    const pick = await choose($, { title: '用機密登入外部網站', question: `要用${gap(zh('auth'))}登入 ${siteZh(hosts)} 嗎？`, rows: [['內容', zh('auth')], ['方式', via], ['去向', siteZh(hosts)]], tone: 'send', ...(await code(3)), choices: [C.block, C.authOnce, C.session] })
    if (pick === 'session') for (const r of left) authOk.add(authKey(r))
    return pick === 'once' || pick === 'session' ? {} : denied(`signing in to ${hosts} with ${names('auth')}.`)
  }
  const parts: string[] = []
  if (names('send')) parts.push(`sends ${names('send')} out of this computer`)
  if (typed.length > 0) parts.push(`sends what looks like ${describe(typed)} out of this computer`)
  if (names('auth')) parts.push(`signs in with ${names('auth')}`)
  if (names('copy')) parts.push(`copies ${names('copy')} into a file that isn't protected`)
  if (names('read')) parts.push(`puts ${names('read')} into the chat`)
  const what = parts.join(' and ')
  // 只有指令裡寫著的值才能說「不是機密」；檔案要從設定的 trustedFiles 排除
  const sent = [zh('send'), typed.length > 0 ? describeZh(typed) : '', zh('auth')].filter(Boolean).join('、')
  const rows: [string, string][] = []
  // 目的地：看得出是哪個風險的就用它的，不然列出指令連到的地方
  const known = left.flatMap(r => (r.way === 'send' || r.way === 'auth') && r.host ? [siteZh(r.host)] : [])
  const target = isOutbound(input.tool) ? via : [...new Set(known.length > 0 ? known : to)].slice(0, 3).join('、').slice(0, 80)
  if (sent) rows.push(['送出', sent], ['去向', target || '看不出來，請看指令'])
  if (zh('copy')) rows.push(['複製', zh('copy')])
  if (zh('read')) rows.push(['讀取', zh('read')])
  rows.push(['方式', via])
  const ask = isSend
    ? { title: '機密要離開這台電腦', question: `${isOutbound(input.tool) ? via : '這個指令'}會把${gap(sent)}送到外部${target && !isOutbound(input.tool) ? `（${target}）` : ''}。要繼續嗎？`, rows, tone: 'send' as const }
    : { title: '機密要複製到沒保護的檔案', question: `這個指令會把${gap(zh('copy') || zh('read'))}複製到沒保護的檔案。要繼續嗎？`, rows, tone: 'read' as const }
  if (!(await allow($, { ...ask, ...(await code(rows.length)) }, isSend ? C.sendOnce : C.copyOnce, left.length === 0 ? typed : []))) return denied(`it ${what}.`)
  return left.some(r => r.way === 'read') ? { show: 'raw' } : {}
}

// 資訊卡上的指令：先遮掉金鑰和密碼，再挑出相關的幾行
async function shown($: EngineInterface, command: string, names: readonly string[], infoRows: number, useGitleaks: boolean) {
  return codeOf(hideSecrets(command, await scan($, command, useGitleaks)), names, infoRows)
}

// 中文接英文或數字時加空格：「帶有 GitHub token」「帶有私鑰」
const gap = (s: string) => (/^[\w.$~`/]/.test(s) ? ` ${s} ` : s)
const siteZh = (hosts: string) => hosts.replace('an unknown site', '不明的網站')
const authKey = (r: Risk) => `${r.what} ${r.host ?? ''}`

// 遮蔽版：只留變數名稱。看不懂的結果（圖片、PDF、存到別處的長輸出）整個不給
function maskResult(r: ToolCallResult): ToolCallResult {
  if (r.deny !== undefined) return r
  const context = r.context ?? []
  const withhold = () => ({ deny: ['secret-guard: the user chose the masked view.', maskValues(r.text ?? ''), ...context.map(maskValues)].join('\n') })
  if (r.isError || context.length > 0) return withhold()
  const rec = r.result as { stdout?: unknown; stderr?: unknown; persistedOutputPath?: unknown; rawOutputPath?: unknown; backgroundTaskId?: unknown; isImage?: unknown; type?: unknown; file?: { content?: unknown } } | null
  if (rec && typeof rec.stdout === 'string' && !rec.persistedOutputPath && !rec.rawOutputPath && !rec.backgroundTaskId && !rec.isImage) {
    return { result: { ...rec, stdout: maskValues(rec.stdout), stderr: typeof rec.stderr === 'string' ? maskValues(rec.stderr) : '' } } as ToolCallResult
  }
  if (rec && rec.type === 'text' && rec.file && typeof rec.file.content === 'string') {
    return { result: { ...rec, file: { ...rec.file, content: maskValues(rec.file.content) } } } as ToolCallResult
  }
  return withhold()
}

// Built-in rules, plus gitleaks when installed; one finding per distinct secret.
export async function scan($: EngineInterface, text: string, useGitleaks: boolean, max = GITLEAKS_MAX): Promise<Finding[]> {
  if (text.length < 8) return []
  const found = builtin(text)
  if (useGitleaks && text.length <= max) found.push(...(await runGitleaks($, text)))
  return unique(found)
}

// Several strings: the built-in rules on each, gitleaks once on them all. A finding that
// spans two strings can't be cut out of either, so gitleaks's are kept only when one string holds it.
async function scanAll($: EngineInterface, texts: readonly string[], useGitleaks: boolean): Promise<Finding[]> {
  const found = texts.flatMap(t => builtin(t))
  const joined = texts.filter(t => t.length >= 8).join('\n')
  if (useGitleaks && joined.length >= 8 && joined.length <= GITLEAKS_OUTPUT_MAX) {
    for (const f of await runGitleaks($, joined)) if (texts.some(t => t.includes(f.secret))) found.push(f)
  }
  return unique(found)
}

async function runGitleaks($: EngineInterface, text: string): Promise<Finding[]> {
  const bin = await findGitleaks($)
  if (!bin) return []
  try {
    // From a neutral folder, with gitleaks:allow comments ignored: the repo being read can't
    // switch the scan off with its own .gitleaks.toml, .gitleaksignore or inline comments.
    const tmp = (await $.env.get('TMPDIR')) || '/tmp'
    const r = await $.process.run(
      [bin, 'stdin', '--no-banner', '--log-level', 'error', '--ignore-gitleaks-allow', '-f', 'json', '-r', '-', '--exit-code', '0'],
      { stdin: text, cwd: tmp, timeoutMs: 10_000 },
    )
    if (r.exitCode !== 0) return []
    const rows = JSON.parse(r.stdout || '[]') as { RuleID?: string; Secret?: string }[]
    return rows.filter(x => typeof x.Secret === 'string' && x.Secret.length >= 8).map(x => ({ kind: kindOf(x.RuleID ?? 'secret'), secret: x.Secret as string })).filter(f => !notSecret.has(f.secret))
  } catch {
    return []
  }
}

async function findGitleaks($: EngineInterface): Promise<string | null> {
  if (gitleaks || (gitleaks === null && Date.now() - gitleaksCheckedAt < 300_000)) return gitleaks ?? null
  gitleaksCheckedAt = Date.now()
  const r = await $.process.run(['gitleaks', 'version'], { timeoutMs: 5_000 }).catch(() => null)
  gitleaks = r && r.exitCode === 0 ? 'gitleaks' : null
  return gitleaks
}

// gitleaks rule ids read as words: "github-pat" -> "github pat".
function kindOf(rule: string) {
  return rule.replace(/[-_]+/g, ' ')
}

// A Write or Edit: undefined to let it through, or the deny text.
async function checkWrite($: EngineInterface, path: string, text: string, useGitleaks: boolean, before?: string): Promise<string | undefined> {
  if (text.includes(MARKER) && !(before ?? (await $.fs.read(path).catch(() => ''))).toString().includes(MARKER)) {
    return `secret-guard: this write to ${path} contains "${MARKER}: …]", the label secret-guard showed you in place of a real secret. Writing it would replace the real secret in the file. Leave those lines as they are: edit around them with Edit, or ask the user to change the secret.`
  }
  let found = await scan($, text, useGitleaks)
  if (found.length === 0) return undefined
  // 檔案裡本來就有的金鑰不是這次新增的，不重複問
  const old = before ?? String(await $.fs.read(path).catch(() => ''))
  found = found.filter(f => !old.includes(f.secret))
  if (found.length === 0) return undefined
  const what = describe(found)
  const git = await gitState($, path)
  if (git !== 'tracked') {
    $.ui.toast(`secret-guard：${short(path)} 寫入了${gap(describeZh(found)).trimEnd()}（${git === 'ignored' ? 'git 會忽略這個檔案' : '不在 git 裡'}）`)
    return undefined
  }
  stats.held++
  await count($, 'asked')
  if (await allow($, { title: '要把機密寫進檔案', question: `要把${gap(describeZh(found))}寫進 ${short(path)} 嗎？這個檔案會被 git 收進去。`, rows: [['內容', describeZh(found)], ['檔案', short(path)]], tone: 'keep' }, C.writeOnce, found)) return undefined
  stats.blocked++
  await count($, 'blocked')
  return `secret-guard: the user blocked writing ${what} to ${path}. Don't put secrets in files git commits: read it from an environment variable, or put it in a git-ignored file such as .env.`
}

// git 會不會收這個檔案；git 沒回答時當成會收
async function gitState($: EngineInterface, path: string): Promise<'ignored' | 'norepo' | 'tracked'> {
  const abs = path.startsWith('/') ? path : `${(await $.session.cwd()).replace(/\/$/, '')}/${path}`
  let dir = abs.replace(/\/[^/]*$/, '') || '/'
  for (let i = 0; i < 40 && dir !== '/' && !(await $.fs.exists(dir).catch(() => false)); i++) dir = dir.replace(/\/[^/]*$/, '') || '/'
  const r = await $.process.run([...GIT_SAFE, 'check-ignore', '-q', '--', abs], { cwd: dir, timeoutMs: 5_000 }).catch(() => null)
  return r?.exitCode === 0 ? 'ignored' : r?.exitCode === 128 && /not a git repository/i.test(r.stderr) ? 'norepo' : 'tracked'
}

// What a commit or push would add, as a diff; null when git can't say.
// A commit is checked before its command runs, and `git add x && git commit` stages x only
// then: so a commit scans every change since HEAD (staged or not), and when the command
// runs `git add`, the untracked files git doesn't ignore too. It may ask about a change the
// commit leaves out; it never misses one the commit takes.
// adds: the pathspecs the command's `git add` stages ([] = every untracked file), or null when it runs none.
async function gitDiff($: EngineInterface, cwd: string, step: 'commit' | 'push', adds: string[] | null, revs: string[] = []): Promise<string | null> {
  const at = { cwd, timeoutMs: 30_000 }
  const run = (argv: string[]) => $.process.run(argv, at).catch(() => null)
  const DIFF = [...GIT_SAFE, 'diff', '--no-ext-diff', '--no-color', '-U0']
  if (step === 'push') {
    // 還沒上任何遠端的 commit，逐個看 patch：加了又刪掉的金鑰仍會留在歷史裡。
    // 只看這次要推的分支（revs）；看不懂寫法或 git 不認得時，看全部本機分支。
    const log = (which: string[]) => run([...GIT_SAFE, 'log', '-p', '--no-ext-diff', '--no-color', '-U0', '--format=', ...which, '--not', '--remotes'])
    let r = await log(revs)
    if ((!r || r.exitCode !== 0) && revs[0] !== '--branches') r = await log(['--branches'])
    return r && r.exitCode === 0 ? r.stdout + (r.isStdoutTruncated ? TRUNCATED : '') : null
  }
  let r = await run([...DIFF, 'HEAD'])
  if (!r || r.exitCode !== 0) r = await run([...DIFF, '--cached']) // no commit yet
  if (!r || r.exitCode !== 0) return null
  const out = adds ? r.stdout + (await untracked($, cwd, adds)) : r.stdout
  return r.isStdoutTruncated && !out.endsWith(TRUNCATED) ? out + TRUNCATED : out
}

// Whether git says the folder is in no repo (exit 128), as opposed to failing some other way.
// A folder that doesn't exist yet (`mkdir app && cd app && git init`) counts as no repo.
async function notARepo($: EngineInterface, cwd: string) {
  if (!(await $.fs.exists(cwd).catch(() => false))) return true
  const r = await $.process.run([...GIT_SAFE, 'rev-parse', '--git-dir'], { cwd, timeoutMs: 5_000 }).catch(() => null)
  return r !== null && r.exitCode === 128
}

// A folder's files as a diff that adds them whole, for a commit right after `git init`.
// Skips .git and node_modules; at most 200 files of 1 MB, 5 MB in all, 300 folders, 6
// levels; past a cap the diff ends in TRUNCATED. Links are never followed. It doesn't read .gitignore, so an ignored key file asks.
async function folderFiles($: EngineInterface, root: string): Promise<string> {
  if (!(await $.fs.exists(root).catch(() => false))) return ''
  let out = ''
  let left = 200
  let dirs = 300
  let cut = false // a cap left something unread: the commit then asks instead of passing as clean
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (dirs-- <= 0) return void (cut = true)
    const entries = await $.fs.list(dir).catch(() => [])
    for (const en of entries) {
      if (left <= 0 || out.length > 5_000_000) return void (cut = true)
      const path = `${dir.replace(/\/$/, '')}/${en.name}`
      const name = rel ? `${rel}/${en.name}` : en.name
      if (en.kind === 'dir' && en.name !== '.git' && en.name !== 'node_modules') {
        if (depth < 6) await walk(path, name, depth + 1)
        else cut = true
      }
      if (en.kind === 'file' && en.size > 1_000_000) cut = true
      if (en.kind !== 'file' || en.size > 1_000_000) continue
      left--
      const text = await $.fs.read(path).catch(() => '')
      if (typeof text === 'string') out += `\n+++ b/${name}\n${text.split('\n').map(l => `+${l}`).join('\n')}`
    }
  }
  await walk(root, '', 0)
  return cut ? out + TRUNCATED : out
}

// Untracked files git doesn't ignore, as a diff that adds them whole. At most 200 files of 1 MB.
// Only those the command's `git add` names: a big build file lying around that the commit
// leaves out must not make every commit "too big to check".
async function untracked($: EngineInterface, cwd: string, paths: string[] = []): Promise<string> {
  const spec = paths.length > 0 ? ['--', ...paths] : []
  const list = (argv: string[]) => $.process.run([...GIT_SAFE, 'ls-files', '--others', '--exclude-standard', '-z', ...argv], { cwd, timeoutMs: 30_000 }).catch(() => null)
  let r = await list(spec)
  // A path git won't take (outside the repo, in a submodule) fails the whole list: scan every untracked file instead.
  if (spec.length > 0 && (!r || r.exitCode !== 0)) r = await list([])
  if (!r || r.exitCode !== 0) return ''
  let out = ''
  const files = r.stdout.split('\0').filter(Boolean)
  let cut = files.length > 200
  for (const file of files.slice(0, 200)) {
    const path = `${cwd.replace(/\/$/, '')}/${file}`
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat?.kind === 'file' && stat.size > 1_000_000) cut = true
    if (!stat || stat.kind !== 'file' || stat.size > 1_000_000) continue
    const text = await $.fs.read(path).catch(() => '')
    if (typeof text !== 'string') continue
    out += `\n+++ b/${file}\n${text.split('\n').map(l => `+${l}`).join('\n')}`
  }
  return cut ? out + TRUNCATED : out
}

async function findInDiff($: EngineInterface, diff: string, useGitleaks: boolean) {
  const lines = addedLines(diff)
  if (lines.length === 0) return []
  const found = await scan($, lines.map(l => l.text).join('\n'), useGitleaks)
  return found.map(finding => ({ finding, file: lines.find(l => l.text.includes(finding.secret))?.file || 'a file' }))
}

async function report($: EngineInterface, useGitleaks: boolean) {
  const bin = useGitleaks ? await findGitleaks($) : null
  const scanner = bin ? 'gitleaks ＋ 內建規則' : useGitleaks ? '只有內建規則（裝 gitleaks 可以多認得 200 多種：brew install gitleaks）' : '只有內建規則（設定裡關掉了 gitleaks）'
  const hidden = [...stats.hidden].map(([kind, n]) => `${describeZh([{ kind, secret: '' }])} × ${n}`)
  return [
    `偵測規則：${scanner}`,
    hidden.length > 0 ? `這次對話遮掉的金鑰：${hidden.join('、')}` : '這次對話沒有遮掉任何金鑰。',
    stats.held === 0 ? '沒有需要你決定的情況。' : `問過你 ${stats.held} 次，擋下 ${stats.blocked} 次。`,
  ].join('\n')
}

// 詢問中的狀態公開給其他 mod（turn-notify 會發系統通知）；每次詢問一個新的 id
const ASKING = { plugin: 'secret-guard', key: 'asking' } as const
let askSeq = 0

// 跳出詢問，回傳選了哪一個；只有選項文字完全相同才算數。關掉視窗或沒有人可以問是 null；
// 自己打字、離開太久被自動結束（使用者開了 askUserQuestionTimeout）都當成 block。
async function choose($: EngineInterface, ask: Ask): Promise<ChoiceId | null> {
  askSeq += 1
  showCard(ask)
  await $.state.set(ASKING, { id: `ask-${askSeq}`, why: ask.question }).catch(() => undefined)
  try {
    const answer = await $.ui.ask(ask.question, { options: ask.choices.map(c => c.label), header: '機密保護' })
    return ask.choices.find(c => c.label === answer)?.id ?? 'block'
  } catch {
    return null
  } finally {
    hideCard(ask)
    await $.state.set(ASKING, null).catch(() => undefined)
  }
}

// 放行或擋下。給了 found 就多一個「不是機密」：這次對話不再為同一個值詢問或遮蔽
async function allow($: EngineInterface, ask: Omit<Ask, 'choices'>, once: Choice, found: readonly Finding[] = []) {
  const pick = await choose($, { ...ask, choices: [C.block, once, ...(found.length > 0 ? [C.notSecret] : [])] })
  if (pick === 'notSecret') for (const f of found) notSecret.add(f.secret)
  return pick === 'once' || pick === 'notSecret'
}

// The command as the shell reads it: heredoc bodies and quoted strings blanked, so text
// that merely mentions git (a script, a commit message) is not taken for it.
// Same length as the command: heredoc bodies become spaces, quoted text becomes _ inside its quotes.
export function bare(command: string) {
  const fill = (m: string) => m[0] + '_'.repeat(m.length - 2) + m[m.length - 1]
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(\n|$)/g, m => m.replace(/[^\n]/g, ' '))
    // One pass from the left, as the shell reads them: a ' inside "…" quotes nothing,
    // and an escaped character (\") opens no quote.
    .replace(/\\[\s\S]|"(?:[^"\\]|\\.)*"|'[^']*'/g, m => (m[0] === '\\' ? m : fill(m)))
}

// The paths every `git add` in the command stages. [] means all untracked files. It fails
// closed: once the scan covers only these paths, a path read wrong is a file committed
// unscanned. So it narrows only when every word after each `add` is a plain relative path
// or a known-safe option, the `add` has no global options of its own (`git -C sub add`),
// and no `cd` moves the shell after the start. Anything else (`.`, `-A`, `-u`, globs, `$x`,
// `\ ` escapes, `{a,b}`, `~`, `:(magic)`, `--pathspec-from-file`, line breaks, redirections)
// scans every untracked file, as before.
const ADD_SAFE_OPTS = new Set(['-v', '--verbose', '-f', '--force', '-N', '--intent-to-add'])
export function addPaths(raw: string): string[] {
  // Past this a narrow scan saves little, and the reading below grows with every step.
  if (raw.length > 20_000) return []
  // Read the command plainShape checked, its heredoc message already blanked, so no
  // later pass can end that heredoc anywhere else and lose a step.
  const command = plainShape(raw)
  // A `<<` left anywhere, quoted text too, is one bare() would read as a heredoc and hide steps behind.
  if (command === undefined || command.includes('<<')) return []
  const shell = bare(command)
  // A `cd` (or pushd/popd) after the start moves the add away from where the commit runs.
  const cds = [...shell.matchAll(/(^|[;&|(\n])\s*(cd|pushd|popd)\b/g)]
  // Only a leading `cd x &&` is allowed: the commit follows that one too.
  if (cds.length > 1 || (cds.length === 1 && (cds[0]?.[1] !== '' || cdOf(command) === undefined))) return []
  if (/\\\n/.test(command)) return []
  const out: string[] = []
  const re = new RegExp(`${GIT}add\\b`, 'g')
  for (const m of shell.matchAll(re)) {
    if (!/^git[ \t]+add$/.test(m[0])) return []
    // Nothing before `git` in its step: `GIT_DIR=x git add`, `sudo git add`, `xargs git add` move or hide the paths.
    if (/\S/.test(shell.slice(0, m.index).split(/&&|\|\||[;|&\n(]/).pop()!)) return []
    const from = m.index + m[0].length
    const end = shell.slice(from).search(/&&|\|\||[;|&\n]/)
    const words = [...command.slice(from, end < 0 ? undefined : from + end).matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(w => w[0])
    if (words.length === 0) return []
    let opts = true
    for (const w of words) {
      if (opts && w === '--') { opts = false; continue }
      if (opts && w.startsWith('-')) {
        if (!ADD_SAFE_OPTS.has(w)) return []
        continue
      }
      // Quotes may wrap a whole plain path ("b c.md"); anything the shell or git would read further may not.
      if (/[\\$`*?[\]{}~:<>()!#&=]/.test(w)) return []
      // A word glued from quoted and bare parts ('safe'.env) is one path the split above may cut.
      if (!/^(?:"[^"]*"|'[^']*'|[^"']*)$/.test(w)) return []
      const path = w.replace(/"([^"]*)"|'([^']*)'/g, '$1$2')
      if (path === '' || path === '.' || path.startsWith('/') || path.startsWith('-') || /["']/.test(path)) return []
      out.push(path)
    }
  }
  return out
}

// Whether the whole command is a shape addPaths can read for sure: an optional leading
// `cd dir`, then only `git add`, `git commit`, `git push` and `git status`, joined by `&&`,
// `;` or line breaks. A commit message may be quoted, or a `"$(cat <<'EOF' … EOF)"` heredoc
// (its delimiter quoted, so nothing in it runs). Anything else may stage or move a file the
// parse never sees: `git stage`, `bash -c "git add x"`, `eval`, `{ cd x; }`, `command cd`,
// `git -c alias.s=add s x`, `"git" add`.
const PLAIN_GIT = new Set(['add', 'commit', 'push', 'status'])
// Returns the command with that heredoc message blanked to `""`, or undefined.
function plainShape(command: string): string | undefined {
  let isQuoteSafe = true
  // The heredoc ends at the first delimiter line, so no body line may be one.
  const plain = command.replace(/"\$\(cat <<'(\w+)'\n(?:(?!\1\n)[^\n]*\n)*?\1\n\s*\)"/g, '""')
  const s = plain
    .replace(/"[^"]*"|'[^']*'/g, q => {
      const mark = q.charAt(0)
      if (mark === '"' && /[$`\\!]/.test(q)) isQuoteSafe = false // still read by the shell
      return mark + mark
    })
  if (!isQuoteSafe) return undefined
  const steps = s.split(/&&|;|\n/)
  if (/[`$\\<>|(){}*?[\]~!#&"']/.test(steps.join(' ').replace(/''|""/g, ''))) return undefined
  const isPlain = steps.every((step, i) => {
    const words = step.trim().split(/[ \t]+/).filter(Boolean)
    if (words.length === 0) return true
    if (i === 0 && words[0] === 'cd') return words.length === 2 && !words[1]?.startsWith('-') // `cd -` goes to $OLDPWD
    return words[0] === 'git' && PLAIN_GIT.has(words[1] ?? '')
  })
  return isPlain ? plain : undefined
}

// The directory a leading `cd x &&` moves to, if any.
export function cdOf(command: string): string | undefined {
  return /^\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)\s*(?:&&|;)/.exec(command)?.[1]?.replace(/^["']|["']$/g, '')
}

// git 在哪個資料夾執行：對話的資料夾，依序套用指令裡在它之前的 cd，最後是 git -C。
// 括號裡的 cd 只在括號內有效。
async function runDir($: EngineInterface, command: string, c: string | undefined, at: number): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  const join = (base: string, to: string | undefined) => {
    if (to === undefined || to.includes('$')) return base
    if (to === '~' || to.startsWith('~/')) return home ? home + to.slice(1) : base
    return to.startsWith('/') ? to : `${base.replace(/\/$/, '')}/${to}`
  }
  let dir = await $.session.cwd()
  const outer: string[] = []
  const shell = bare(command)
  for (const m of shell.slice(0, at).matchAll(/[()]|(?<=^|[;&|(\n][ \t]*)cd[ \t]+/g)) {
    if (m[0] === '(') outer.push(dir)
    else if (m[0] === ')') dir = outer.pop() ?? dir
    else {
      const to = /^(?:"[^"]+"|'[^']+'|[^\s;&|()]+)/.exec(command.slice(m.index + m[0].length))?.[0].replace(/^["']|["']$/g, '')
      if (to !== '-') dir = join(dir, to)
    }
  }
  return join(dir, c)
}

// 這次 push 會送出哪些分支（給 git log）；null：什麼都不送（--delete、--dry-run）。
// 看不懂的寫法回傳 --branches，寧可多看。
const PUSH_FLAGS = /^(?:-[ufvq]+|--(?:set-upstream|force|force-with-lease(?:=.*)?|force-if-includes|no-verify|verbose|quiet|progress|follow-tags|porcelain|atomic|thin))$/
export function pushRevs(rest: string): string[] | null {
  const words = rest.replace(/\d*>+\s*\S*/g, ' ').trim().split(/\s+/).filter(Boolean).map(w => w.replace(/^["']|["']$/g, ''))
  if (words.some(w => /^(?:-n|-d|--delete|--dry-run)$/.test(w))) return null
  if (words.some(w => w.startsWith('-') && !PUSH_FLAGS.test(w))) return ['--branches']
  const refs = words.filter(w => !w.startsWith('-')).slice(1).map(w => w.replace(/^\+/, '').split(':')[0] as string)
  if (refs.length === 0) return ['HEAD']
  if (refs.every(r => r === '')) return null // git push origin :branch 是刪除
  return refs.every(r => /^[A-Za-z0-9_@][\w./@-]*$/.test(r)) ? refs : ['--branches']
}

// The folder the commit's or push's own `git -C dir` names, if any. Text in quotes (a commit
// message that mentions `git -C x`) and other git calls (`git -C x status && git commit`) don't count.
export function gitCOf(command: string, step: 'commit' | 'push' = 'commit'): string | undefined {
  return gitSteps(command).find(s => s.step === step)?.dir
}

// Every commit and push call in the command, each with the folder its own `git -C` names.
// at：在指令裡的位置；rest：commit／push 後面的參數
type GitStep = { step: 'commit' | 'push'; dir: string | undefined; at: number; rest: string }
export function gitSteps(command: string): GitStep[] {
  const out: GitStep[] = []
  const shell = bare(command)
  for (const m of shell.matchAll(GIT_STEP)) {
    if (!m.indices?.[1]) continue
    const [from, to] = m.indices[1]
    // A shell word: quoted parts and bare parts run together, as in `"a b"/c`.
    const opts = [...command.slice(from, to).matchAll(/(?:^|[ \t])-C[ \t]+((?:"[^"]*"|'[^']*'|[^\s"'])+)/g)]
    const dir = opts.at(-1)?.[1]?.replace(/"([^"]*)"|'([^']*)'/g, '$1$2')
    const start = m.index + m[0].length
    const len = shell.slice(start).search(/&&|\|\||[;|\n)]|&(?!\d)/)
    out.push({ step: m[2] as 'commit' | 'push', dir, at: m.index, rest: command.slice(start, len < 0 ? undefined : start + len) })
  }
  return out
}

function short(path: string) {
  return path.split('/').slice(-2).join('/')
}
