import { randomUUID } from 'node:crypto'
import { config, log } from './config.js'
import { one, q, tx } from './db.js'
import { hashPassword } from './password.js'
import { listTools } from './tools.js'

const demoPassword = 'crewly-demo'

export async function seedWorkspace() {
  const existing = await one(`select id from channels where slug = 'general'`)
  if (existing) return
  const generalId = randomUUID()
  const opsId = randomUUID()
  await q(
    `insert into channels (id, name, slug, description, kind) values
     ($1, '全员', 'general', '团队日常、公告与闲聊', 'channel'),
     ($2, '运维', 'ops', '变更、告警和需要批准的操作', 'channel')`,
    [generalId, opsId],
  )
  const agentId = randomUUID()
  await q(
    `insert into agents (id, name, handle, avatar_emoji, avatar_color, system_prompt, approver_policy, enabled)
     values ($1, '小舟', 'zhou', '舟', '#1c1f26', $2, 'admins', true)`,
    [
      agentId,
      '你是 Crewly 里的值班助手，名字叫小舟。你和团队待在同一个频道里。说话短、具体，用同事的语气。先用工具核对事实，再下结论。创建 GitHub issue 或发送 webhook 时必须调用工具，等人类批准，不要假装已经做完。信息不够时，先问一个最关键的问题。',
    ],
  )
  for (const tool of listTools()) {
    await q(`insert into agent_tools (agent_id, tool_name, requires_approval) values ($1, $2, $3)`, [
      agentId,
      tool.name,
      tool.sensitivity === 'sensitive',
    ])
  }
  await q(`insert into agent_channels (agent_id, channel_id) values ($1, $2), ($1, $3)`, [agentId, generalId, opsId])
  await q(
    `insert into messages (id, channel_id, author_type, body, kind)
     values ($1, $2, 'system', $3, 'system')`,
    [
      randomUUID(),
      generalId,
      '欢迎来到全员频道。小舟（@zhou）会和大家待在这里。点名它之后，它会去查、去算，并把过程一步步写出来。创建 issue 或发送 webhook 之前，它会先发一张批准卡片。',
    ],
  )
  log('seeded workspace channels and agent 小舟')
}

export async function seedCodex() {
  if (!config.codexWorkspace) return
  await tx(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into agents (id, name, handle, avatar_emoji, system_prompt, backend)
       select $1, 'Codex', 'codex', 'C', '只读分析当前 Crewly 仓库。', 'codex'
       where not exists (select 1 from users where handle = 'codex')
       on conflict (handle) do nothing returning id`,
      [randomUUID()],
    )
    if (inserted.rows[0]) {
      await client.query(
        `insert into agent_channels (agent_id, channel_id)
         select $1, id from channels where slug = 'general' and kind = 'channel'
         on conflict do nothing`,
        [inserted.rows[0].id],
      )
    }
  })
}

export async function seedDemoUsers() {
  const count = await one<{ n: number }>(`select count(*)::int as n from users`)
  if (!count || count.n > 0) return
  const password = await hashPassword(demoPassword)
  const ada = randomUUID()
  const lin = randomUUID()
  await q(
    `insert into users (id, email, handle, display_name, password_hash, role, locale) values
     ($1, 'ada@crewly.local', 'ada', '阿达', $3, 'admin', 'zh'),
     ($2, 'lin@crewly.local', 'lin', '林可', $3, 'member', 'zh')`,
    [ada, lin, password],
  )
  await q(
    `insert into channel_members (channel_id, user_id)
     select id, member from channels cross join (values ($1::uuid), ($2::uuid)) as people(member)
     where kind = 'channel'`,
    [ada, lin],
  )
  log('SEED_DEMO is on. Login ada@crewly.local / crewly-demo (and lin@crewly.local). Disable SEED_DEMO before a public deploy.')
}
