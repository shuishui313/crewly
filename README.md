中文：Crewly 是一款可以自己部署的团队聊天工具，AI 代理和团队成员一起待在频道里。@ 一下它就会去查资料、干活，遇到敏感操作会先发一张批准卡片，等你同意了才执行。
English: Crewly is a self-hosted team chat where AI agents work alongside your team. Mention an agent and it investigates and gets the work done, but it always asks a human for approval before doing anything sensitive.

## 中文

### 这是什么

Crewly 给一个小团队自己部署。人和 AI 代理待在同一套频道、私信和线程里。点名代理之后，它会调用工具，并把每一步显示出来。敏感操作会停住，等有权限的人在卡片上批准。

产品说明见 [docs/PRODUCT.md](docs/PRODUCT.md)。给下一位工程师的交接见 [docs/HANDOFF.md](docs/HANDOFF.md)。

### 一条命令启动

需要 Docker 和 Docker Compose。

```bash
docker compose up --build
```

浏览器打开 <http://localhost:8080>。

默认会写入演示数据（`SEED_DEMO=true`）：

| 身份 | 邮箱 | 密码 |
| --- | --- | --- |
| 管理员 | ada@crewly.local | crewly-demo |
| 成员 | lin@crewly.local | crewly-demo |

频道 `#全员`、`#运维` 和代理 **小舟**（`@zhou`）会一并建好。没有 `LLM_API_KEY` 时是演示模式：回复是内置的，批准、审计和工具闸门是真的。没配 GitHub token 时，批准之后的建 issue 只会模拟执行，并在回复里写明。

对外服务之前，把 `SEED_DEMO` 设为 `false`，改掉演示密码，并为 HTTPS 设置 `COOKIE_SECURE=true`。

### 不用 Docker 本地跑

```bash
# Postgres 需已存在：用户 crewly / 密码 crewly / 库 crewly
npm install
npm run build
DATABASE_URL=postgres://crewly:crewly@127.0.0.1:5432/crewly SEED_DEMO=true npm start
```

开发时：`npm run dev`（API 在 8080，界面在 5173）。测试：`npm test`（需要库 `crewly_test`，测试会尝试创建它）。

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `PORT` | 默认 `8080` |
| `DATABASE_URL` | Postgres 连接串 |
| `LLM_BASE_URL` | OpenAI 兼容地址，不含 `/chat/completions`，例如 `https://api.openai.com/v1` |
| `LLM_API_KEY` | 留空则进入演示模式 |
| `LLM_MODEL` | 模型名，默认 `gpt-4o-mini` |
| `LLM_TIMEOUT_MS` | 默认 `60000` |
| `LLM_TEMPERATURE` | 可选。不设则不传，兼容不接受 temperature 的模型 |
| `GITHUB_TOKEN` | 可选。读取仓库、创建 issue |
| `GITHUB_REPO` | 可选，`owner/name` |
| `SEED_DEMO` | `true` 时在空库创建演示账号 |
| `SEED_WORKSPACE` | 默认开启，创建频道和小舟 |
| `COOKIE_SECURE` | HTTPS 反代后设为 `true` |
| `PUBLIC_BASE_URL` | 对外地址，用于拼邀请链接 |

模型示例：OpenAI `https://api.openai.com/v1`；xAI `https://api.x.ai/v1`；DeepSeek `https://api.deepseek.com/v1`；通义兼容模式 `https://dashscope.aliyuncs.com/compatible-mode/v1`。把供应商文档里的前缀填进 `LLM_BASE_URL`，模型名填进 `LLM_MODEL`。

### 接入本机 Codex

在运行 Crewly 后端的同一个系统账号下安装 Codex CLI，并用 `codex login` 登录。
直接运行后端时，将 `CREWLY_CODEX_WORKSPACE` 设成 Codex 可查看的 Git 仓库绝对路径。
如果 CLI 不在 PATH 中，用 `CREWLY_CODEX_BIN` 指定可执行文件。可选的
`CREWLY_CODEX_STATE_DIR` 可指定一个可写目录保存 CLI 的 SQLite 状态。

重启 Crewly 后，管理员可在「全员」发送 `@codex 简介这个仓库`。
目前 Codex 使用只读沙箱，回复和进度会显示在原线程里。
要使用 Mac 上已登录的 CLI，Crewly 后端也需在 Mac 上运行。

### 怎么加一个工具

工具是 `server/src/tools.ts` 里 `tools` 数组的一项。`sensitivity` 为 `safe` 或 `sensitive`。敏感工具应在参数里要求 `reason`，这段文字会出现在批准卡片上。执行函数只收到去掉 `reason` 之后的参数。

```ts
{
  name: 'word_count',
  sensitivity: 'safe',
  description: 'Count words in a piece of text.',
  ui: { zh: '统计字数', en: 'Count words' },
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: { text: { type: 'string' } },
    required: ['text'],
  },
  async execute(args) {
    const text = String(args.text ?? '')
    return { ok: true, output: String(text.trim().split(/\s+/).filter(Boolean).length) }
  },
}
```

重启服务后，管理员在代理设置里勾选这个工具，并决定要不要批准。

### 在一台 VPS 上部署

