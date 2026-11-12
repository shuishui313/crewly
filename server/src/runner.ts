import { randomUUID } from 'node:crypto'
import { runCodex } from './codex.js'
import { config, log, mockMode } from './config.js'
import { one, q } from './db.js'
import { HttpError, safeError } from './errors.js'
import { completeChat, type ChatMessage, type ToolCall } from './llm.js'
import { broadcast, broadcastAll } from './realtime.js'
import { messageJson, type MessageRow } from './serialize.js'
import { getTool, listTools, noteExecution, type ToolResult } from './tools.js'

type Step = {
  id: string
  tool: string
  status: 'running' | 'done' | 'error' | 'awaiting_approval' | 'denied'
  detail?: string
}

type QueueCall = { id: string; name: string; arguments: string }

type RunQueue = {
  assistant: ChatMessage
  calls: QueueCall[]
  results: Record<string, string>
  nextIndex: number
}

type RunRow = {
  id: string
  agent_id: string
  channel_id: string
  thread_root_id: string
  reply_message_id: string
  status: string
  llm_messages: ChatMessage[]
  queue: RunQueue | null
  error: string | null
}

type AgentRow = {
  id: string
  name: string
  handle: string
  system_prompt: string
  backend: 'llm' | 'codex'
}

const locks = new Map<string, Promise<void>>()
const messageLocks = new Map<string, Promise<unknown>>()

function asObject<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback
  if (typeof value === 'string') return JSON.parse(value) as T
  return value as T
}

