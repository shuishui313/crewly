import { config, mockMode } from './config.js'

export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

type OpenAITool = {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

type ParsedTool = { tool?: string; ok?: boolean; simulated?: boolean; output?: string }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isZh(text: string) {
  return /[\u4e00-\u9fff]/.test(text)
}

export function extractIssueTitle(text: string): string {
  const cleaned = text.replace(/@\w+/g, ' ').replace(/\s+/g, ' ').trim()
  const match =
    cleaned.match(/(?:github\s*)?issue\s*[:：]\s*(.+)$/i) || cleaned.match(/(?:工单|议题)\s*[:：]\s*(.+)$/i)
  if (match) return match[1]!.trim().slice(0, 140)
  return cleaned.slice(0, 80) || 'Untitled'
}

function extractExpression(text: string): string | null {
  const match = text.match(/(\d+(?:\.\d+)?(?:\s*[+\-*/x×]\s*\d+(?:\.\d+)?)+)/)
  if (!match) return null
  return match[0].replace(/×/g, '*').replace(/x/gi, '*').replace(/\s+/g, '')
}

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message && message.role === 'user') return message.content
  }
  return ''
}

function toolResults(messages: ChatMessage[]): ParsedTool[] {
  const out: ParsedTool[] = []
  for (const message of messages) {
    if (message.role !== 'tool') continue
    try {
      out.push(JSON.parse(message.content) as ParsedTool)
    } catch {
      out.push({ output: message.content })
    }
  }
  return out
}

function enabled(tools: OpenAITool[], name: string) {
  return tools.some((tool) => tool.function.name === name)
}

async function emitText(text: string, onToken?: (full: string) => void) {
  if (!onToken || config.mockDelayMs <= 0) {
    onToken?.(text)
    return
  }
  for (let i = 0; i < text.length; i += 2) {
    onToken(text.slice(0, i + 2))
    await sleep(config.mockDelayMs)
  }
}

function summarize(userText: string, results: ParsedTool[]): string {
  const zh = isZh(userText)
  const lines: string[] = []
  const denied = results.some((item) => String(item.output || '').includes('Denied by human'))
  for (const item of results) {
    if (String(item.output || '').includes('Denied by human')) continue
    if (item.tool === 'get_current_time' && item.ok) lines.push(zh ? `现在是 ${item.output}。` : `It is ${item.output}.`)
    if (item.tool === 'calculator' && item.ok) lines.push(zh ? `计算结果是 ${item.output}。` : `The result is ${item.output}.`)
    if (item.tool === 'web_fetch') lines.push(zh ? `页面内容：\n${item.output}` : `Page:\n${item.output}`)
    if (item.tool === 'github_read') lines.push(zh ? `GitHub 上读到：\n${item.output}` : `From GitHub:\n${item.output}`)
    if (item.tool === 'github_create_issue') {
      lines.push(
        item.simulated
          ? zh
            ? `批准已通过。${item.output}`
            : `Approved. ${item.output}`
          : item.ok
            ? zh
              ? `已经创建 GitHub issue：${item.output}`
              : `Created the GitHub issue: ${item.output}`
            : zh
              ? `创建失败：${item.output}`
              : `Could not create the issue: ${item.output}`,
      )
    }
    if (item.tool === 'http_post') {
      lines.push(
        item.simulated
          ? zh
            ? `批准已通过。${item.output}`
            : `Approved. ${item.output}`
          : item.ok
            ? zh
              ? `Webhook 已发送：${item.output}`
              : `Webhook sent: ${item.output}`
            : zh
              ? `Webhook 失败：${item.output}`
              : `Webhook failed: ${item.output}`,
      )
    }
  }
  if (denied) {
    lines.push(zh ? '有一项操作被拒绝了，我没有执行它。' : 'One action was denied, so I did not run it.')
  }
  if (!lines.length) {
    return zh
      ? '我在。可以直接让我查时间、做计算、打开链接、读 GitHub，或在批准后创建 issue、发 webhook。'
      : 'I am here. Ask me for the time, a calculation, a page, a GitHub read, or — after approval — an issue or a webhook.'
  }
  return lines.join('\n')
}

