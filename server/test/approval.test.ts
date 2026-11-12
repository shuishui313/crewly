import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import pg from 'pg'

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'postgres://crewly:crewly@127.0.0.1:5432/crewly_test'
process.env.SEED_DEMO = 'false'
process.env.SEED_WORKSPACE = 'false'
process.env.CREWLY_INLINE_AGENTS = '1'
process.env.CREWLY_MOCK_DELAY_MS = '0'
process.env.CREWLY_RECORD_TOOLS = '1'
process.env.LLM_API_KEY = ''
process.env.GITHUB_TOKEN = ''
process.env.GITHUB_REPO = ''

const adminClient = new pg.Client({ connectionString: 'postgres://crewly:crewly@127.0.0.1:5432/crewly' })
await adminClient.connect()
const exists = await adminClient.query(`select 1 from pg_database where datname = 'crewly_test'`)
if (!exists.rowCount) await adminClient.query('create database crewly_test')
await adminClient.end()

const { buildApp } = await import('../src/app.ts')
const { pool, resetDatabase } = await import('../src/db.ts')
const { clearExecutedTools, executedTools } = await import('../src/tools.ts')

type Injected = { statusCode: number; body: string; headers: Record<string, string | string[] | undefined> }

function cookieOf(res: Injected) {
  const raw = res.headers['set-cookie']
  const line = Array.isArray(raw) ? raw[0] : String(raw || '')
  const pair = line.split(';')[0]
  if (!pair.includes('=')) throw new Error(`missing cookie: ${line}`)
  return pair
}

