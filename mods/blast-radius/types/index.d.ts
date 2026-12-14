// 正在跳出詢問、等你回答時不是 null；回答後清回 null
export type HeldCommand = {
  id: string
  command: string
  risk: 'delete' | 'discard' | 'force-push' | 'git' | 'database' | 'cloud' | 'disk' | 'system' | 'install' | 'pipe-shell'
  /** 一句話說明會發生什麼，例如「刪掉救不回來的檔案」 */
  summary: string
}

// blast-radius 公開的值：其他 mod（turn-notify）可以讀，只有 blast-radius 能寫
declare module 'claude-code' {
  interface PluginState {
    'blast-radius': { held: HeldCommand | null }
  }
}
