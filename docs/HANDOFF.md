# Crewly handoff

Another engineer can run, change, and deploy this from this file alone. Product intent is in [PRODUCT.md](PRODUCT.md). Setup for operators is in the root [README](../README.md).

## Architecture

One Node process. Fastify serves JSON under `/api` and, when `web/dist` exists, the React SPA. Postgres stores every durable fact. WebSocket clients live in memory on that process, so run a single app replica.

```
browser  --cookie session-->  Fastify /api
browser  --cookie session-->  WebSocket /ws
Fastify  -->  runner  -->  LLM (or demo heuristics)
                      -->  tools (safe immediately, sensitive after approval)
                      -->  Postgres
                      -->  broadcast to channel members
```

Design choices, from common team-chat and human-in-the-loop practice:

- Sidebar of channels, direct messages, and agents; threads hang off a root message; `@handle` wakes an agent.
- Tool calls follow the OpenAI chat-completions shape (`assistant.tool_calls`, then `role: tool` results). Providers that stream tool-call deltas are parsed that way.
- A sensitive call is an interrupt. The run stores its queue and waits. The card shows the exact arguments the model submitted, like a change plan, not a paraphrase. Approve or deny resumes the same run. Redirects are not followed for webhooks, so the approved URL cannot change underneath the human.
- Press-and-hold on Approve is the mis-tap guard. A reduced-motion user gets a confirm dialog instead.
- Demo mode is an explicit heuristic model, not a silent failure. The banner and a badge say so.

## Folder map

```
server/src/index.ts       process entry
server/src/app.ts         HTTP routes
server/src/config.ts      environment
server/src/db.ts          pool, migrate, reset
server/src/schema.ts      SQL
server/src/password.ts    scrypt
server/src/session.ts     random session tokens, sha256 at rest
server/src/seed.ts        channels, 小舟, optional demo users
server/src/realtime.ts    websockets
server/src/llm.ts         live SSE client and demo model
server/src/tools.ts       tool registry, SSRF checks, calculator
server/src/runner.ts      mention → run → approval → resume
server/src/serialize.ts   API JSON
server/test               calculator, SSRF, approval flow
web/                      React UI (built into web/dist)
docker-compose.yml        Postgres 16 + app
```

## Data model

- `users` — email, handle, role `admin|member`, locale `zh|en`. First user is admin.
- `sessions` — sha256 of the cookie token, 14 days.
- `invites` — single use, 7 days.
- `channels` — `channel` or `dm`. `dm_key` dedupes a pair.
- `channel_members` — humans. Public channels enroll everyone.
- `agents` — handle, persona, `approver_policy` `admins|any_member|specific`.
- `agent_tools` — enabled tools and `requires_approval`.
- `agent_approvers` — used when policy is `specific`. Admins can always approve.
- `agent_channels` — includes DM links. Saving an agent replaces public channel links only.
- `messages` — `thread_root_id` null on roots. `kind` is `text|approval|system`. `metadata` holds steps, mock flag, and approval snapshot.
- `agent_runs` — status `running|waiting_approval|completed|failed`, OpenAI-shaped `llm_messages`, and `queue` while tools are in flight.
- `approvals` — one pending tool call. Status flips with a conditional update.
- `audit_events` — approval requests, decisions, and tool runs.

Handles are one namespace across users and agents: `^[a-z][a-z0-9_]{1,20}$`.

## Agents, tools, approvals

