import type { Sql } from 'postgres'
import { refuse, reply } from './route-guard'
import type { Session } from './route-guard'

type Deps = Session & { sql: Sql }
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function deleteTransactionRoute(request: Request, deps: Deps, id: string): Promise<Response> {
  const refused = refuse(request, deps, { write: true })
  if (refused) return refused

  if (!uuidPattern.test(id)) {
    return reply(400, { error: 'Invalid transaction ID' })
  }

  try {
    const removed = await deps.sql`
      DELETE FROM transactions
      WHERE id = ${id}
      RETURNING id
    `
    if (removed.length === 0) {
      return reply(404, { error: 'Transaction not found' })
    }
    return reply(200, { deleted: true, id })
  } catch {
    return reply(500, { error: 'The transaction could not be deleted' })
  }
}