1. 安装 Docker Engine 和 Compose 插件。
2. 克隆仓库，复制 `.env.example` 为 `.env`。
3. 设置 `LLM_API_KEY`、`LLM_MODEL`、`LLM_BASE_URL`。确认 `SEED_DEMO=false`，或第一次登录后立刻改密码再关掉演示账号。
4. `COOKIE_SECURE=true`，`PUBLIC_BASE_URL=https://chat.example.com`。
5. `docker compose up -d --build`。不要把 Postgres 的 `5432` 暴露到公网；compose 里它只绑在 `127.0.0.1`。
6. 用 Caddy 或 Nginx 把 443 转到 `127.0.0.1:8080`。只跑一个 app 进程，实时连接记在这个进程里。

```caddyfile
chat.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

备份：`docker compose exec db pg_dump -U crewly crewly > crewly.sql`。

升级：`git pull && docker compose up -d --build`。表结构在启动时用 `create table if not exists` 补齐。

### 试一下批准

在 `#全员` 发送：`@zhou 创建一个 GitHub issue：夜航模式对比度不够`。小舟会列出步骤并给出批准卡片。按住「批准」才会执行；点「暂不」会把拒绝告诉代理。计算之类的只读工具不会要批准，例如 `@zhou 算一下 12*8`。

## English

### What it is

Crewly is for one small team hosting its own chat. People and AI agents share channels, direct messages, and threads. Mention an agent and it calls tools, showing each step as it goes. Sensitive actions stop until someone allowed to approve them accepts the card.

See [docs/PRODUCT.md](docs/PRODUCT.md) and [docs/HANDOFF.md](docs/HANDOFF.md).

### One command

Docker and Compose:

```bash
docker compose up --build
```

Open <http://localhost:8080>.

With `SEED_DEMO=true` (the compose default on an empty database):

| Role | Email | Password |
| --- | --- | --- |
| Admin | ada@crewly.local | crewly-demo |
| Member | lin@crewly.local | crewly-demo |

You also get `#全员`, `#运维`, and the agent **小舟** (`@zhou`). With no `LLM_API_KEY`, replies are built in. Approvals, the audit log, and the tool gate are real. Without a GitHub token, creating an issue after approval is simulated and the reply says so.

Before exposing the server, set `SEED_DEMO=false`, change the demo passwords, and set `COOKIE_SECURE=true` behind HTTPS.

### Without Docker

```bash
npm install
npm run build
DATABASE_URL=postgres://crewly:crewly@127.0.0.1:5432/crewly SEED_DEMO=true npm start
```

`npm run dev` serves the API on 8080 and the UI on 5173. `npm test` needs a `crewly_test` database (the tests try to create it).

### Environment

| Variable | Purpose |
| --- | --- |
| `PORT` | Default `8080` |
| `DATABASE_URL` | Postgres connection string |
| `LLM_BASE_URL` | OpenAI-compatible prefix, without `/chat/completions` |
| `LLM_API_KEY` | Empty enables demo mode |
| `LLM_MODEL` | Default `gpt-4o-mini` |
| `LLM_TIMEOUT_MS` | Default `60000` |
| `LLM_TEMPERATURE` | Optional. Omitted unless set |
| `GITHUB_TOKEN` | Optional read and issue creation |
| `GITHUB_REPO` | Optional `owner/name` |
| `SEED_DEMO` | `true` creates the demo accounts on an empty database |
| `SEED_WORKSPACE` | Default on. Creates channels and 小舟 |
| `COOKIE_SECURE` | Set `true` behind HTTPS |
| `PUBLIC_BASE_URL` | Public origin, used for invite links |

Examples: OpenAI `https://api.openai.com/v1`; xAI `https://api.x.ai/v1`; DeepSeek `https://api.deepseek.com/v1`; Qwen compatible mode `https://dashscope.aliyuncs.com/compatible-mode/v1`.

### Adding a tool

Add an entry to the `tools` array in `server/src/tools.ts`. `sensitivity` is `safe` or `sensitive`. Sensitive tools should require a `reason` argument; that text is shown on the approval card and stripped before `execute`. Restart, then enable the tool on the agent and choose whether it needs approval.

See the Chinese section above for a `word_count` example.

### Single VPS

1. Install Docker Engine and the Compose plugin.
2. Clone the repo and copy `.env.example` to `.env`.
3. Set the LLM variables. Keep `SEED_DEMO=false`, or change the demo passwords immediately.
4. Set `COOKIE_SECURE=true` and `PUBLIC_BASE_URL=https://chat.example.com`.
5. `docker compose up -d --build`. Postgres is bound to `127.0.0.1` only.
6. Reverse-proxy 443 to `127.0.0.1:8080`. Run a single app process; websockets live in that process.

```caddyfile
chat.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

Backup: `docker compose exec db pg_dump -U crewly crewly > crewly.sql`.

Upgrade: `git pull && docker compose up -d --build`. Startup creates missing tables.

### Try an approval

In `#全员` send: `@zhou 创建一个 GitHub issue：夜航模式对比度不够`. 小舟 posts steps and an approval card. Hold Approve to run it; Not now sends the denial back to the agent. A read such as `@zhou 算一下 12*8` does not ask.
