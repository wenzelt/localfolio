import { cookies } from 'next/headers'
import { refreshPortfolioRoute } from '../../../src/refresh-route'
import { reply } from '../../../src/route-guard'
import { authenticated, sameOrigin } from '../../../src/web-auth'

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return reply(403, { error: 'Forbidden' })
  }

  const jar = await cookies()
  const now = Date.now()
  const secret = process.env.SESSION_SECRET ?? ''
  if (!authenticated(jar.toString(), secret, now)) {
    return reply(401, { error: 'Unauthorized' })
  }

  const workerUrl = process.env.WORKER_REFRESH_URL ?? 'http://worker-refresh:8081/refresh'

  return refreshPortfolioRoute(request, {
    secret,
    now,
    triggerRefresh: async () => {
      const response = await fetch(workerUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(180_000),
      })
      const body = (await response.json().catch(() => null)) as
        | { ok?: boolean; summary?: string; error?: string }
        | null

      if (!response.ok) {
        return { ok: false, summary: body?.error ?? `Worker returned HTTP ${response.status}` }
      }
      return { ok: body?.ok !== false, summary: body?.summary ?? 'Prices updated' }
    },
  })
}