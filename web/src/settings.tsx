import { useEffect, useState } from 'react'
import { NavLink, useNavigate, useParams } from 'react-router-dom'
import { api } from './api'
import { useChat } from './chat'
import { errorText, useI18n } from './i18n'
import type { Agent, AuditEvent, Invite, ToolInfo } from './types'

type Draft = {
  id: string | null
  name: string
  handle: string
  avatarEmoji: string
  avatarColor: string
  systemPrompt: string
  approverPolicy: 'admins' | 'any_member' | 'specific'
  enabled: boolean
  tools: Record<string, { enabled: boolean; requiresApproval: boolean }>
  channelIds: string[]
  approverIds: string[]
}

export function Settings() {
  const { tab = 'account' } = useParams()
  const { t } = useI18n()
  const { me, setNavOpen } = useChat()
  const tabs = [
    me.role === 'admin' ? ['agents', t('tabAgents')] : null,
    me.role === 'admin' ? ['invites', t('tabInvites')] : null,
    ['audit', t('tabAudit')],
    ['account', t('tabAccount')],
  ].filter(Boolean) as [string, string][]

  return (
    <div className="settings">
      <header className="chat-head">
        <button className="icon-btn" type="button" onClick={() => setNavOpen(true)} aria-label={t('menu')}>☰</button>
        <div><h1>{t('settings')}</h1></div>
      </header>
      <div className="tabs">
        {tabs.map(([id, label]) => (
          <NavLink key={id} to={`/settings/${id}`}>{label}</NavLink>
        ))}
      </div>
      <div className="settings-body">
        {tab === 'agents' ? <AgentsTab /> : null}
        {tab === 'invites' ? <InvitesTab /> : null}
        {tab === 'audit' ? <AuditTab /> : null}
        {tab === 'account' ? <AccountTab /> : null}
      </div>
    </div>
  )
}

