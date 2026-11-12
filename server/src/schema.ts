export const schemaSql = `
create table if not exists users (
  id uuid primary key,
  email text not null unique,
  handle text not null unique,
  display_name text not null,
  password_hash text not null,
  role text not null check (role in ('admin', 'member')),
  locale text not null default 'zh' check (locale in ('zh', 'en')),
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists invites (
  id uuid primary key,
  token text not null unique,
  created_by uuid not null references users(id),
  expires_at timestamptz not null,
  used_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table if not exists channels (
  id uuid primary key,
  name text not null,
  slug text not null unique,
  description text not null default '',
  kind text not null check (kind in ('channel', 'dm')),
  dm_key text unique,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists channel_members (
  channel_id uuid not null references channels(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (channel_id, user_id)
);

create table if not exists agents (
  id uuid primary key,
  name text not null,
  handle text not null unique,
  avatar_emoji text not null default '✦',
  avatar_color text not null default '#1c1f26',
  system_prompt text not null,
  approver_policy text not null default 'admins' check (approver_policy in ('admins', 'any_member', 'specific')),
  enabled boolean not null default true,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table agents add column if not exists backend text not null default 'llm'
  check (backend in ('llm', 'codex'));

create table if not exists agent_tools (
  agent_id uuid not null references agents(id) on delete cascade,
  tool_name text not null,
  requires_approval boolean not null default false,
  primary key (agent_id, tool_name)
);

create table if not exists agent_approvers (
  agent_id uuid not null references agents(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (agent_id, user_id)
);

create table if not exists agent_channels (
  agent_id uuid not null references agents(id) on delete cascade,
  channel_id uuid not null references channels(id) on delete cascade,
  primary key (agent_id, channel_id)
);

create table if not exists messages (
  id uuid primary key,
  channel_id uuid not null references channels(id) on delete cascade,
  thread_root_id uuid references messages(id) on delete cascade,
  author_type text not null check (author_type in ('user', 'agent', 'system')),
  author_id uuid,
  body text not null default '',
  kind text not null default 'text' check (kind in ('text', 'approval', 'system')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists messages_channel_created on messages (channel_id, created_at);
create index if not exists messages_thread_created on messages (thread_root_id, created_at);

create table if not exists agent_runs (
  id uuid primary key,
  agent_id uuid not null references agents(id) on delete cascade,
  channel_id uuid not null references channels(id) on delete cascade,
  thread_root_id uuid not null references messages(id) on delete cascade,
  reply_message_id uuid references messages(id) on delete set null,
  status text not null check (status in ('running', 'waiting_approval', 'completed', 'failed')),
  llm_messages jsonb not null default '[]'::jsonb,
  queue jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists approvals (
  id uuid primary key,
  run_id uuid not null references agent_runs(id) on delete cascade,
  agent_id uuid not null references agents(id) on delete cascade,
  channel_id uuid not null references channels(id) on delete cascade,
  message_id uuid not null references messages(id) on delete cascade,
  tool_call_id text not null,
  tool_name text not null,
  arguments jsonb not null,
  reason text not null default '',
  status text not null check (status in ('pending', 'approved', 'denied')),
  decided_by uuid references users(id) on delete set null,
  decision_note text not null default '',
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists approvals_status on approvals (status, created_at desc);

create table if not exists audit_events (
  id uuid primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  agent_id uuid,
  actor_id uuid,
  channel_id uuid,
  run_id uuid,
  approval_id uuid,
  tool_name text,
  status text not null,
  summary text not null,
  detail jsonb not null default '{}'::jsonb
);

create index if not exists audit_created on audit_events (created_at desc);
`
