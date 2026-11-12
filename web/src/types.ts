export type Locale = 'zh' | 'en'

export type User = {
  id: string
  email: string
  handle: string
  displayName: string
  role: 'admin' | 'member'
  locale: Locale
  createdAt: string
}

export type AgentTool = { name: string; requiresApproval: boolean }

export type Agent = {
  id: string
  name: string
  handle: string
  avatarEmoji: string
  avatarColor: string
  systemPrompt: string
  approverPolicy: 'admins' | 'any_member' | 'specific'
  enabled: boolean
  createdAt: string
  tools: AgentTool[]
  approverIds: string[]
  channelIds: string[]
}

export type Peer = { type: 'user' | 'agent'; id: string; name: string; handle: string }

export type Channel = {
  id: string
  name: string
  slug: string
  description: string
  kind: 'channel' | 'dm'
  pendingCount: number
  createdAt: string
  peers: Peer[]
}

export type Step = {
  id: string
  tool: string
  status: 'running' | 'done' | 'error' | 'awaiting_approval' | 'denied'
  detail?: string
}

export type MessageMeta = {
  mock?: boolean
  status?: string
  steps?: Step[]
  approvalId?: string
  tool?: string
  reason?: string
  arguments?: Record<string, unknown>
  agentName?: string
  decidedBy?: string
  decidedByName?: string
  decisionNote?: string
}

export type Message = {
  id: string
  channelId: string
  threadRootId: string | null
  authorType: 'user' | 'agent' | 'system'
  authorId: string | null
  body: string
  kind: 'text' | 'approval' | 'system'
  metadata: MessageMeta
  createdAt: string
  updatedAt: string
}

export type ToolInfo = {
  name: string
  sensitivity: 'safe' | 'sensitive'
  title: { zh: string; en: string }
  description: string
}

export type Invite = {
  id: string
  token: string
  expiresAt: string
  createdAt: string
  usedBy: string | null
}

export type AuditEvent = {
  id: string
  createdAt: string
  kind: string
  agentId: string | null
  agentName: string | null
  actorId: string | null
  actorName: string | null
  channelId: string | null
  toolName: string | null
  status: string
  summary: string
  detail: Record<string, unknown>
}

export type Bootstrap = {
  me: User
  users: User[]
  agents: Agent[]
  channels: Channel[]
  mockMode: boolean
  model: string | null
}

export type WsEvent =
  | { type: 'message.new' | 'message.update'; message: Message }
  | { type: 'channels.changed' }
