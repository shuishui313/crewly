import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { App } from '../web/src/App'
import { I18nProvider } from '../web/src/i18n'
import '../web/src/styles.css'
import '../web/src/workspace.css'

createRoot(document.getElementById('root')!).render(
  <I18nProvider><App Router={HashRouter} preview /></I18nProvider>,
)