1. `POST /api/channels/:id/messages` stores the human message.
2. Handles mentioned with `@` are matched to enabled agents in that channel. A direct message with an agent wakes it even without `@`.
3. `triggerAgents` writes a system prompt (persona plus rules that cannot be edited away), copies the thread into `llm_messages`, posts an empty agent reply, and starts `runLoop`.
4. The loop calls `completeChat`. No key: `llm.ts` heuristics (time, arithmetic, URL, GitHub read, issue, webhook), one tool at a time. With a key: `POST {LLM_BASE_URL}/chat/completions`, streamed.
5. Each tool call is queued. Unknown or disabled tools get an error result. Safe enabled tools run. Sensitive enabled tools insert an `approvals` row and an approval message, set the run to `waiting_approval`, and return.
6. `POST /api/approvals/:id/approve|deny` checks the actor, flips the row only if it is still pending, then either runs the tool or writes `Denied by human …` as the tool result. The loop resumes until the model returns plain text or six rounds pass.
7. Steps and body updates are broadcast as `message.update`. A restart marks `running` runs failed; `waiting_approval` stays so a human can still decide.

Tool authors edit `server/src/tools.ts`. `sensitivity: 'sensitive'` should require `reason`. `execute` receives arguments without `reason`. `web_fetch` and `http_post` refuse private, loopback, and link-local addresses. `http_post` does not follow redirects. Missing `GITHUB_TOKEN` makes issue creation return `simulated: true` after approval. Hosts ending in `.invalid` make webhook POSTs simulate.

`CREWLY_INLINE_AGENTS=1` awaits the run inside the HTTP request. Tests use that. Production does not.

## Run, test, deploy

```bash
npm install
npm test          # Postgres at the URL below; creates crewly_test if missing
npm run dev       # API :8080 and Vite :5173
npm run build && DATABASE_URL=postgres://crewly:crewly@127.0.0.1:5432/crewly npm start
docker compose up --build
```

Tests expect `postgres://crewly:crewly@127.0.0.1:5432/crewly` to exist so they can create `crewly_test`. The approval suite covers: calculator with no card, issue card with exact arguments, approve then a single simulated run, a second approve returning 409, deny with no tool run, and a non-admin 403.

Deploy is one VPS, Caddy or Nginx to port 8080, `COOKIE_SECURE=true`, `SEED_DEMO=false` once real accounts exist. Do not publish Postgres. One app container.

## Environment

`PORT`, `DATABASE_URL`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_TIMEOUT_MS`, `LLM_TEMPERATURE`, `GITHUB_TOKEN`, `GITHUB_REPO`, `SEED_DEMO`, `SEED_WORKSPACE`, `COOKIE_SECURE`, `PUBLIC_BASE_URL`.

Test-only: `CREWLY_INLINE_AGENTS`, `CREWLY_MOCK_DELAY_MS`, `CREWLY_RECORD_TOOLS`.

## Done

- Schema, auth, invites, channels, DMs, messages, threads, agents, tools, runner, approvals, audit, demo model, websocket broadcast, Docker Compose, approval tests.
- React client: Simplified Chinese by default, English toggle, channels, DMs, threads, markdown, mentions, streaming step list, approval cards with press-and-hold, agent settings, invites, audit, account password change.
- Verified in demo mode: `npm test` (approval gate, exact parameters, approve, deny, non-admin 403, calculator, SSRF). A running server accepted signup, `@zhou` calculator (`96` plus a step list), a denied GitHub issue, and an approved issue that simulated because no token was set. HTTP reads of those messages and the audit log match. Screenshots: main chat and a pending approval card.

## Known gaps

- No agent-to-agent handoff.
- No search, uploads, edit/delete, or read receipts.
- Realtime is single-process. Run one app replica.
- Demo heuristics only notice a handful of phrasings. A real key uses the model instead.
- Public channel membership is "everyone". There are no private human channels.
- Admin password reset for someone else is not implemented. Use an invite for a new account, or change your own password.
- Startup SQL is `create table if not exists` only. Column changes need a deliberate migration.
- This environment had no Docker daemon, so `docker compose up` was not executed here. The image is a normal Node 22 multi-stage build; the same server was run against local Postgres.

## Next

1. Boot the compose stack on a machine with Docker and confirm the demo login.
2. Point `LLM_API_KEY` at a real OpenAI-compatible model and watch a streamed tool call.
3. Agent handoff, message search, and `LISTEN/NOTIFY` if more than one app process is required.
