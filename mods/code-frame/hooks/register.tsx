import type { Register } from 'claude-code'

// Claude 回答裡的程式碼區塊：外面加一個淡色框，標頭寫語言與行數；框裡保留 Claude Code 原本的語法上色。
// 只在終端機生效；還在輸出中的區塊照原樣畫，寫完才加框。
// 配色：Catppuccin Mocha

const C = {
  border: '#585b70',
  label: '#7f849c',
}

export const register: Register = on => {
  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !e.props.isClosed || e.props.source.trim() === '') return next(e)

    const lines = e.props.source.replace(/\n$/, '').split('\n').length
    const code = await next(e)

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box borderStyle="round" borderColor={C.border} flexDirection="column" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text color={C.label}>{e.props.language}</Text>
          <Text color={C.label}>{`${lines} 行`}</Text>
        </Box>
        {code}
      </Box>
    )
  })
}
