import { useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { api, ApiError } from './api'
import { LoginPage, RegisterPage } from './auth'
import { ChatProvider, Shell } from './chat'
import { useI18n } from './i18n'
import type { Bootstrap } from './types'

export function App({ Router = BrowserRouter, preview = false }: { Router?: typeof BrowserRouter; preview?: boolean } = {}) {
  return (
    <Router>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/invite/:token" element={<RegisterPage />} />
        <Route path="/*" element={<RequireAuth preview={preview} />} />
      </Routes>
    </Router>
  )
}

function RequireAuth({ preview }: { preview: boolean }) {
  const [boot, setBoot] = useState<Bootstrap | null>(null)
  const [failed, setFailed] = useState(false)
  const nav = useNavigate()
  const { t } = useI18n()
  const load = useCallback(async () => {
    try {
      setBoot(await api.bootstrap())
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) nav('/login')
      else setFailed(true)
    }
  }, [nav])

  useEffect(() => {
    void load()
  }, [load])

  if (failed) return <div className="boot">{t('err.internal')}</div>
  if (!boot) return <div className="boot">Crewly</div>
  return (
    <ChatProvider initial={boot} reload={load} preview={preview}>
      <Shell />
    </ChatProvider>
  )
}
