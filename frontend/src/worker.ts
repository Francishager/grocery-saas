interface Env {
  API_ORIGIN: string
  APPLE_TEAM_ID?: string
  IOS_APP_BUNDLE_ID?: string
  ASSETS: { fetch(request: Request): Promise<Response> }
}

// Enforced CSP for the SPA document. Hash covers the inline manifest script in index.html.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'sha256-kxLb56iN4IzK+FGkBQjiK91MfhmLYekMHLpP273mMNA=' 'sha256-IoC6asgA3cvBcu1gY3S2sVeFxNs2JyE241AMcZawjaY=' https://apis.google.com https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' https://core.jibusales.app https://grocery-saas-production-e339.up.railway.app https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://api.cloudinary.com",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'self' https://www.youtube.com https://player.vimeo.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('Strict-Transport-Security', 'max-age=31536000')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('X-Permitted-Cross-Domain-Policies', 'none')
  const contentType = headers.get('content-type') || ''
  if (contentType.toLowerCase().includes('text/html')) {
    headers.set('Content-Security-Policy', APP_CSP)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestUrl = new URL(request.url)
    if (requestUrl.pathname === '/.well-known/apple-app-site-association') {
      const teamId = (env.APPLE_TEAM_ID || '').trim()
      const bundleId = (env.IOS_APP_BUNDLE_ID || 'com.jibusales.app').trim()
      if (teamId && /^[A-Z0-9]{10}$/.test(teamId) && /^[A-Za-z0-9.-]+$/.test(bundleId)) {
        return withSecurityHeaders(Response.json({
          applinks: {},
          webcredentials: { apps: [`${teamId}.${bundleId}`] },
        }, { headers: { 'Cache-Control': 'public, max-age=3600' } }))
      }
      return withSecurityHeaders(Response.json({ error: 'Apple app association is not configured.' }, { status: 503 }))
    }
    if (requestUrl.pathname !== '/api' && !requestUrl.pathname.startsWith('/api/')) {
      const hostname = requestUrl.hostname.toLowerCase()
      const isAppHost = hostname === 'core.jibusales.app'
        || hostname === 'app.jibusales.app'
        || hostname === 'jibusales.jibusales00.workers.dev'
        || hostname === 'grocery-saas.grocerysaas.workers.dev'
      const appOrigin = 'https://core.jibusales.app'
      const isAppAsset = /^\/(assets|img|\.well-known)\//.test(requestUrl.pathname)
        || /\.[a-z0-9]+$/i.test(requestUrl.pathname)
      const isMarketingPath = requestUrl.pathname === '/'
        || /^\/(features|solutions(?:\/[^/]+)?|pricing|about|contact|book-a-demo)$/.test(requestUrl.pathname)
        || /^\/(ghana|zambia|south-africa|malawi|morocco)(?:\/(?:fr|ar))?\/?$/.test(requestUrl.pathname)

      if (hostname === 'app.jibusales.app' && !isMarketingPath) {
        return withSecurityHeaders(Response.redirect(`${appOrigin}${requestUrl.pathname}${requestUrl.search}`, 302))
      }
      if (isAppHost && isMarketingPath && requestUrl.pathname !== '/') {
        return withSecurityHeaders(Response.redirect(`https://jibusales.app${requestUrl.pathname}${requestUrl.search}`, 302))
      }
      if (isAppHost && requestUrl.pathname === '/') {
        return withSecurityHeaders(Response.redirect(`${appOrigin}/login${requestUrl.search}`, 302))
      }
      if (!isAppHost && (requestUrl.pathname === '/login' || requestUrl.pathname === '/tenant/login')) {
        return withSecurityHeaders(Response.redirect(`${appOrigin}/login${requestUrl.search}`, 302))
      }
      if (!isAppHost && !isMarketingPath && !isAppAsset) {
        return withSecurityHeaders(Response.redirect(`${appOrigin}${requestUrl.pathname}${requestUrl.search}`, 302))
      }

      // Fetching the asset root lets Cloudflare return its SPA shell without redirecting.
      const assetPath = isAppHost && !isAppAsset ? '/' : requestUrl.pathname
      const assetRequest = assetPath === requestUrl.pathname
        ? request
        : new Request(new URL(assetPath, request.url), request)
      const response = await env.ASSETS.fetch(assetRequest)
      const contentType = response.headers.get('content-type') || ''
      if (isAppAsset && (response.status === 404 || contentType.toLowerCase().includes('text/html'))) {
        return withSecurityHeaders(new Response('Asset not found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        }))
      }
      if (!isAppAsset && isAppHost && contentType.toLowerCase().includes('text/html')) {
        const headers = new Headers(response.headers)
        headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
        return withSecurityHeaders(new Response(response.body, { status: response.status, statusText: response.statusText, headers }))
      }
      return withSecurityHeaders(response)
    }

    const apiUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, `${env.API_ORIGIN.replace(/\/$/, '')}/`)
    try {
      const upstreamRequest = new Request(apiUrl, request)
      upstreamRequest.headers.delete('cookie')
      return withSecurityHeaders(await fetch(upstreamRequest))
    } catch (error) {
      console.error('API proxy upstream request failed', error)
      return withSecurityHeaders(Response.json(
        { message: 'The service is temporarily unavailable. Please try again shortly.' },
        { status: 503, headers: { 'x-jibusales-proxy-error': 'upstream-unreachable' } },
      ))
    }
  },
}
