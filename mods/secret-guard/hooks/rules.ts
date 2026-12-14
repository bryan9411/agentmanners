// 內建規則：沒裝 gitleaks 也能用；有裝時再加上它的 200 多條規則。
// 每條規則都是線性的（沒有巢狀重複），4 MB 的輸出也不會卡住。
// 各家 token 的格式取自 gitleaks（MIT 授權）的 config/gitleaks.toml。

export type Finding = { kind: string; secret: string }

// code：值看起來是程式碼（settings.KEY、getenv(）就不算。loose：只靠欄位名稱判斷，
// 所以值還要夠像隨機字串；同一段已經被前面的規則抓到時不重複算。
type Rule = { kind: string; re: RegExp; group?: number; code?: true; loose?: 'quoted' | 'bare' }

export const RULES: readonly Rule[] = [
  { kind: 'private key', re: /-----BEGIN[A-Z ]{0,20} PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{20,8000}?-----END[A-Z ]{0,20} PRIVATE KEY(?: BLOCK)?-----|[\s\S]{20,8000})/g },
  { kind: 'AWS access key', re: /\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/g },
  { kind: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\b/g },
  { kind: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'Anthropic API key', re: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}/g },
  { kind: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g },
  { kind: 'OpenAI API key', re: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}/g },
  { kind: 'OpenRouter API key', re: /\bsk-or-v1-[a-f0-9]{64}\b/g },
  { kind: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test|prod)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: 'Hugging Face token', re: /\bhf_[A-Za-z]{34}\b/g },
  { kind: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { kind: 'Stripe webhook secret', re: /\bwhsec_[A-Za-z0-9+/]{32,}/g },
  { kind: 'Slack app token', re: /\bxapp-\d-[A-Z0-9]+-\d+-[a-z0-9]+/gi },
  { kind: 'Discord webhook', re: /https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,20}\/[\w-]{60,}/g },
  { kind: 'Telegram bot token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g },
  { kind: 'Google OAuth secret', re: /\bGOCSPX-[A-Za-z0-9_-]{28}/g },
  { kind: 'Google access token', re: /\bya29\.[A-Za-z0-9_-]{30,}/g },
  { kind: 'Azure client secret', re: /(?<![\w~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![\w~-])/g },
  { kind: 'Azure storage key', re: /\bAccountKey=([A-Za-z0-9+/]{86}==)/g, group: 1 },
  { kind: 'DigitalOcean token', re: /\bdo[opr]_v1_[a-f0-9]{64}\b/g },
  { kind: 'Shopify token', re: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g },
  { kind: 'Twilio API key', re: /\bSK[0-9a-f]{32}\b/g },
  { kind: 'Databricks token', re: /\bdapi[a-f0-9]{32}\b/g },
  { kind: 'PyPI token', re: /\bpypi-AgEIcHlwaS5vcmc[\w-]{50,1000}/g },
  { kind: 'Docker Hub token', re: /\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}/g },
  { kind: 'Linear API key', re: /\blin_api_[A-Za-z0-9]{40}\b/g },
  { kind: 'Notion token', re: /\bntn_\d{11}[A-Za-z0-9]{35}\b/g },
  { kind: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{50,}\b/g },
  { kind: 'xAI API key', re: /\bxai-[A-Za-z0-9]{70,}\b/g },
  { kind: 'Perplexity API key', re: /\bpplx-[A-Za-z0-9]{48}\b/g },
  { kind: 'Supabase token', re: /\bsb(?:p|_secret)_[A-Za-z0-9_-]{30,}/g },
  { kind: 'Vault token', re: /\bhv[sb]\.[\w-]{90,300}/g },
  { kind: 'Atlassian token', re: /\bATATT3[A-Za-z0-9_=-]{100,}/g },
  { kind: 'Postman API key', re: /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}\b/gi },
  { kind: 'Grafana token', re: /\b(?:glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}|glc_[A-Za-z0-9+/]{32,400})/g },
  { kind: 'Sentry token', re: /\bsntry[us]_[A-Za-z0-9+/=_]{60,}/g },
  { kind: 'Doppler token', re: /\bdp\.(?:pt|st|ct|sa)\.[A-Za-z0-9._-]{40,}/g },
  { kind: '1Password service token', re: /\bops_eyJ[A-Za-z0-9+/]{250,}={0,3}/g },
  { kind: 'age secret key', re: /\bAGE-SECRET-KEY-1[A-Z0-9]{58}\b/g },
  // 連線字串裡的密碼：postgres://user:<密碼>@host
  { kind: 'password in a URL', re: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{0,64}:([^\s@/]{6,128})@[\w.-]+/g, group: 1, code: true },
  // .env 的寫法：SOME_SECRET=value；前面可以有行號（cat -n、Read）或 grep -n 的檔名
  {
    kind: 'secret in an env variable',
    re: /^(?:[ \t]*\d{1,9}[\t→:]|[\w./-]{1,200}:(?:\d{1,9}[:-])?)?[ \t]*(?:export[ \t]+)?[A-Z0-9_]{0,60}(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIALS?)[A-Z0-9_]{0,60}(?<!_(?:NAME|HEADER|URL|FILE|PATH|TTL|LENGTH|TYPE|PREFIX|ALGORITHM|EXPIRES|EXPIRES_IN))(?<!PUBLIC_[A-Z0-9_]{0,60})[ \t]*=[ \t]*["']?([^\s"'#]{8,})/gm,
    group: 1,
    code: true,
  },
  // JSON、YAML、ini、程式碼裡的欄位："password": "…"、db_password: …、aws_secret_access_key = …
  {
    kind: 'secret in a setting',
    re: /(?<!public_[a-z0-9_]{0,60})(?:passw(?:or)?d|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|secret[_-]?key(?:[_-]?base)?|client[_-]?secret|credentials?|_auth)(?:\\?["'])?[ \t]{0,20}(?::|=>?|:=)[ \t]{0,20}\\?(["'`])([^\s"'`\\]{8,400})\\?\1/gi,
    group: 2,
    code: true,
    loose: 'quoted',
  },
  {
    kind: 'secret in a setting',
    re: /(?<!public_[a-z0-9_]{0,60})(?:passw(?:or)?d|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|secret[_-]?key(?:[_-]?base)?|client[_-]?secret|credentials?|_auth)["']?[ \t]{0,20}(?::|=)[ \t]{0,20}([^\s"'`,;<>{}]{8,400})/gi,
    group: 1,
    code: true,
    loose: 'bare',
  },
  // .netrc：login me password …
  { kind: 'password in a netrc', re: /\blogin[ \t]+\S{1,200}\s+password[ \t]+(\S{6,400})/g, group: 1 },
  { kind: 'authorization header', re: /\b(?:Bearer|Basic)[ \t]+([A-Za-z0-9._~+/=-]{20,2000})/g, group: 1, code: true, loose: 'quoted' },
]

