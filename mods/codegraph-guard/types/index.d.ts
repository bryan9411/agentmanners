// 這一輪擋下幾次全專案搜尋；每次送出問題歸零
export type CodegraphGuardBlocked = number

// codegraph-guard 公開的值：其他 mod（turn-cards）可以讀，只有 codegraph-guard 能寫
declare module 'claude-code' {
  interface PluginState {
    'codegraph-guard': {
      blocked: CodegraphGuardBlocked
    }
  }
}
