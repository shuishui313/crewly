import { pool } from './db.js'
import { start } from './app.js'

start().catch(async (error) => {
  console.error(error)
  await pool.end().catch(() => undefined)
  process.exit(1)
})