function AgentsTab() {
  const { t, locale } = useI18n()
  const { me, agents, channels, users, refresh, notify } = useChat()
  const [catalog, setCatalog] = useState<ToolInfo[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)

  useEffect(() => {
    void api.tools().then((data) => setCatalog(data.tools)).catch((error) => notify(errorText(t, error)))
  }, [notify, t])

  function blank(tools: ToolInfo[]): Draft {
    const map: Draft['tools'] = {}
    for (const tool of tools) map[tool.name] = { enabled: true, requiresApproval: tool.sensitivity === 'sensitive' }
    return {
      id: null,
      name: '',
      handle: '',
      avatarEmoji: '✦',
      avatarColor: '#1f6f62',
      systemPrompt: '',
      approverPolicy: 'admins',
      enabled: true,
      tools: map,
      channelIds: channels.filter((channel) => channel.kind === 'channel').map((channel) => channel.id),
      approverIds: [],
    }
  }

  function fromAgent(agent: Agent, tools: ToolInfo[]): Draft {
    const map: Draft['tools'] = {}
    for (const tool of tools) {
      const existing = agent.tools.find((item) => item.name === tool.name)
      map[tool.name] = existing
        ? { enabled: true, requiresApproval: existing.requiresApproval }
        : { enabled: false, requiresApproval: tool.sensitivity === 'sensitive' }
    }
    return {
      id: agent.id,
      name: agent.name,
      handle: agent.handle,
      avatarEmoji: agent.avatarEmoji,
      avatarColor: agent.avatarColor,
      systemPrompt: agent.systemPrompt,
      approverPolicy: agent.approverPolicy,
      enabled: agent.enabled,
      tools: map,
      channelIds: agent.channelIds,
      approverIds: agent.approverIds,
    }
  }

  useEffect(() => {
    if (!catalog.length || draft) return
    setDraft(agents[0] ? fromAgent(agents[0], catalog) : blank(catalog))
    // only seed the form once catalog arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog])

  if (me.role !== 'admin') return <p>{t('membersOnly')}</p>
  if (!draft) return null

  function toggleChannel(id: string) {
    setDraft((current) => current && ({
      ...current,
      channelIds: current.channelIds.includes(id) ? current.channelIds.filter((item) => item !== id) : [...current.channelIds, id],
    }))
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!draft) return
    try {
      await api.saveAgent(draft.id, {
        name: draft.name,
        handle: draft.handle,
        avatarEmoji: draft.avatarEmoji,
        avatarColor: draft.avatarColor,
        systemPrompt: draft.systemPrompt,
        approverPolicy: draft.approverPolicy,
        enabled: draft.enabled,
        channelIds: draft.channelIds,
        approverIds: draft.approverIds,
        tools: Object.entries(draft.tools)
          .filter(([, value]) => value.enabled)
          .map(([name, value]) => ({ name, requiresApproval: value.requiresApproval })),
      })
      await refresh()
      notify(t('saved'))
    } catch (error) {
      notify(errorText(t, error))
    }
  }

  return (
    <div className="split">
      <div className="agent-list">
        <button className="btn ghost" type="button" onClick={() => setDraft(blank(catalog))}>{t('newAgent')}</button>
        {agents.map((agent) => (
          <button key={agent.id} type="button" className={draft.id === agent.id ? 'active' : ''} onClick={() => setDraft(fromAgent(agent, catalog))}>
            <span className="avatar sm" style={{ background: agent.avatarColor }}>{agent.avatarEmoji}</span>
            {agent.name}
          </button>
        ))}
      </div>
      <form className="agent-form" onSubmit={save}>
        <label className="field"><span>{t('displayName')}</span><input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required /></label>
        <label className="field"><span>{t('handle')}</span><input value={draft.handle} onChange={(event) => setDraft({ ...draft, handle: event.target.value })} required /></label>
        <div className="row">
          <label className="field"><span>{t('emoji')}</span><input value={draft.avatarEmoji} maxLength={8} onChange={(event) => setDraft({ ...draft, avatarEmoji: event.target.value })} /></label>
          <label className="field"><span>{t('color')}</span><input type="color" value={draft.avatarColor} onChange={(event) => setDraft({ ...draft, avatarColor: event.target.value })} /></label>
        </div>
        <label className="field"><span>{t('systemPrompt')}</span><textarea value={draft.systemPrompt} rows={6} onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })} required /></label>
        <label className="check"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> {t('enabled')}</label>
        <label className="field">
          <span>{t('policy')}</span>
          <select value={draft.approverPolicy} onChange={(event) => setDraft({ ...draft, approverPolicy: event.target.value as Draft['approverPolicy'] })}>
            <option value="admins">{t('policyAdmins')}</option>
            <option value="any_member">{t('policyMembers')}</option>
            <option value="specific">{t('policySpecific')}</option>
          </select>
        </label>
        {draft.approverPolicy === 'specific' ? (
          <fieldset>
            <legend>{t('approvers')}</legend>
            {users.map((user) => (
              <label key={user.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.approverIds.includes(user.id)}
                  onChange={(event) => setDraft({
                    ...draft,
                    approverIds: event.target.checked ? [...draft.approverIds, user.id] : draft.approverIds.filter((id) => id !== user.id),
                  })}
                />
                {user.displayName}
              </label>
            ))}
          </fieldset>
        ) : null}
        <fieldset>
          <legend>{t('inChannels')}</legend>
          {channels.filter((channel) => channel.kind === 'channel').map((channel) => (
            <label key={channel.id} className="check">
              <input type="checkbox" checked={draft.channelIds.includes(channel.id)} onChange={() => toggleChannel(channel.id)} />
              # {channel.name}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>{t('tools')}</legend>
          {catalog.map((tool) => {
            const state = draft.tools[tool.name] || { enabled: false, requiresApproval: tool.sensitivity === 'sensitive' }
            return (
              <div key={tool.name} className="tool-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={state.enabled}
                    onChange={(event) => setDraft({ ...draft, tools: { ...draft.tools, [tool.name]: { ...state, enabled: event.target.checked } } })}
                  />
                  <span>{tool.title[locale]} <small>{tool.sensitivity === 'sensitive' ? t('pending') : ''}</small></span>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={state.requiresApproval}
                    onChange={(event) => setDraft({ ...draft, tools: { ...draft.tools, [tool.name]: { ...state, requiresApproval: event.target.checked } } })}
                  />
                  {t('needsApproval')}
                </label>
                {tool.sensitivity === 'sensitive' && state.enabled && !state.requiresApproval ? <p className="warn">{t('sensitiveOff')}</p> : null}
              </div>
            )
          })}
        </fieldset>
        <button className="btn solid" type="submit">{t('save')}</button>
      </form>
    </div>
  )
}

function InvitesTab() {
  const { t, locale } = useI18n()
  const { me, notify } = useChat()
  const [invites, setInvites] = useState<Invite[]>([])
  const nav = useNavigate()

  async function load() {
    const data = await api.invites()
    setInvites(data.invites)
  }

  useEffect(() => {
    if (me.role !== 'admin') return
    void load().catch((error) => notify(errorText(t, error)))
  }, [me.role])

  if (me.role !== 'admin') return <p>{t('membersOnly')}</p>

  return (
    <div>
      <button
        className="btn solid"
        type="button"
        onClick={() => {
          void api.createInvite().then((data) => {
            setInvites((current) => [data.invite, ...current])
          }).catch((error) => notify(errorText(t, error)))
        }}
      >
        {t('inviteCreate')}
      </button>
      <ul className="invite-list">
        {invites.map((invite) => {
          const url = `${location.origin}/invite/${invite.token}`
          return (
            <li key={invite.id}>
              <code>{url}</code>
              <span>{invite.usedBy ? t('inviteUsed') : t('inviteOpen')}</span>
              <span>{t('inviteExpires')} {new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { month: 'short', day: 'numeric' }).format(new Date(invite.expiresAt))}</span>
              <button
                className="btn ghost"
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(url).then(() => notify(t('inviteCopied'))).catch(() => notify(url))
                }}
              >
                {t('inviteCopy')}
              </button>
            </li>
          )
        })}
      </ul>
      <button className="btn ghost" type="button" onClick={() => nav('/settings/account')}>{t('tabAccount')}</button>
    </div>
  )
}

