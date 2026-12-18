# skill-args

打完指令名稱加空格，列出子指令給你選，用法跟內建的 `/mcp` 一樣

[← 回到 README](../../README.md#mod只支援-claude-code)

## 效果

輸入 `/handoff` 加一個空格：

```text
    resume   從摘要接著做
    list     列出這個專案的摘要
    done     刪掉已完成的摘要
    full     存完整版摘要
──────────────────────────────────────────
❯ /handoff [resume|list|done|full] [topic]
```

- `↓`、`↑` 選擇，`Tab` 或 `Enter` 填入。只填入、不送出，可以接著打主題再按 `Enter`。
- 沒選任何一項時，`Tab` 填入第一項，`Enter` 照常送出你打的內容。
- 繼續打字會篩選，例如打 `r` 只剩 `resume`；`Esc` 關掉清單。

支援的指令：

| 指令 | 子指令 |
|---|---|
| [`/handoff`](../../skills/handoff/README.md) | `resume`、`list`、`done`、`full` |
| `/stage`（[`/learn`](../../skills/learn/README.md) 建立的學習資料夾才有） | `start`、`end` |
| [`/am-report`](../am-report/README.md) | `today`、`yesterday`、`30d`、`month`、`here`、`save`、`clean`、`forget`；選完日期後接著列出 `here`、`save` |

## 注意事項

- 不花 Token：只在你的電腦上處理按鍵和畫面，不呼叫模型，也不往對話加內容。
- 只在終端機有清單，桌面版畫面不變。
- 清單右上角的 `[-]` 是 Claude Code 自動加的收合按鈕。收合後看不到清單，方向鍵和 `Tab` 也恢復原本的作用；按 `ctrl+x ctrl+a` 再展開。
- 沒有裝對應的指令，或同名指令不是 AgentManners 的，就不會列出清單。
- 游標後面的灰色提示來自各指令自己的設定。以前用 `/learn` 建立的學習資料夾，`/stage` 有清單但沒有灰色提示。
