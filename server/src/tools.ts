import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { config } from './config.js'

export type ToolResult = { ok: boolean; simulated?: boolean; output: string }

export type ToolContext = {
  locale: 'zh' | 'en'
  agentId: string
  channelId: string
  runId: string
}

export type ToolSpec = {
  name: string
  sensitivity: 'safe' | 'sensitive'
  description: string
  ui: { zh: string; en: string }
  parameters: Record<string, unknown>
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>
}

export const executedTools: { name: string; args: Record<string, unknown> }[] = []

export function noteExecution(name: string, args: Record<string, unknown>) {
  if (!config.recordTools) return
  executedTools.push({ name, args: { ...args } })
  if (executedTools.length > 100) executedTools.shift()
}

export function clearExecutedTools() {
  executedTools.length = 0
}

const reasonProp = {
  type: 'string',
  description: 'Short reason shown to the human approver. Required before a sensitive action.',
}

export function isBlockedIp(ip: string): boolean {
  let addr = ip.toLowerCase()
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) addr = mapped[1]
  if (addr === '::' || addr === '') return true
  const version = isIP(addr)
  if (version === 0) return true
  const list = new BlockList()
  const v4: [string, number][] = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
    ['100.64.0.0', 10],
    ['192.0.2.0', 24],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ]
  for (const [net, prefix] of v4) list.addSubnet(net, prefix, 'ipv4')
  list.addAddress('::1', 'ipv6')
  list.addSubnet('fc00::', 7, 'ipv6')
  list.addSubnet('fe80::', 10, 'ipv6')
  list.addSubnet('ff00::', 8, 'ipv6')
  return list.check(addr, version === 6 ? 'ipv6' : 'ipv4')
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Invalid URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https URLs are allowed')
  if (url.username || url.password) throw new Error('URLs with credentials are not allowed')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('That host is not allowed')
  }
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new Error('That address is not allowed')
    return url
  }
  if (host.endsWith('.invalid')) return url
  let records: { address: string }[]
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new Error('Could not resolve host')
  }
  if (!records.length) throw new Error('Could not resolve host')
  for (const rec of records) {
    if (isBlockedIp(rec.address)) throw new Error('That address is not allowed')
  }
  return url
}

function snippet(text: string, max = 1600): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function htmlToText(html: string): string {
  return snippet(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>'),
    4000,
  )
}

async function readBody(res: Response, limit = 200_000): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let received = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    received += value.byteLength
    if (received > limit) {
      await reader.cancel()
      break
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

export function evalExpression(input: string): number {
  const s = input.replace(/×/g, '*').replace(/÷/g, '/').replace(/x/gi, '*').replace(/\s+/g, '')
  if (!s || !/^[\d.+\-*/()%]+$/.test(s)) throw new Error('unsupported expression')
  let i = 0
  const parseExpr = (): number => {
    let value = parseTerm()
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++]
      const right = parseTerm()
      value = op === '+' ? value + right : value - right
    }
    return value
  }
  const parseTerm = (): number => {
    let value = parseFactor()
    while (s[i] === '*' || s[i] === '/' || s[i] === '%') {
      const op = s[i++]
      const right = parseFactor()
      if ((op === '/' || op === '%') && right === 0) throw new Error('division by zero')
      value = op === '*' ? value * right : op === '/' ? value / right : value % right
    }
    return value
  }
  const parseFactor = (): number => {
    if (s[i] === '+' || s[i] === '-') {
      const op = s[i++]
      const value = parseFactor()
      return op === '-' ? -value : value
    }
    if (s[i] === '(') {
      i++
      const value = parseExpr()
      if (s[i] !== ')') throw new Error('missing parenthesis')
      i++
      return value
    }
    const start = i
    while (i < s.length && /[\d.]/.test(s[i]!)) i++
    if (start === i) throw new Error('expected number')
    const n = Number(s.slice(start, i))
    if (Number.isNaN(n)) throw new Error('bad number')
    return n
  }
  const result = parseExpr()
  if (i !== s.length) throw new Error('trailing input')
  if (!Number.isFinite(result)) throw new Error('not a finite number')
  return result
}

export function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toPrecision(12)))
}

function repoOf(args: Record<string, unknown>): string {
  const repo = String(args.repo || config.githubRepo || '').trim()
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('Pass repo as owner/name, or set GITHUB_REPO')
  }
  return repo
}

function ghHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'Crewly',
    'x-github-api-version': '2022-11-28',
  }
  if (config.githubToken) headers.authorization = `Bearer ${config.githubToken}`
  return headers
}

const tools: ToolSpec[] = [
  {
    name: 'get_current_time',
    sensitivity: 'safe',
    description: 'Get the current time in a timezone. Default Asia/Shanghai.',
    ui: { zh: '获取当前时间', en: 'Get current time' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { timezone: { type: 'string', description: 'IANA timezone, e.g. Asia/Shanghai' } },
    },
    async execute(args) {
      const timezone = typeof args.timezone === 'string' && args.timezone ? args.timezone : 'Asia/Shanghai'
      try {
        const formatted = new Intl.DateTimeFormat('sv-SE', {
          timeZone: timezone,
          hour12: false,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date())
        return { ok: true, output: `${formatted} (${timezone})` }
      } catch {
        return { ok: false, output: `Invalid timezone: ${timezone}` }
      }
    },
  },
  {
    name: 'calculator',
    sensitivity: 'safe',
    description: 'Evaluate an arithmetic expression with + - * / % and parentheses.',
    ui: { zh: '计算', en: 'Calculate' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { expression: { type: 'string', description: 'Arithmetic expression' } },
      required: ['expression'],
    },
    async execute(args) {
      try {
        const value = evalExpression(String(args.expression ?? ''))
        return { ok: true, output: formatNumber(value) }
      } catch (error) {
        return { ok: false, output: error instanceof Error ? error.message : 'calculator error' }
      }
    },
  },
  {
    name: 'web_fetch',
    sensitivity: 'safe',
    description: 'Fetch a public http(s) URL and return extracted text. Refuses private and link-local addresses.',
    ui: { zh: '抓取网页', en: 'Fetch a page' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { url: { type: 'string', description: 'Public http(s) URL' } },
      required: ['url'],
    },
    async execute(args) {
      let current = await assertPublicHttpUrl(String(args.url ?? ''))
      if (current.hostname.endsWith('.invalid')) {
        return { ok: false, output: `Could not resolve host ${current.hostname}` }
      }
      for (let hop = 0; hop < 3; hop++) {
        const res = await fetch(current, {
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000),
          headers: { 'user-agent': 'Crewly/1.0', accept: 'text/html, text/plain, application/json' },
        })
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const loc = res.headers.get('location')
          if (!loc) return { ok: false, output: 'Redirect missing location' }
          current = await assertPublicHttpUrl(new URL(loc, current).toString())
          continue
        }
        const raw = await readBody(res)
        const type = res.headers.get('content-type') || ''
        const text = type.includes('html') ? htmlToText(raw) : snippet(raw, 4000)
        const output = `HTTP ${res.status} ${current.toString()}\n${text}`
        return { ok: res.ok, output }
      }
      return { ok: false, output: 'Too many redirects' }
    },
  },
  {
    name: 'github_read',
    sensitivity: 'safe',
    description: 'Read a file or issue from a GitHub repository. Uses GITHUB_TOKEN when set; public data can be read without it.',
    ui: { zh: '读取 GitHub', en: 'Read GitHub' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        repo: { type: 'string', description: 'owner/name. Defaults to GITHUB_REPO' },
        resource: { type: 'string', enum: ['file', 'issue'] },
        path: { type: 'string', description: 'File path when resource is file' },
        ref: { type: 'string', description: 'Git ref for a file. Defaults to the repo default branch' },
        issue_number: { type: 'integer' },
      },
      required: ['resource'],
    },
    async execute(args) {
      const repo = repoOf(args)
      const resource = String(args.resource || 'file')
      let url: string
      if (resource === 'issue') {
        const num = Number(args.issue_number)
        if (!Number.isInteger(num) || num <= 0) return { ok: false, output: 'issue_number is required' }
        url = `https://api.github.com/repos/${repo}/issues/${num}`
      } else {
        const path = String(args.path || 'README.md').replace(/^\/+/, '')
        const encoded = path.split('/').map(encodeURIComponent).join('/')
        const ref = typeof args.ref === 'string' && args.ref ? `?ref=${encodeURIComponent(args.ref)}` : ''
        url = `https://api.github.com/repos/${repo}/contents/${encoded}${ref}`
      }
      const res = await fetch(url, { headers: ghHeaders(), signal: AbortSignal.timeout(15_000) })
      const raw = await res.text()
      if (!res.ok) return { ok: false, output: `GitHub HTTP ${res.status}: ${snippet(raw, 800)}` }
      const data = JSON.parse(raw) as Record<string, unknown> | Record<string, unknown>[]
      if (Array.isArray(data)) {
        const names = data.map((item) => String(item.name)).slice(0, 40)
        return { ok: true, output: `Directory ${repo}: ${names.join(', ')}` }
      }
      if (resource === 'issue') {
        return { ok: true, output: `#${data.number} ${data.title}\n${snippet(String(data.body || ''), 2000)}` }
      }
      if (data.encoding === 'base64' && typeof data.content === 'string') {
        const text = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
        return { ok: true, output: snippet(text, 4000) }
      }
      return { ok: true, output: snippet(JSON.stringify(data), 1500) }
    },
  },
  {
    name: 'github_create_issue',
    sensitivity: 'sensitive',
    description: 'Create a GitHub issue. This changes an external system and should require human approval.',
    ui: { zh: '创建 GitHub Issue', en: 'Create GitHub issue' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        repo: { type: 'string', description: 'owner/name. Defaults to GITHUB_REPO' },
        title: { type: 'string' },
        body: { type: 'string' },
        reason: reasonProp,
      },
      required: ['title', 'reason'],
    },
    async execute(args, ctx) {
      const title = String(args.title || '').trim().slice(0, 140)
      const body = String(args.body || '').slice(0, 8000)
      if (!title) return { ok: false, output: 'title is required' }
      let repo = ''
      try {
        repo = repoOf(args)
      } catch (error) {
        return { ok: false, output: error instanceof Error ? error.message : 'repo is required' }
      }
      if (!config.githubToken) {
        const output =
          ctx.locale === 'zh'
            ? `演示执行：没有配置 GitHub token，未在 ${repo} 创建 issue。标题：${title}`
            : `Demo run: no GitHub token configured, so no issue was created in ${repo}. Title: ${title}`
        return { ok: true, simulated: true, output }
      }
      const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: { ...ghHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ title, body }),
        signal: AbortSignal.timeout(15_000),
      })
      const raw = await res.text()
      if (!res.ok) return { ok: false, output: `GitHub HTTP ${res.status}: ${snippet(raw, 800)}` }
      const data = JSON.parse(raw) as { number?: number; html_url?: string; title?: string }
      return { ok: true, output: `Created issue #${data.number} ${data.html_url || ''} ${data.title || title}` }
    },
  },
  {
    name: 'http_post',
    sensitivity: 'sensitive',
    description: 'POST JSON to an http(s) URL. This sends data to an external system and should require human approval. Redirects are not followed.',
    ui: { zh: '发送 Webhook', en: 'Send webhook' },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: { type: 'string' },
        json: { type: 'object', additionalProperties: true, description: 'JSON object payload' },
        reason: reasonProp,
      },
      required: ['url', 'reason'],
    },
    async execute(args, ctx) {
      const url = await assertPublicHttpUrl(String(args.url || ''))
      const payload = args.json === undefined ? {} : args.json
      const encoded = JSON.stringify(payload)
      if (encoded.length > 100_000) return { ok: false, output: 'payload is too large' }
      if (url.hostname.endsWith('.invalid')) {
        const output =
          ctx.locale === 'zh'
            ? `演示执行：目标是保留域名，未真正发送 POST 到 ${url}`
            : `Demo run: destination is a reserved name, no POST was sent to ${url}`
        return { ok: true, simulated: true, output }
      }
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/json', 'user-agent': 'Crewly/1.0' },
        body: encoded,
        signal: AbortSignal.timeout(15_000),
      })
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        return { ok: false, output: `Refused redirect from the approved URL (HTTP ${res.status}). Approve the final URL instead.` }
      }
      const raw = await readBody(res, 20_000)
      return { ok: res.ok, output: `HTTP ${res.status} ${snippet(raw, 1200)}` }
    },
  },
]

export function listTools(): ToolSpec[] {
  return tools
}

export function getTool(name: string): ToolSpec | undefined {
  return tools.find((tool) => tool.name === name)
}

export function toolCatalog() {
  return tools.map((tool) => ({
    name: tool.name,
    sensitivity: tool.sensitivity,
    title: tool.ui,
    description: tool.description,
  }))
}
