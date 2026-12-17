import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { JWTAuthProvider } from './contexts/JWTAuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { LanguageProvider } from './contexts/LanguageContext'
import { getApiBaseUrl } from './lib/apiConfig'
import { installClientErrorReporting } from './lib/clientErrorReporter'
import { installTouchKeyboardAssist } from './lib/touchKeyboard'
import { notifyPwaUpdateAvailable, setPwaUpdateServiceWorker } from './lib/pwaUpdateState'
import './lib/utils'
import './index.css'

const API_URL = getApiBaseUrl()
const isAppRoute = ['core.jibusales.app', 'app.jibusales.app'].includes(window.location.hostname) || window.location.pathname.startsWith('/tenant/')
if (isAppRoute && import.meta.env.PROD) installClientErrorReporting()
if (isAppRoute) {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    const reloadKey = 'jibusales:stale-chunk-reload-at'
    try {
      const previousReload = Number(sessionStorage.getItem(reloadKey) || 0)
      if (Date.now() - previousReload > 30_000) {
        sessionStorage.setItem(reloadKey, String(Date.now()))
        window.location.reload()
      }
    } catch {
      window.location.reload()
    }
  })
  window.setTimeout(() => {
    try { sessionStorage.removeItem('jibusales:stale-chunk-reload-at') } catch { /* Storage may be unavailable. */ }
  }, 30_000)
}
if (isAppRoute) {
  document.title = 'JibuSales Business'
  document.querySelector('meta[name="description"]')?.setAttribute('content', 'Manage sales, inventory, customers, payments and business records with JibuSales.')
  document.querySelector('meta[name="keywords"]')?.remove()
  document.querySelector('link[rel="canonical"]')?.remove()
  document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]').forEach(meta => meta.remove())
  let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]')
  if (!robots) {
    robots = document.createElement('meta')
    robots.name = 'robots'
    document.head.appendChild(robots)
  }
  robots.content = 'noindex, nofollow'
}
const updateServiceWorker = isAppRoute ? registerSW({
  immediate: true,
  onNeedRefresh: notifyPwaUpdateAvailable,
  onNeedReload: () => window.location.reload(),
  onRegisteredSW: (_serviceWorkerUrl, registration) => {
    if (!registration) return
    const checkForUpdates = () => {
      if (navigator.onLine && document.visibilityState === 'visible') void registration.update().catch(() => undefined)
    }
    if (registration.waiting && navigator.serviceWorker.controller) notifyPwaUpdateAvailable()
    checkForUpdates()
    window.setInterval(checkForUpdates, 5 * 60 * 1000)
    window.addEventListener('focus', checkForUpdates)
    document.addEventListener('visibilitychange', checkForUpdates)
    window.addEventListener('online', checkForUpdates)
  },
  onRegisterError: (error) => console.warn('JibuSales app update checks could not start:', error),
}) : async () => undefined
setPwaUpdateServiceWorker(updateServiceWorker)
installTouchKeyboardAssist()

if ('serviceWorker' in navigator) {
  if (!isAppRoute) {
    void navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(
      registrations.filter(registration => new URL(registration.scope).pathname === '/').map(registration => registration.unregister()),
    )).catch(() => undefined)
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <JWTAuthProvider apiEndpoint={`${API_URL}/api/auth`}>
        <BrowserRouter>
          <ThemeProvider>
            <LanguageProvider><App /></LanguageProvider>
          </ThemeProvider>
        </BrowserRouter>
      </JWTAuthProvider>
    </AppErrorBoundary>
  </StrictMode>,
)
