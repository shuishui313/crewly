import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { config, log, mockMode } from './config.js'
import { migrate, one, q, tx, waitForDb } from './db.js'
import { HttpError } from './errors.js'
import { hashPassword, verifyPassword } from './password.js'
import { broadcastAll } from './realtime.js'
import { decideApproval, markInterruptedRuns, mentionHandles, triggerAgents } from './runner.js'
import { seedCodex, seedDemoUsers, seedWorkspace } from './seed.js'
import { iso, messageJson, userJson, type MessageRow } from './serialize.js'
import { hashToken, newToken } from './session.js'
import { getTool, toolCatalog } from './tools.js'

let dummyHash: Promise<string> | null = null
function dummyPasswordHash() {
  dummyHash ??= hashPassword('crewly-timing-padding')
  return dummyHash
}

const HANDLE = /^[a-z][a-z0-9_]{1,20}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/

type UserRow = {
  id: string
  email: string
  handle: string
  display_name: string
  password_hash: string
  role: 'admin' | 'member'
  locale: 'zh' | 'en'
  created_at: Date
}

function webDist(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(here, '../../../web/dist'),
    path.resolve(here, '../../web/dist'),
    path.resolve(process.cwd(), 'web/dist'),
  ]
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'index.html'))) ?? null
}

async function createSession(userId: string, reply: FastifyReply) {
  const token = newToken()
  await q(`insert into sessions (id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '14 days')`, [
    randomUUID(),
    userId,
    hashToken(token),
  ])
  reply.setCookie('crewly_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: config.cookieSecure,
    maxAge: 60 * 60 * 24 * 14,
  })
}