// 看起來像金鑰、其實是範例或引用的值
const PLACEHOLDER =
  /^(?:\$|<|\{\{|%|your[-_]|my[-_]|changeme|change[-_]me|example|dummy|placeholder|redacted|xxx|\*\*\*|true$|false$|null$|none$|undefined$|[0-9.]+$|https?:\/\/[^@]*$)|EXAMPLE(?:KEY)?$/i
// 連線字串裡常見的示範密碼，不是真的密碼
const TRIVIAL = /^(?:pass(?:word|wd)?|pwd|secret|user(?:name)?|postgres|mysql|mongo|redis|root|admin|guest|test|example|changeme)$/i
// 程式碼，不是金鑰：settings.KEY、getenv(、getToken()、tokens[0]
const CODE = /^[A-Za-z_]\w*(?:\??\.[A-Za-z_]\w*)+!?[;,)\]]*$|^[A-Za-z_][\w.]*\((?:[\w., ]*\)[;,)]*)?$|^[A-Za-z_][\w.]*\[(?:\w*\][;,)]*)?$/
// 路徑：/run/secrets/db、./keys/dev
const PATHLIKE = /^[~.]{0,2}(?:\/[a-z0-9._-]+)+$/

// 測試與範例常用的字（短的值才看；長的隨機字串可能剛好含有這些字）
const SAMPLE_WORD = /pass|test|demo|fake|dummy|example|sample|secret|mock|token|foo|bar|user|admin|1234|abcd/i

// 平均每個字元的資訊量（bit）；隨機字串高，單字低。門檻低於 gitleaks 的 3.5，因為這裡收短一點的值
function entropy(v: string): number {
  const n = new Map<string, number>()
  for (const c of v) n.set(c, (n.get(c) ?? 0) + 1)
  return [...n.values()].reduce((sum, k) => sum - (k / v.length) * Math.log2(k / v.length), 0)
}

