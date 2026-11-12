export type UserJson = {
  id: string
  email: string
  handle: string
  displayName: string
  role: 'admin' | 'member'
  locale: 'zh' | 'en'
  createdAt: string
}

export type MessageRow = {
  id: string
  channel_id: string
  thread_root_id: string | null
  author_type: 'user' | 'agent' | 'system'
  author_id: string | null
  body: string
  kind: string
  metadata: Record<string, unknown>
  created_at: Date | string
  updated_at: Date | string
}

export function iso(value: Date | string): string {
  return new Date(value).toISOString()
}

export function userJson(row: {
  id: string
  email: string
  handle: string
  display_name: string
  role: 'admin' | 'member'
  locale: 'zh' | 'en'
  created_at: Date | string
}): UserJson {
  return {
    id: row.id,
    email: row.email,
    handle: row.handle,
    displayName: row.display_name,
    role: row.role,
    locale: row.locale,
    createdAt: iso(row.created_at),
  }
}

export function messageJson(row: MessageRow) {
  return {
    id: row.id,
    channelId: row.channel_id,
    threadRootId: row.thread_root_id,
    authorType: row.author_type,
    authorId: row.author_id,
    body: row.body,
    kind: row.kind,
    metadata: row.metadata ?? {},
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}
