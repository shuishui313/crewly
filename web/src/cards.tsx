import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Icon } from './icons'
import { errorText, useI18n, type CopyKey } from './i18n'
import type { Agent, Message, Step, User } from './types'

export function toolLabel(name: string, t: (key: CopyKey) => string) {
  const key = `tool.${name}` as CopyKey
  return t(key) || name
}

export function HoldButton({ label, hint, confirmText, disabled, onConfirm }: { label: string; hint: string; confirmText: string; disabled?: boolean; onConfirm: () => void }) {
  const [progress, setProgress] = useState(0)
  const [reduce, setReduce] = useState(false)
  const startRef = useRef<number | null>(null)
  const raf = useRef(0)
  const done = useRef(false)
  const duration = 560

  useEffect(() => {
    setReduce(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [])

  function cancel() {
    cancelAnimationFrame(raf.current)
    startRef.current = null
    if (!done.current) setProgress(0)
  }

  function frame(now: number) {
    if (startRef.current == null) return
    const next = Math.min(1, (now - startRef.current) / duration)
    setProgress(next)
    if (next >= 1) {
      if (!done.current) {
        done.current = true
        navigator.vibrate?.(12)
        onConfirm()
      }
      return
    }
    raf.current = requestAnimationFrame(frame)
  }

  function begin() {
    if (disabled) return
    done.current = false
    startRef.current = performance.now()
    raf.current = requestAnimationFrame(frame)
  }

  if (reduce) {
    return (
      <button
        type="button"
        className="btn solid"
        data-testid="approve-hold"
        disabled={disabled}
        onClick={() => {
          if (window.confirm(confirmText)) onConfirm()
        }}
      >
        {label}
      </button>
    )
  }

  return (
    <button
      type="button"
      className="hold"
      data-testid="approve-hold"
      disabled={disabled}
      aria-describedby="hold-hint"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        begin()
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
          event.preventDefault()
          begin()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') cancel()
      }}
    >
      <span className="hold-fill" style={{ transform: `scaleX(${progress})` }} />
      <span className="hold-label">{label}</span>
      <span id="hold-hint" className="sr">{hint}</span>
    </button>
  )
}

export function Steps({ steps }: { steps: Step[] }) {
  const { t } = useI18n()
  if (!steps.length) return null
  return (
    <ol className="steps" aria-label={t('steps')}>
      {steps.map((step) => (
        <li key={step.id} data-status={step.status}>
          <span className="step-mark" aria-hidden />
          <span>
            <strong>{toolLabel(step.tool, t)}</strong>
            <em>{t(`step.${step.status}` as CopyKey)}</em>
            {step.detail ? <small>{step.detail}</small> : null}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function ApprovalCard({
  message,
  me,
  agent,
  onDone,
  notify,
}: {
  message: Message
  me: User
  agent?: Agent
  onDone: () => Promise<void>
  notify: (text: string) => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const meta = message.metadata
  const args = meta.arguments || {}
  const status = meta.status || 'pending'
  const allowed =
    me.role === 'admin' ||
    agent?.approverPolicy === 'any_member' ||
    (agent?.approverPolicy === 'specific' && agent.approverIds.includes(me.id))

  async function act(kind: 'approve' | 'deny') {
    if (!meta.approvalId) return
    setBusy(true)
    try {
      if (kind === 'approve') await api.approve(meta.approvalId)
      else await api.deny(meta.approvalId, note)
      await onDone()
    } catch (error) {
      notify(errorText(t, error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="ticket" data-testid="approval-card" data-pending={status === 'pending' ? 'true' : 'false'}>
      <header className="ticket-header">
        <span className="approval-symbol"><Icon name="shield" /></span>
        <div><p>{status === 'pending' ? t('approvalEyebrow') : status === 'approved' ? t('approvedLine') : t('deniedLine')}</p>
        <h3>{toolLabel(String(meta.tool || ''), t)}</h3></div>
      </header>
      <p className="why">
        <span>{t('approvalWhy')}</span>
        {meta.reason || '—'}
      </p>
      <details className="params">
        <summary>{t('approvalParams')}</summary>
        <dl>
          {Object.entries(args).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
            </div>
          ))}
        </dl>
      </details>
      {status === 'pending' && allowed ? (
        <div className="ticket-actions">
          <label className="note">
            {t('note')}
            <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
          </label>
          <button type="button" className="btn ghost" data-testid="deny" disabled={busy} onClick={() => void act('deny')}>
            {t('notNow')}
          </button>
          <HoldButton label={t('holdApprove')} hint={t('holdHint')} confirmText={t('approveConfirm')} disabled={busy} onConfirm={() => void act('approve')} />
        </div>
      ) : null}
      {status === 'pending' && !allowed ? <p className="muted">{t('err.forbidden')}</p> : null}
      {status !== 'pending' ? (
        <p className={`decision ${status}`}>
          {status === 'approved' ? t('approvedLine') : t('deniedLine')}
          {meta.decidedByName ? ` · ${t('by')} ${meta.decidedByName}` : ''}
          {meta.decisionNote ? ` · ${meta.decisionNote}` : ''}
        </p>
      ) : null}
    </article>
  )
}