// 只靠欄位名稱判斷時，值要夠像隨機字串：測試碼的 password: 'Test1234!'、代號 refresh-token-v2 不算
function looksRandom(v: string, how: 'quoted' | 'bare'): boolean {
  if (PATHLIKE.test(v) || /^[a-z]+(?:[-_.:/][a-z]*\d{0,2})+$/.test(v)) return false
  if (v.length < 10 || !/[A-Za-z]/.test(v) || entropy(v) < 3.2 || (v.length < 20 && SAMPLE_WORD.test(v))) return false
  const hasSymbol = /[+!@#$%^&*?]/.test(v)
  if (how === 'quoted') return /\d/.test(v) || hasSymbol
  // 沒有引號：變數名稱（base64Token）也可能有數字，要更嚴
  return (v.match(/\d+/g) ?? []).length >= 2 || (/\d/.test(v) && (hasSymbol || v.length >= 20))
}

// 已經遮掉的標籤也不算
const isFake = (v: string) => PLACEHOLDER.test(v) || TRIVIAL.test(v) || v.includes(MARKER) || MARKER.startsWith(v) || /(.)\1{7,}/.test(v)

export function builtin(text: string): Finding[] {
  const out: Finding[] = []
  const seen = new Set<string>()
  for (const rule of RULES) {
    rule.re.lastIndex = 0
    for (const m of text.matchAll(rule.re)) {
      const secret = m[rule.group ?? 0]
      if (secret === undefined || isFake(secret) || (rule.code && CODE.test(secret))) continue
      if (rule.loose && (!looksRandom(secret, rule.loose) || seen.has(secret) || out.some(f => secret.includes(f.secret)))) continue
      seen.add(secret)
      out.push({ kind: rule.kind, secret })
    }
  }
  return out
}

export const MARKER = '[hidden by secret-guard'

// Each secret replaced by a label naming its kind. Longest first, so a secret that
// contains another is replaced whole.
export function redact(text: string, findings: readonly Finding[]): string {
  let out = text
  for (const f of [...findings].sort((a, b) => b.secret.length - a.secret.length)) {
    if (f.secret.length < 6) continue
    out = out.split(f.secret).join(`${MARKER}: ${f.kind}]`)
  }
  return out
}

// 資訊卡要顯示指令時用：金鑰和密碼換成 ••••。只影響畫面，所以寧可多遮：
// 偵測規則認不出的弱密碼（-u me:1234、--password 1234）也遮。變數（$TOKEN、$(cat …)）不是內容，照樣顯示。
const HIDDEN = '••••'
const IS_REF = /^(?:\$\{?[A-Z_][A-Z0-9_]*\}?$|\$\()/
const SECRET_NAME = '(?:passw(?:or)?d|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|credentials?)[\\w-]{0,40}'
const VALUE = String.raw`("[^"\n]{1,2000}"|'[^'\n]{1,2000}'|[^\s"'&;|,)}]{1,2000})`
const SHOWN_SECRETS: readonly RegExp[] = [
  /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{0,64}:)([^\s/]{1,200})(?=@)/gi, // 網址裡的密碼
  /((?:^|\s)(?:-u|--user|--proxy-user)[= ]?["']?[^\s:"']{1,100}:)([^\s"']{1,400})/gm,
  new RegExp(String.raw`(--${SECRET_NAME}(?:[ \t]+|=))${VALUE}`, 'gi'),
  new RegExp(String.raw`(${SECRET_NAME}(?:\\?["'])?[ \t]{0,20}[:=][ \t]{0,20}\\?)${VALUE}`, 'gi'),
  /(\b(?:mysql\w*|mariadb\S*|sshpass|login)\b[^\n|;&]{0,300}?[ \t]-p[ \t]?)("[^"\n]+"|'[^'\n]+'|[^\s"']+)/g,
  /(\bredis-cli\b[^\n|;&]{0,300}?[ \t]-a[ \t]+)("[^"\n]+"|'[^'\n]+'|[^\s"']+)/g,
  /(\b(?:Bearer|Basic)[ \t]+)([^\s"']{1,2000})/gi,
  /(\b(?:authorization|cookie|[\w-]{0,40}(?:key|auth)):[ \t]*)((?![ \t]|(?:Bearer|Basic)\b)[^"'\n]{1,2000})/gi, // HTTP 標頭，整段都遮
]

export function hideSecrets(command: string, findings: readonly Finding[]): string {
  // 換行要留著，不然行號會跑掉（例如整段貼上的私鑰）
  const hidden = (secret: string) => HIDDEN + '\n'.repeat(secret.split('\n').length - 1)
  let out = command
  for (const { secret } of [...builtin(command), ...findings].sort((a, b) => b.secret.length - a.secret.length)) out = out.split(secret).join(hidden(secret))
  for (const re of SHOWN_SECRETS) {
    out = out.replace(re, (all, before: string, value: string) => {
      const quote = /^["']/.test(value) ? (value[0] as string) : ''
      const inner = quote ? value.slice(1, -1) : value
      return IS_REF.test(inner) || inner.startsWith(HIDDEN) ? all : `${before}${quote}${HIDDEN}${quote}`
    })
  }
  return out
}

// One finding per distinct secret.
export function unique(findings: readonly Finding[]): Finding[] {
  const seen = new Map<string, Finding>()
  for (const f of findings) if (!seen.has(f.secret)) seen.set(f.secret, f)
  return [...seen.values()]
}

// "a GitHub token", "2 AWS access keys and a JWT": kinds only, never values.
export function describe(findings: readonly Finding[]): string {
  const counts = new Map<string, number>()
  for (const f of findings) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1)
  const parts = [...counts].map(([kind, n]) => (n === 1 ? `${/^[aeiouAEIOU]/.test(kind) ? 'an' : 'a'} ${kind}` : `${n} ${kind}s`))
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

// Every string in a tool's record mapped through f, the shape kept. Image data is skipped.
export function mapStrings<T>(value: T, f: (s: string) => string): T {
  if (typeof value === 'string') return f(value) as T
  if (Array.isArray(value)) return value.map(v => mapStrings(v, f)) as T
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = k === 'base64' ? v : mapStrings(v, f)
    return out as T
  }
  return value
}

// diff 裡新加入的檔案名稱：commit 第一次帶到機密檔時要問，之後改它就只看內容
export function newFiles(diff: string): string[] {
  const out: string[] = []
  let from = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) from = ''
    else if (line.startsWith('--- ')) from = line.slice(4)
    else if (line.startsWith('+++ ')) {
      const file = line.slice(4).replace(/^b\//, '')
      if ((from === '' || from === '/dev/null') && file !== '/dev/null') out.push(file)
      from = ''
    }
  }
  return out
}

// The lines a diff adds, each with the file it lands in.
export function addedLines(diff: string): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = []
  let file = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '')
    else if (line.startsWith('+')) out.push({ file, text: line.slice(1) })
  }
  return out
}

// 機密檔的「遮蔽版」：留下變數名稱與結構，值全部換成標籤。看不懂的行整行遮掉，寧可多遮。
export function maskValues(text: string): string {
  const hidden = `${MARKER}: value]`
  let isPem = false
  let quote = '' // 跨行的引號值
  return text
    .split('\n')
    .map(line => {
      const trimmed = line.trim()
      if (isPem || /-----BEGIN /.test(line)) {
        isPem = !/-----END /.test(line)
        return hidden
      }
      if (quote !== '') {
        if (line.includes(quote)) quote = ''
        return hidden
      }
      if (trimmed === '' || /^[\][{}(),\s]+$/.test(trimmed) || /^\[[\w .:"-]{1,80}\]$/.test(trimmed)) return line
      if (/: (?:No such file or directory|Permission denied|Is a directory|command not found)$/.test(trimmed)) return line
      // 行號或 grep 的檔名、註解符號、export，接著是名稱與 = 或 :
      const m = /^(\s*(?:\d{1,9}[\t→:]\s*)?(?:[\w./~-]{1,200}:(?:\d{1,9}:)?(?=\s*(?:export\s+)?[A-Za-z_]\w*=))?[\s#]*(?:- )?(?:export\s+)?["']?[A-Za-z_][\w.-]{0,80}["']?\s*(?:=|:(?=\s|$)))(\s*)(.*)$/.exec(line)
      if (!m) return hidden
      const value = (m[3] as string).trim()
      if (value === '' || /^[[{][\s[{]*$/.test(value) || /^[|>][+-]?$/.test(value)) return line
      if (/^=+$/.test(value)) return hidden // base64 的結尾，不是 名稱=值
      const q = /^["'`]/.exec(value)?.[0]
      if (q && value.indexOf(q, 1) < 0) quote = q
      return `${m[1]}${m[2]}${hidden}`
    })
    .join('\n')
}
