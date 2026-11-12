import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError } from './api'
import { errorText, useI18n } from './i18n'

export function LoginPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [setup, setSetup] = useState(false)
  const [demo, setDemo] = useState<{ email: string; password: string } | null>(null)

  useEffect(() => {
    void api.bootstrap().then(() => nav('/')).catch(() => undefined)
    void api.meta().then((meta) => {
      setSetup(meta.setupRequired)
      setDemo(meta.demo)
    }).catch(() => undefined)
  }, [nav])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.login(email, password)
      nav('/')
    } catch (err) {
      setError(errorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame>
      <form onSubmit={submit}>
        <h1>{t('login')}</h1>
        {demo ? <p className="warn">{t('demoOn')}</p> : null}
        <Field label={t('email')} value={email} onChange={setEmail} type="email" autoComplete="username" />
        <Field label={t('password')} value={password} onChange={setPassword} type="password" autoComplete="current-password" />
        {error ? <p className="form-error">{error}</p> : null}
        <button className="btn solid wide" disabled={busy} type="submit">{t('submitLogin')}</button>
        {demo ? (
          <button
            className="btn ghost wide"
            type="button"
            onClick={() => {
              setEmail(demo.email)
              setPassword(demo.password)
            }}
          >
            {t('demoFill')}
          </button>
        ) : null}
        {setup ? <Link to="/register">{t('noAccount')}</Link> : <p className="muted">{t('needInvite')}</p>}
      </form>
    </AuthFrame>
  )
}

export function RegisterPage() {
  const { t, locale } = useI18n()
  const { token } = useParams()
  const nav = useNavigate()
  const [setup, setSetup] = useState<boolean | null>(null)
  const [form, setForm] = useState({ email: '', password: '', displayName: '', handle: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.meta().then((meta) => setSetup(meta.setupRequired)).catch(() => setSetup(false))
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.register({ ...form, inviteToken: token, locale })
      nav('/')
    } catch (err) {
      setError(errorText(t, err instanceof ApiError ? err : err))
    } finally {
      setBusy(false)
    }
  }

  const locked = setup === false && !token

  return (
    <AuthFrame>
      <form onSubmit={submit}>
        <h1>{t('register')}</h1>
        {setup ? <p className="hint">{t('firstUser')}</p> : null}
        {locked ? <p className="warn">{t('needInvite')}</p> : null}
        <Field label={t('displayName')} value={form.displayName} onChange={(displayName) => setForm({ ...form, displayName })} />
        <Field label={t('handle')} value={form.handle} onChange={(handle) => setForm({ ...form, handle })} hint={t('handleHint')} autoComplete="username" />
        <Field label={t('email')} value={form.email} onChange={(email) => setForm({ ...form, email })} type="email" />
        <Field label={t('password')} value={form.password} onChange={(password) => setForm({ ...form, password })} type="password" autoComplete="new-password" />
        {error ? <p className="form-error">{error}</p> : null}
        <button className="btn solid wide" disabled={busy || locked} type="submit">{t('submitRegister')}</button>
        <Link to="/login">{t('hasAccount')}</Link>
      </form>
    </AuthFrame>
  )
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  const { t, locale, setLocale } = useI18n()
  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="brand">Crewly</div>
        <h2>{t('heroTitle')}</h2>
        <ul>
          <li>{t('hero1')}</li>
          <li>{t('hero2')}</li>
          <li>{t('hero3')}</li>
        </ul>
      </section>
      <section className="auth-panel">
        <div className="lang">
          <button type="button" aria-pressed={locale === 'zh'} onClick={() => setLocale('zh')}>中文</button>
          <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>EN</button>
        </div>
        {children}
      </section>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  hint,
  autoComplete,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  hint?: string
  autoComplete?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input value={value} type={type} autoComplete={autoComplete} onChange={(event) => onChange(event.target.value)} required />
      {hint ? <small>{hint}</small> : null}
    </label>
  )
}
