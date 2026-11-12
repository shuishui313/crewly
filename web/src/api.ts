import type { AuditEvent, Bootstrap, Channel, Invite, Message, ToolInfo, User } from './types'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('x-crewly-client', '1')
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  const text = await res.text()
  const data = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string })
  if (!res.ok) throw new ApiError(res.status, data.error || 'request_failed')
  return data
}

export const api = {
  meta: () => request<{ mockMode: boolean; model: string | null; setupRequired: boolean; demo: { email: string; password: string } | null }>('/api/meta'),
  bootstrap: () => request<Bootstrap>('/api/bootstrap'),
  login: (email: string, password: string) => request<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (body: Record<string, unknown>) => request<{ user: User }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request('/api/auth/logout', { method: 'POST', body: '{}' }),
  patchMe: (body: Record<string, unknown>) => request<{ user: User }>('/api/me', { method: 'PATCH', body: JSON.stringify(body) }),
  channels: () => request<{ channels: Channel[] }>('/api/channels'),
  createChannel: (body: { name: string; description?: string; slug?: string }) =>
    request<{ channel: Channel }>('/api/channels', { method: 'POST', body: JSON.stringify(body) }),
  createDm: (body: { userId?: string; agentId?: string }) => request<{ channel: Channel }>('/api/dms', { method: 'POST', body: JSON.stringify(body) }),
  messages: (channelId: string) => request<{ messages: Message[] }>(`/api/channels/${channelId}/messages`),
  postMessage: (channelId: string, body: { body: string; threadRootId?: string | null }) =>
    request<{ message: Message }>(`/api/channels/${channelId}/messages`, { method: 'POST', body: JSON.stringify(body) }),
  tools: () => request<{ tools: ToolInfo[] }>('/api/tools'),
  saveAgent: (id: string | null, body: Record<string, unknown>) =>
    request<{ agent: Bootstrap['agents'][number] }>(id ? `/api/agents/${id}` : '/api/agents', {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(body),
    }),
  approve: (id: string) => request(`/api/approvals/${id}/approve`, { method: 'POST', body: '{}' }),
  deny: (id: string, note: string) => request(`/api/approvals/${id}/deny`, { method: 'POST', body: JSON.stringify({ note }) }),
  invites: () => request<{ invites: Invite[] }>('/api/invites'),
  createInvite: () => request<{ invite: Invite }>('/api/invites', { method: 'POST', body: '{}' }),
  audit: () => request<{ events: AuditEvent[] }>('/api/audit'),
}

export function connectWs(onEvent: (event: import('./types').WsEvent) => void) {
  let closed = false
  let socket: WebSocket | null = null
  let timer = 0
  const open = () => {
    if (closed) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    socket = new WebSocket(`${proto}://${location.host}/ws`)
    socket.onmessage = (event) => {
      try {
        onEvent(JSON.parse(String(event.data)))
      } catch {
        // ignore malformed frames
      }
    }
    socket.onclose = () => {
      if (!closed) timer = window.setTimeout(open, 1200)
    }
  }
  open()
  return () => {
    closed = true
    window.clearTimeout(timer)
    socket?.close()
  }
}

export function mergeMessages(prev: Message[], incoming: Message[]): Message[] {
  const map = new Map(prev.map((message) => [message.id, message]))
  for (const message of incoming) {
    const older = map.get(message.id)
    if (!older || older.updatedAt <= message.updatedAt) map.set(message.id, message)
  }
  return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}