function toolCall(name: string, args: Record<string, unknown>): ToolCall {
  return {
    id: `call_${name}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  }
}

async function mockComplete(opts: {
  messages: ChatMessage[]
  tools: OpenAITool[]
  onToken?: (full: string) => void
}): Promise<{ content: string; toolCalls: ToolCall[] }> {
  const userText = lastUserText(opts.messages)
  const done = new Set(toolResults(opts.messages).map((item) => item.tool).filter(Boolean) as string[])
  const zh = isZh(userText)
  const results = toolResults(opts.messages)
  if (results.some((item) => String(item.output || '').includes('Denied by human'))) {
    const text = summarize(userText, results)
    await emitText(text, opts.onToken)
    return { content: text, toolCalls: [] }
  }

  if (/(现在几点|几点了|当前时间|什么时间|what time|current time|\btime\b)/i.test(userText) && !done.has('get_current_time') && enabled(opts.tools, 'get_current_time')) {
    return { content: '', toolCalls: [toolCall('get_current_time', { timezone: 'Asia/Shanghai' })] }
  }
  const expression = extractExpression(userText)
  if ((expression || /算一下|计算|calculate/i.test(userText)) && expression && !done.has('calculator') && enabled(opts.tools, 'calculator')) {
    return { content: '', toolCalls: [toolCall('calculator', { expression })] }
  }
  const url = userText.match(/https?:\/\/[^\s)]+/)
  if (url && !/github\.com/i.test(url[0]) && !done.has('web_fetch') && enabled(opts.tools, 'web_fetch')) {
    return { content: '', toolCalls: [toolCall('web_fetch', { url: url[0].replace(/[.,，。]+$/, '') })] }
  }
  const gh = userText.match(/github\.com\/([\w.-]+)\/([\w.-]+)(?:\/(?:blob\/([^/\s]+)\/(\S+)|issues\/(\d+)))?/i)
  if (gh && !done.has('github_read') && enabled(opts.tools, 'github_read')) {
    const repo = `${gh[1]}/${gh[2]}`
    if (gh[5]) return { content: '', toolCalls: [toolCall('github_read', { repo, resource: 'issue', issue_number: Number(gh[5]) })] }
    return { content: '', toolCalls: [toolCall('github_read', { repo, resource: 'file', path: gh[4] || 'README.md', ref: gh[3] })] }
  }
  if (/(github\s*issue|创建.{0,8}issue|工单|议题)/i.test(userText) && !done.has('github_create_issue') && enabled(opts.tools, 'github_create_issue')) {
    return {
      content: '',
      toolCalls: [
        toolCall('github_create_issue', {
          title: extractIssueTitle(userText),
          body: userText.replace(/@\w+/g, ' ').replace(/\s+/g, ' ').trim(),
          repo: config.githubRepo || 'crewly/demo',
          reason: zh ? '频道里的同事要求创建这条 issue。' : 'A teammate asked to create this issue.',
        }),
      ],
    }
  }
  if (/(webhook|回调|通知地址)/i.test(userText) && !done.has('http_post') && enabled(opts.tools, 'http_post')) {
    const hook = userText.match(/https?:\/\/[^\s)]+/)
    return {
      content: '',
      toolCalls: [
        toolCall('http_post', {
          url: hook ? hook[0].replace(/[.,，。]+$/, '') : 'https://example.invalid/crewly-hook',
          json: { text: userText.replace(/@\w+/g, ' ').replace(/\s+/g, ' ').trim() },
          reason: zh ? '频道里的同事要求把这条消息发到 webhook。' : 'A teammate asked to send this to a webhook.',
        }),
      ],
    }
  }

  const text = summarize(userText, results)
  await emitText(text, opts.onToken)
  return { content: text, toolCalls: [] }
}

type Acc = { content: string; calls: Map<number, { id: string; name: string; arguments: string }> }

function applyDelta(acc: Acc, delta: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> } | undefined, onToken?: (full: string) => void) {
  if (!delta) return
  if (typeof delta.content === 'string' && delta.content) {
    acc.content += delta.content
    onToken?.(acc.content)
  }
  if (!Array.isArray(delta.tool_calls)) return
  for (const call of delta.tool_calls) {
    const index = call.index ?? 0
    const current = acc.calls.get(index) ?? { id: '', name: '', arguments: '' }
    if (call.id) current.id = call.id
    if (call.function?.name) current.name += call.function.name
    if (call.function?.arguments) current.arguments += call.function.arguments
    acc.calls.set(index, current)
  }
}

function finishAcc(acc: Acc): { content: string; toolCalls: ToolCall[] } {
  const toolCalls: ToolCall[] = [...acc.calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, call]) => ({
      id: call.id || `call_${index}_${Math.random().toString(36).slice(2, 8)}`,
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments || '{}' },
    }))
    .filter((call) => call.function.name)
  return { content: acc.content, toolCalls }
}

async function liveComplete(opts: {
  messages: ChatMessage[]
  tools: OpenAITool[]
  onToken?: (full: string) => void
}): Promise<{ content: string; toolCalls: ToolCall[] }> {
  const body: Record<string, unknown> = {
    model: config.llmModel,
    messages: opts.messages,
    stream: true,
  }
  if (opts.tools.length) body.tools = opts.tools
  if (config.llmTemperature != null && !Number.isNaN(config.llmTemperature)) body.temperature = config.llmTemperature
  const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.llmApiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.llmTimeoutMs),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`LLM ${res.status}: ${text.slice(0, 500)}`)
  }
  const acc: Acc = { content: '', calls: new Map() }
  const type = res.headers.get('content-type') || ''
  if (!type.includes('text/event-stream')) {
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }> }
    const message = json.choices?.[0]?.message
    if (message?.content) {
      acc.content = message.content
      opts.onToken?.(acc.content)
    }
    message?.tool_calls?.forEach((call, index) => {
      acc.calls.set(index, {
        id: call.id || '',
        name: call.function?.name || '',
        arguments: call.function?.arguments || '{}',
      })
    })
    return finishAcc(acc)
  }
  const reader = res.body?.getReader()
  if (!reader) return finishAcc(acc)
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split(/\n/)
    buf = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') continue
      try {
        const json = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> }; message?: { content?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }> }
        const choice = json.choices?.[0]
        if (choice?.delta) applyDelta(acc, choice.delta, opts.onToken)
        if (choice?.message) {
          applyDelta(
            acc,
            {
              content: choice.message.content,
              tool_calls: choice.message.tool_calls?.map((call, index) => ({
                index,
                id: call.id,
                function: call.function,
              })),
            },
            opts.onToken,
          )
        }
      } catch {
        // ignore a partial or keepalive chunk
      }
    }
  }
  const finished = finishAcc(acc)
  if (!finished.content && finished.toolCalls.length === 0) {
    throw new Error('LLM returned an empty response')
  }
  return finished
}

export async function completeChat(opts: {
  messages: ChatMessage[]
  tools: OpenAITool[]
  onToken?: (full: string) => void
}): Promise<{ content: string; toolCalls: ToolCall[] }> {
  if (mockMode()) return mockComplete(opts)
  return liveComplete(opts)
}

export type { OpenAITool }
