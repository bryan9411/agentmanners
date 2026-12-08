// secret-guard 正在跳出詢問、等你按 Block it／Allow once 時不是 null；回答後清回 null
export type SecretGuardAsking = { id: string; why: string } | null

// secret-guard 公開的值：其他 mod（turn-notify）可以讀，只有 secret-guard 能寫
declare module 'claude-code' {
  interface PluginState {
    'secret-guard': {
      asking: SecretGuardAsking
    }
  }
}
