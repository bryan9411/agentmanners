import type { Register } from 'claude-code'

import { registerSecrets } from './secrets'

// secret-guard 兩層保護，終端機與桌面版的 Code 分頁都會生效：
//   1. env.ts（原 env-guard）：擋下讀取或印出 .env 類檔案與環境變數；.env.example 這類範本照常可讀。
//   2. secrets.ts（移植自 hamzafer/claude-code-mods 的 secret-guard，MIT 授權，見 LICENSE）：
//      遮掉工具輸出裡的金鑰；寫檔、git commit、git push 帶到金鑰時先問。
export const register: Register = (on, options) => registerSecrets(on, options)