function AuditTab() {
  const { t, locale } = useI18n()
  const { notify } = useChat()
  const [events, setEvents] = useState<AuditEvent[]>([])
  useEffect(() => {
    void api.audit().then((data) => setEvents(data.events)).catch((error) => notify(errorText(t, error)))
  }, [notify, t])
  if (!events.length) return <p className="empty">{t('auditEmpty')}</p>
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{t('auditWhen')}</th>
            <th>{t('auditWho')}</th>
            <th>{t('auditWhat')}</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <td>{new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(event.createdAt))}</td>
              <td>{event.actorName || event.agentName || '—'}</td>
              <td>
                <div>{event.summary}</div>
                <small>{event.status}{event.toolName ? ` · ${event.toolName}` : ''}</small>
                <details>
                  <summary>JSON</summary>
                  <pre>{JSON.stringify(event.detail, null, 2)}</pre>
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AccountTab() {
  const { t } = useI18n()
  const { me, refresh, notify } = useChat()
  const nav = useNavigate()
  const [displayName, setDisplayName] = useState(me.displayName)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
    try {
      await api.patchMe({
        displayName,
        ...(newPassword ? { currentPassword, newPassword } : {}),
      })
      setCurrentPassword('')
      setNewPassword('')
      await refresh()
      notify(t('saved'))
    } catch (error) {
      notify(errorText(t, error))
    }
  }

  return (
    <form className="account" onSubmit={save}>
      {me.email.endsWith('@crewly.local') ? <p className="warn">{t('accountDemo')}</p> : null}
      <p className="muted">{me.email} · @{me.handle} · {me.role === 'admin' ? t('admin') : t('member')}</p>
      <label className="field"><span>{t('displayName')}</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label>
      <h2>{t('changePassword')}</h2>
      <label className="field"><span>{t('currentPassword')}</span><input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" /></label>
      <label className="field"><span>{t('newPassword')}</span><input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" /></label>
      <div className="row">
        <button className="btn solid" type="submit">{t('save')}</button>
        <button
          className="btn ghost"
          type="button"
          onClick={() => {
            void api.logout().then(() => nav('/login'))
          }}
        >
          {t('logout')}
        </button>
      </div>
    </form>
  )
}