function snippet(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function isZh(text: string) {
  return /[\u4e00-\u9fff]/.test(text)
}

export function mentionHandles(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(/(^|[\s(])@([a-zA-Z][a-zA-Z0-9_]*)/g)) {
    found.add(match[2]!.toLowerCase())
  }
  return [...found]
}

async function loadRun(id: string): Promise<RunRow | null> {
  const row = await one<RunRow & { llm_messages: unknown; queue: unknown }>(`select * from agent_runs where id = $1`, [id])
  if (!row) return null
  return {
    ...row,
    llm_messages: asObject<ChatMessage[]>(row.llm_messages, []),
    queue: row.queue ? asObject<RunQueue>(row.queue, null as unknown as RunQueue) : null,
  }
}

async function loadMessage(id: string): Promise<MessageRow> {
  const row = await one<MessageRow>(`select * from messages where id = $1`, [id])
  if (!row) throw new Error('reply missing')
  return { ...row, metadata: asObject(row.metadata, {}) }
}

async function patchReply(messageId: string, patch: { body?: string; status?: string; steps?: Step[] }) {
  const prev = messageLocks.get(messageId) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(async () => {
    const row = await loadMessage(messageId)
    const metadata = { ...(row.metadata || {}) }
    if (patch.status) metadata.status = patch.status
    if (patch.steps) metadata.steps = patch.steps
    const body = patch.body !== undefined ? patch.body : row.body
    const updated = await one<MessageRow>(
      `update messages set body = $2, metadata = $3::jsonb, updated_at = now() where id = $1 returning *`,
      [messageId, body, JSON.stringify(metadata)],
    )
    if (!updated) return
    updated.metadata = asObject(updated.metadata, {})
    await broadcast(updated.channel_id, { type: 'message.update', message: messageJson(updated) })
  })
  messageLocks.set(messageId, run)
  return run
}

async function insertMessage(input: {
  channelId: string
  threadRootId: string | null
  authorType: 'user' | 'agent' | 'system'
  authorId: string | null
  body: string
  kind: string
  metadata: Record<string, unknown>
}): Promise<MessageRow> {
  const row = await one<MessageRow>(
    `insert into messages (id, channel_id, thread_root_id, author_type, author_id, body, kind, metadata)
     values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) returning *`,
    [
      randomUUID(),
      input.channelId,
      input.threadRootId,
      input.authorType,
      input.authorId,
      input.body,
      input.kind,
      JSON.stringify(input.metadata),
    ],
  )
  if (!row) throw new Error('insert failed')
  row.metadata = asObject(row.metadata, {})
  await broadcast(row.channel_id, { type: 'message.new', message: messageJson(row) })
  return row
}

async function writeAudit(input: {
  kind: string
  status: string
  summary: string
  agentId?: string | null
  actorId?: string | null
  channelId?: string | null
  runId?: string | null
  approvalId?: string | null
  toolName?: string | null
  detail?: Record<string, unknown>
}) {
  await q(
    `insert into audit_events (id, kind, status, summary, agent_id, actor_id, channel_id, run_id, approval_id, tool_name, detail)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      randomUUID(),
      input.kind,
      input.status,
      input.summary,
      input.agentId ?? null,
      input.actorId ?? null,
      input.channelId ?? null,
      input.runId ?? null,
      input.approvalId ?? null,
      input.toolName ?? null,
      JSON.stringify(input.detail ?? {}),
    ],
  )
}

function upsertStep(steps: Step[], step: Step): Step[] {
  const next = steps.slice()
  const index = next.findIndex((item) => item.id === step.id)
  if (index >= 0) next[index] = { ...next[index], ...step }
  else next.push(step)
  return next
}

async function currentSteps(messageId: string): Promise<Step[]> {
  const row = await loadMessage(messageId)
  const steps = row.metadata.steps
  return Array.isArray(steps) ? (steps as Step[]) : []
}

function buildSystem(agent: AgentRow): string {
  return [
    agent.system_prompt.trim(),
    '',
    'Operating rules for Crewly:',
    '- You are in a team chat. Reply in the language the latest human message uses. If it is unclear, use Chinese.',
    '- Use tools to look things up instead of inventing facts, numbers, page contents, or issue URLs.',
    '- Sensitive tools pause until a human approves. Put a short human-readable reason in the tool argument `reason`.',
    '- Never claim a sensitive action succeeded unless the tool result confirms it.',
    '- If a tool result says a human denied the action, accept the decision and do not retry that action.',
    '- Keep replies concise and concrete.',
  ].join('\n')
}

async function transcript(rootId: string, codex?: { agentId: string; request: MessageRow }): Promise<{ messages: ChatMessage[]; zh: boolean }> {
  const rows = await q<MessageRow>(
    `select * from messages where id = $1 or thread_root_id = $1 order by created_at asc`,
    [rootId],
  )
  const messages: ChatMessage[] = []
  const humanBits: string[] = []
  for (const row of rows) {
    const metadata = asObject<Record<string, unknown>>(row.metadata, {})
    if (row.author_type === 'system') continue
    if (codex && row.id === codex.request.id) break
    if (codex && row.author_type === 'agent' && (row.author_id !== codex.agentId || row.kind !== 'text')) continue
    if (codex && row.author_type === 'user' && row.author_id !== codex.request.author_id) continue
    if (row.kind === 'approval') {
      messages.push({
        role: 'assistant',
        content: `Approval ${String(metadata.status || 'pending')} for tool ${String(metadata.tool || '')}. Reason: ${String(metadata.reason || '')}. Arguments: ${JSON.stringify(metadata.arguments || {})}`,
      })
      continue
    }
    if (row.author_type === 'user') {
      humanBits.push(row.body)
      messages.push({ role: 'user', content: row.body })
    } else if (row.author_type === 'agent' && row.kind === 'text' && row.body.trim()) {
      messages.push({ role: 'assistant', content: row.body })
    }
  }
  if (codex) {
    messages.push({ role: 'user', content: codex.request.body })
    humanBits.push(codex.request.body)
  }
  const sliced = messages.slice(-30)
  return { messages: sliced, zh: isZh(humanBits.join('\n')) }
}

async function openaiTools(agentId: string) {
  const enabled = await q<{ tool_name: string }>(`select tool_name from agent_tools where agent_id = $1`, [agentId])
  const names = new Set(enabled.map((row) => row.tool_name))
  return listTools()
    .filter((tool) => names.has(tool.name))
    .map((tool) => ({
      type: 'function' as const,
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }))
}

async function runTool(name: string, rawArgs: Record<string, unknown>, run: RunRow, locale: 'zh' | 'en'): Promise<{ result: ToolResult; args: Record<string, unknown> }> {
  const spec = getTool(name)
  if (!spec) return { result: { ok: false, output: 'Unknown tool' }, args: rawArgs }
  const args = { ...rawArgs }
  delete args.reason
  noteExecution(spec.name, args)
  try {
    const result = await spec.execute(args, { locale, agentId: run.agent_id, channelId: run.channel_id, runId: run.id })
    return { result, args }
  } catch (error) {
    return { result: { ok: false, output: safeError(error) }, args }
  }
}

async function saveQueue(runId: string, queue: RunQueue | null, llm?: ChatMessage[]) {
  if (llm) {
    await q(`update agent_runs set queue = $2::jsonb, llm_messages = $3::jsonb, updated_at = now() where id = $1`, [
      runId,
      queue ? JSON.stringify(queue) : null,
      JSON.stringify(llm),
    ])
    return
  }
  await q(`update agent_runs set queue = $2::jsonb, updated_at = now() where id = $1`, [runId, queue ? JSON.stringify(queue) : null])
}

async function processQueue(run: RunRow, locale: 'zh' | 'en'): Promise<boolean> {
  const queue = run.queue
  if (!queue) return false
  const flags = await q<{ tool_name: string; requires_approval: boolean }>(
    `select tool_name, requires_approval from agent_tools where agent_id = $1`,
    [run.agent_id],
  )
  const approvalByTool = new Map(flags.map((row) => [row.tool_name, row.requires_approval]))
  const agent = await one<AgentRow>(`select id, name, handle, system_prompt, backend from agents where id = $1`, [run.agent_id])

  while (queue.nextIndex < queue.calls.length) {
    const call = queue.calls[queue.nextIndex]!
    let args: Record<string, unknown> = {}
    try {
      args = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {}
    } catch {
      queue.results[call.id] = JSON.stringify({ tool: call.name, ok: false, output: 'Invalid tool arguments JSON' })
      queue.nextIndex++
      await saveQueue(run.id, queue)
      continue
    }
    const spec = getTool(call.name)
    if (!spec || !approvalByTool.has(call.name)) {
      queue.results[call.id] = JSON.stringify({ tool: call.name, ok: false, output: 'Tool is not enabled for this agent.' })
      const steps = upsertStep(await currentSteps(run.reply_message_id), { id: call.id, tool: call.name || 'unknown', status: 'error', detail: locale === 'zh' ? '未启用' : 'Not enabled' })
      await patchReply(run.reply_message_id, { steps })
      queue.nextIndex++
      await saveQueue(run.id, queue)
      continue
    }
    if (approvalByTool.get(call.name)) {
      const reason = typeof args.reason === 'string' ? args.reason : ''
      const steps = upsertStep(await currentSteps(run.reply_message_id), {
        id: call.id,
        tool: call.name,
        status: 'awaiting_approval',
        detail: snippet(reason),
      })
      const reply = await loadMessage(run.reply_message_id)
      const pause =
        reply.body.trim() ||
        (locale === 'zh' ? `「${spec.ui.zh}」需要批准后才会执行。` : `I need approval before running ${spec.ui.en}.`)
      await patchReply(run.reply_message_id, { body: pause, status: 'waiting_approval', steps })
      const approvalId = randomUUID()
      const card = await insertMessage({
        channelId: run.channel_id,
        threadRootId: run.thread_root_id,
        authorType: 'agent',
        authorId: run.agent_id,
        body: reason || pause,
        kind: 'approval',
        metadata: {
          approvalId,
          tool: call.name,
          reason,
          arguments: args,
          status: 'pending',
          agentName: agent?.name || '',
        },
      })
      await q(
        `insert into approvals (id, run_id, agent_id, channel_id, message_id, tool_call_id, tool_name, arguments, reason, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,'pending')`,
        [approvalId, run.id, run.agent_id, run.channel_id, card.id, call.id, call.name, JSON.stringify(args), reason],
      )
      await writeAudit({
        kind: 'approval',
        status: 'pending',
        summary: locale === 'zh' ? `等待批准 ${spec.ui.zh}` : `Waiting for approval: ${spec.ui.en}`,
        agentId: run.agent_id,
        channelId: run.channel_id,
        runId: run.id,
        approvalId,
        toolName: call.name,
        detail: { arguments: args, reason },
      })
      await q(`update agent_runs set status = 'waiting_approval', queue = $2::jsonb, updated_at = now() where id = $1`, [
        run.id,
        JSON.stringify(queue),
      ])
      broadcastAll({ type: 'channels.changed' })
      return true
    }

    let steps = upsertStep(await currentSteps(run.reply_message_id), { id: call.id, tool: call.name, status: 'running' })
    await patchReply(run.reply_message_id, { steps, status: 'running' })
    const executed = await runTool(call.name, args, run, locale)
    queue.results[call.id] = JSON.stringify({
      tool: call.name,
      ok: executed.result.ok,
      simulated: Boolean(executed.result.simulated),
      output: executed.result.output,
    })
    steps = upsertStep(await currentSteps(run.reply_message_id), {
      id: call.id,
      tool: call.name,
      status: executed.result.ok ? 'done' : 'error',
      detail: snippet(executed.result.output),
    })
    await patchReply(run.reply_message_id, { steps })
    await writeAudit({
      kind: 'tool_run',
      status: executed.result.simulated ? 'simulated' : executed.result.ok ? 'success' : 'error',
      summary: `${spec.ui[locale]}: ${snippet(executed.result.output)}`,
      agentId: run.agent_id,
      channelId: run.channel_id,
      runId: run.id,
      toolName: call.name,
      detail: { arguments: executed.args, output: executed.result.output, simulated: Boolean(executed.result.simulated) },
    })
    queue.nextIndex++
    await saveQueue(run.id, queue)
  }

  const llm = [...run.llm_messages, queue.assistant]
  for (const call of queue.calls) {
    llm.push({ role: 'tool', tool_call_id: call.id, content: queue.results[call.id] || '' })
  }
  await saveQueue(run.id, null, llm)
  return false
}

async function failRun(runId: string, message: string) {
  const run = await loadRun(runId)
  if (!run) return
  await q(`update agent_runs set status = 'failed', error = $2, updated_at = now() where id = $1`, [runId, message])
  if (run.reply_message_id) {
    const reply = await loadMessage(run.reply_message_id).catch(() => null)
    const body = reply?.body?.trim() ? reply.body : `出错了：${message}`
    await patchReply(run.reply_message_id, { body, status: 'error' })
  }
}

async function runLoop(runId: string) {
  let run = await loadRun(runId)
  if (!run || run.status !== 'running') return
  const agent = await one<{ backend: string }>('select backend from agents where id = $1', [run.agent_id])
  if (agent?.backend === 'codex') {
    const current = run
    const step: Step = { id: 'codex', tool: 'codex', status: 'running' }
    try {
      let progress: Promise<void> | undefined
      const text = await runCodex(run.llm_messages, () => {
        progress = patchReply(current.reply_message_id, { steps: [{ ...step, detail: '只读检查仓库' }] })
        void progress.catch(() => undefined)
      })
      await progress
      await q("update agent_runs set status = 'completed', updated_at = now() where id = $1", [run.id])
      await patchReply(run.reply_message_id, { body: text, status: 'done', steps: [{ ...step, status: 'done' }] })
    } catch (error) {
      await patchReply(run.reply_message_id, { steps: [{ ...step, status: 'error' }] })
      throw error
    }
    return
  }
  const thread = await transcript(run.thread_root_id)
  const locale = thread.zh ? 'zh' : 'en'
  if (run.queue) {
    const fresh = await loadRun(runId)
    if (!fresh) return
    fresh.llm_messages = asObject(fresh.llm_messages, [])
    const paused = await processQueue(fresh, locale)
    if (paused) return
  }

  for (let round = 0; round < 6; round++) {
    run = await loadRun(runId)
    if (!run || run.status !== 'running') return
    const current = run
    const steps = upsertStep(await currentSteps(current.reply_message_id), { id: 'think', tool: 'think', status: 'running' })
    await patchReply(current.reply_message_id, { steps, status: 'running' })
    let streamed = ''
    const response = await completeChat({
      messages: current.llm_messages,
      tools: await openaiTools(current.agent_id),
      onToken: (full) => {
        streamed = full
        void patchReply(current.reply_message_id, { body: full })
      },
    })
    const thought = upsertStep(await currentSteps(current.reply_message_id), { id: 'think', tool: 'think', status: 'done' })
    await patchReply(current.reply_message_id, { steps: thought })
    if (!response.toolCalls.length) {
      const text =
        response.content ||
        streamed ||
        (locale === 'zh' ? '我这边没有更多要补充的。' : 'Nothing further from me.')
      await patchReply(current.reply_message_id, { body: text, status: 'done' })
      const llm = [...current.llm_messages, { role: 'assistant' as const, content: text }]
      await q(`update agent_runs set status = 'completed', llm_messages = $2::jsonb, queue = null, updated_at = now() where id = $1`, [
        runId,
        JSON.stringify(llm),
      ])
      return
    }
    if (response.content) await patchReply(current.reply_message_id, { body: response.content })
    const assistant: ChatMessage = {
      role: 'assistant',
      content: response.content || null,
      tool_calls: response.toolCalls,
    }
    const queue: RunQueue = {
      assistant,
      calls: response.toolCalls.map((call: ToolCall) => ({
        id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      })),
      results: {},
      nextIndex: 0,
    }
    await saveQueue(current.id, queue)
    const paused = await processQueue({ ...current, queue }, locale)
    if (paused) return
  }

  run = await loadRun(runId)
  if (!run) return
  const reply = await loadMessage(run.reply_message_id)
  const note = locale === 'zh' ? '已达到本轮工具调用上限。' : 'Stopped after the tool-call limit for this turn.'
  await patchReply(run.reply_message_id, { body: reply.body.trim() || note, status: 'done' })
  await q(`update agent_runs set status = 'completed', updated_at = now() where id = $1`, [runId])
}

async function executeRun(runId: string) {
  try {
    await runLoop(runId)
  } catch (error) {
    const message = safeError(error)
    log('agent run failed', runId, message)
    await failRun(runId, message)
  }
}

export function enqueueRun(runId: string): Promise<void> {
  const prev = locks.get(runId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(() => executeRun(runId))
  const queued = next.finally(() => {
    if (locks.get(runId) === queued) locks.delete(runId)
  })
  locks.set(runId, queued)
  return queued
}

async function createRun(agentId: string, channelId: string, rootId: string, request: MessageRow): Promise<string> {
  const agent = await one<AgentRow>(`select id, name, handle, system_prompt, backend from agents where id = $1 and enabled`, [agentId])
  if (!agent) throw new HttpError(404, 'not_found')
  const codex = agent.backend === 'codex'
  const history = await transcript(rootId, codex ? { agentId: agent.id, request } : undefined)
  const reply = await insertMessage({
    channelId,
    threadRootId: rootId,
    authorType: 'agent',
    authorId: agent.id,
    body: '',
    kind: 'text',
    metadata: {
      mock: !codex && mockMode(),
      status: 'running',
      steps: [{ id: codex ? 'codex' : 'think', tool: codex ? 'codex' : 'think', status: 'running' }],
    },
  })
  const llm: ChatMessage[] = codex ? history.messages : [{ role: 'system', content: buildSystem(agent) }, ...history.messages]
  const id = randomUUID()
  await q(
    `insert into agent_runs (id, agent_id, channel_id, thread_root_id, reply_message_id, status, llm_messages)
     values ($1,$2,$3,$4,$5,'running',$6::jsonb)`,
    [id, agent.id, channelId, rootId, reply.id, JSON.stringify(llm)],
  )
  return id
}

export async function triggerAgents(input: { channelId: string; rootId: string; request: MessageRow; agentIds: string[] }) {
  const ids = [...new Set(input.agentIds)]
  const tasks: Promise<void>[] = []
  for (const agentId of ids) {
    const runId = await createRun(agentId, input.channelId, input.rootId, input.request)
    log('agent run', runId, agentId)
    tasks.push(enqueueRun(runId))
  }
  if (config.inlineAgents) await Promise.all(tasks)
}

export async function userCanApprove(user: { id: string; role: string }, agentId: string, channelId: string): Promise<boolean> {
  if (user.role === 'admin') return true
  const agent = await one<{ approver_policy: string }>(`select approver_policy from agents where id = $1`, [agentId])
  if (!agent) return false
  if (agent.approver_policy === 'admins') return false
  if (agent.approver_policy === 'any_member') {
    const member = await one(`select 1 from channel_members where channel_id = $1 and user_id = $2`, [channelId, user.id])
    return Boolean(member)
  }
  const listed = await one(`select 1 from agent_approvers where agent_id = $1 and user_id = $2`, [agentId, user.id])
  return Boolean(listed)
}

export async function decideApproval(input: {
  approvalId: string
  user: { id: string; role: string; display_name: string }
  decision: 'approved' | 'denied'
  note?: string
}) {
  const approval = await one<{
    id: string
    run_id: string
    agent_id: string
    channel_id: string
    message_id: string
    tool_call_id: string
    tool_name: string
    arguments: Record<string, unknown> | string
    reason: string
    status: string
  }>(`select * from approvals where id = $1`, [input.approvalId])
  if (!approval) throw new HttpError(404, 'not_found')
  if (approval.status !== 'pending') throw new HttpError(409, 'approval_closed')
  const allowed = await userCanApprove(input.user, approval.agent_id, approval.channel_id)
  if (!allowed) throw new HttpError(403, 'forbidden')

  const updated = await one<{ id: string }>(
    `update approvals set status = $2, decided_by = $3, decision_note = $4, decided_at = now()
     where id = $1 and status = 'pending' returning id`,
    [approval.id, input.decision, input.user.id, input.note?.slice(0, 500) || ''],
  )
  if (!updated) throw new HttpError(409, 'approval_closed')

  const card = await loadMessage(approval.message_id)
  const metadata = {
    ...card.metadata,
    status: input.decision,
    decidedBy: input.user.id,
    decidedByName: input.user.display_name,
    decisionNote: input.note || '',
  }
  const savedCard = await one<MessageRow>(
    `update messages set metadata = $2::jsonb, updated_at = now() where id = $1 returning *`,
    [card.id, JSON.stringify(metadata)],
  )
  if (savedCard) {
    savedCard.metadata = asObject(savedCard.metadata, {})
    await broadcast(savedCard.channel_id, { type: 'message.update', message: messageJson(savedCard) })
  }

  const spec = getTool(approval.tool_name)
  await writeAudit({
    kind: 'approval',
    status: input.decision,
    summary:
      input.decision === 'approved'
        ? `已批准 ${spec?.ui.zh || approval.tool_name}`
        : `已拒绝 ${spec?.ui.zh || approval.tool_name}`,
    agentId: approval.agent_id,
    actorId: input.user.id,
    channelId: approval.channel_id,
    runId: approval.run_id,
    approvalId: approval.id,
    toolName: approval.tool_name,
    detail: { note: input.note || '' },
  })

  const run = await loadRun(approval.run_id)
  if (!run || !run.queue) throw new HttpError(409, 'approval_out_of_sync')
  const call = run.queue.calls[run.queue.nextIndex]
  if (!call || call.id !== approval.tool_call_id) throw new HttpError(409, 'approval_out_of_sync')
  const thread = await transcript(run.thread_root_id)
  const locale = thread.zh ? 'zh' : 'en'

  if (input.decision === 'denied') {
    const text = `Denied by human ${input.user.display_name}. The action was not executed.${input.note ? ` Note: ${input.note}` : ''} Do not retry the same action unless the user asks again.`
    run.queue.results[call.id] = JSON.stringify({ tool: call.name, ok: false, output: text })
    const steps = upsertStep(await currentSteps(run.reply_message_id), {
      id: call.id,
      tool: call.name,
      status: 'denied',
      detail: input.note || (locale === 'zh' ? '未批准' : 'Not approved'),
    })
    await patchReply(run.reply_message_id, { steps, status: 'running' })
  } else {
    const args = asObject<Record<string, unknown>>(approval.arguments, {})
    let steps = upsertStep(await currentSteps(run.reply_message_id), { id: call.id, tool: call.name, status: 'running' })
    await patchReply(run.reply_message_id, { steps, status: 'running' })
    const executed = await runTool(call.name, args, run, locale)
    run.queue.results[call.id] = JSON.stringify({
      tool: call.name,
      ok: executed.result.ok,
      simulated: Boolean(executed.result.simulated),
      output: executed.result.output,
    })
    steps = upsertStep(await currentSteps(run.reply_message_id), {
      id: call.id,
      tool: call.name,
      status: executed.result.ok ? 'done' : 'error',
      detail: snippet(executed.result.output),
    })
    await patchReply(run.reply_message_id, { steps })
    await writeAudit({
      kind: 'tool_run',
      status: executed.result.simulated ? 'simulated' : executed.result.ok ? 'success' : 'error',
      summary: `${spec?.ui[locale] || call.name}: ${snippet(executed.result.output)}`,
      agentId: run.agent_id,
      actorId: input.user.id,
      channelId: run.channel_id,
      runId: run.id,
      approvalId: approval.id,
      toolName: call.name,
      detail: { arguments: executed.args, output: executed.result.output, simulated: Boolean(executed.result.simulated) },
    })
  }

  run.queue.nextIndex++
  await q(`update agent_runs set status = 'running', queue = $2::jsonb, updated_at = now() where id = $1`, [
    run.id,
    JSON.stringify(run.queue),
  ])
  broadcastAll({ type: 'channels.changed' })
  const pending = enqueueRun(run.id)
  if (config.inlineAgents) await pending
}

export async function markInterruptedRuns() {
  const rows = await q<{ id: string; reply_message_id: string | null }>(
    `update agent_runs set status = 'failed', error = 'interrupted by restart', updated_at = now()
     where status = 'running' returning id, reply_message_id`,
  )
  for (const row of rows) {
    if (!row.reply_message_id) continue
    const message = await one<MessageRow>(`select * from messages where id = $1`, [row.reply_message_id])
    if (!message) continue
    const metadata = asObject<Record<string, unknown>>(message.metadata, {})
    if (metadata.status === 'running') {
      metadata.status = 'error'
      await q(`update messages set metadata = $2::jsonb, updated_at = now() where id = $1`, [message.id, JSON.stringify(metadata)])
    }
  }
}
