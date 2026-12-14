// 詢問視窗的文字與外觀，排版跟 secret-guard 一致：上方資訊卡、下方選項（含說明）。
// 問題本身就說得完整；資訊卡畫不出來（別的 mod 佔用、畫面太小）也不影響回答。
import type { EngineInterface, RenderElement } from 'claude-code'

import { findDanger } from './danger'
import type { Loss } from './loss'
import { codeTitle, type Snippet, snippetOf } from './snippet'

export type Choice = { id: 'block' | 'once' | 'session'; label: string; description: string }
export type Ask = { title: string; question: string; rows: readonly (readonly [string, string])[]; isCritical: boolean; code: Snippet; language: 'bash' | 'sql'; choices: readonly Choice[] }

// 第一個選項一律是擋下：直接按 Enter 最安全
const BLOCK: Choice = { id: 'block', label: '擋下', description: '不執行，什麼都不會少' }
const ONCE: Choice = { id: 'once', label: '允許一次', description: '照常執行，執行後救不回來' }
const SESSION: Choice = { id: 'session', label: '這次對話都允許', description: '一模一樣的指令不再問，其他照問' }

// 選用的安裝檢查救得回來，說法不同
const isUndoable = (l: Loss) => l.risk === 'install' || l.risk === 'pipe-shell'

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return [...t].length > max ? `${[...t].slice(0, max - 1).join('')}…` : t
}

// 終端機上限 12 列：框線 2、標題 1、「指令」標題 1，剩下 8 列給說明和程式碼
const BODY_ROWS = 8
const MAX_CODE_ROWS = 5
const MAX_CHECKED = 400 // 超過這麼多行，後面的只用關鍵字比對

// 包在 python、SQL、heredoc 裡的，拆解指令看不出來，用關鍵字找
const RISKY = /\b(?:rm|rmdir|rimraf|rmtree|unlink|rmSync|shred|reset|clean|checkout|restore|stash|push|destroy|delete|drop|truncate|mkfs|dd|install|add|curl|wget)\b/i

/** 挑出會動手的那幾行；names：會失去的檔案，優先留提到它們的行。 */
export function codeOf(command: string, names: readonly string[], rows: number): Snippet {
  const words = [...new Set(names.flatMap(n => n.split('/')))].filter(w => w.length > 1)
  return snippetOf(
    command,
    (line, i) => {
      const isNamed = words.some(w => line.includes(w))
      if (i < MAX_CHECKED && isDanger(line)) return isNamed ? 3 : 2
      return RISKY.test(line) ? (isNamed ? 2 : 1) : 0
    },
    rows,
  )
}

function isDanger(line: string): boolean {
  try {
    return findDanger(line, '/', new Map()).ops.length > 0
  } catch {
    return false
  }
}

/** 把會失去的東西寫成一個詢問視窗；一個指令有好幾項時，以最嚴重的為主。 */
export function askFor(command: string, losses: readonly Loss[], language: Ask['language'] = 'bash'): Ask {
  const main = losses[0] as Loss
  const others = losses.slice(1)
  const names = main.names.length > 0 ? `${main.names.slice(0, 3).join('、')}${main.names.length > 3 ? ` …等 ${main.names.length} 個` : ''}` : ''
  const rows: [string, string][] = [['會失去', main.what]]
  if (names) rows.push([main.risk === 'force-push' ? '提交' : '內容', names])
  rows.push(['原因', main.why])
  if (others.length > 0) rows.push(['另外', others.map(o => (o.names.length > 0 ? `${o.what}：${o.names.slice(0, 2).join('、')}${o.names.length > 2 ? '…' : ''}` : o.what)).join('；')])
  const more = others.length > 0 ? `，另外還有 ${others.length} 項` : ''
  return {
    title: main.title,
    question: `${isUndoable(main) ? main.title : '這個指令執行後救不回來'}：${oneLine(main.what, 60)}${more}。要繼續嗎？`,
    rows,
    isCritical: main.isCritical,
    code: codeOf(command, losses.flatMap(l => l.names), Math.min(MAX_CODE_ROWS, BODY_ROWS - rows.length)),
    language,
    choices: losses.some(l => l.isCritical) ? [BLOCK, ONCE] : [BLOCK, isUndoable(main) ? { ...ONCE, description: '照常執行' } : ONCE, SESSION],
  }
}

// 正在問的問題 → 資訊卡。問題相同時內容也相同，用文字當鍵就夠
const open = new Map<string, Ask>()
export const showCard = (ask: Ask) => void open.set(ask.question, ask)
export const hideCard = (ask: Ask) => void open.delete(ask.question)

// 這個詢問視窗是不是 blast-radius 的；是就回傳它的資訊卡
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

// 最多 12 列（終端機上限）：框線、標題、最多 4 列說明、指令
export function card(ask: Ask, { Box, Text, Code }: CardElements, dialog: RenderElement | null | undefined): RenderElement {
  const color = ask.isCritical ? 'red' : 'yellow'
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
        <Text color={color} bold>{`💥 ${ask.title}`}</Text>
        {ask.rows.slice(0, 4).map(([label, value]) => (
          <Text key={label} wrap="truncate-end">
            <Text dimColor>{`${label}${'　'.repeat(3 - label.length)}  `}</Text>
            <Text bold>{value}</Text>
          </Text>
        ))}
        <Text dimColor wrap="truncate-end">
          {codeTitle(ask.code)}
        </Text>
        {ask.code.parts.map((part, i) => (
          <Box key={`code-${part.from}`} flexDirection="column">
            {i > 0 ? <Text dimColor>…</Text> : null}
            <Code source={part.source} language={ask.language} wrap="truncate-end" {...(ask.code.total > 1 && !ask.code.isSplit ? { startLine: part.from } : {})} />
          </Box>
        ))}
      </Box>
      {dialog}
    </Box>
  ) as RenderElement
}
