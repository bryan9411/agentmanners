import type { Register } from 'claude-code'

import { registerSecrets } from './secrets'

// secret-guard：機密要進入 AI 對話或離開這台電腦前，先問使用者。終端機與桌面版的 Code 分頁都會生效：
//   env.ts     判斷工具呼叫會不會碰到機密（用 shell.ts 拆解指令）
//   rules.ts   金鑰的偵測規則與遮蔽
//   card.tsx   詢問視窗的文字與外觀
//   snippet.ts 資訊卡裡要顯示指令的哪幾行（和 blast-radius 共用）
//   secrets.ts 掛上 hook、跳出詢問、檢查寫檔與 git（移植自 hamzafer/claude-code-mods，MIT 授權，見 LICENSE）
export const register: Register = (on, options) => registerSecrets(on, options)
