// 把 shell 指令拆成「管線 → 指令 → 字」，讓 danger.ts 看出會刪掉什麼。改自 secret-guard 的 shell.ts，差別：
// 字裡保留 $(…) 的位置（${@0} 對應 subs[0]）、${X:-預設值}，以及看不懂的展開（${?}），路徑才不會被猜錯。
// 只拆語法、不執行；看不懂的寫法盡量往下讀，不會丟例外，也不會卡住（每一步都往前）。

export type Word = {
  text: string // 引號已拿掉；單引號裡的 $ 換成 LITERAL_DOLLAR，代表不會展開
  vars: string[] // 會展開成「值」的變數名稱（${#X}、${X:+y} 不算，它們不會印出值）
  subs: Sub[] // $(…)、`…`、<(…) 裡的指令
}
export type Sub = { list: Pipeline[]; isFile: boolean } // isFile：<(…)，當成檔案讀
export type Cmd = {
  words: Word[]
  ins: Word[] // < 檔案
  outs: Word[] // > 檔案（只記 stdout）
  here: Word | null // heredoc 或 <<< 的內容
  group: Pipeline[] | null // ( … ) 子 shell
}
export type Pipeline = Cmd[]

export const LITERAL_DOLLAR = '\uE000'
export const UNKNOWN = '${?}' // 展開後不知道是什麼

const newCmd = (): Cmd => ({ words: [], ins: [], outs: [], here: null, group: null })
const newWord = (): Word => ({ text: '', vars: [], subs: [] })
const isEmpty = (c: Cmd) => c.words.length === 0 && c.ins.length === 0 && c.outs.length === 0 && c.here === null && c.group === null

type Here = { cmd: Cmd; end: string; isQuoted: boolean; isDash: boolean }

const MAX_DEPTH = 8

export function parseShell(src: string, depth = 0): Pipeline[] {
  return parseList(src, 0, false, depth).list
}

