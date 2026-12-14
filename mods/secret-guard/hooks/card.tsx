// 詢問視窗的文字與外觀：問題、選項（含說明），以及視窗上方的資訊卡。
// 問題本身就說得完整；資訊卡畫不出來（別的 mod 佔用、畫面太小）也不影響回答。
import type { EngineInterface, RenderElement } from 'claude-code'

import { commandRisks } from './env'
import type { Finding } from './rules'
import { codeTitle, type Snippet, snippetOf } from './snippet'

export type ChoiceId = 'block' | 'masked' | 'once' | 'session' | 'notSecret'
export type Choice = { id: ChoiceId; label: string; description: string }
// tone：send 紅色（會離開這台電腦），read 黃色（AI 會看到），keep 藍色（寫進檔案或 git）
export type Ask = { title: string; question: string; rows: readonly (readonly [string, string])[]; tone: 'send' | 'read' | 'keep'; code?: Snippet; choices: readonly Choice[] }

// 第一個選項一律是擋下：直接按 Enter 最安全
export const CHOICES = {
  block: { id: 'block', label: '擋下', description: '不執行，什麼都不會外流' },
  masked: { id: 'masked', label: '只給遮蔽版', description: 'AI 只看得到變數名稱，值全部遮掉；這個檔案這次對話不再問' },
  readOnce: { id: 'once', label: '允許一次', description: 'AI 會看到完整內容，並送到模型服務商' },
  sendOnce: { id: 'once', label: '允許一次', description: '照常執行，機密會離開這台電腦' },
  copyOnce: { id: 'once', label: '允許一次', description: '照常執行，之後讀那個檔案不會再問' },
  authOnce: { id: 'once', label: '允許一次', description: '只有這次可以用它登入' },
  session: { id: 'session', label: '這次對話都允許', description: '同一個變數和網站不再問，換網站會再問' },
  writeOnce: { id: 'once', label: '允許一次', description: '照常寫入；之後 commit 時還會再問' },
  commitOnce: { id: 'once', label: '允許一次', description: '照常 commit，機密會留在 git 歷史裡' },
  pushOnce: { id: 'once', label: '允許一次', description: '照常 push，看得到遠端的人都看得到' },
  notSecret: { id: 'notSecret', label: '不是機密', description: '誤判；同一個值這次對話不再問，也不再遮' },
  dontSend: { id: 'block', label: '不要送出', description: '訊息會留在輸入框，可以改完再送' },
  sendMasked: { id: 'masked', label: '遮蔽後送出', description: '金鑰換成標籤，其他文字照送' },
  sendAsIs: { id: 'once', label: '照原文送出', description: '完整內容會送到模型服務商' },
} as const satisfies Record<string, Choice>

// ---------------------------------------------------------------------------
// 中文名稱
// ---------------------------------------------------------------------------

const KINDS: Record<string, string> = {
  'private key': '私鑰',
  'password in a URL': '網址裡的密碼',
  'password in a netrc': 'netrc 裡的密碼',
  'secret in a setting': '設定裡的密碼或金鑰',
  'secret in an env variable': '環境變數裡的密碼或金鑰',
  'authorization header': '登入用的 token',
  'secret file': '機密檔',
}
const kindZh = (kind: string) => KINDS[kind] ?? kind.replace(/ (?:API|secret) key$/i, ' API 金鑰').replace(/ access key$/i, ' 存取金鑰').replace(/ storage key$/i, ' 儲存體金鑰').replace(/ key$/i, ' 金鑰').replace(/ (?:client |webhook )?secret$/i, ' 密鑰')

// 「GitHub token、AWS 存取金鑰（2 個）」：只有種類，沒有內容
export function describeZh(findings: readonly Finding[]): string {
  const counts = new Map<string, number>()
  for (const f of findings) counts.set(kindZh(f.kind), (counts.get(kindZh(f.kind)) ?? 0) + 1)
  return [...counts].map(([kind, n]) => (n === 1 ? kind : `${kind}（${n} 個）`)).join('、')
}

// env.ts 給的對象：檔名與變數名照原樣，只翻固定用語
export const whatZh = (what: string) => what.replace(/^environment variables$/, '所有環境變數').replace(/^(`.+`) output$/, '$1 的輸出')

