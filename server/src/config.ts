export const config = {
  port: Number(process.env.PORT || 8080),
  databaseUrl: process.env.DATABASE_URL || 'postgres://crewly:crewly@127.0.0.1:5432/crewly',
  llmBaseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  llmApiKey: (process.env.LLM_API_KEY || '').trim(),
  llmModel: process.env.LLM_MODEL || 'gpt-4o-mini',
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS || 60_000),
  llmTemperature: process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : null,
  codexWorkspace: process.env.CREWLY_CODEX_WORKSPACE || '',
  codexBinary: process.env.CREWLY_CODEX_BIN || 'codex',
  codexStateDir: process.env.CREWLY_CODEX_STATE_DIR || '',
  githubToken: (process.env.GITHUB_TOKEN || '').trim(),
  githubRepo: (process.env.GITHUB_REPO || '').trim(),
  seedDemo: process.env.SEED_DEMO === 'true',
  seedWorkspace: process.env.SEED_WORKSPACE !== 'false',
  inlineAgents: process.env.CREWLY_INLINE_AGENTS === '1',
  mockDelayMs: Number(process.env.CREWLY_MOCK_DELAY_MS ?? 12),
  recordTools: process.env.CREWLY_RECORD_TOOLS === '1',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  nodeEnv: process.env.NODE_ENV || 'development',
}

export function mockMode(): boolean {
  return config.llmApiKey.length === 0
}

export function log(...args: unknown[]) {
  if (config.nodeEnv === 'test') return
  console.log(...args)
}
