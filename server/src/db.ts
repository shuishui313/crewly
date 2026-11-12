import pg from 'pg'
import { config } from './config.js'
import { schemaSql } from './schema.js'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 })

export async function q<T extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query<T>(text, params)
  return res.rows
}

export async function one<T extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params)
  return rows[0] ?? null
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

export async function waitForDb(): Promise<void> {
  let last: unknown
  for (let i = 0; i < 30; i++) {
    try {
      await pool.query('select 1')
      return
    } catch (error) {
      last = error
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  throw last instanceof Error ? last : new Error('database unavailable')
}

export async function migrate(): Promise<void> {
  await pool.query(schemaSql)
}

export async function resetDatabase(): Promise<void> {
  await pool.query(`
    truncate table
      audit_events,
      approvals,
      agent_runs,
      messages,
      agent_approvers,
      agent_tools,
      agent_channels,
      channel_members,
      invites,
      sessions,
      channels,
      agents,
      users
    cascade
  `)
}
