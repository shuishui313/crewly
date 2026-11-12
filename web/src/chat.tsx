import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, connectWs, mergeMessages } from './api'
import { avatarBackground } from './avatar'
import { ApprovalCard, Steps } from './cards'
import { errorText, useI18n } from './i18n'
import { Markdown } from './markdown'
import { Icon } from './icons'
import { Settings } from './settings'
import type { Agent, Bootstrap, Channel, Message, User } from './types'

type ChatContextValue = Bootstrap & {
  preview: boolean
  channels: Channel[]
  refresh: () => Promise<void>
  notify: (text: string) => void
  setNavOpen: (open: boolean) => void
}

const ChatContext = createContext<ChatContextValue | null>(null)

export function useChat() {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('chat')
  return ctx
}

export function ChatProvider({ initial, reload, preview, children }: { initial: Bootstrap; reload: () => Promise<void>; preview: boolean; children: ReactNode }) {
  const { locale, t } = useI18n()
  const workspaceLabel = locale === 'zh' ? '团队工作区' : 'Team workspace'
  const previewLabel = locale === 'zh' ? '交互预览' : 'Interactive preview'
  const [toast, setToast] = useState<string | null>(null)
  const [navOpen, setNavOpen] = useState(false)
  const notify = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast((current) => (current === text ? null : current)), 2800)
  }
  const value = useMemo(
    () => ({ ...initial, preview, refresh: reload, notify, setNavOpen }),
    [initial, preview, reload],
  )
  return (
    <ChatContext.Provider value={value}>
      <div className={navOpen ? 'shell nav-open' : 'shell'}>
        <header className="workspace-bar">
          <div className="workspace-brand"><span className="mark"><Icon name="logo" /></span><strong>Crewly</strong></div>
          <span className="workspace-divider" />
          <span className="workspace-name">{workspaceLabel}</span>
          {preview || initial.mockMode ? <span className="preview-mode"><i />{preview ? previewLabel : t('demoBadge')}</span> : null}
        </header>
        {children}
        {navOpen ? <button className="scrim" aria-label="close" onClick={() => setNavOpen(false)} /> : null}
        {toast ? <div className="toast" role="status">{toast}</div> : null}
      </div>
    </ChatContext.Provider>
  )
}

export function Shell() {
  const location = useLocation()
  const { setNavOpen } = useChat()
  useEffect(() => setNavOpen(false), [location.pathname, setNavOpen])
  return (
    <>
      <Sidebar />
      <main className="main">
        <Routes>
          <Route index element={<HomeRedirect />} />
          <Route path="c/:channelId" element={<ChannelView />} />
          <Route path="settings/:tab" element={<Settings />} />
          <Route path="*" element={<HomeRedirect />} />
        </Routes>
      </main>
    </>
  )
}

function HomeRedirect() {
  const { channels } = useChat()
  const nav = useNavigate()
  useEffect(() => {
    if (channels[0]) nav(`/c/${channels[0].id}`, { replace: true })
  }, [channels, nav])
  const { t } = useI18n()
  return <div className="empty">{t('noChannels')}</div>
}

