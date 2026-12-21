import { refuse, reply } from './route-guard'
import type { Session } from './route-guard'

type Deps = Session & {
  triggerRefresh?: () => Promise<{ ok: boolean; summary: string }>
}

const COOLDOWN_MS = 60_000
let lastStartedAt = 0
let inFlight: Promise<{ ok: boolean; summary: string }> | null = null

export async function refreshPortfolioRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: true })
  if (refused) return refused

  if (inFlight) {
    return reply(409, { error: 'A refresh is already running.' })
  }

  const now = Date.now()
  if (now - lastStartedAt < COOLDOWN_MS) {
    const retryAfterSec = Math.ceil((COOLDOWN_MS - (now - lastStartedAt)) / 1000)
    return reply(429, { error: `Please wait ${retryAfterSec}s before refreshing again.` })
  }

  if (!deps.triggerRefresh) {
    return reply(501, { error: 'Refresh runner is not configured in this environment.' })
  }

  lastStartedAt = now
  inFlight = deps.triggerRefresh().finally(() => {
    inFlight = null
  })

  try {
    const result = await inFlight
    return reply(result.ok ? 200 : 502, {
      ok: result.ok,
      summary: result.summary,
      refreshedAt: new Date().toISOString(),
    })
  } catch (error) {
    return reply(500, { error: error instanceof Error ? error.message : 'Refresh failed' })
  }
}