async function userFromRequest(req: FastifyRequest): Promise<UserRow | null> {
  const token = req.cookies.crewly_session
  if (!token) return null
  return one<UserRow>(
    `select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)],
  )
}

async function requireUser(req: FastifyRequest): Promise<UserRow> {
  const user = await userFromRequest(req)
  if (!user) throw new HttpError(401, 'auth_required')
  return user
}

async function requireAdmin(req: FastifyRequest): Promise<UserRow> {
  const user = await requireUser(req)
  if (user.role !== 'admin') throw new HttpError(403, 'forbidden')
  return user
}

async function channelsFor(userId: string) {
  const rows = await q<{
    id: string
    name: string
    slug: string
    description: string
    kind: string
    created_at: Date
    pending_count: number
  }>(
    `select c.id, c.name, c.slug, c.description, c.kind, c.created_at,
            (select count(*)::int from approvals a where a.channel_id = c.id and a.status = 'pending') as pending_count
     from channels c
     join channel_members m on m.channel_id = c.id and m.user_id = $1
     order by c.kind asc, c.created_at asc`,
    [userId],
  )
  const result = []
  for (const row of rows) {
    let name = row.name
    let peers: { type: 'user' | 'agent'; id: string; name: string; handle: string }[] = []
    if (row.kind === 'dm') {
      const people = await q<{ id: string; display_name: string; handle: string }>(
        `select u.id, u.display_name, u.handle from users u
         join channel_members m on m.user_id = u.id
         where m.channel_id = $1 and u.id <> $2`,
        [row.id, userId],
      )
      const agents = await q<{ id: string; name: string; handle: string }>(
        `select a.id, a.name, a.handle from agents a
         join agent_channels ac on ac.agent_id = a.id
         where ac.channel_id = $1`,
        [row.id],
      )
      peers = [
        ...people.map((person) => ({ type: 'user' as const, id: person.id, name: person.display_name, handle: person.handle })),
        ...agents.map((agent) => ({ type: 'agent' as const, id: agent.id, name: agent.name, handle: agent.handle })),
      ]
      if (peers[0]) name = peers[0].name
    }
    result.push({
      id: row.id,
      name,
      slug: row.slug,
      description: row.description,
      kind: row.kind,
      pendingCount: row.pending_count,
      createdAt: iso(row.created_at),
      peers,
    })
  }
  return result
}

async function agentsFor() {
  const agents = await q<{
    id: string
    name: string
    handle: string
    avatar_emoji: string
    avatar_color: string
    system_prompt: string
    approver_policy: 'admins' | 'any_member' | 'specific'
    enabled: boolean
    created_at: Date
  }>(`select * from agents order by created_at asc`)
  const tools = await q<{ agent_id: string; tool_name: string; requires_approval: boolean }>(
    `select agent_id, tool_name, requires_approval from agent_tools`,
  )
  const approvers = await q<{ agent_id: string; user_id: string }>(`select agent_id, user_id from agent_approvers`)
  const channels = await q<{ agent_id: string; channel_id: string }>(
    `select ac.agent_id, ac.channel_id from agent_channels ac join channels c on c.id = ac.channel_id where c.kind = 'channel'`,
  )
  return agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    handle: agent.handle,
    avatarEmoji: agent.avatar_emoji,
    avatarColor: agent.avatar_color,
    systemPrompt: agent.system_prompt,
    approverPolicy: agent.approver_policy,
    enabled: agent.enabled,
    createdAt: iso(agent.created_at),
    tools: tools.filter((tool) => tool.agent_id === agent.id).map((tool) => ({ name: tool.tool_name, requiresApproval: tool.requires_approval })),
    approverIds: approvers.filter((row) => row.agent_id === agent.id).map((row) => row.user_id),
    channelIds: channels.filter((row) => row.agent_id === agent.id).map((row) => row.channel_id),
  }))
}

function parseAgentBody(body: Record<string, unknown>) {
  const name = String(body.name || '').trim()
  const handle = String(body.handle || '').trim().toLowerCase()
  const avatarEmoji = String(body.avatarEmoji || '✦').trim().slice(0, 8) || '✦'
  const avatarColor = String(body.avatarColor || '#1c1f26')
  const systemPrompt = String(body.systemPrompt || '').trim()
  const approverPolicy = String(body.approverPolicy || 'admins')
  const enabled = body.enabled !== false
  if (name.length < 1 || name.length > 40) throw new HttpError(400, 'name_invalid')
  if (!HANDLE.test(handle)) throw new HttpError(400, 'handle_invalid')
  if (!/^#[0-9a-fA-F]{6}$/.test(avatarColor)) throw new HttpError(400, 'invalid_body')
  if (!systemPrompt || systemPrompt.length > 8000) throw new HttpError(400, 'invalid_body')
  if (!['admins', 'any_member', 'specific'].includes(approverPolicy)) throw new HttpError(400, 'invalid_body')
  const tools = Array.isArray(body.tools) ? body.tools : []
  const channelIds = Array.isArray(body.channelIds) ? body.channelIds.map(String) : []
  const approverIds = Array.isArray(body.approverIds) ? body.approverIds.map(String) : []
  const parsedTools = tools.map((tool) => {
    const row = tool as { name?: string; requiresApproval?: boolean }
    if (!row.name || !getTool(row.name)) throw new HttpError(400, 'unknown_tool')
    return { name: row.name, requiresApproval: Boolean(row.requiresApproval) }
  })
  return { name, handle, avatarEmoji, avatarColor, systemPrompt, approverPolicy, enabled, tools: parsedTools, channelIds, approverIds }
}

async function saveAgentLinks(agentId: string, input: ReturnType<typeof parseAgentBody>) {
  await q(`delete from agent_tools where agent_id = $1`, [agentId])
  for (const tool of input.tools) {
    await q(`insert into agent_tools (agent_id, tool_name, requires_approval) values ($1,$2,$3)`, [
      agentId,
      tool.name,
      tool.requiresApproval,
    ])
  }
  await q(`delete from agent_approvers where agent_id = $1`, [agentId])
  for (const userId of input.approverIds) {
    const exists = await one(`select id from users where id = $1`, [userId])
    if (exists) await q(`insert into agent_approvers (agent_id, user_id) values ($1,$2) on conflict do nothing`, [agentId, userId])
  }
  await q(
    `delete from agent_channels where agent_id = $1 and channel_id in (select id from channels where kind = 'channel')`,
    [agentId],
  )
  for (const channelId of input.channelIds) {
    const channel = await one(`select id from channels where id = $1 and kind = 'channel'`, [channelId])
    if (channel) await q(`insert into agent_channels (agent_id, channel_id) values ($1,$2) on conflict do nothing`, [agentId, channelId])
  }
}

async function memberOf(channelId: string, userId: string) {
  return one(`select 1 from channel_members where channel_id = $1 and user_id = $2`, [channelId, userId])
}

export async function buildApp() {
  await waitForDb()
  await migrate()
  await markInterruptedRuns()
  if (config.seedWorkspace) await seedWorkspace()
  await seedCodex()
  if (config.seedDemo) await seedDemoUsers()

  const app = Fastify({ logger: config.nodeEnv !== 'test' })
  await app.register(cookie)

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) {
      reply.code(error.status).send({ error: error.message })
      return
    }
    req.log.error(error)
    reply.code(500).send({ error: 'internal' })
  })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'same-origin')
    reply.header('X-Frame-Options', 'DENY')
    if (config.nodeEnv === 'production') {
      reply.header(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; font-src 'self'; base-uri 'self'; form-action 'self'",
      )
    }
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.url.startsWith('/api') && req.headers['x-crewly-client'] !== '1') {
      throw new HttpError(403, 'forbidden')
    }
  })

  app.get('/api/health', async () => {
    await q('select 1')
    return { ok: true }
  })

  app.get('/api/meta', async () => {
    const count = await one<{ n: number }>(`select count(*)::int as n from users`)
    return {
      mockMode: mockMode(),
      model: mockMode() ? null : config.llmModel,
      setupRequired: (count?.n ?? 0) === 0,
      demo: config.seedDemo ? { email: 'ada@crewly.local', password: 'crewly-demo', warning: true } : null,
    }
  })

  app.post('/api/auth/register', async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>
    const email = String(body.email || '').trim().toLowerCase()
    const password = String(body.password || '')
    const displayName = String(body.displayName || '').trim()
    const handle = String(body.handle || '').trim().toLowerCase()
    const inviteToken = String(body.inviteToken || '').trim()
    const locale = body.locale === 'en' ? 'en' : 'zh'
    if (!EMAIL.test(email)) throw new HttpError(400, 'email_invalid')
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'password_short')
    if (displayName.length < 1 || displayName.length > 40) throw new HttpError(400, 'name_invalid')
    if (!HANDLE.test(handle)) throw new HttpError(400, 'handle_invalid')
    const passwordHash = await hashPassword(password)
    const user = await tx(async (client) => {
      await client.query('select pg_advisory_xact_lock(842164)')
      const count = await client.query<{ n: number }>('select count(*)::int as n from users')
      const isFirst = count.rows[0]?.n === 0
      let inviteId: string | null = null
      if (!isFirst) {
        if (!inviteToken) throw new HttpError(403, 'invite_required')
        const invite = await client.query<{ id: string; expires_at: Date; used_by: string | null }>(
          'select id, expires_at, used_by from invites where token = $1 for update',
          [inviteToken],
        )
        const row = invite.rows[0]
        if (!row) throw new HttpError(403, 'invite_invalid')
        if (row.used_by) throw new HttpError(410, 'invite_used')
        if (new Date(row.expires_at).getTime() < Date.now()) throw new HttpError(410, 'invite_expired')
        inviteId = row.id
      }
      const clash = await client.query(
        `select 1 from users where email = $1 or handle = $2 union all select 1 from agents where handle = $2`,
        [email, handle],
      )
      if (clash.rowCount) {
        const emailRow = await client.query('select 1 from users where email = $1', [email])
        throw new HttpError(409, emailRow.rowCount ? 'email_taken' : 'handle_taken')
      }
      const id = randomUUID()
      const inserted = await client.query<UserRow>(
        `insert into users (id, email, handle, display_name, password_hash, role, locale)
         values ($1,$2,$3,$4,$5,$6,$7) returning *`,
        [id, email, handle, displayName, passwordHash, isFirst ? 'admin' : 'member', locale],
      )
      if (inviteId) await client.query('update invites set used_by = $1 where id = $2', [id, inviteId])
      await client.query(
        `insert into channel_members (channel_id, user_id)
         select id, $1 from channels where kind = 'channel' on conflict do nothing`,
        [id],
      )
      return inserted.rows[0]!
    })
    await createSession(user.id, reply)
    return { user: userJson(user) }
  })

  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>
    const email = String(body.email || '').trim().toLowerCase()
    const password = String(body.password || '')
    const user = await one<UserRow>(`select * from users where email = $1`, [email])
    const ok = await verifyPassword(password, user?.password_hash || (await dummyPasswordHash()))
    if (!user || !ok) throw new HttpError(401, 'invalid_credentials')
    await createSession(user.id, reply)
    return { user: userJson(user) }
  })

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies.crewly_session
    if (token) await q(`delete from sessions where token_hash = $1`, [hashToken(token)])
    reply.clearCookie('crewly_session', { path: '/' })
    return { ok: true }
  })

  app.get('/api/bootstrap', async (req) => {
    const user = await requireUser(req)
    const users = await q<UserRow>(`select * from users order by created_at asc`)
    return {
      me: userJson(user),
      users: users.map(userJson),
      agents: await agentsFor(),
      channels: await channelsFor(user.id),
      mockMode: mockMode(),
      model: mockMode() ? null : config.llmModel,
    }
  })

  app.patch('/api/me', async (req) => {
    const user = await requireUser(req)
    const body = (req.body || {}) as Record<string, unknown>
    let locale = user.locale
    let displayName = user.display_name
    if (body.locale === 'zh' || body.locale === 'en') locale = body.locale
    if (typeof body.displayName === 'string') {
      const next = body.displayName.trim()
      if (next.length < 1 || next.length > 40) throw new HttpError(400, 'name_invalid')
      displayName = next
    }
    if (typeof body.newPassword === 'string' && body.newPassword.length) {
      if (body.newPassword.length < 8) throw new HttpError(400, 'password_short')
      const current = String(body.currentPassword || '')
      if (!(await verifyPassword(current, user.password_hash))) throw new HttpError(403, 'password_wrong')
      const passwordHash = await hashPassword(body.newPassword)
      const updated = await one<UserRow>(
        `update users set locale = $2, display_name = $3, password_hash = $4 where id = $1 returning *`,
        [user.id, locale, displayName, passwordHash],
      )
      return { user: userJson(updated!) }
    }
    const updated = await one<UserRow>(`update users set locale = $2, display_name = $3 where id = $1 returning *`, [
      user.id,
      locale,
      displayName,
    ])
    return { user: userJson(updated!) }
  })

  app.get('/api/tools', async (req) => {
    await requireUser(req)
    return { tools: toolCatalog() }
  })

  app.post('/api/invites', async (req) => {
    const user = await requireAdmin(req)
    const token = newToken()
    const row = await one<{ id: string; token: string; expires_at: Date; created_at: Date }>(
      `insert into invites (id, token, created_by, expires_at) values ($1,$2,$3, now() + interval '7 days') returning id, token, expires_at, created_at`,
      [randomUUID(), token, user.id],
    )
    return {
      invite: {
        id: row!.id,
        token: row!.token,
        expiresAt: iso(row!.expires_at),
        createdAt: iso(row!.created_at),
        usedBy: null,
      },
    }
  })

  app.get('/api/invites', async (req) => {
    await requireAdmin(req)
    const rows = await q<{ id: string; token: string; expires_at: Date; created_at: Date; used_by: string | null }>(
      `select id, token, expires_at, created_at, used_by from invites order by created_at desc limit 50`,
    )
    return {
      invites: rows.map((row) => ({
        id: row.id,
        token: row.token,
        expiresAt: iso(row.expires_at),
        createdAt: iso(row.created_at),
        usedBy: row.used_by,
      })),
    }
  })

  app.get('/api/channels', async (req) => {
    const user = await requireUser(req)
    return { channels: await channelsFor(user.id) }
  })

  app.post('/api/channels', async (req) => {
    const user = await requireUser(req)
    const body = (req.body || {}) as Record<string, unknown>
    const name = String(body.name || '').trim()
    const description = String(body.description || '').trim().slice(0, 200)
    let slug = String(body.slug || '').trim().toLowerCase()
    if (name.length < 1 || name.length > 40) throw new HttpError(400, 'name_invalid')
    if (!slug) slug = /^[a-z0-9][a-z0-9-]{0,31}$/.test(name) ? name : `c${randomUUID().slice(0, 6)}`
    if (!SLUG.test(slug)) throw new HttpError(400, 'invalid_body')
    const clash = await one(`select id from channels where slug = $1`, [slug])
    if (clash) throw new HttpError(409, 'handle_taken')
    const id = randomUUID()
    await q(`insert into channels (id, name, slug, description, kind, created_by) values ($1,$2,$3,$4,'channel',$5)`, [
      id,
      name,
      slug,
      description,
      user.id,
    ])
    await q(
      `insert into channel_members (channel_id, user_id) select $1, id from users on conflict do nothing`,
      [id],
    )
    broadcastAll({ type: 'channels.changed' })
    const channels = await channelsFor(user.id)
    return { channel: channels.find((channel) => channel.id === id) }
  })

  app.post('/api/dms', async (req) => {
    const user = await requireUser(req)
    const body = (req.body || {}) as Record<string, unknown>
    const otherUserId = body.userId ? String(body.userId) : ''
    const agentId = body.agentId ? String(body.agentId) : ''
    if (Boolean(otherUserId) === Boolean(agentId)) throw new HttpError(400, 'invalid_body')
    if (otherUserId) {
      if (otherUserId === user.id) throw new HttpError(400, 'invalid_body')
      const other = await one<UserRow>(`select * from users where id = $1`, [otherUserId])
      if (!other) throw new HttpError(404, 'not_found')
      const dmKey = `users:${[user.id, other.id].sort().join(':')}`
      let channel = await one<{ id: string }>(`select id from channels where dm_key = $1`, [dmKey])
      if (!channel) {
        const id = randomUUID()
        await q(
          `insert into channels (id, name, slug, description, kind, dm_key, created_by) values ($1,$2,$3,'','dm',$4,$5)`,
          [id, other.display_name, `dm-${id.slice(0, 8)}`, dmKey, user.id],
        )
        await q(`insert into channel_members (channel_id, user_id) values ($1,$2), ($1,$3)`, [id, user.id, other.id])
        channel = { id }
      }
      broadcastAll({ type: 'channels.changed' })
      return { channel: (await channelsFor(user.id)).find((item) => item.id === channel!.id) }
    }
    const agent = await one<{ id: string; name: string; enabled: boolean; backend: string }>(`select id, name, enabled, backend from agents where id = $1`, [agentId])
    if (agent?.backend === 'codex' && (user.role !== 'admin' || !config.codexWorkspace)) throw new HttpError(403, 'forbidden')
    if (!agent || !agent.enabled) throw new HttpError(404, 'not_found')
    const dmKey = `agent:${user.id}:${agent.id}`
    let channel = await one<{ id: string }>(`select id from channels where dm_key = $1`, [dmKey])
    if (!channel) {
      const id = randomUUID()
      await q(
        `insert into channels (id, name, slug, description, kind, dm_key, created_by) values ($1,$2,$3,'','dm',$4,$5)`,
        [id, agent.name, `dm-${id.slice(0, 8)}`, dmKey, user.id],
      )
      await q(`insert into channel_members (channel_id, user_id) values ($1,$2)`, [id, user.id])
      await q(`insert into agent_channels (agent_id, channel_id) values ($1,$2) on conflict do nothing`, [agent.id, id])
      channel = { id }
    }
    broadcastAll({ type: 'channels.changed' })
    return { channel: (await channelsFor(user.id)).find((item) => item.id === channel!.id) }
  })

  app.get('/api/channels/:id/messages', async (req) => {
    const user = await requireUser(req)
    const { id } = req.params as { id: string }
    if (!(await memberOf(id, user.id))) throw new HttpError(404, 'not_found')
    const rows = await q<MessageRow>(
      `with roots as (
         select id from messages
         where channel_id = $1 and thread_root_id is null
         order by created_at desc
         limit 50
       )
       select * from messages
       where channel_id = $1 and (id in (select id from roots) or thread_root_id in (select id from roots))
       order by created_at asc`,
      [id],
    )
    return { messages: rows.map((row) => messageJson({ ...row, metadata: row.metadata ?? {} })) }
  })

  app.post('/api/channels/:id/messages', async (req) => {
    const user = await requireUser(req)
    const { id } = req.params as { id: string }
    const channel = await one<{ id: string; kind: string }>(`select id, kind from channels where id = $1`, [id])
    if (!channel || !(await memberOf(id, user.id))) throw new HttpError(404, 'not_found')
    const bodyIn = (req.body || {}) as Record<string, unknown>
    const text = String(bodyIn.body || '').trim()
    if (!text || text.length > 8000) throw new HttpError(400, 'invalid_body')
    let rootId: string | null = null
    if (bodyIn.threadRootId) {
      const root = await one<MessageRow>(`select * from messages where id = $1 and channel_id = $2`, [String(bodyIn.threadRootId), id])
      if (!root) throw new HttpError(404, 'not_found')
      if (root.thread_root_id) throw new HttpError(400, 'not_root')
      rootId = root.id
    }
    const messageId = randomUUID()
    const inserted = await one<MessageRow>(
      `insert into messages (id, channel_id, thread_root_id, author_type, author_id, body, kind)
       values ($1,$2,$3,'user',$4,$5,'text') returning *`,
      [messageId, id, rootId, user.id, text],
    )
    if (!inserted) throw new HttpError(500, 'internal')
    inserted.metadata = inserted.metadata ?? {}
    const { broadcast } = await import('./realtime.js')
    await broadcast(id, { type: 'message.new', message: messageJson(inserted) })
    const threadRoot = rootId ?? inserted.id
    const handles = mentionHandles(text)
    const mentioned = handles.length
      ? await q<{ id: string }>(
          `select a.id from agents a
           join agent_channels ac on ac.agent_id = a.id and ac.channel_id = $1
           where a.enabled and a.handle = any($2::text[]) and (a.backend = 'llm' or $3::boolean)`,
          [id, handles, user.role === 'admin' && Boolean(config.codexWorkspace)],
        )
      : []
    const dmAgents =
      channel.kind === 'dm'
        ? await q<{ id: string }>(
            `select a.id from agents a join agent_channels ac on ac.agent_id = a.id
             where ac.channel_id = $1 and a.enabled and (a.backend = 'llm' or $2::boolean)`,
            [id, user.role === 'admin' && Boolean(config.codexWorkspace)],
          )
        : []
    await triggerAgents({
      channelId: id,
      rootId: threadRoot,
      request: inserted,
      agentIds: [...mentioned.map((agent) => agent.id), ...dmAgents.map((agent) => agent.id)],
    })
    return { message: messageJson(inserted) }
  })

  app.post('/api/agents', async (req) => {
    const user = await requireAdmin(req)
    const input = parseAgentBody((req.body || {}) as Record<string, unknown>)
    const clash = await one(
      `select 1 from agents where handle = $1 union all select 1 from users where handle = $1`,
      [input.handle],
    )
    if (clash) throw new HttpError(409, 'handle_taken')
    const id = randomUUID()
    await q(
      `insert into agents (id, name, handle, avatar_emoji, avatar_color, system_prompt, approver_policy, enabled, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, input.name, input.handle, input.avatarEmoji, input.avatarColor, input.systemPrompt, input.approverPolicy, input.enabled, user.id],
    )
    await saveAgentLinks(id, input)
    broadcastAll({ type: 'channels.changed' })
    const agents = await agentsFor()
    return { agent: agents.find((agent) => agent.id === id) }
  })

  app.patch('/api/agents/:id', async (req) => {
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const existing = await one(`select id from agents where id = $1`, [id])
    if (!existing) throw new HttpError(404, 'not_found')
    const input = parseAgentBody((req.body || {}) as Record<string, unknown>)
    const clash = await one(
      `select 1 from agents where handle = $1 and id <> $2 union all select 1 from users where handle = $1`,
      [input.handle, id],
    )
    if (clash) throw new HttpError(409, 'handle_taken')
    await q(
      `update agents set name=$2, handle=$3, avatar_emoji=$4, avatar_color=$5, system_prompt=$6, approver_policy=$7, enabled=$8 where id=$1`,
      [id, input.name, input.handle, input.avatarEmoji, input.avatarColor, input.systemPrompt, input.approverPolicy, input.enabled],
    )
    await saveAgentLinks(id, input)
    broadcastAll({ type: 'channels.changed' })
    const agents = await agentsFor()
    return { agent: agents.find((agent) => agent.id === id) }
  })

  app.post('/api/approvals/:id/approve', async (req) => {
    const user = await requireUser(req)
    const { id } = req.params as { id: string }
    await decideApproval({ approvalId: id, user, decision: 'approved' })
    return { ok: true }
  })

  app.post('/api/approvals/:id/deny', async (req) => {
    const user = await requireUser(req)
    const { id } = req.params as { id: string }
    const body = (req.body || {}) as Record<string, unknown>
    await decideApproval({ approvalId: id, user, decision: 'denied', note: typeof body.note === 'string' ? body.note : '' })
    return { ok: true }
  })

  app.get('/api/audit', async (req) => {
    await requireUser(req)
    const rows = await q<{
      id: string
      created_at: Date
      kind: string
      agent_id: string | null
      actor_id: string | null
      channel_id: string | null
      tool_name: string | null
      status: string
      summary: string
      detail: Record<string, unknown>
      agent_name: string | null
      actor_name: string | null
    }>(
      `select ae.*, ag.name as agent_name, u.display_name as actor_name
       from audit_events ae
       left join agents ag on ag.id = ae.agent_id
       left join users u on u.id = ae.actor_id
       order by ae.created_at desc
       limit 200`,
    )
    return {
      events: rows.map((row) => ({
        id: row.id,
        createdAt: iso(row.created_at),
        kind: row.kind,
        agentId: row.agent_id,
        agentName: row.agent_name,
        actorId: row.actor_id,
        actorName: row.actor_name,
        channelId: row.channel_id,
        toolName: row.tool_name,
        status: row.status,
        summary: row.summary,
        detail: row.detail ?? {},
      })),
    }
  })

  const dist = webDist()
  if (dist) {
    await app.register(fastifyStatic, { root: dist, prefix: '/' })
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api')) {
        reply.code(404).send({ error: 'not_found' })
        return
      }
      reply.sendFile('index.html')
    })
  }

  return app
}

export async function start() {
  const app = await buildApp()
  const { attachWebsocket } = await import('./realtime.js')
  attachWebsocket(app.server)
  await app.listen({ port: config.port, host: '0.0.0.0' })
  log(`Crewly listening on :${config.port} mock=${mockMode()}`)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      void app.close().then(() => process.exit(0))
    })
  }
  return app
}
