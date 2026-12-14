// 判斷一次工具呼叫會不會讓機密進入 AI 對話（read）、複製到沒保護的檔案（copy），
// 或送到外部（send；auth 是拿金鑰登入某個網站，例如 Authorization 標頭）。
// 只看指令和路徑、不讀檔案內容。真正的詢問由 secrets.ts 負責。
//
// 原則：內容會被 AI 看到或離開這台電腦才算；列檔名、檢查存在、只看變數名稱、
// 程式自己載入 .env（source、--env-file、ssh -i）都不算。
// 檔案與指令清單參考 gitleaks 規則與 EnvShield（Rouhaiseki/claude-safety-suite，MIT）。
import { type Cmd, LITERAL_DOLLAR, parseShell, type Pipeline, type Word } from './shell'

export type Way = 'read' | 'copy' | 'auth' | 'send'
// what：給人看的對象（檔名、變數名、指令名），不含機密內容；host：auth、send 的目的地，看不出來就沒有
export type Risk = { way: Way; what: string; host?: string }

// ---------------------------------------------------------------------------
// 機密檔
// ---------------------------------------------------------------------------

// 範本檔可以讀
const TEMPLATE = /\.(?:example|sample|template|tmpl|dist)$/i

// 說明文件或程式碼（.env.md、secret.ts），不是機密檔本身
const DOC_OR_CODE = /\.(?:mdx?|rst|adoc|[cm]?[jt]sx?|py|go|rb|rs|java|kt|swift|php|html|css|schema)$/i

