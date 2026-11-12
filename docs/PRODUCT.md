# Crewly

中文：Crewly 是一款可以自己部署的团队聊天工具，AI 代理和团队成员一起待在频道里。@ 一下它就会去查资料、干活，遇到敏感操作会先发一张批准卡片，等你同意了才执行。

## 给谁用

一个自己托管的小团队。没有多租户，没有账单。第一个注册的人是管理员，之后的人凭邀请链接加入。数据在你自己的 Postgres 里。

## 核心体验

- 频道、私信、线程。人和代理的消息在同一条时间线上，支持基础 Markdown 和 @。
- 在频道里 @ 某个代理，或直接私信它。它在这条线程里回复，边生成边出现，并列出正在调用的工具。
- 每个工具标明安全或敏感。安全工具（时间、计算、抓取公开网页、读取 GitHub）可以直接跑。敏感工具（创建 GitHub issue、POST webhook）会先停住。
- 停住时，频道里出现一张批准卡片：做什么、为什么、完整参数。有权限的人按住「批准」，或点「暂不」。拒绝会写回代理，它不能假装已经做完。
- 管理员配置代理的名字、头像、人设、启用的工具、哪些工具要批准、谁可以批准（仅管理员、任意成员，或指定的人）。管理员始终可以批准。
- 批准和工具执行记在审计日志里。
- 对话模型走 OpenAI 兼容的 chat completions（含工具调用）。用环境变量配置地址、密钥和模型名，因此可以接 OpenAI、xAI、DeepSeek、通义等。
- 不填密钥就是演示模式，界面会标明。批准流程仍然真实；没有 GitHub 凭证时，写入只会模拟，并在结果里说明。
- `docker compose up` 拉起应用和 Postgres。

界面默认简体中文，可以切到英文。

## 主要流程

1. 第一位用户注册，成为管理员。演示模式也可以用预置账号登录。
2. 管理员创建邀请，其他人从链接注册。
3. 大家进入频道说话。需要代理时输入 `@zhou`。
4. 只读请求直接看到步骤和结论。
5. 写入请求看到批准卡片。批准后工具才执行，结论贴回线程。拒绝后代理说明它没做。
6. 管理员在设置里改代理、看审计、发邀请。任何人都可以改自己的显示名、语言和密码。

## v1 有什么

账号与邀请、频道、私信、线程、实时消息、历史、Markdown、@、流式回复、步骤列表、可插拔工具、批准卡片（按住批准）、审计、演示模式、中英界面、Docker Compose。

## 以后再做

代理把活交给另一个代理、全文搜索、已读、编辑和撤回、文件上传、SSO、多实例之间的实时同步、更丰富的工具（知识库、日历、代码仓库写入以外的系统）。

---

# Crewly

English: Crewly is a self-hosted team chat where AI agents work alongside your team. Mention an agent and it investigates and gets the work done, but it always asks a human for approval before doing anything sensitive.

## Who it is for

A small team hosting the app itself. One workspace, no billing, no tenants. The first account is the admin. Later people join with an invite link. Data stays in your Postgres.

## Core experience

- Channels, direct messages, and threads. Humans and agents share one timeline, with basic Markdown and @mentions.
- Mention an agent in a channel, or open a direct message. It replies in that thread, streaming, with a live list of tool steps.
- Every tool is safe or sensitive. Safe tools (time, calculator, public page fetch, GitHub read) run immediately. Sensitive tools (create a GitHub issue, POST a webhook) pause.
- The pause is an approval card in the chat: what, why, and the exact parameters. Someone allowed to approve holds Approve, or clicks Not now. A denial is handed back to the agent. It must not claim the action happened.
- Admins set an agent's name, avatar, persona, enabled tools, which of those need approval, and who may approve (admins, any member, or specific people). Admins can always approve.
- Approvals and tool runs are written to an audit log.
- The model is any OpenAI-compatible chat-completions API with tool calling. Base URL, API key, and model name are environment variables, so OpenAI, xAI, DeepSeek, Qwen, and others fit.
- With no API key the app runs in a labeled demo mode. Approvals are still real. Write tools simulate when their credentials are missing, and the reply says so.
- `docker compose up` starts the app and Postgres.

The interface defaults to Simplified Chinese and can switch to English.

## Main flows

1. The first person registers and becomes admin. Demo mode can also sign in with the seeded accounts.
2. An admin creates an invite. The next person registers from that link.
3. The team talks in channels. `@zhou` calls the example agent.
4. Read-only asks show steps and a result.
5. A write shows an approval card. The tool runs only after approval, then the result lands in the thread. A denial is explained by the agent.
6. Admins edit agents, read the audit log, and create invites. Anyone can change their display name, language, and password.

## In v1

Accounts and invites, channels, direct messages, threads, realtime delivery, history, Markdown, mentions, streaming replies, step lists, pluggable tools, approval cards with press-and-hold, audit log, demo mode, Chinese and English UI, Docker Compose.

## Later

Agent-to-agent handoff, full-text search, read state, edit and delete, uploads, SSO, realtime across more than one app process, and a wider tool set.