function Sidebar() {
  const { t, locale, setLocale } = useI18n()
  const { me, channels, agents, refresh, notify } = useChat()
  const nav = useNavigate()
  const [modal, setModal] = useState<'channel' | 'dm' | null>(null)
  const publicChannels = channels.filter((channel) => channel.kind === 'channel')
  const dms = channels.filter((channel) => channel.kind === 'dm')

  async function openDm(body: { userId?: string; agentId?: string }) {
    try {
      const { channel } = await api.createDm(body)
      await refresh()
      setModal(null)
      nav(`/c/${channel.id}`)
    } catch (error) {
      notify(errorText(t, error))
    }
  }

  return (
    <aside className="sidebar">
      <div className="side-content">
        <div className="side-section">
          <p className="side-label">{t('channels')}</p>
          <button className="side-icon" type="button" title={t('newChannel')} aria-label={t('newChannel')} onClick={() => setModal('channel')}><Icon name="plus" /></button>
        </div>
        <nav aria-label={t('channels')}>
          {publicChannels.map((channel) => (
            <NavLink key={channel.id} to={`/c/${channel.id}`} className="side-link">
              <Icon name="hash" /><span>{channel.name}</span>
              {channel.pendingCount > 0 ? <em className="badge">{channel.pendingCount}</em> : null}
            </NavLink>
          ))}
        </nav>
        <div className="side-section"><p className="side-label">{t('agents')}</p></div>
        <nav aria-label={t('agents')}>
          {agents.filter((agent) => agent.enabled).map((agent) => (
            <button key={agent.id} className="side-link" type="button" onClick={() => void openDm({ agentId: agent.id })}>
              <span className="avatar sm agent-avatar">{agent.avatarEmoji}</span>
              <span>{agent.name}</span>
              <small>@{agent.handle}</small>
            </button>
          ))}
        </nav>
        <div className="side-section">
          <p className="side-label">{t('direct')}</p>
          <button className="side-icon" type="button" title={t('newDm')} aria-label={t('newDm')} onClick={() => setModal('dm')}><Icon name="plus" /></button>
        </div>
        <nav aria-label={t('direct')}>
          {dms.map((channel) => (
            <NavLink key={channel.id} to={`/c/${channel.id}`} className="side-link">
              <Icon name="chat" /><span>{channel.name}</span>
              {channel.pendingCount > 0 ? <em className="badge">{channel.pendingCount}</em> : null}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="side-footer">
        <NavLink to={me.role === 'admin' ? '/settings/agents' : '/settings/account'} className="side-link"><Icon name="settings" />{t('settings')}</NavLink>
        <div className="profile">
          <span className="avatar sm" style={{ background: avatarBackground(me.id) }}>{me.displayName.slice(0, 1)}</span>
          <div className="profile-name"><strong>{me.displayName}</strong><small>{me.role === 'admin' ? t('admin') : t('member')}</small></div>
          <div className="lang" aria-label={t('language')}>
            <button type="button" aria-pressed={locale === 'zh'} onClick={() => setLocale('zh', true)}>中</button>
            <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en', true)}>EN</button>
          </div>
        </div>
      </div>
      {modal === 'channel' ? <ChannelModal onClose={() => setModal(null)} /> : null}
      {modal === 'dm' ? <DmModal onClose={() => setModal(null)} onPick={openDm} /> : null}
    </aside>
  )
}

function ChannelModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const { refresh, notify } = useChat()
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [slug, setSlug] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    try {
      const { channel } = await api.createChannel({ name, description, slug: slug || undefined })
      await refresh()
      onClose()
      nav(`/c/${channel.id}`)
    } catch (error) {
      notify(errorText(t, error))
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={submit}>
        <h2>{t('newChannel')}</h2>
        <label className="field"><span>{t('channelName')}</span><input value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label className="field"><span>{t('channelDesc')}</span><input value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label className="field"><span>{t('channelSlug')}</span><input value={slug} onChange={(event) => setSlug(event.target.value)} /></label>
        <div className="row">
          <button className="btn solid" type="submit">{t('create')}</button>
          <button className="btn ghost" type="button" onClick={onClose}>{t('cancel')}</button>
        </div>
      </form>
    </div>
  )
}

function DmModal({ onClose, onPick }: { onClose: () => void; onPick: (body: { userId?: string; agentId?: string }) => void }) {
  const { t } = useI18n()
  const { users, agents, me } = useChat()
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <h2>{t('newDm')}</h2>
        <p className="muted">{t('pickPerson')}</p>
        <div className="pick-list">
          {agents.filter((agent) => agent.enabled).map((agent) => (
            <button key={agent.id} type="button" onClick={() => onPick({ agentId: agent.id })}>
              <span className="avatar sm" style={{ background: avatarBackground(agent.id) }}>{agent.avatarEmoji}</span>
              {agent.name} <small>@{agent.handle}</small>
            </button>
          ))}
          {users.filter((user) => user.id !== me.id).map((user) => (
            <button key={user.id} type="button" onClick={() => onPick({ userId: user.id })}>
              <span className="avatar sm" style={{ background: avatarBackground(user.id) }}>{user.displayName.slice(0, 1)}</span>
              {user.displayName} <small>@{user.handle}</small>
            </button>
          ))}
        </div>
        <button className="btn ghost" type="button" onClick={onClose}>{t('close')}</button>
      </div>
    </div>
  )
}

function ChannelView() {
  const { channelId = '' } = useParams()
  const { t, locale } = useI18n()
  const { channels, agents, users, me, mockMode, model, preview, refresh, notify, setNavOpen } = useChat()
  const channel = channels.find((item) => item.id === channelId)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const inChannelAgents = agents.filter((agent) => agent.enabled && (agent.channelIds.includes(channelId) || channel?.peers.some((peer) => peer.id === agent.id)))
  const detailsLabel = locale === 'zh' ? '会话详情' : 'Conversation details'
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [threadOpen, setThreadOpen] = useState<Record<string, boolean>>({})
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const box = useRef<HTMLTextAreaElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const channelRef = useRef(channelId)
  channelRef.current = channelId
  const loadSeq = useRef(0)

  async function reload() {
    const seq = ++loadSeq.current
    const data = await api.messages(channelId)
    if (seq !== loadSeq.current || channelRef.current !== channelId) return
    setMessages(data.messages)
  }

  useEffect(() => {
    setMessages([])
    setReplyTo(null)
    stick.current = true
    void reload().catch((error) => notify(errorText(t, error)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId])

  useEffect(() => {
    return connectWs((event) => {
      if (event.type === 'channels.changed') {
        void refresh()
        return
      }
      if (event.message.channelId !== channelRef.current) return
      setMessages((prev) => mergeMessages(prev, [event.message]))
    })
  }, [refresh])

  const running = messages.some((message) => message.metadata.status === 'running')
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      void api.messages(channelRef.current).then((data) => {
        if (channelRef.current === channelId) setMessages((prev) => mergeMessages(prev, data.messages))
      }).catch(() => undefined)
    }, 1500)
    return () => window.clearInterval(timer)
  }, [running, channelId])

  useEffect(() => {
    const el = stream.current
    if (!el || !stick.current) return
    el.scrollTop = el.scrollHeight
  }, [messages])

  useEffect(() => {
    const pending = document.querySelector('[data-pending="true"]')
    pending?.scrollIntoView({ block: 'nearest' })
  }, [messages.map((message) => (message.kind === 'approval' && message.metadata.status === 'pending' ? message.id : '')).join()])

  const people = useMemo(() => {
    const inChannel = agents.filter((agent) => agent.enabled && (agent.channelIds.includes(channelId) || channel?.peers.some((peer) => peer.id === agent.id)))
    const humans = users.map((user) => ({ handle: user.handle, name: user.displayName, kind: 'user' as const }))
    return [
      ...inChannel.map((agent) => ({ handle: agent.handle, name: agent.name, kind: 'agent' as const })),
      ...humans,
    ]
  }, [agents, users, channelId, channel])

  const choices = mention
    ? people.filter((person) => person.handle.includes(mention.query) || person.name.toLowerCase().includes(mention.query)).slice(0, 6)
    : []

  function syncMention(text: string, caret: number) {
    const slice = text.slice(0, caret)
    const match = slice.match(/@([a-zA-Z0-9_]*)$/)
    setMention(match ? { query: match[1].toLowerCase(), start: caret - match[0].length } : null)
    setMentionIndex(0)
  }

  function applyMention(handle: string) {
    if (!mention || !box.current) return
    const caret = box.current.selectionStart
    const next = `${draft.slice(0, mention.start)}@${handle} ${draft.slice(caret)}`
    setDraft(next)
    setMention(null)
    requestAnimationFrame(() => {
      const pos = mention.start + handle.length + 2
      box.current?.focus()
      box.current?.setSelectionRange(pos, pos)
    })
  }

  function insertMention(handle?: string) {
    const textarea = box.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const lead = start > 0 && !/\s/.test(draft[start - 1]!) ? ' ' : ''
    const token = handle ? `@${handle} ` : '@'
    const next = draft.slice(0, start) + lead + token + draft.slice(end)
    const caret = start + lead.length + token.length
    setDraft(next)
    syncMention(next, caret)
    requestAnimationFrame(() => {
      textarea.focus()
      textarea.setSelectionRange(caret, caret)
    })
  }

  async function send() {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      const result = await api.postMessage(channelId, { body: text, threadRootId: replyTo })
      setDraft('')
      setReplyTo(null)
      setMention(null)
      setMessages((prev) => mergeMessages(prev, [result.message]))
      const fresh = await api.messages(channelId)
      setMessages((prev) => mergeMessages(prev, fresh.messages))
      stick.current = true
    } catch (error) {
      notify(errorText(t, error))
    } finally {
      setSending(false)
    }
  }

  const roots = messages.filter((message) => !message.threadRootId)
  const byRoot = new Map<string, Message[]>()
  for (const message of messages) {
    if (!message.threadRootId) continue
    const list = byRoot.get(message.threadRootId) || []
    list.push(message)
    byRoot.set(message.threadRootId, list)
  }
  const replyTarget = replyTo ? messages.find((message) => message.id === replyTo) : null

  return (
    <>
      <header className="chat-head">
        <button className="icon-btn" type="button" onClick={() => setNavOpen(true)} aria-label={t('menu')}><Icon name="menu" /></button>
        <span className="channel-symbol"><Icon name={channel?.kind === 'dm' ? 'chat' : 'hash'} /></span>
        <div className="channel-title">
          <h1>{channel?.name || '…'}</h1>
          {channel?.description || model ? <p>{channel?.description || model}</p> : null}
        </div>
        <button className="details-button" type="button" aria-label={detailsLabel} aria-expanded={detailsOpen} aria-controls="channel-details" onClick={() => setDetailsOpen(!detailsOpen)}><Icon name="panel" /><span>{detailsLabel}</span></button>
      </header>
      <div className={detailsOpen ? 'chat-layout has-details' : 'chat-layout'}>
        <section className="conversation" aria-label={channel?.name}>
          <div
            className="stream"
            data-testid="message-list"
            ref={stream}
            onScroll={(event) => {
              const el = event.currentTarget
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90
            }}
          >
            <div className="stream-inner">
            {roots.length === 0 ? <div className="empty">{t('emptyChannel')}</div> : null}
            {roots.map((root, index) => {
              const replies = byRoot.get(root.id) || []
              const auto = replies.some((reply) => reply.authorType === 'agent' || reply.kind === 'approval')
              const pending = replies.some((reply) => reply.kind === 'approval' && reply.metadata.status === 'pending')
              const open = pending || (threadOpen[root.id] ?? auto)
              const prev = roots[index - 1]
              const showDay = !prev || dayKey(prev.createdAt) !== dayKey(root.createdAt)
              return (
                <div key={root.id}>
                  {showDay ? <div className="day-chip">{dayLabel(root.createdAt, locale, t('today'), t('yesterday'))}</div> : null}
                  <MessageView message={root} users={users} agents={agents} onReply={() => { setReplyTo(root.id); box.current?.focus() }} />
                  {replies.length > 0 && !pending ? (
                    <button
                      className="thread-toggle"
                      type="button"
                      onClick={() => setThreadOpen((current) => ({ ...current, [root.id]: !open }))}
                    >
                      {open ? t('collapse') : `${replies.length} ${t('replies')}`}
                    </button>
                  ) : null}
                  {open ? (
                    <div className="replies">
                      {replies.map((reply) => (
                        <MessageView key={reply.id} message={reply} users={users} agents={agents} me={me} notify={notify} onDone={async () => {
                          const fresh = await api.messages(channelId)
                          setMessages((prev) => mergeMessages(prev, fresh.messages))
                          await refresh()
                        }} onReply={() => { setReplyTo(root.id); box.current?.focus() }} />
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
            </div>
          </div>
          <div className="composer-dock">
            <div className="composer-inner">
            {replyTarget ? (
              <div className="replying">
                <span>{t('replying')} · {snippet(replyTarget.body)}</span>
                <button type="button" onClick={() => setReplyTo(null)}>{t('cancelReply')}</button>
              </div>
            ) : null}
            {choices.length > 0 ? (
              <div className="mention-menu" role="listbox">
                {choices.map((choice, index) => (
                  <button key={choice.handle} type="button" className={index === mentionIndex ? 'active' : ''} onMouseDown={(event) => { event.preventDefault(); applyMention(choice.handle) }}>
                    @{choice.handle} <small>{choice.name}</small>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="composer">
              <textarea
                aria-label={t('composerPlaceholder')}
                ref={box}
                data-testid="composer"
                rows={1}
                placeholder={t('composerPlaceholder')}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value)
                  syncMention(event.target.value, event.target.selectionStart)
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Escape' && choices.length) {
                    setMention(null)
                    return
                  }
                  if (choices.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault()
                    setMentionIndex((current) => (event.key === 'ArrowDown' ? (current + 1) % choices.length : (current + choices.length - 1) % choices.length))
                    return
                  }
                  if (choices.length && event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    applyMention(choices[Math.min(mentionIndex, choices.length - 1)]!.handle)
                    return
                  }
                  if (event.key === 'Enter' && !event.shiftKey && !window.matchMedia('(max-width: 860px)').matches) {
                    event.preventDefault()
                    void send()
                  }
                }}
              />
              <button
                className="mention-button"
                type="button"
                aria-label={locale === 'zh' ? '提及成员或代理' : 'Mention a person or agent'}
                onClick={() => insertMention()}
              ><Icon name="at" /></button>
              <button
                className="btn solid send-button"
                type="button"
                aria-label={t('send')}
                title={t('send')}
                data-testid="send"
                disabled={sending || !draft.trim()}
                onClick={() => void send()}
              ><Icon name="send" /></button>
            </div>
            </div>
          </div>
        </section>
        {detailsOpen ? (
          <aside className="details-panel" id="channel-details" aria-label={detailsLabel}>
            <div className="details-head"><h2>{detailsLabel}</h2><button className="side-icon" aria-label={t('close')} type="button" onClick={() => setDetailsOpen(false)}><Icon name="close" /></button></div>
            <div className="details-section">
              <h3>{locale === 'zh' ? '会话中的代理' : 'Agents in this conversation'}</h3>
              {inChannelAgents.length === 0 ? <p className="muted">{locale === 'zh' ? '此会话暂无代理。' : 'There are no agents in this conversation.'}</p> : null}
              {inChannelAgents.map((agent) => (
                <div className="agent-card" key={agent.id}>
                  <div className="agent-identity">
                    <span className="avatar agent-avatar">{agent.avatarEmoji}</span>
                    <div><strong>{agent.name}</strong><small>@{agent.handle}</small></div>
                  </div>
                  <button className="agent-mention" type="button" onClick={() => {
                    insertMention(agent.handle)
                    if (window.matchMedia('(max-width: 1119px)').matches) setDetailsOpen(false)
                  }}><Icon name="at" />{locale === 'zh' ? '提及代理' : 'Mention agent'}</button>
                </div>
              ))}
            </div>
            {mockMode ? <div className="details-section preview-notice" data-testid="mock-banner"><Icon name="info" /><div><strong>{preview ? (locale === 'zh' ? '演示数据' : 'Sample data') : t('demoBadge')}</strong><p>{preview ? (locale === 'zh' ? '消息、代理回复和审批仅在此预览中模拟。' : 'Messages, agent replies and approvals are simulated in this preview.') : t('mockBanner')}</p></div></div> : null}
          </aside>
        ) : null}
      </div>
    </>
  )
}

function MessageView({
  message,
  users,
  agents,
  me,
  notify,
  onReply,
  onDone,
}: {
  message: Message
  users: User[]
  agents: Agent[]
  me?: User
  notify?: (text: string) => void
  onReply: () => void
  onDone?: () => Promise<void>
}) {
  const { t, locale } = useI18n()
  if (message.kind === 'system' || message.authorType === 'system') {
    return <div className="system-msg">{message.body}</div>
  }
  const agent = agents.find((item) => item.id === message.authorId)
  const user = users.find((item) => item.id === message.authorId)
  const name = message.authorType === 'agent' ? agent?.name || message.metadata.agentName || 'Agent' : user?.displayName || '…'
  const steps = message.metadata.steps || []
  return (
    <article className={`msg ${message.authorType} ${message.kind === 'approval' ? 'msg-approval' : ''}`}>
      {message.authorType === 'agent' ? (
        <span className="avatar agent-avatar">{agent?.avatarEmoji || '✦'}</span>
      ) : (
        <span className="avatar" style={{ background: avatarBackground(user?.id || name) }}>{(user?.displayName || '?').slice(0, 1)}</span>
      )}
      <div className="msg-body">
        <header>
          <strong>{name}</strong>
          {message.authorType === 'agent' ? <em>@{agent?.handle}</em> : user ? <em>@{user.handle}</em> : null}
          {message.metadata.mock ? <span className="pill">{t('demoBadge')}</span> : null}
          {message.metadata.status === 'running' ? <span className="pill work">{t('working')}</span> : null}
          <time>{clock(message.createdAt, locale)}</time>
          <button type="button" className="reply-btn" aria-label={t('reply')} title={t('reply')} onClick={onReply}><Icon name="reply" /></button>
        </header>
        {message.kind === 'approval' && me && notify && onDone ? (
          <ApprovalCard message={message} me={me} agent={agent} notify={notify} onDone={onDone} />
        ) : (
          <>
            {steps.length > 0 ? <Steps steps={steps} /> : null}
            {message.body ? <Markdown text={message.body} /> : message.metadata.status === 'running' ? <p className="thinking">…</p> : null}
          </>
        )}
      </div>
    </article>
  )
}

function dayKey(iso: string) {
  const date = new Date(iso)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function dayLabel(iso: string, locale: string, today: string, yesterday: string) {
  const date = new Date(iso)
  const now = new Date()
  const y = new Date()
  y.setDate(now.getDate() - 1)
  if (dayKey(iso) === dayKey(now.toISOString())) return today
  if (dayKey(iso) === dayKey(y.toISOString())) return yesterday
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { month: 'long', day: 'numeric' }).format(date)
}

function clock(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

function snippet(text: string) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 72 ? `${flat.slice(0, 71)}…` : flat
}
