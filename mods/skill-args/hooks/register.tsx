// skill-args：打完指令名稱和空格，在輸入框上方列出子指令，用法比照原生 /mcp。
// 只處理按鍵和畫面，不呼叫模型，也不往對話加內容。
import type { Register } from 'claude-code'

export type Item = { text: string; note: string }
type Menu = {
  items: Item[]
  // 第一個字選了這些之後，還能再加的字（例如 /am-report today here save）
  after?: { first: RegExp; items: Item[] }
  // 同名但不是 AgentManners 的指令不處理：用說明文字認
  owner: RegExp
}

// 改了 skill 的子指令時，這裡和該 skill 的 argument-hint 要一起改
export const MENUS: Record<string, Menu> = {
  handoff: {
    owner: /summary of the current session/i,
    items: [
      { text: 'resume', note: '從摘要接著做' },
      { text: 'list', note: '列出這個專案的摘要' },
      { text: 'done', note: '刪掉已完成的摘要' },
      { text: 'full', note: '存完整版摘要' },
    ],
  },
  stage: {
    owner: /learning stage/i,
    items: [
      { text: 'start', note: '開始一個階段，後面接階段編號' },
      { text: 'end', note: '結束目前階段' },
    ],
  },
  'am-report': {
    owner: /AgentManners/,
    items: [
      { text: 'today', note: '今天' },
      { text: 'yesterday', note: '昨天' },
      { text: '30d', note: '最近 30 天（天數可以自己改）' },
      { text: 'month', note: '本月' },
      { text: 'here', note: '只看目前這個專案' },
      { text: 'save', note: '另存成 Markdown' },
      { text: 'clean', note: '刪掉存過的報告' },
      { text: 'forget', note: '刪掉某個專案的統計，後面接專案名稱' },
    ],
    after: {
      first: /^(today|yesterday|month|\d{1,3}d|\d{4}-\d{2}-\d{2}|here|save)$/,
      items: [
        { text: 'here', note: '只看目前這個專案' },
        { text: 'save', note: '另存成 Markdown' },
      ],
    },
  },
}

// 輸入框裡是哪個有清單的指令；游標不在結尾、還沒打空格時沒有
export function commandOf(text: string, cursor: number): string | null {
  const name = cursor === text.length ? /^\/([a-z-]+) [^\n]*$/.exec(text)?.[1] : undefined
  return name !== undefined && Object.hasOwn(MENUS, name) ? name : null
}

// 目前該列出的項目：依正在打的字篩選，已經打過的不再列
export function itemsFor(name: string, text: string): Item[] {
  const words = text.slice(name.length + 2).split(/ +/)
  const typed = words.pop()!
  const menu = MENUS[name]!
  const items = words.length === 0 ? menu.items : menu.after?.first.test(words[0]!) ? menu.after.items : []
  return items.filter(i => i.text.startsWith(typed) && i.text !== typed && !words.includes(i.text))
}

export type Action = { kind: 'move'; selected: number } | { kind: 'close' } | { kind: 'fill'; text: string }

// 清單開著時這個鍵要做什麼；null 表示交回 Claude Code
export function actionOf(
  e: { key: string; ctrl?: true; shift?: true; meta?: true },
  text: string,
  list: Item[],
  at: number,
): Action | null {
  if (list.length === 0 || e.ctrl || e.shift || e.meta) return null
  if (e.key === 'down') return { kind: 'move', selected: (at + 1) % list.length }
  if (e.key === 'up') return { kind: 'move', selected: (at <= 0 ? list.length : at) - 1 }
  if (e.key === 'escape') return { kind: 'close' }
  // 沒選任何一項時，Enter 照常送出
  if (e.key === 'tab' || (e.key === 'return' && at >= 0)) {
    return { kind: 'fill', text: `${text.slice(0, text.lastIndexOf(' ') + 1)}${list[Math.max(at, 0)]!.text} ` }
  }
  return null
}

let open: string | null = null // 清單屬於哪個指令
let isOurs = false // 這個指令存在，而且是 AgentManners 的
let items: Item[] = []
let selected = -1
let draft = ''
let isDrawn = false // 清單真的畫在畫面上時才接管按鍵

function show(name: string | null, text: string) {
  open = name
  draft = text
  items = name !== null && isOurs ? itemsFor(name, text) : []
  selected = -1
  if (items.length === 0) isDrawn = false
}

export const register: Register = on => {
  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    const name = commandOf(r.text, r.cursor)
    if (name !== null && name !== open) {
      const list = await $.command.list().catch(() => [])
      isOurs = list.some(c => c.name === name && MENUS[name]!.owner.test(c.description))
    }
    const had = items.length
    show(name, r.text)
    if (had || items.length) $.ui.invalidate('ui.render')
    return r
  }).catch(($, e, next) => next(e))

  // 不是逐字打的變更：用 Tab 補完指令名稱、送出後清空、本 mod 填入
  on('prompt.change', async ($, e, next) => {
    const name = commandOf(e.text, e.cursor)
    if (name !== null && name !== open) {
      const list = await $.command.list().catch(() => [])
      isOurs = list.some(c => c.name === name && MENUS[name]!.owner.test(c.description))
    }
    const had = items.length
    show(name, e.text)
    if (had || items.length) $.ui.invalidate('ui.render')
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.key', { component: 'Prompt' }, async ($, e, next) => {
    const action = isDrawn ? actionOf(e, draft, items, selected) : null
    if (action === null) return next(e)
    if (action.kind === 'move') selected = action.selected
    else if (action.kind === 'close') items = []
    else {
      show(open, action.text) // 還能再加字的指令（例如 today 之後的 here、save）接著列出下一層
      void $.prompt.fill({ text: action.text, mode: 'replace' }).catch(() => undefined)
    }
    $.ui.invalidate('ui.render')
    return {}
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    isDrawn = e.surface === 'terminal' && items.length > 0 && !e.props.hasSurvey && !e.props.isCollapsed
    if (!isDrawn) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const width = Math.max(...items.map(i => i.text.length)) + 3
    return (
      <Box flexDirection="column">
        {items.map((item, i) => {
          const line = `${i === selected ? '  ❯ ' : '    '}${item.text.padEnd(width)}${item.note}`
          return i === selected ? <Text color="suggestion">{line}</Text> : <Text dimColor>{line}</Text>
        })}
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