// 比對整個路徑；glob（.env*、.ssh/*）也要比得到
const SECRET_FILES: readonly RegExp[] = [
  /(?:^|\/)\.env(?:$|[.*?[{])/i,
  /(?:^|\/)[\w-]+\.env$/i, // prod.env
  /(?:^|\/)\.envrc$/i,
  /(?:^|\/)\.dev\.vars(?:$|\.)/i, // Cloudflare Workers
  /\/proc\/[^/]+\/environ$/,
  // SSH、GPG、憑證私鑰
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/i,
  /(?:^|\/)\.ssh\/?$/i,
  /(?:^|\/)\.ssh\/(?!(?:config|known_hosts\S*|authorized_keys\S*|[^/]*\.pub)$)/i,
  /(?:^|\/)\.gnupg(?:\/|$)/i,
  /\.(?:key|p12|pfx|p8|ppk|jks|keystore|kdbx|ovpn)$/i,
  /\.pem$/i,
  /(?:^|\/)Library\/Keychains(?:\/|$)/i,
  // 雲端與 K8s
  /(?:^|\/)\.aws\/?$/i,
  /(?:^|\/)\.aws\/(?:\*|credentials|sso\/cache|cli\/cache)/i,
  /(?:^|\/)gcloud\/(?:\*|application_default_credentials\.json|credentials\.db|access_tokens\.db|legacy_credentials)/i,
  /(?:^|\/)\.azure\/(?:\*|accessTokens|msal_token_cache|service_principal)/i,
  /(?:^|\/)\.kube\/(?:\*|config)/i,
  /(?:^|\/)kubeconfig(?:$|\.)/i,
  /(?:^|\/)\.docker\/config\.json$/i,
  /\.tfstate(?:$|\.)/i,
  /\.tfvars(?:\.json)?$/i,
  /(?:^|\/)(?:credentials\.tfrc\.json|\.terraformrc)$/i,
  /(?:^|\/)(?:\.vault-token|\.boto|\.s3cfg|rclone\.conf)$/i,
  // 套件庫、Git、資料庫登入。專案裡的 .npmrc 多半只有設定，只認家目錄的；其他靠輸出遮蔽
  /^(?:~|\$\{HOME\}|\/(?:Users|home)\/[^/]+|\/root)\/\.npmrc$/i,
  /(?:^|\/)(?:\.pypirc|[._]netrc|\.git-credentials|\.pgpass|\.my\.cnf|\.htpasswd)$/i,
  /(?:^|\/)\.cargo\/credentials(?:\.toml)?$/i,
  /(?:^|\/)\.gem\/credentials$/i,
  /(?:^|\/)\.config\/gh\/hosts\.yml$/i,
  /(?:^|\/)\.m2\/settings\.xml$/i,
  /(?:^|\/)\.(?:codex|composer)\/auth\.json$/i,
  /(?:^|\/)\.gemini\/oauth_creds\.json$/i,
  // 應用程式
  /(?:^|\/)\.?credentials\.(?:json|ya?ml|toml)$/i,
  /(?:^|\/)client_secrets?[^/]*\.json$/i,
  /(?:^|\/)(?:service[-_]?account|[\w-]*firebase-adminsdk)[^/]*\.json$/i,
  /(?:^|\/)secrets?\.(?:json|ya?ml|toml|ini|properties)$/i,
  /(?:^|\/)wallet\.dat$/i,
  /(?:^|\/)\.(?:zsh|bash)_history$/i,
]

// 公開的憑證，不是私鑰
const PUBLIC_PEM = /(?:^|[-_./])(?:certs?|certificate|ca|cacert|chain|fullchain|bundle|public|pub|root)(?:[-_]?\d+)?\.pem$/i

let trusted: string[] = []
// 使用者設定裡「不用問的檔案」：比對路徑結尾
export function setTrusted(list: unknown) {
  trusted = typeof list === 'string' ? list.split(',').map(s => s.trim().replace(/^\.\//, '')).filter(Boolean) : []
}

export function isSecretPath(raw: string): boolean {
  if (raw === '' || raw.length > 4096 || /[\n\0]/.test(raw)) return false
  const path = raw.replace(/^file:\/\//, '').replace(/\/{2,}/g, '/')
  if (path.startsWith('!') || path.startsWith(':(') || path.startsWith(':!')) return false // 排除用的寫法
  if (TEMPLATE.test(path) || DOC_OR_CODE.test(path) || PUBLIC_PEM.test(path)) return false
  if (trusted.some(t => path === t || path.endsWith(`/${t.replace(/^\//, '')}`))) return false
  return SECRET_FILES.some(re => re.test(path))
}

// 顯示用：最後兩段路徑
const short = (path: string) => path.replace(/\/$/, '').split('/').slice(-2).join('/')

// ---------------------------------------------------------------------------
// 機密變數名稱
// ---------------------------------------------------------------------------

const SECRET_VAR = /(?:SECRET|TOKEN(?![A-Z])|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|SIGNING_?KEY|ENCRYPTION_?KEY)|_(?:KEY|PASS|PWD|DSN|PAT)$|^(?:DATABASE|REDIS|MONGO(?:DB)?|POSTGRES|MYSQL|AMQP)_UR[LI]$/
const NOT_SECRET_VAR = /PUBLIC|_(?:ID|NAME|FILE|PATH|URL|HEADER|TTL|LENGTH|TYPE|PREFIX|REGION|EXPIRES(?:_IN)?|EXPIRY|COUNT|LIMIT|SIZE|BUDGET|USAGE|COST|VERSION|ENABLED)$/
export function isSecretVar(name: string): boolean {
  if (!SECRET_VAR.test(name)) return false
  return !NOT_SECRET_VAR.test(name) || /^(?:DATABASE|REDIS|MONGO(?:DB)?|POSTGRES|MYSQL|AMQP)_UR[LI]$/.test(name)
}

// ---------------------------------------------------------------------------
// 指令分類
// ---------------------------------------------------------------------------

// 會把檔案內容印出來的指令
const READERS = new Set([
  'cat', 'less', 'more', 'head', 'tail', 'bat', 'batcat', 'nl', 'tac', 'grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack', 'awk', 'gawk', 'mawk',
  'sed', 'gsed', 'cut', 'sort', 'uniq', 'xxd', 'od', 'hexdump', 'hd', 'strings', 'diff', 'colordiff', 'delta', 'cmp', 'comm', 'paste', 'join', 'tr', 'fold', 'column', 'rev',
  'base64', 'base32', 'openssl', 'jq', 'yq', 'xq', 'dasel', 'tee', 'dd', 'zcat', 'read', 'mapfile', 'readarray', 'pr', 'fmt', 'expand', 'iconv', 'plutil', 'envsubst',
])
// 第一個位置參數是「要找的字」或程式，不是檔案
const PATTERN_FIRST = new Set(['grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack', 'awk', 'gawk', 'mawk', 'sed', 'gsed', 'jq', 'yq', 'xq', 'tr'])
const GREPS = new Set(['grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const INTERPRETERS = new Set(['python', 'python3', 'python2', 'node', 'ruby', 'perl', 'php', 'deno', 'bun', 'osascript', 'tsx'])
// 前綴：後面才是真正的指令。值是「帶一個參數的選項」
const WRAPPERS: Record<string, RegExp> = {
  sudo: /^-[ugpCh]$/, doas: /^-u$/, command: /^$/, builtin: /^$/, exec: /^-a$/, nohup: /^$/, time: /^-[fo]$/, nice: /^-n$/, ionice: /^-[cn]$/,
  timeout: /^-[ks]$/, gtimeout: /^-[ks]$/, stdbuf: /^-[ioe]$/, caffeinate: /^-[tw]$/, xargs: /^-[IiLnPsEd]$/, watch: /^-n$/, setsid: /^$/,
}
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{'])
const CLOSERS = new Set(['done', '}', 'fi', 'esac'])
const SEND_PIPES = new Set(['nc', 'ncat', 'netcat', 'socat', 'telnet', 'ftp', 'sftp', 'mail', 'mailx', 'sendmail', 'mutt', 'msmtp', 'ssh'])
const HTTP = new Set(['curl', 'wget', 'http', 'https', 'xh', 'xhs', 'curlie', 'aria2c'])
const ARCHIVERS = new Set(['tar', 'gtar', 'bsdtar', 'zip', '7z', '7za', 'rar'])
const COMPRESSORS = new Set(['gzip', 'pigz', 'bzip2', 'xz', 'zstd', 'brotli', 'lz4'])
const COPIERS = new Set(['cp', 'gcp', 'mv', 'gmv', 'install', 'ln', 'ditto'])
// 雲端 CLI 的上傳類子指令
const UPLOADS: readonly RegExp[] = [
  /^aws s3 (?:cp|mv|sync)\b/, /^aws s3api put-object\b/, /^gsutil (?:-\S+ )*(?:cp|mv|rsync)\b/, /^gcloud storage (?:cp|mv|rsync)\b/, /^az storage blob upload/,
  /^(?:rclone|s3cmd|mc) (?:copy|copyto|sync|move|put|cp|mirror)\b/, /^gh (?:gist create|release (?:create|upload)|secret set|issue|pr|api)\b/,
  /^(?:wrangler|npx wrangler) secret\b/, /^vercel env add\b/, /^heroku config:set\b/, /^(?:kubectl|oc) (?:cp|apply|create|replace)\b/, /^(?:aws ssm put-parameter|aws secretsmanager (?:create|put|update)-secret)/,
]
// 會把 token 或密碼印出來的指令
const TOKEN_COMMANDS: readonly RegExp[] = [
  /^gh auth token\b/, /^gh auth status\b.*(?:--show-token| -t\b)/,
  /^aws configure (?:export-credentials|get \S*(?:secret|token|key)\S*)/, /^aws secretsmanager (?:batch-)?get-secret-value\b/, /^aws ssm get-parameters?\S*\b.*--with-decryption/,
  /^aws sts (?:get-session-token|assume-role\S*)/, /^aws ecr(?:-public)? get-login-password\b/,
  /^gcloud (?:\S+ )*(?:print-access-token|print-identity-token)\b/, /^gcloud secrets versions access\b/,
  /^az account get-access-token\b/, /^az keyvault secret (?:show|download)\b/,
  /^vault (?:read|kv get)\b/, /^op (?:read|item get|document get)\b/, /^bw get (?:password|item|notes|totp)\b/, /^pass(?: show)? [^-]\S*$/, /^gopass show\b/,
  /^(?:terraform|tofu) state pull\b/,
  /^doppler secrets(?:$| get| download| -)/, /^infisical (?:secrets(?:$| get| -)|export\b)/, /^heroku (?:config(?:$|:get| -)|auth:token)/, /^netlify env:(?:list|get)\b/,
  /^(?:kubectl|oc) (?:-\S+ (?:[^-\s]\S* )?)*get secrets?\b.*(?:-o|--output|--template)/, /^(?:kubectl|oc) config view\b.*--raw/,
  /^security (?:find-(?:generic|internet)-password\b.* -[a-z]*[wg]|dump-keychain)/, /^npm config get \S*(?:_auth|token|password)/i, /^git credential(?:-\S+)? (?:fill|get)\b/,
  /^gpg2? .*(?:--export-secret|--decrypt|-d\b)/, /^sops (?:.* )?(?:-d|--decrypt|decrypt)\b/, /^ansible-vault (?:view|decrypt)\b/,
  /^docker(?:-| )compose (?:.* )?config(?!.*(?:--services|--images|--volumes|--profiles|-q\b|--quiet|--no-interpolate))/, /^printenv$/, /^launchctl getenv\b/,
]

type Taint = { what: string; isName?: true } | null // isName：只流出檔名（find 的輸出），還不是內容
type Ctx = { cwd: string; values: Map<string, string[]>; secretVars: Set<string>; risks: Risk[]; seen: { net: boolean; taint: boolean; to: Set<string> } }

const MAX_COMMAND = 200_000

// 一段 shell 指令的風險；net：有對外連線（secrets.ts 會再掃指令本身有沒有寫著金鑰）；to：連到哪些地方
export function commandRisks(command: string): { risks: Risk[]; net: boolean; to?: string[] } {
  const ctx: Ctx = { cwd: '', values: new Map(), secretVars: new Set(), risks: [], seen: { net: false, taint: false, to: new Set() } }
  const text = command.length > MAX_COMMAND ? command.slice(0, MAX_COMMAND) : command
  const out = evalList(parseShell(text), ctx)
  if (out && !out.isName) ctx.risks.push({ way: 'read', what: out.what })
  const seen = new Set<string>()
  const risks = ctx.risks.filter(r => {
    const key = `${r.way} ${r.what} ${r.host ?? ''}`
    return !seen.has(key) && seen.add(key) !== undefined
  })
  return { risks, net: ctx.seen.net, to: [...ctx.seen.to] }
}

// 記下對外連線與目的地；回傳目的地給 send 的風險用
function goesTo(ctx: Ctx, to: string | null | undefined): string | undefined {
  ctx.seen.net = true
  if (to) ctx.seen.to.add(to)
  return to || undefined
}
// user@主機:/路徑、rsync://主機/路徑 → 主機
const remoteHost = (a: string) => /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]*@)?(\[[^\]]+\]|[^/:\s]+)/i.exec(a)?.[1]

// 整串指令印到畫面上的機密：任何一條管線印出來都算
function evalList(list: readonly Pipeline[], ctx: Ctx): Taint {
  let out: Taint = null
  for (const pipe of list) {
    const t = evalPipeline(pipe, ctx)
    if (t && (!out || out.isName)) out = t
    if (t && !t.isName) ctx.seen.taint = true
  }
  return out
}

function evalPipeline(pipe: Pipeline, ctx: Ctx): Taint {
  let t: Taint = null
  for (const cmd of pipe) t = redirectOut(cmd, evalCmd(cmd, t, ctx), ctx)
  return t
}

function redirectOut(cmd: Cmd, t: Taint, ctx: Ctx): Taint {
  if (!t || t.isName) return t
  const to = cmd.outs.at(-1)
  if (!to) return t
  const path = fill(to.text, ctx)
  if (/^\/dev\/(?:stdout|stderr|tty|fd\/)/.test(path)) return t
  if (path !== '/dev/null' && !inCwd(path, ctx)) ctx.risks.push({ way: 'copy', what: t.what })
  return null
}

// 已知的變數換成值：F=.env; cat $F
function fill(text: string, ctx: Ctx): string {
  return text
    .replace(/\$\{(\w+)\}/g, (all, name: string) => {
      const v = ctx.values.get(name)
      return v ? (v.find(isSecretPath) ?? v[0] ?? all) : all
    })
    .split(LITERAL_DOLLAR)
    .join('$')
}

// 這個路徑（或接在 cd 過去的資料夾後面）是不是機密檔
function inCwd(path: string, ctx: Ctx): boolean {
  return isSecretPath(path) || (ctx.cwd !== '' && path !== '' && !/^[/~$-]/.test(path) && isSecretPath(`${ctx.cwd}/${path}`))
}

// 一個參數裡的機密檔：本身、=後面（--file=.env、if=.env）、@後面（curl -d @.env）
function secretIn(arg: string, ctx: Ctx): string | null {
  if (inCwd(arg, ctx)) return short(arg)
  const tail = /^[^=@\s]{0,80}=(.+)$/s.exec(arg)?.[1]
  if (tail && inCwd(tail, ctx)) return short(tail)
  return null
}

// 拿掉排除用的選項：--exclude .env、--exclude=.env、--ignore …
function withoutExcludes(args: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (/^--(?:exclude|ignore)[\w-]*$/.test(a)) i += 1
    else if (!/^--(?:exclude|ignore)[\w-]*=/.test(a)) out.push(a)
  }
  return out
}

const baseName = (verb: string) => verb.split('/').pop() ?? ''
const isSecretWordVar = (w: Word, ctx: Ctx) => w.vars.find(v => isSecretVar(v) || ctx.secretVars.has(v))

function evalCmd(cmd: Cmd, tin: Taint, ctx: Ctx): Taint {
  if (cmd.group) return evalList(cmd.group, ctx) ?? null

  const subs = new Map<Word, Taint>() // 每個字裡 $(…) 印出的機密
  const fileSubs: Taint[] = [] // <(…)
  let nameSub: string | undefined // $(ls .env)：只有檔名
  for (const w of [...cmd.words, ...cmd.ins, ...(cmd.here ? [cmd.here] : [])]) {
    for (const s of w.subs) {
      const t = evalList(s.list, ctx)
      if (t?.isName) nameSub ??= t.what
      if (t && !t.isName) s.isFile ? fileSubs.push(t) : subs.set(w, t)
    }
  }
  const input = cmd.ins.map(w => fill(w.text, ctx)).find(p => inCwd(p, ctx))
  const hereVar = cmd.here ? isSecretWordVar(cmd.here, ctx) : undefined
  let stdin: Taint = input !== undefined ? { what: short(input) } : hereVar ? { what: `$${hereVar}` } : ((cmd.here && subs.get(cmd.here)) ?? tin)

  let words = cmd.words
  let viaXargs = false
  // 前綴、關鍵字、VAR=value
  for (;;) {
    const w = words[0]
    if (!w) break
    const assign = /^([A-Za-z_]\w*)\+?=(.*)$/s.exec(w.text)
    if (assign) {
      const name = assign[1] as string
      ctx.values.set(name, [fill(assign[2] as string, ctx)])
      if (subs.get(w) || isSecretWordVar(w, ctx)) ctx.secretVars.add(name)
      words = words.slice(1)
      continue
    }
    if (w.text === 'function') {
      words = words.slice(2)
      continue
    }
    if (KEYWORDS.has(w.text)) {
      words = words.slice(1)
      continue
    }
    const name = baseName(w.text)
    if (name === 'env') {
      let i = 1
      while (i < words.length && /^-|^[A-Za-z_]\w*=/.test((words[i] as Word).text)) i += /^(?:-u|-C|--unset|--chdir)$/.test((words[i] as Word).text) ? 2 : 1
      if (i >= words.length) return { what: 'environment variables' }
      words = words.slice(i)
      continue
    }
    const opts = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined
    if (!opts) break
    if (name === 'command' && /^-[vV]$/.test(words[1]?.text ?? '')) return null
    let i = 1
    while (i < words.length && (words[i] as Word).text.startsWith('-')) i += opts.test((words[i] as Word).text) ? 2 : 1
    if (/timeout$/.test(name)) i += 1
    if (name === 'xargs') {
      viaXargs = true
      if (i >= words.length) return stdin // xargs 單獨用等於 echo
    }
    words = words.slice(i)
  }

  const verb = words[0]
  // $(< .env)
  if (!verb) return input !== undefined && cmd.words.length === 0 ? stdin : null
  const name = baseName(fill(verb.text, ctx))
  const rest = words.slice(1)
  const args = rest.map(w => fill(w.text, ctx))
  // 拿掉子指令前面的全域選項：aws --profile p secretsmanager … → aws secretsmanager …
  const line = [name, ...args].join(' ').slice(0, 2_000).replace(/^(aws|gcloud|gh|az|kubectl|oc|op|vault|heroku|doppler) (?:-{1,2}[\w-]+(?:=\S+| (?!-)\S+) )+(?=\S)/, '$1 ')

  if (CLOSERS.has(name)) return input !== undefined && !ctx.seen.taint ? stdin : null
  if (name === 'cd' || name === 'pushd') {
    const to = args.find(a => !a.startsWith('-')) ?? ''
    ctx.cwd = /^[/~$]/.test(to) || ctx.cwd === '' ? to : `${ctx.cwd}/${to}`
    return null
  }
  if (name === 'for' || name === 'select') {
    ctx.values.set(args[0] ?? '', args.slice(2))
    return null
  }
  if (name === 'export' || name === 'declare' || name === 'typeset' || name === 'local' || name === 'readonly') {
    for (const [i, a] of args.entries()) {
      const m = /^([A-Za-z_]\w*)=(.*)$/s.exec(a)
      if (!m) continue
      ctx.values.set(m[1] as string, [m[2] as string])
      if (subs.get(rest[i] as Word)) ctx.secretVars.add(m[1] as string)
    }
    const isDump = args.every(a => /^-[px]+$/.test(a)) && (args.length > 0 || name !== 'local')
    return isDump ? { what: 'environment variables' } : null
  }
  if (name === 'set') return args.length === 0 ? { what: 'environment variables' } : null

  // 別的 shell、遠端、容器裡的指令：照樣往裡面看
  if (name === 'eval') return evalList(parseShell(args.join(' '), 1), ctx)
  if (SHELLS.has(name)) {
    const c = args.findIndex(a => /^-[a-z]*c$/.test(a))
    if (c >= 0) return evalList(parseShell(args[c + 1] ?? '', 1), ctx)
    if (cmd.here && args.every(a => a.startsWith('-'))) return evalList(parseShell(fill(cmd.here.text, ctx), 1), ctx)
    return null
  }
  if (name === 'ssh') {
    let i = 0
    while (i < args.length && (args[i] as string).startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(args[i] as string) ? 2 : 1
    const remote = args.slice(i + 1).join(' ')
    const host = goesTo(ctx, remoteHost(args[i] ?? ''))
    if (stdin && !stdin.isName) ctx.risks.push({ way: 'send', what: stdin.what, host })
    const sent = rest.slice(i + 1).map(w => isSecretWordVar(w, ctx) ?? subs.get(w)?.what).find(Boolean)
    if (sent) ctx.risks.push({ way: 'send', what: sent.startsWith('$') || subs.size > 0 ? sent : `$${sent}`, host })
    return remote === '' ? null : evalList(parseShell(remote, 1), { ...ctx, cwd: '', values: new Map() })
  }
  if (/^(?:docker|podman|docker-compose|kubectl|oc)$/.test(name) && /(?:^| )(?:exec|run)(?: |$)/.test(args.slice(0, 8).join(' '))) {
    const at = args.findIndex((a, i) => i > 0 && (SHELLS.has(baseName(a)) || READERS.has(a) || a === 'env' || a === 'printenv'))
    return at < 0 ? null : evalCmd({ ...cmd, words: rest.slice(at) }, tin, { ...ctx, cwd: '' })
  }

  if (TOKEN_COMMANDS.some(re => re.test(line))) return { what: name === 'printenv' ? 'environment variables' : `\`${[name, ...args.filter(a => !a.startsWith('-')).slice(0, 2)].join(' ')}\` output` }
  if (name === 'printenv') {
    const v = args.find(isSecretVar)
    return v ? { what: `$${v}` } : null
  }

  if (name === 'echo' || name === 'printf') {
    const v = rest.map(w => isSecretWordVar(w, ctx)).find(Boolean)
    if (v) return { what: `$${v}` }
    return [...subs.values()][0] ?? (viaXargs ? stdin : null)
  }

  if (name === 'find' || name === 'fd') return evalFind(args, rest, cmd, ctx)
  if (name === 'ls' || name === 'tree') return args.some(a => secretIn(a, ctx)) ? { what: args.map(a => secretIn(a, ctx)).find(Boolean) as string, isName: true } : null

  const clean = withoutExcludes(args)
  if (HTTP.has(name)) return evalHttp(name, args, rest, stdin, subs, fileSubs, ctx)

  const isContentIn = stdin !== null && !stdin.isName
  if (SEND_PIPES.has(name)) {
    const host = goesTo(ctx, /^(?:nc|ncat|netcat|telnet|sftp|ftp)$/.test(name) ? remoteHost(args.find(a => /^[^-]/.test(a) && !/^\d+$/.test(a) && !secretIn(a, ctx)) ?? '') : name)
    // sftp、ftp 的檔名寫在輸入的指令裡（put .env）；參數裡的是登入用的金鑰
    const named = name === 'sftp' || name === 'ftp' ? (cmd.here ? fill(cmd.here.text, ctx).split(/\s+/) : []) : clean
    const file = named.map(a => secretIn(a, ctx)).find(Boolean)
    const what = isContentIn ? stdin?.what : file
    if (what) ctx.risks.push({ way: 'send', what, host })
    return null
  }
  if (name === 'scp' || name === 'rsync') return evalRemoteCopy(name, clean, ctx)
  if (UPLOADS.some(re => re.test(line))) {
    const isRemote = (a: string) => /^(?:s3|gs|az|https?):\/\//.test(a)
    // 網址看得到就用網址（s3://bucket/…），不然用指令名稱（gh gist）
    const host = goesTo(ctx, clean.find(isRemote) ?? [name, ...args.filter(a => /^[a-z][\w:-]*$/i.test(a)).slice(0, 1)].join(' '))
    const firstPath = clean.find(a => isRemote(a) || secretIn(a, ctx))
    const file = firstPath && !isRemote(firstPath) ? secretIn(firstPath, ctx) : clean.map(a => secretIn(a.replace(/^[\w.-]*=?@/, ''), ctx)).find(a => a && !(firstPath && isRemote(firstPath)))
    const v = rest.map(w => isSecretWordVar(w, ctx)).find(Boolean)
    const what = file ?? (isContentIn ? stdin?.what : undefined) ?? (v ? `$${v}` : undefined) ?? [...subs.values()][0]?.what
    if (what) ctx.risks.push({ way: 'send', what, host })
    return null
  }
  if (ARCHIVERS.has(name)) return evalArchive(name, clean, stdin, viaXargs, ctx)
  if (COPIERS.has(name)) {
    const paths = clean.filter(a => !a.startsWith('-'))
    const to = paths.at(-1) ?? ''
    const from = paths.slice(0, -1).map(a => secretIn(a, ctx)).find(Boolean)
    if (from && !inCwd(to, ctx) && !/(?:^|\/)\.{0,2}$/.test(to)) ctx.risks.push({ way: 'copy', what: from })
    return null
  }
  if (name === 'git') return evalGit(args, ctx)

  if (INTERPRETERS.has(name)) {
    const at = args.findIndex(a => /^(?:-[a-zA-Z]*[cepr]|-[pn]+e|--eval|--print|eval)$/.test(a))
    const isScriptFile = args.some(a => !a.startsWith('-'))
    const code = at >= 0 ? args.slice(at + 1).join('\n') : cmd.here && (!isScriptFile || args[0] === '-') ? fill(cmd.here.text, ctx) : undefined
    if (code === undefined) return null // 執行腳本檔：程式自己載入，不算
    const own = codeReads(code, ctx)
    if (own) return { what: own }
    const file = /^-[a-zA-Z]*[pn][a-zA-Z]*e?$/.test(args[at] ?? '') ? clean.slice(at + 2).map(a => secretIn(a, ctx)).find(Boolean) : undefined
    if (file && !args.some(a => /^-[a-z]*i/.test(a))) return { what: file }
    return isContentIn ? stdin : null
  }

  if (COMPRESSORS.has(name)) {
    const file = args.some(a => /^-[a-z0-9]*c|^--(?:stdout|to-stdout)$/.test(a)) ? clean.map(a => secretIn(a, ctx)).find(Boolean) : undefined
    return file ? { what: file } : isContentIn ? stdin : null
  }
  if (/^(?:n?vim?|ex)$/.test(name)) {
    // 編輯器只有在腳本模式才會把內容印出來
    const file = args.some(a => /^-[a-zA-Z]*[eE]/.test(a)) ? clean.map(a => secretIn(a, ctx)).find(Boolean) : undefined
    return file ? { what: file } : null
  }
  if (name === 'tee') return isContentIn ? stdin : null // tee 的參數是寫入的檔案
  if (READERS.has(name)) return evalReader(name, clean, stdin, fileSubs[0] ?? (nameSub ? { what: nameSub } : null), viaXargs, ctx)
  return null // 其他程式：自己載入設定，不算外洩；真的印出金鑰時由輸出遮蔽接手
}

// 讀檔類指令；只印出變數名稱、數量或檔名的寫法不算
function evalReader(name: string, args: string[], stdin: Taint, fileSub: Taint, viaXargs: boolean, ctx: Ctx): Taint {
  const isInPlace = /^(?:g?sed|yq)$/.test(name) && args.some(a => /^-(?:i|[a-zA-Z]*i$)|^--in-?place/.test(a))
  if (isInPlace) return null
  // -out、-o 後面是寫入的檔案
  let positional = args.filter((a, i) => (!a.startsWith('-') || a.includes('=')) && !(/^(?:-o|-out|--output)$/.test(args[i - 1] ?? '') && /^(?:openssl|sort|yq)$/.test(name)))
  if (PATTERN_FIRST.has(name) && !args.some(a => /^(?:-[a-zA-Z]*[ef]|--(?:regexp|file|expression)(?:=.*)?)$/.test(a) && !(name.endsWith('awk') && a !== '-f'))) {
    const first = positional.findIndex(a => !a.startsWith('-') && !isOptionValue(args, a))
    positional = positional.filter((_, i) => i !== first)
  }
  const own = positional.map(a => secretIn(a, ctx)).find(Boolean)
  const t: Taint = own ? { what: own } : fileSub ? fileSub : viaXargs && stdin?.isName ? { what: stdin.what } : stdin
  if (!t || namesOnly(name, args)) return null
  if (name === 'openssl' && (/^(?:x509|req|verify|s_client|dgst|rand|version|crl)$/.test(args[0] ?? '') || args.some(a => a === '-pubout' || a === '-noout'))) return null
  if ((name === 'diff' && args.some(a => /^(?:-[a-zA-Z]*q[a-zA-Z]*|--brief)$/.test(a))) || (name === 'cmp' && args.some(a => /^-[a-z]*s/.test(a)))) return null
  return t
}

// -A 3、-F = 這類選項的值，不是要找的字
function isOptionValue(args: string[], a: string): boolean {
  const at = args.indexOf(a)
  return at > 0 && /^-(?:[ABCmFvdgtT]|-(?:glob|type|arg|argjson))$/.test(args[at - 1] as string)
}

// 只會印出變數名稱、行數或檔名，看不到值
function namesOnly(name: string, args: string[]): boolean {
  const has = (re: RegExp) => args.some(a => re.test(a))
  if (GREPS.has(name)) {
    if (has(/^-[a-zA-Z]*[cqlL][a-zA-Z]*$|^--(?:count|quiet|silent|files-with-matches|files-without-match|count-matches)$/)) return true
    // grep -oE '^[A-Z_]+='：只印出名稱
    return has(/^-[a-zA-Z]*o[a-zA-Z]*$|^--only-matching$/) && has(/^\^?(?:\(?:?export ?\)?[?*]?)?\[[^\]]+\]\\?[+*]=?$/)
  }
  if (name === 'cut') return has(/^-d ?=$|^-d$/) && has(/^-f ?1$|^1$/) && (has(/^-d=$/) || args.includes('='))
  if (/^g?sed$/.test(name)) return has(/^s([/|#,])\\?\(?=\\?\)?\.\*\$?\1(?!.*(?:&|\\\d))/)
  if (/awk$/.test(name)) return has(/^(?:-F ?)?['"]?=['"]?$/) && has(/^\s*(?:(?:!?\/[^/]*\/|NF)\s*(?:&&)?\s*)*\{\s*print \$1;?\s*\}\s*$/)
  if (/^[jyx]q$/.test(name)) return has(/^\s*\.?\s*\|?\s*(?:keys(?:\[\])?|length)\s*$/)
  return false
}

function evalFind(args: string[], rest: Word[], cmd: Cmd, ctx: Ctx): Taint {
  // ! -name .env、-not -path …：排除
  const named = args.find((a, i) => secretIn(a, ctx) && !/^(?:!|-not)$/.test(args[i - 2] ?? '') && !/^-prune$/.test(args[i + 1] ?? ''))
  const what = named ? (secretIn(named, ctx) as string) : null
  const at = args.findIndex(a => /^-(?:exec|execdir|ok|x|X|-exec|-exec-batch)$/.test(a))
  if (at < 0) return what ? { what, isName: true } : null
  const inner = rest.slice(at + 1).filter(w => !/^(?:;|\+)$/.test(w.text))
  if (!what) return evalCmd({ ...cmd, words: inner }, null, ctx)
  // {} 換成找到的機密檔
  return evalCmd({ ...cmd, words: inner.map(w => ({ ...w, text: w.text.split('{}').join(named as string) })) }, null, ctx)
}

const LOCAL_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[\w-]+\.(?:localhost|test|local))$/i
export function hostOf(arg: string): string | null {
  if (/^:\d*(?:\/|$)/.test(arg)) return 'localhost' // httpie 的 :3000/path
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]*@)?(\[[^\]]+\]|[^/:?#\s]+)(?::\d+)?(?:[/?#]|$)/i.exec(arg)
  if (!m) return null
  return /:\/\//.test(arg) || /^(?:localhost|127\.)/.test(arg) ? (m[1] as string) : null
}

// 用來登入或存檔的選項，值不算「送出的內容」
const AUTH_FLAGS = /^(?:-H|--header(?:=.*)?|-u|--user(?:=.*)?|--oauth2-bearer|-b|--cookie|-a|--auth|-A|--password(?:=.*)?|--proxy-user|-U)$/
const LOCAL_FLAGS = /^(?:-o|--output|-O|--output-document|-E|--cert|--key|--cacert|--capath|--netrc-file|-K|--config|-c|--cookie-jar|--certificate|--private-key|--ca-certificate|-D|--dump-header|--pass)$/

function evalHttp(name: string, args: string[], rest: Word[], stdin: Taint, subs: Map<Word, Taint>, fileSubs: Taint[], ctx: Ctx): Taint {
  // httpie 的網址可以不寫 http://；找不到就當成外部
  const host = args.map((a, i) => (i > 0 && /^-[HdFuAbe]$|^--(?:data|header|form|json|user)/.test(args[i - 1] as string) ? null : hostOf(a))).find(h => h !== null) ?? null
  const isFileUrl = args.some(a => /^file:\/\//.test(a) && inCwd(a, ctx))
  if (isFileUrl) return { what: short(args.find(a => /^file:\/\//.test(a)) as string) }
  if (host && LOCAL_HOST.test(host)) return null
  goesTo(ctx, host)
  let sent: string | undefined
  let auth: string | undefined
  for (const [i, a] of args.entries()) {
    const flag = i > 0 ? (args[i - 1] as string) : ''
    if (LOCAL_FLAGS.test(flag) && !(name === 'wget' && flag === '-d')) continue
    const w = rest[i] as Word
    const v = isSecretWordVar(w, ctx)
    const value = v ? `$${v}` : subs.get(w)?.what
    const isAuth = AUTH_FLAGS.test(flag) || (a.startsWith('-') && AUTH_FLAGS.test(a)) || /^-[Hu]./.test(a) || (/^(?:http|https|xh|xhs)$/.test(name) && /^[\w-]+:[^=]/.test(a) && !/^https?:/.test(a))
    if (value) isAuth ? (auth ??= value) : (sent ??= value)
    // 上傳檔案：@檔案、file=<檔案、-T 檔案、--post-file=檔案
    const at = /^(?:-[a-zA-Z]+)?(?:--[\w-]+=)?[^@<\s]{0,200}?[@<]([^;]+)/.exec(a)?.[1]
    const isUpload = /^(?:-T|--upload-file|--post-file|--body-file)$/.test(flag)
    const path = at ?? (isUpload ? a : /^(?:-T|--(?:upload-file|post-file|body-file)=)(.+)$/.exec(a)?.[1])
    if (path && inCwd(path, ctx)) sent ??= short(path)
  }
  if (stdin && !stdin.isName) sent ??= stdin.what
  if (fileSubs[0]) sent ??= fileSubs[0].what
  if (sent) ctx.risks.push({ way: 'send', what: sent, host: host ?? undefined })
  else if (auth) ctx.risks.push({ way: 'auth', what: auth, host: host ?? 'an unknown site' })
  return null
}

// scp、rsync：目的地是遠端就是送出；從遠端抓回來的不算
function evalRemoteCopy(name: string, args: string[], ctx: Ctx): Taint {
  const takesValue = name === 'scp' ? /^-[cFiJloPSXD]$/ : /^(?:-e|-f|-T|--(?:rsh|filter|files-from|temp-dir|port|password-file))$/
  const paths: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (takesValue.test(a)) i += 1
    else if (!a.startsWith('-')) paths.push(a)
  }
  const isRemote = (a: string) => /^(?:[a-z]+:\/\/|[^/:\s]+:)/i.test(a)
  const to = paths.at(-1) ?? ''
  const from = paths.slice(0, -1).filter(a => !isRemote(a)).map(a => secretIn(a, ctx)).find(Boolean)
  const host = isRemote(to) ? goesTo(ctx, remoteHost(to)) : undefined
  if (!from) return null
  if (isRemote(to)) ctx.risks.push({ way: 'send', what: from, host })
  else if (!inCwd(to, ctx) && !/(?:^|\/)\.{0,2}$/.test(to)) ctx.risks.push({ way: 'copy', what: from })
  return null
}

// 打包：建立壓縮檔才算；解壓、列出內容不算。印到 stdout 時交給管線下一個指令
function evalArchive(name: string, args: string[], stdin: Taint, viaXargs: boolean, ctx: Ctx): Taint {
  const first = args[0] ?? ''
  if (/tar$/.test(name) && !/^-?[a-zA-Z]*[cru]/.test(first) && !args.includes('--create') && !args.some(a => /^-[a-zA-Z]*c/.test(a))) return null
  if (/^(?:7z|7za|rar)$/.test(name) && !/^[au]$/.test(first)) return null
  const stop = name === 'zip' ? args.indexOf('-x') : -1
  const files = stop >= 0 ? args.slice(0, stop) : args
  const what = files.map(a => secretIn(a, ctx)).find(Boolean) ?? (viaXargs ? stdin?.what : undefined)
  if (!what) return null
  const isStdout = /tar$/.test(name) && (!args.some(a => /^-?[a-zA-Z]*f$|^--file/.test(a)) || args.includes('-'))
  if (isStdout) return { what }
  ctx.risks.push({ way: 'copy', what })
  return null
}

const GIT_VALUE_OPTS = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/
function evalGit(args: string[], ctx: Ctx): Taint {
  let i = 0
  while (i < args.length && (args[i] as string).startsWith('-')) i += GIT_VALUE_OPTS.test(args[i] as string) ? 2 : 1
  const sub = args[i] ?? ''
  const rest = args.slice(i + 1)
  const isShown =
    /^(?:show|diff|blame|annotate|cat-file|grep)$/.test(sub) || (sub === 'stash' && rest[0] === 'show') || (sub === 'log' && rest.some(a => /^(?:-[a-zA-Z]*p[a-zA-Z]*|-u|--patch|-L.*)$/.test(a)))
  if (!isShown || rest.some(a => /^(?:--(?:stat|shortstat|numstat|name-only|name-status|quiet|check|summary|count|files-with-matches)|-q|-s|-l|-c)$/.test(a))) return null
  const words = sub === 'grep' && !rest.includes('-e') ? rest.filter((_, n) => n !== rest.findIndex(a => !a.startsWith('-'))) : rest
  // HEAD:.env、:.env
  const what = words.map(a => secretIn(a, ctx) ?? (/^[^:!(\s]*:[^!(]/.test(a) ? secretIn(a.slice(a.indexOf(':') + 1), ctx) : null)).find(Boolean)
  return what ? { what } : null
}

// python -c、node -e 這類程式碼：打開機密檔，或印出環境變數
function codeReads(code: string, ctx: Ctx): string | null {
  // 只印名稱、數量或有沒有設定：Object.keys(process.env)、bool(os.environ.get('X'))
  const text = code.slice(0, 100_000).replace(/(?:Object\.keys|Boolean|bool|len)\([^()\n]{0,200}(?:\([^()\n]{0,200}\))?\)|!!\s*[\w.[\]'"]{1,200}/g, 'X')
  const isDump = /(?:print|console\.\w+|puts|\bp|write|dumps|stringify|echo|var_dump|print_r)\s*\(?[^\n;]{0,80}?\b(?:os\.environ|process\.env|ENV|getenv\(\))(?![\w.[(]|\s*\.)/
  if (isDump.test(text)) return 'environment variables'
  for (const m of text.matchAll(/(?:print|console\.\w+|puts|\bp|write|echo)\s*\(?[^\n;]{0,120}?\b(?:os\.environ(?:\.get)?|os\.getenv|getenv|process\.env|ENV|ENV\.fetch)[.[(]+["']?([A-Z][A-Z0-9_]+)/g)) {
    if (isSecretVar(m[1] as string)) return `$${m[1]}`
  }
  for (const m of text.matchAll(/(["'`])([^"'`\n]{1,300})\1/g)) {
    if (!inCwd(m[2] as string, ctx)) continue
    const before = text.slice(Math.max(0, (m.index ?? 0) - 60), m.index)
    // load_dotenv('.env')、config({ path: '.env' })、檢查檔案在不在：不會印出內容
    if (/(?:dotenv[\w.]*\(|config\(\s*\{\s*path:|loadEnvFile\(|exists(?:Sync)?\(|isfile\(|statSync\(|access(?:Sync)?\()[^)]*$/i.test(before)) continue
    return short(m[2] as string)
  }
  return null
}

// ---------------------------------------------------------------------------
// 工具呼叫
// ---------------------------------------------------------------------------

// 會把參數送到這台電腦以外的內建工具；mcp__* 也算
const OUTBOUND = new Set(['WebFetch', 'WebSearch', 'Artifact', 'ArtifactComments', 'ArtifactData', 'SendToProject', 'SendFile', 'PushNotification', 'RemoteTrigger', 'SendFeedback', 'PublishPlugin', 'DesignSync', 'Projects'])
export const isOutbound = (tool: string) => tool.startsWith('mcp__') || OUTBOUND.has(tool)

const PATH_KEY = /path|file|uri|source|root|^(?:from|as)$/i

// 參數裡「看起來是路徑」的機密檔（publish_files 的 files[].path 等）
function pathsIn(value: unknown, key: string, depth = 0): string[] {
  if (typeof value === 'string') return PATH_KEY.test(key) && isSecretPath(value) ? [short(value)] : []
  if (value === null || typeof value !== 'object' || depth > 6) return []
  if (Array.isArray(value)) return value.flatMap(v => pathsIn(v, key, depth + 1))
  return Object.entries(value).flatMap(([k, v]) => pathsIn(v, PATH_KEY.test(key) && typeof v === 'string' ? key : k, depth + 1))
}

// 這次工具呼叫的風險；net：有對外連線，secrets.ts 會再掃參數裡有沒有寫著金鑰
export function accessRisks(e: unknown): { risks: Risk[]; net: boolean; to?: string[] } {
  const input = e as Record<string, unknown> & { tool: string }
  if (input.tool === 'Read' && typeof input.file_path === 'string') {
    return { risks: isSecretPath(input.file_path) ? [{ way: 'read', what: short(input.file_path) }] : [], net: false }
  }
  if (input.tool === 'Grep') {
    const path = [input.path, input.glob].find((p): p is string => typeof p === 'string' && isSecretPath(p))
    return { risks: path && input.output_mode === 'content' ? [{ way: 'read', what: short(path) }] : [], net: false }
  }
  if ((input.tool === 'Bash' || input.tool === 'Monitor') && typeof input.command === 'string') return commandRisks(input.command)
  if (isOutbound(input.tool)) {
    const { tool: _tool, tool_use_id: _id, ...args } = input
    return { risks: [...new Set(pathsIn(args, ''))].map(what => ({ way: 'send' as const, what })), net: true }
  }
  return { risks: [], net: false }
}

// 使用者訊息裡用 @ 附上的機密檔
export function mentionedSecrets(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:^|\s)@(?:"([^"\n]{1,1000})"|([^\s"]{1,1000}))/g)) {
    const path = (m[1] ?? m[2] ?? '').replace(/#L?\d+(?:-L?\d+)?$/, '').replace(/[,;:!?)，。、）]+$/, '')
    if (isSecretPath(path)) out.push(short(path))
  }
  return [...new Set(out)]
}
