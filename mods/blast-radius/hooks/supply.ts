// 選用（預設關）：裝指定名稱的套件、下載腳本直接交給 shell 之前先問。
// 這兩種操作救得回來，但可能裝到仿冒套件，所以做成開關；判斷與解讀在 install.ts。
import { type Checked, describe, findInstall, findPipeShell, type Install, parseNpmDownloads, parseNpmView, parsePypi, summarize } from './install'
import type { Host, Loss } from './loss'

const MAX_CHECKED = 5 // 一次最多查幾個套件

// 接收 heredoc 後會把內容當指令執行的程式：這些的 heredoc 內容照樣檢查
const RUNS_INPUT = /(^|[\s(])(sudo\s+)?(bash|sh|zsh|dash|ksh|fish|ssh|eval|xargs|source|\.)(\s|$)/

// heredoc 是交給 cat、python 這類程式的文字，不是要執行的指令：檢查前先拿掉。<<< 不是 heredoc，不處理。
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

// Shell-like words: quotes kept together, the quotes themselves dropped.
const split = (text: string) => (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^["']|["']$/g, ''))

/** 指令裡第一個裝套件或下載執行的部分；沒有就 null。 */
export function findSupply(command: string): { urls: string[] } | { install: Install } | null {
  for (const part of stripHeredocs(command).split(/&&|\|\||;|\n/)) {
    const urls = findPipeShell(part)
    if (urls) return { urls }
    const install = findInstall(split(part.trim()))
    if (install) return { install }
  }
  return null
}

export async function supplyLoss(command: string, host: Host, now: number): Promise<Loss | null> {
  const found = findSupply(command)
  if (!found) return null
  if ('urls' in found) {
    return { risk: 'pipe-shell', isCritical: false, title: '要執行沒看過內容的網路腳本', what: '下載後直接執行的腳本', names: found.urls, why: '沒人看過內容，它能做任何事，請先打開網址看過', en: `run a downloaded script unread (${found.urls.join(', ') || 'its URL is not written out'})` }
  }
  const inst = found.install
  const names = inst.eco === 'other' ? [] : inst.names.slice(0, MAX_CHECKED)
  const checked = await Promise.all(names.map(n => check(host, inst, n)))
  const details = [
    ...(inst.eco === 'other' ? inst.names : checked.map(c => describe(c, inst.eco, now))),
    ...(inst.eco === 'other' ? [] : inst.names.slice(MAX_CHECKED).map(n => `${n}：沒有檢查（一次最多 ${MAX_CHECKED} 個）`)),
    ...inst.unchecked.map(u => `${u}：不是從註冊站下載`),
  ]
  // 有問題的排前面，資訊卡只放得下前幾個
  details.sort((a, b) => Number(b.startsWith('⚠') || b.includes('⚠')) - Number(a.startsWith('⚠') || a.includes('⚠')))
  return { risk: 'install', isCritical: false, title: '要安裝新套件', what: summarize(inst, checked, now), names: details, why: '套件安裝時就能執行程式，請確認不是仿冒的', en: `install packages (${details.slice(0, 5).join('; ')})` }
}

// 到套件註冊站查一個套件：npm 用專案自己的 npm 設定（私有 registry 照樣能查），PyPI 用公開 API。
async function check(host: Host, inst: Install, name: string): Promise<Checked> {
  try {
    if (inst.eco === 'npm') {
      const view = await host.run(['npm', 'view', name, 'version', 'time.created', 'time.modified', '--json'], { timeoutMs: 10_000 })
      const c = parseNpmView(name, view.stdout)
      if (c.found !== true) return c
      const dl = await host.run(['curl', '-fsS', '--max-time', '5', `https://api.npmjs.org/downloads/point/last-week/${name}`], { timeoutMs: 8_000 })
      return { ...c, weekly: parseNpmDownloads(dl.stdout) }
    }
    const r = await host.run(['curl', '-sS', '--max-time', '8', '-w', '\n%{http_code}', `https://pypi.org/pypi/${encodeURIComponent(name)}/json`], { timeoutMs: 10_000 })
    return parsePypi(name, r.stdout)
  } catch {
    return { name, found: 'unknown' }
  }
}
