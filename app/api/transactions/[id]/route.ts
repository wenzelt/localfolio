import postgres from 'postgres'
import { buyDeps } from '../../../../src/buy-deps'
import { deleteTransactionRoute } from '../../../../src/transaction-routes'

export const dynamic = 'force-dynamic'
const sql = postgres(process.env.DATABASE_URL ?? '')

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return deleteTransactionRoute(request, { ...buyDeps(), sql }, id)
}