describe('approval flow', { concurrency: 1 }, () => {
  let app: Awaited<ReturnType<typeof buildApp>>

  before(async () => {
    app = await buildApp()
  })

  after(async () => {
    await app.close()
    await pool.end()
  })

  beforeEach(async () => {
    await resetDatabase()
    clearExecutedTools()
  })

  async function call(cookie: string | null, method: string, url: string, payload?: unknown): Promise<Injected> {
    const res = await app.inject({
      method: method as 'GET',
      url,
      payload,
      headers: {
        ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
        'x-crewly-client': '1',
        ...(cookie ? { cookie } : {}),
      },
    })
    return { statusCode: res.statusCode, body: res.body, headers: res.headers }
  }

  function json<T>(res: Injected): T {
    return JSON.parse(res.body) as T
  }

  async function register(input: { email: string; handle: string; displayName: string; inviteToken?: string }) {
    const res = await call(null, 'POST', '/api/auth/register', {
      email: input.email,
      password: 'password-123',
      displayName: input.displayName,
      handle: input.handle,
      inviteToken: input.inviteToken,
    })
    assert.equal(res.statusCode, 200, res.body)
    return cookieOf(res)
  }

  async function setup() {
    const cookie = await register({ email: 'ada@example.com', handle: 'ada', displayName: '阿达' })
    const channelRes = await call(cookie, 'POST', '/api/channels', { name: '全员', slug: 'general', description: '日常' })
    assert.equal(channelRes.statusCode, 200, channelRes.body)
    const channel = json<{ channel: { id: string } }>(channelRes).channel
    const agentRes = await call(cookie, 'POST', '/api/agents', {
      name: '小舟',
      handle: 'zhou',
      avatarEmoji: '舟',
      avatarColor: '#1f6f62',
      systemPrompt: '你是小舟。',
      approverPolicy: 'admins',
      tools: [
        { name: 'calculator', requiresApproval: false },
        { name: 'get_current_time', requiresApproval: false },
        { name: 'github_create_issue', requiresApproval: true },
        { name: 'http_post', requiresApproval: true },
      ],
      channelIds: [channel.id],
      approverIds: [],
    })
    assert.equal(agentRes.statusCode, 200, agentRes.body)
    return { cookie, channel }
  }

  async function messages(cookie: string, channelId: string) {
    const res = await call(cookie, 'GET', `/api/channels/${channelId}/messages`)
    assert.equal(res.statusCode, 200, res.body)
    return json<{ messages: Array<{ id: string; kind: string; body: string; authorType: string; metadata: Record<string, unknown> }> }>(res).messages
  }

  test('safe calculator runs without an approval card', async () => {
    const { cookie, channel } = await setup()
    const posted = await call(cookie, 'POST', `/api/channels/${channel.id}/messages`, { body: '@zhou 算一下 12*8' })
    assert.equal(posted.statusCode, 200, posted.body)
    const rows = await messages(cookie, channel.id)
    const reply = rows.find((row) => row.authorType === 'agent' && row.kind === 'text')
    assert.ok(reply, 'agent reply missing')
    assert.match(reply.body, /96/)
    assert.equal(rows.some((row) => row.kind === 'approval'), false)
    assert.equal(executedTools.some((call) => call.name === 'calculator' && call.args.expression === '12*8'), true)
    assert.equal(executedTools.some((call) => call.name === 'github_create_issue'), false)
  })

  test('sensitive tool pauses with exact parameters, then runs only after approval', async () => {
    const { cookie, channel } = await setup()
    const posted = await call(cookie, 'POST', `/api/channels/${channel.id}/messages`, {
      body: '@zhou 创建一个 GitHub issue：夜航模式对比度不够',
    })
    assert.equal(posted.statusCode, 200, posted.body)
    const waiting = await messages(cookie, channel.id)
    const card = waiting.find((row) => row.kind === 'approval')
    assert.ok(card, 'approval card missing')
    assert.equal(card.metadata.status, 'pending')
    const args = card.metadata.arguments as { title?: string; reason?: string; repo?: string; body?: string }
    assert.equal(args.title, '夜航模式对比度不够')
    assert.equal(args.repo, 'crewly/demo')
    assert.equal(typeof args.reason, 'string')
    assert.ok((args.reason || '').length > 0)
    assert.match(String(args.body), /夜航模式对比度不够/)
    assert.equal(executedTools.some((call) => call.name === 'github_create_issue'), false)

    const approvalId = String(card.metadata.approvalId)
    const approved = await call(cookie, 'POST', `/api/approvals/${approvalId}/approve`, {})
    assert.equal(approved.statusCode, 200, approved.body)
    const again = await call(cookie, 'POST', `/api/approvals/${approvalId}/approve`, {})
    assert.equal(again.statusCode, 409, again.body)

    const done = await messages(cookie, channel.id)
    const reply = done.find((row) => row.authorType === 'agent' && row.kind === 'text')
    assert.ok(reply)
    assert.match(reply.body, /演示|没有配置|token|Demo/i)
    const decided = done.find((row) => row.kind === 'approval')
    assert.equal(decided?.metadata.status, 'approved')
    const ran = executedTools.filter((call) => call.name === 'github_create_issue')
    assert.equal(ran.length, 1)
    assert.equal(ran[0]?.args.title, '夜航模式对比度不够')
    assert.equal('reason' in (ran[0]?.args || {}), false)

    const audit = json<{ events: Array<{ kind: string; status: string; toolName: string | null }> }>(
      await call(cookie, 'GET', '/api/audit'),
    )
    assert.equal(audit.events.some((event) => event.kind === 'approval' && event.status === 'approved'), true)
    assert.equal(audit.events.some((event) => event.kind === 'tool_run' && event.status === 'simulated'), true)
  })

  test('denial does not execute the tool and is told back to the agent', async () => {
    const { cookie, channel } = await setup()
    await call(cookie, 'POST', `/api/channels/${channel.id}/messages`, {
      body: '@zhou 创建一个 GitHub issue：登录页按钮错位',
    })
    const waiting = await messages(cookie, channel.id)
    const card = waiting.find((row) => row.kind === 'approval')
    assert.ok(card)
    const denied = await call(cookie, 'POST', `/api/approvals/${card.metadata.approvalId}/deny`, { note: '先别开' })
    assert.equal(denied.statusCode, 200, denied.body)
    const done = await messages(cookie, channel.id)
    const reply = done.find((row) => row.authorType === 'agent' && row.kind === 'text')
    assert.match(reply?.body || '', /拒绝|denied/i)
    assert.equal(done.find((row) => row.kind === 'approval')?.metadata.status, 'denied')
    assert.equal(executedTools.some((call) => call.name === 'github_create_issue'), false)
    const audit = json<{ events: Array<{ kind: string; status: string }> }>(await call(cookie, 'GET', '/api/audit'))
    assert.equal(audit.events.some((event) => event.kind === 'approval' && event.status === 'denied'), true)
    assert.equal(audit.events.some((event) => event.kind === 'tool_run'), false)
  })

  test('a member cannot approve when the policy is admins only', async () => {
    const { cookie, channel } = await setup()
    const invite = json<{ invite: { token: string } }>(await call(cookie, 'POST', '/api/invites', {}))
    const member = await register({
      email: 'lin@example.com',
      handle: 'lin',
      displayName: '林可',
      inviteToken: invite.invite.token,
    })
    await call(cookie, 'POST', `/api/channels/${channel.id}/messages`, {
      body: '@zhou 创建一个 GitHub issue：移动端溢出',
    })
    const waiting = await messages(cookie, channel.id)
    const card = waiting.find((row) => row.kind === 'approval')
    assert.ok(card)
    const forbidden = await call(member, 'POST', `/api/approvals/${card.metadata.approvalId}/approve`, {})
    assert.equal(forbidden.statusCode, 403, forbidden.body)
    const still = await messages(cookie, channel.id)
    assert.equal(still.find((row) => row.kind === 'approval')?.metadata.status, 'pending')
    assert.equal(executedTools.length, 0)
  })
})
