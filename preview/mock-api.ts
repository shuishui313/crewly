import { ApiError } from '../web/src/api.ts'
import type { Agent, AuditEvent, Channel, Invite, Message, MessageMeta, ToolInfo, User, WsEvent } from '../web/src/types'

export { ApiError, mergeMessages } from '../web/src/api.ts'

const now = new Date()
const stamp = now.toISOString()
const sampleTime = (hours: number, minutes: number) => {
  const date = new Date(now)
  date.setHours(hours, minutes, 0, 0)
  if (date > now) date.setDate(date.getDate() - 1)
  return date.toISOString()
}
let sequence = 0
const nextId = () => `demo-${++sequence}`
let me: User = { id: 'ada', email: 'ada@crewly.local', displayName: 'Ada', handle: 'ada', role: 'admin', locale: 'zh', createdAt: stamp }
let signedIn = true
const lin: User = { id: 'lin', email: 'lin@crewly.local', displayName: '林', handle: 'lin', role: 'member', locale: 'zh', createdAt: stamp }
const users = [me, lin]
const agents: Agent[] = [{
  id: 'zhou', name: '小舟', handle: 'zhou', avatarEmoji: '✦', avatarColor: '#0066cc', enabled: true,
  systemPrompt: '协助团队查询信息、整理反馈并跟进问题。', approverPolicy: 'admins', approverIds: [],
  tools: [{ name: 'calculator', requiresApproval: false }, { name: 'github_create_issue', requiresApproval: true }],
  channelIds: ['general', 'ops'], createdAt: stamp,
}]
function makeChannel(id: string, name: string, description: string, peers: Channel['peers'] = []): Channel {
  return { id, name, slug: id, description, kind: peers.length ? 'dm' : 'channel', pendingCount: 0, createdAt: stamp, peers }
}
const channels: Channel[] = [
  makeChannel('general', '全员', '团队日常沟通、产品反馈和进度同步'),
  makeChannel('ops', '运维', '部署进度与运行情况'),
  makeChannel('dm-lin', '林', '', [{ id: lin.id, type: 'user', name: lin.displayName, handle: lin.handle }]),
]
const messages: Message[] = []
const events: AuditEvent[] = []
const invites: Invite[] = []
const listeners = new Set<(event: WsEvent) => void>()

function push(channelId: string, authorId: string, body: string, {
  threadRootId = null, kind = 'text', metadata = {}, createdAt = new Date().toISOString(),
}: { threadRootId?: string | null; kind?: Message['kind']; metadata?: MessageMeta; createdAt?: string } = {}) {
  const message: Message = {
    id: nextId(), channelId, authorId, body, threadRootId, kind, metadata, createdAt, updatedAt: createdAt,
    authorType: agents.some((agent) => agent.id === authorId) ? 'agent' : 'user',
  }
  messages.push(message)
  return message
}
function requestApproval(channelId: string, root: string, title: string, createdAt?: string) {
  const approvalId = nextId()
  const channel = channels.find((item) => item.id === channelId)!
  channel.pendingCount++
  push(channelId, 'zhou', '', {
    kind: 'approval', threadRootId: root, createdAt,
    metadata: {
      status: 'pending', approvalId, tool: 'github_create_issue',
      reason: '把这条产品反馈加入 GitHub，方便团队跟踪修复进度。',
      arguments: { title, body: '整理自 Crewly 会话中的产品反馈。' },
    },
  })
}

push('general', 'lin', '夜航模式下，设置页里的部分文字有点难辨认。我把复现步骤整理好了。', { createdAt: sampleTime(9, 38) })
const root = push('general', 'ada', '@zhou 帮我把「夜航模式对比度不足」建成一个 GitHub Issue。', { createdAt: sampleTime(9, 41) })
push('general', 'zhou', '已整理好问题描述和复现步骤。提交前请确认。', {
  threadRootId: root.id, createdAt: sampleTime(9, 42),
  metadata: { steps: [{ id: 'read', tool: 'think', status: 'done' }] },
})
requestApproval('general', root.id, '夜航模式对比度不足', sampleTime(9, 42))
push('ops', 'lin', '测试环境部署完成，可以开始验证新版本。', { createdAt: sampleTime(9, 16) })
push('dm-lin', 'lin', '有空的话帮我看看全员频道里那条夜航模式反馈。', { createdAt: sampleTime(9, 37) })

