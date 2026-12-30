// 邊界情況清單，以及判斷改的檔案是前端、後端還是兩邊都算。
// 清單文字跟 rules/codex.en.md、rules/antigravity.en.md 的 Edge cases 段落相同，改了要一起改（scripts/check-shared.sh 會比對）。
export type Side = 'ui' | 'server'

type Edge = { name: string; ui: string; server: string }

const EDGES: Edge[] = [
  {
    name: 'Unknown is not none',
    ui: 'show still loading, no match, failed, and timed out as different states, never as a reassuring result ("no matching record, check your input", not "you are not affected").',
    server: 'never return a failed or timed-out lookup as an empty or successful result; let callers tell "none" from "unknown"; a permission, payment, or safety check that itself fails must not count as passed.',
  },
  {
    name: 'Valid format, wrong content',
    ui: 'check format and check digits before sending, handle extra spaces and full-width characters, keep leading zeros, and let the user re-check what they typed.',
    server: 'validate again (missing, too long, out of range, wrong type); never rely on the UI having checked; compare names and codes the same way everywhere (letter case, rare characters, leading zeros).',
  },
  {
    name: 'Business rules and order',
    ui: 'disable what the current status does not allow, and say why.',
    server: 'check at every step that the current status and totals allow it (no cancel after shipping, no refund above the amount paid, no skipped payment); a hidden button is not a check.',
  },
  {
    name: 'Repeated or simultaneous',
    ui: 'block a second submit while the first is running; Enter that only confirms an input-method choice (Chinese, Japanese, Korean) must not submit; the same page open in two tabs.',
    server: 'make a retry safe (idempotency key or unique constraint), protect check-then-write with a transaction or lock, and expect jobs to overlap, run twice, or arrive out of order.',
  },
  {
    name: 'Failure halfway',
    ui: 'show what was done and what was not, and keep what the user typed, also after a refresh or a lost connection.',
    server: 'roll back or allow a safe retry; when an external call times out, treat its result as unknown, not as failed; say which items of a batch failed; log failures (without personal data) instead of swallowing them.',
  },
  {
    name: 'Data size and state',
    ui: 'empty, one, very many, very long text, deleted while the page is open.',
    server: 'null or missing fields in old records, first and last page, a record deleted in between.',
  },
  {
    name: 'Time and numbers',
    ui: 'show time zones, units, and rounding the same way the server calculates them; IDs too large for a JavaScript number stay strings.',
    server: 'day and month ends, time zones, 0, negative numbers, rounding, units; no floating point for money.',
  },
  {
    name: 'Stale state',
    ui: 'expired login, back button, an older response arriving after a newer one.',
    server: 're-check permission and current status when writing, not only when the page was loaded; cached data that is out of date or belongs to another user.',
  },
  {
    name: 'Mismatched versions',
    ui: 'show a safe default for a status or value it does not know.',
    server: 'keep older clients working; tell apart not sent, null, empty string, and 0.',
  },
  {
    name: 'Messages',
    ui: 'say what the user can do next; if the cause is hidden for security, say that wrong input gives the same result.',
    server: 'expose no internals, and nothing that lets a stranger confirm whether a person or account exists; limit how often one caller can look such things up.',
  },
]

const LABEL: Record<Side, string> = { ui: 'UI', server: 'Server' }

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|swift|dart|py|go|rb|php|java|kts?|cs|rs|exs?|scala|sql|graphql|prisma|sh)$/i
const TEST = /(?:^|\/)(?:tests?|__tests__|__mocks__|spec|e2e|fixtures)\/|[._-](?:test|spec|stories)\.[^/]+$|(?:^|\/)test_[^/]+\.py$/i
const CONFIG = /\.config\.[^/]+$|\.d\.ts$/i
const UI_FILE = /\.(?:[jt]sx|vue|svelte|astro|html?|swift|dart)$|\.blade\.php$/i
// 這些副檔名前後端都會用，要看資料夾才知道是哪一邊
const SHARED_FILE = /\.[cm]?[jt]s$/i
const SERVER_PATH = /(?:^|\/)(?:api|server|backend|controllers?|routes?|services?|repositor(?:y|ies)|models?|db|database|migrations|jobs|workers?|middleware|functions|lambda)(?:\/|\.)/i
const UI_PATH = /(?:^|\/)(?:components?|pages|views|hooks|composables|stores?|ui|client|frontend)\//i

// path 要相對於專案根目錄，專案外層的資料夾名稱（例如 ~/tests/app）才不會影響判斷
export function sidesOf(path: string): Side[] {
  if (!CODE.test(path) || TEST.test(path) || CONFIG.test(path)) return []
  if (UI_FILE.test(path)) return ['ui']
  if (!SHARED_FILE.test(path)) return ['server']
  const isServer = SERVER_PATH.test(path)
  const isUi = UI_PATH.test(path)
  if (isServer === isUi) return ['ui', 'server']
  return isServer ? ['server'] : ['ui']
}

export function checklist(sides: Side[]): string {
  const lines = EDGES.map(e => `- ${e.name}. ${sides.map(s => `${LABEL[s]}: ${e[s]}`).join(' ')}`)
  return [
    `[edge-guard] Edge cases to check in the ${sides.map(s => LABEL[s]).join(' and ')} code you are changing:`,
    ...lines,
    'Skip what does not apply, and add no handling for cases that cannot happen. If the edit above misses one that applies, fix it now. Test the ones that apply if the project has a test runner, and name any you leave unhandled in the report.',
  ].join('\n')
}