// ---------------------------------------------------------------------------
// 資訊卡
// ---------------------------------------------------------------------------

const TONES = { send: 'red', read: 'yellow', keep: 'cyan' } as const

// 終端機上限 12 列：框線 2、標題 1、「指令」標題 1，剩下 8 列給說明和程式碼
const MAX_INFO_ROWS = 4
const BODY_ROWS = 8
const MAX_CODE_ROWS = 5
const MAX_CHECKED = 400 // 超過這麼多行，後面的只用關鍵字比對
const OUTSIDE = /\b(?:curl|wget|scp|rsync|sftp|ftp|ssh|nc|aws|gcloud|gsutil|az|gh|fetch|requests|https?:)/i
const GIT_STEP = /\bgit\b.*\b(?:commit|push)\b/

/** 挑出碰到機密或對外連線的那幾行。command 要先用 hideSecrets 遮過；names：機密檔名、變數名。 */
export function codeOf(command: string, names: readonly string[], infoRows: number): Snippet {
  const words = [...new Set(names.flatMap(n => n.split(/[/\s`$]+/)))].filter(w => w.length > 2)
  return snippetOf(
    command,
    (line, i) => {
      const { isRisky, isNet } = i < MAX_CHECKED ? check(line) : { isRisky: false, isNet: false }
      if (line.includes('••••') || isRisky) return 3
      if (isNet || words.some(w => line.includes(w)) || GIT_STEP.test(line)) return 2
      return OUTSIDE.test(line) ? 1 : 0
    },
    Math.min(MAX_CODE_ROWS, BODY_ROWS - Math.min(infoRows, MAX_INFO_ROWS)),
  )
}

function check(line: string): { isRisky: boolean; isNet: boolean } {
  try {
    const { risks, net } = commandRisks(line)
    return { isRisky: risks.length > 0, isNet: net }
  } catch {
    return { isRisky: false, isNet: false }
  }
}

// 正在問的問題 → 資訊卡。問題相同時內容也相同，用文字當鍵就夠
const open = new Map<string, Ask>()
export const showCard = (ask: Ask) => void open.set(ask.question, ask)
export const hideCard = (ask: Ask) => void open.delete(ask.question)

// 這個詢問視窗是不是 secret-guard 的；是就回傳它的資訊卡
export function cardOf(questions: readonly unknown[]): Ask | undefined {
  return open.get((questions[0] as { question?: string } | undefined)?.question ?? '')
}

// 每個選項補上一行說明，選項文字不變（回答是用文字比對的）
export function withDescriptions(questions: readonly unknown[], ask: Ask): unknown[] {
  return questions.map(q => {
    const { options, ...rest } = q as { options?: { label: string }[] }
    return { ...rest, options: options?.map(o => ({ ...o, description: ask.choices.find(c => c.label === o.label)?.description ?? '' })) }
  })
}

// 每個畫面都有這三種元件，只用共同的部分
type CardElements = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text' | 'Code'>

// 最多 12 列（終端機上限）：框線、標題、最多 4 列說明、指令（執行指令時才有）
export function card(ask: Ask, { Box, Text, Code }: CardElements, dialog: RenderElement | null | undefined): RenderElement {
  const color = TONES[ask.tone]
  const { code } = ask
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
        <Text color={color} bold>{`🔐 ${ask.title}`}</Text>
        {ask.rows.slice(0, MAX_INFO_ROWS).map(([label, value]) => (
          <Text key={label} wrap="truncate-end">
            <Text dimColor>{`${label}  `}</Text>
            <Text bold>{value}</Text>
          </Text>
        ))}
        {code ? (
          <Text dimColor wrap="truncate-end">
            {codeTitle(code)}
          </Text>
        ) : null}
        {code?.parts.map((part, i) => (
          <Box key={`code-${part.from}`} flexDirection="column">
            {i > 0 ? <Text dimColor>…</Text> : null}
            <Code source={part.source} language="bash" wrap="truncate-end" {...(code.total > 1 && !code.isSplit ? { startLine: part.from } : {})} />
          </Box>
        ))}
      </Box>
      {dialog}
    </Box>
  ) as RenderElement
}