const tools: ToolInfo[] = [
  { name: 'calculator', title: { zh: '计算', en: 'Calculator' }, sensitivity: 'safe', description: 'Evaluate a simple arithmetic expression.' },
  { name: 'github_create_issue', title: { zh: '创建 GitHub Issue', en: 'Create GitHub Issue' }, sensitivity: 'sensitive', description: 'Draft an issue for approval.' },
]
function notifyChannels() {
  for (const listener of listeners) listener({ type: 'channels.changed' })
}
function decide(id: string, status: 'approved' | 'denied', note?: string) {
  const message = messages.find((item) => item.metadata.approvalId === id)
  if (!message || message.metadata.status !== 'pending') throw new ApiError(409, 'approval_closed')
  const { channelId, threadRootId } = message
  message.metadata = { ...message.metadata, status, decidedBy: me.id, decidedByName: me.displayName, decisionNote: note }
  message.updatedAt = new Date().toISOString()
  const channel = channels.find((item) => item.id === channelId)!
  channel.pendingCount--
  events.unshift({
    id: nextId(), createdAt: message.updatedAt, kind: 'approval', agentId: 'zhou', agentName: '小舟',
    actorId: me.id, actorName: me.displayName, channelId, toolName: 'github_create_issue',
    status, summary: status === 'approved' ? '批准创建 GitHub Issue（模拟）' : '暂缓创建 GitHub Issue（模拟）',
    detail: message.metadata.arguments || {},
  })
  if (status === 'approved') push(channelId, 'zhou', '已完成模拟提交。', { threadRootId })
  notifyChannels()
}

export const api = {
  meta: async () => ({ mockMode: true, model: null, setupRequired: false, demo: { email: me.email, password: 'crewly-demo' } }),
  bootstrap: async () => {
    if (!signedIn) throw new ApiError(401, 'auth_required')
    return { me, users: [...users], agents: [...agents], channels: channels.map((channel) => ({ ...channel })), mockMode: true, model: null }
  },
  login: async (email: string, password: string) => {
    if (email !== me.email || password !== 'crewly-demo') throw new ApiError(401, 'invalid_credentials')
    signedIn = true
    return { user: me }
  },
  register: async () => { throw new ApiError(400, 'invite_required') },
  logout: async () => { signedIn = false },
  patchMe: async ({ displayName, locale }: Partial<User>) => {
    me = { ...me, displayName: displayName || me.displayName, locale: locale || me.locale }
    users[0] = me
    return { user: me }
  },
  createChannel: async ({ name, description = '' }: { name: string; description?: string }) => {
    const channel = makeChannel(nextId(), name, description)
    channels.push(channel)
    return { channel }
  },
  createDm: async ({ userId, agentId }: { userId?: string; agentId?: string }) => {
    const person = agentId ? agents.find((agent) => agent.id === agentId) : users.find((user) => user.id === userId)
    if (!person) throw new ApiError(404, 'not_found')
    const id = `dm-${person.id}`
    const existing = channels.find((channel) => channel.id === id)
    if (existing) return { channel: existing }
    const name = 'displayName' in person ? person.displayName : person.name
    const channel = makeChannel(id, name, '', [{ id: person.id, name, handle: person.handle, type: agentId ? 'agent' : 'user' }])
    channels.push(channel)
    return { channel }
  },
  messages: async (channelId: string) => ({ messages: messages.filter((message) => message.channelId === channelId).map((message) => ({ ...message })) }),
  postMessage: async (channelId: string, { body, threadRootId }: { body: string; threadRootId?: string | null }) => {
    const message = push(channelId, me.id, body, { threadRootId })
    if (/@zhou\b/i.test(body) || channelId === 'dm-zhou') {
      const rootId = threadRootId || message.id
      if (/issue|工单/i.test(body)) {
        const title = body.match(/[「『“]([^」』”]+)[」』”]/)?.[1] || '跟进频道反馈'
        requestApproval(channelId, rootId, title)
        notifyChannels()
      } else {
        push(channelId, 'zhou', '收到。这条回复来自演示数据。试试让我创建一个 GitHub Issue，看看审批流程。', { threadRootId: rootId })
      }
    }
    return { message }
  },
  tools: async () => ({ tools }),
  saveAgent: async (id: string | null, changes: Partial<Agent>) => {
    const existing = agents.findIndex((agent) => agent.id === id)
    const agent = existing >= 0
      ? { ...agents[existing]!, ...changes }
      : { ...agents[0]!, ...changes, id: nextId(), createdAt: new Date().toISOString() }
    if (existing >= 0) agents[existing] = agent
    else agents.push(agent)
    return { agent }
  },
  approve: async (id: string) => decide(id, 'approved'),
  deny: async (id: string, note: string) => decide(id, 'denied', note),
  invites: async () => ({ invites: [...invites] }),
  createInvite: async () => {
    const invite = { id: nextId(), token: nextId(), createdAt: stamp, expiresAt: new Date(now.getTime() + 86400000).toISOString(), usedBy: null }
    invites.unshift(invite)
    return { invite }
  },
  audit: async () => ({ events: [...events] }),
}

export function connectWs(onEvent: (event: WsEvent) => void) {
  listeners.add(onEvent)
  return () => { listeners.delete(onEvent) }
}
