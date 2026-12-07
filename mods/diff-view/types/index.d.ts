// 指令執行中每秒加一：讀它的那一列（執行中的指令與經過秒數）跟著每秒重畫
export type DiffViewTick = number

declare module 'claude-code' {
  interface PluginState {
    'diff-view': {
      tick: DiffViewTick
    }
  }
}
