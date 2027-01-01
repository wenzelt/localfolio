import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { listAccountSummaries } from '../../src/accounts'
import { readDerivativeBySymbol } from '../../src/derivative-routes'
import { DerivativeView } from '../../src/derivative-view'
import { localDate } from '../../src/local-date'
import { openReadOnly } from '../../src/valuation-cli'
import { authenticated } from '../../src/web-auth'

export const dynamic = 'force-dynamic'

const sql = openReadOnly(process.env.DATABASE_URL ?? '')

export default async function DerivativesPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; symbol?: string }>
}) {
  const jar = await cookies()
  if (!authenticated(jar.toString(), process.env.SESSION_SECRET ?? '', Date.now())) redirect('/login')
  const { account, symbol } = await searchParams
  const accounts = await listAccountSummaries(sql)
  const existing = symbol ? await readDerivativeBySymbol(sql, symbol) : null
  return <DerivativeView accounts={accounts} today={localDate(Date.now())} account={account} existing={existing} />
}