function parseList(src: string, start: number, isNested: boolean, depth: number): { list: Pipeline[]; end: number } {
  const list: Pipeline[] = []
  let pipe: Pipeline = []
  let cmd = newCmd()
  const heres: Here[] = []
  let i = start

  const endCmd = () => {
    if (!isEmpty(cmd)) pipe.push(cmd)
    cmd = newCmd()
  }
  const endPipe = () => {
    endCmd()
    if (pipe.length > 0) list.push(pipe)
    pipe = []
  }

  while (i < src.length) {
    const c = src[i] as string
    if (c === ' ' || c === '\t' || c === '\r') {
      i += 1
    } else if (c === '\\' && src[i + 1] === '\n') {
      i += 2
    } else if (c === '\n') {
      i += 1
      for (const h of heres.splice(0)) i = readHeredoc(src, i, h, depth)
      endPipe()
    } else if (c === '#') {
      while (i < src.length && src[i] !== '\n') i += 1
    } else if (c === ';') {
      endPipe()
      i += 1
    } else if (c === '&') {
      if (src[i + 1] === '>') {
        // &> 檔案、&>> 檔案
        i += src[i + 2] === '>' ? 3 : 2
        const w = readWord(src, skipBlank(src, i), depth)
        cmd.outs.push(w.word)
        i = w.end
      } else {
        endPipe()
        i += src[i + 1] === '&' ? 2 : 1
      }
    } else if (c === '|') {
      if (src[i + 1] === '|') {
        endPipe()
        i += 2
      } else {
        endCmd()
        i += src[i + 1] === '&' ? 2 : 1
      }
    } else if (c === ')') {
      i += 1
      if (isNested) {
        endPipe()
        return { list, end: i }
      }
      endPipe() // case 的 pattern) 之類：當成分隔
    } else if (c === '(') {
      if (depth >= MAX_DEPTH) {
        i += 1
        continue
      }
      const def = /^\(\s*\)/.exec(src.slice(i, i + 20))
      if (def && cmd.words.length === 1) {
        // f() { …; }：函式名稱丟掉，內容照一般指令看
        cmd = newCmd()
        i += def[0].length
        continue
      }
      const inner = parseList(src, i + 1, true, depth + 1)
      cmd.group = [...(cmd.group ?? []), ...inner.list]
      i = inner.end
    } else {
      const redirect = /^(\d*)(<<<|<<-?|<>|<&|<(?!\()|>>|>\||>&|>(?!\())/.exec(src.slice(i, i + 8))
      if (!redirect) {
        const w = readWord(src, i, depth)
        cmd.words.push(w.word)
        i = Math.max(w.end, i + 1)
        continue
      }
      const [all, fd, op] = redirect as unknown as [string, string, string]
      i += all.length
      const isDup = op === '>&' || op === '<&'
      const w = readWord(src, skipBlank(src, i), depth)
      i = Math.max(w.end, i)
      if (op === '<<<') cmd.here = w.word
      else if (op === '<<' || op === '<<-') {
        heres.push({ cmd, end: w.word.text.split(LITERAL_DOLLAR).join('$'), isQuoted: w.isQuoted, isDash: op === '<<-' })
      } else if (isDup) continue
      else if (op.startsWith('<')) cmd.ins.push(w.word)
      else if (fd === '' || fd === '1') cmd.outs.push(w.word)
    }
  }
  endPipe()
  return { list, end: i }
}

function skipBlank(src: string, i: number): number {
  while (src[i] === ' ' || src[i] === '\t') i += 1
  return i
}

// heredoc 內容：從下一行讀到結尾標記；標記沒加引號時，裡面的變數與 $(…) 會展開
function readHeredoc(src: string, start: number, h: Here, depth: number): number {
  let i = start
  const lines: string[] = []
  while (i < src.length) {
    const nl = src.indexOf('\n', i)
    const line = src.slice(i, nl < 0 ? undefined : nl)
    i = nl < 0 ? src.length : nl + 1
    if ((h.isDash ? line.replace(/^\t+/, '') : line) === h.end) break
    lines.push(line)
  }
  const body = lines.join('\n')
  const word = newWord()
  if (h.isQuoted) word.text = body.split('$').join(LITERAL_DOLLAR)
  else readExpandable(body, 0, '', word, depth)
  h.cmd.here = word
  return i
}

function readWord(src: string, start: number, depth: number): { word: Word; end: number; isQuoted: boolean } {
  const word = newWord()
  let isQuoted = false
  let i = start
  while (i < src.length) {
    const c = src[i] as string
    if (/[\s;&|()]/.test(c)) break
    if ((c === '<' || c === '>') && src[i + 1] === '(' && depth < MAX_DEPTH) {
      const inner = parseList(src, i + 2, true, depth + 1)
      word.subs.push({ list: inner.list, isFile: true })
      i = inner.end
    } else if (c === '<' || c === '>') {
      break
    } else if (c === '\\') {
      isQuoted = true
      if (src[i + 1] !== '\n') word.text += src[i + 1] === '$' ? LITERAL_DOLLAR : (src[i + 1] ?? '')
      i += 2
    } else if (c === "'") {
      isQuoted = true
      const close = src.indexOf("'", i + 1)
      const end = close < 0 ? src.length : close
      word.text += src.slice(i + 1, end).split('$').join(LITERAL_DOLLAR)
      i = end + 1
    } else if (c === '"') {
      isQuoted = true
      i = readExpandable(src, i + 1, '"', word, depth)
    } else if (c === '$' && src[i + 1] === "'") {
      i += 1 // $'…'：內容照單引號讀
    } else if (c === '$' || c === '`') {
      i = readExpansion(src, i, word, depth)
    } else {
      word.text += c
      i += 1
    }
  }
  return { word, end: i, isQuoted }
}

// 雙引號或 heredoc 的內容，讀到 close（'' 表示讀到底），回傳結束後的位置
function readExpandable(src: string, start: number, close: string, word: Word, depth: number): number {
  let i = start
  while (i < src.length) {
    const c = src[i] as string
    if (close !== '' && c === close) return i + 1
    if (c === '\\' && i + 1 < src.length) {
      const n = src[i + 1] as string
      word.text += n === '$' ? LITERAL_DOLLAR : /["\\`]/.test(n) ? n : `\\${n}`
      i += 2
    } else if (c === '$' || c === '`') {
      i = readExpansion(src, i, word, depth)
    } else {
      word.text += c
      i += 1
    }
  }
  return i
}

// $NAME、${…}、$(…)、`…`；回傳結束後的位置
function readExpansion(src: string, i: number, word: Word, depth: number): number {
  if (src[i] === '`') {
    let end = i + 1
    while (end < src.length && src[end] !== '`') end += src[end] === '\\' ? 2 : 1
    word.text += depth < MAX_DEPTH ? `\${@${word.subs.length}}` : UNKNOWN
    if (depth < MAX_DEPTH) word.subs.push({ list: parseShell(src.slice(i + 1, end), depth + 1), isFile: false })
    return Math.min(end + 1, src.length)
  }
  if (src[i + 1] === '(') {
    if (depth >= MAX_DEPTH) return i + 2
    const inner = parseList(src, i + 2, true, depth + 1)
    word.text += `\${@${word.subs.length}}`
    word.subs.push({ list: inner.list, isFile: false })
    return inner.end
  }
  if (src[i + 1] === '{') {
    const close = src.indexOf('}', i)
    const end = close < 0 ? src.length : close
    const m = /^(#?)(!?)([A-Za-z_]\w*)(.*)$/s.exec(src.slice(i + 2, end))
    if (m) {
      if (m[1] === '' && !/^:?\+/.test(m[4] as string)) word.vars.push(m[3] as string)
      const fallback = /^:?-([^$`"'{}]*)$/.exec(m[4] as string)
      word.text += m[1] !== '' || m[2] !== '' ? UNKNOWN : m[4] === '' || fallback ? `\${${m[3]}${m[4]}}` : UNKNOWN
      // ${A:-$(cat x)}：預設值裡的指令也會執行
      if (/\$\(|`/.test(m[4] as string)) readExpandable(m[4] as string, 0, '', newWord(), depth)
    } else word.text += UNKNOWN
    return Math.min(end + 1, src.length)
  }
  const m = /^\$([A-Za-z_]\w*)/.exec(src.slice(i, i + 130))
  if (m) {
    word.vars.push(m[1] as string)
    word.text += `\${${m[1]}}`
    return i + m[0].length
  }
  // $1、$@、$? 這類：不知道是什麼
  if (/[\d@*#?!$-]/.test(src[i + 1] ?? '')) {
    word.text += UNKNOWN
    return i + 2
  }
  word.text += LITERAL_DOLLAR
  return i + 1
}
