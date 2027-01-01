import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { listAccountSummaries } from '../src/accounts'
import { combineAccountPositions, combinePositions, readPositionReport } from '../src/positions'
import { readRateHistory } from '../src/fx-cache'
import { withCash } from '../src/cash'
import { readDailyMovement } from '../src/daily-movement'
import { readSecurityNames } from '../src/security-names'
import { readCountryCompositions } from '../src/country-cache'
import { readDerivativeBySymbol } from '../src/derivative-routes'
import { Dashboard } from '../src/dashboard'
import { readPerformanceReport } from '../src/performance-report'
import { openReadOnly } from '../src/valuation-cli'
import { PreferenceSync } from '../src/preference-sync'
import { parseTheme } from '../src/theme-choice'
import { resolveViewPreferences } from '../src/view-preferences'
import { authenticated } from '../src/web-auth'
import { localDate } from '../src/local-date'
import { decimalToFraction, divide, formatFraction, multiply, signedDecimalToFraction, subtract } from '../src/fraction'
import type { PositionHoldingRow } from '../src/positions-table'
import type { PositionTransactionRow } from '../src/position-transactions'

export const dynamic = 'force-dynamic'
const sql = openReadOnly(process.env.DATABASE_URL ?? '')
const hundred = decimalToFraction('100')

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; hide?: string; account?: string; accounts?: string; symbol?: string }>
}) {
  const jar = await cookies()
  if (!authenticated(jar.toString(), process.env.SESSION_SECRET ?? '', Date.now())) redirect('/login')
  const { period, hide, account, accounts: accountsParam, symbol } = await searchParams
  const view = resolveViewPreferences({ period, hide }, jar.toString())
  const asOf = localDate(Date.now())
  const names = await readSecurityNames(sql)
  const rates = await readRateHistory(sql, asOf)
  const accounts = await listAccountSummaries(sql)

  let selectedAccountIds: string[] = []
  if (accountsParam !== undefined) {
    const tokens = accountsParam.split(',').map((item) => item.trim()).filter(Boolean)
    if (tokens.length === 0) notFound()
    const resolved = tokens.map((token) => accounts.find((item) => item.id === token || item.name === token))
    if (resolved.some((item) => item === undefined)) notFound()
    selectedAccountIds = [...new Set(resolved.map((item) => item!.id))]
  } else if (account !== undefined) {
    const match = accounts.find((item) => item.id === account || item.name === account)
    if (!match) notFound()
    selectedAccountIds = [match.id]
  }

  const rawFavorite = jar.get('lf_favorite_accounts')?.value ?? ''
  const validAccountIds = new Set(accounts.map((item) => item.id))
  const favoriteAccountIds = [...new Set(
    rawFavorite
      .split(',')
      .map((item) => item.trim())
      .filter((id) => validAccountIds.has(id)),
  )]

  const rawPositions = await readPositionReport(sql, rates)
  const scopedPositions = (selectedAccountIds.length > 0
    ? combineAccountPositions(rawPositions, selectedAccountIds)
    : combinePositions(rawPositions)
  ).map((item) => ({ ...item, name: names[item.symbol] ?? null }))

  const isSymbolScoped = symbol !== undefined
  const position = isSymbolScoped ? scopedPositions.find((holding) => holding.symbol === symbol) : undefined
  if (isSymbolScoped && !position) notFound()

  const derivative = position ? await readDerivativeBySymbol(sql, position.symbol) : null
  const positionTransactions: PositionTransactionRow[] = position
    ? (await sql`
        SELECT t.id::text,
               to_char(t.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
               a.name AS account_name,
               t.type,
               coalesce(t.quantity::text, '') AS quantity,
               coalesce(t.unit_price::text, '') AS unit_price,
               coalesce(t.fee::text, '0') AS fee,
               t.currency,
               t.comment
        FROM transactions t
        JOIN accounts a ON a.id = t.account_id
        WHERE t.symbol = ${position.symbol}
          AND NOT a.is_excluded
          ${selectedAccountIds.length > 0 ? sql`AND t.account_id IN ${sql(selectedAccountIds)}` : sql``}
        ORDER BY t.occurred_at DESC, t.seq DESC
      `).map((row) => ({
        id: row.id as string,
        date: row.date as string,
        accountName: row.account_name as string,
        type: row.type as string,
        quantity: row.quantity as string,
        unitPrice: row.unit_price as string,
        fee: row.fee as string,
        currency: row.currency as string,
        comment: (row.comment as string | null) ?? null,
      }))
    : []

  const reportScope = position
    ? { symbol: position.symbol, ...(selectedAccountIds.length > 0 ? { accountIds: selectedAccountIds } : {}) }
    : selectedAccountIds.length > 0
      ? { accountIds: selectedAccountIds }
      : undefined

  const report = await readPerformanceReport(sql, asOf, view.period, reportScope)
  const isOverview = !position && selectedAccountIds.length === 0

  const rawDaily = position
    ? []
    : (await readDailyMovement(sql, asOf, selectedAccountIds.length > 0 ? selectedAccountIds : undefined)).map((item) => ({
        ...item,
        name: names[item.symbol] ?? null,
      }))
  const daily = isOverview ? withCash(rawDaily) : rawDaily

  const movementBySymbol = new Map(rawDaily.map((item) => [item.symbol, item]))
  const holdings: PositionHoldingRow[] = position
    ? []
    : scopedPositions
        .filter((item) => item.status !== 'calculated' || Number(item.quantity) > 0)
        .map((item) => {
          const move = movementBySymbol.get(item.symbol)
          if (item.status !== 'calculated') {
            return {
              symbol: item.symbol,
              name: item.name,
              status: 'historical-fx-required',
              quantity: null,
              averageCost: null,
              invested: null,
              nativeInvested: null,
              currentPrice: move?.currentPrice ?? null,
              value: move?.value ?? null,
              pnl: null,
              pnlPercent: null,
              dailyChangePercent: move?.changePercent ?? null,
              observedOn: move?.observedOn ?? null,
            }
          }
          const investedFrac = signedDecimalToFraction(item.invested)
          const valueFrac = move?.value !== null && move?.value !== undefined ? signedDecimalToFraction(move.value) : null
          const pnlFrac = valueFrac !== null ? subtract(valueFrac, investedFrac) : null
          const pnlPercent = pnlFrac !== null && investedFrac.numerator > 0n
            ? formatFraction(multiply(divide(pnlFrac, investedFrac), hundred))
            : null
          return {
            symbol: item.symbol,
            name: item.name,
            status: 'calculated',
            quantity: item.quantity,
            averageCost: item.averageCost,
            invested: item.invested,
            nativeInvested: item.nativeInvested ?? null,
            currentPrice: move?.currentPrice ?? null,
            value: move?.value ?? null,
            pnl: pnlFrac === null ? null : formatFraction(pnlFrac),
            pnlPercent,
            dailyChangePercent: move?.changePercent ?? null,
            observedOn: move?.observedOn ?? null,
          }
        })

  return <>
    <PreferenceSync period={view.period} hidden={view.hidden} />
    <Dashboard
      report={report}
      hidden={view.hidden}
      theme={parseTheme(jar.toString())}
      position={position}
      derivative={derivative}
      positionTransactions={positionTransactions}
      daily={daily}
      holdings={holdings}
      countries={!position ? await readCountryCompositions(sql) : {}}
      accounts={accounts.map((item) => ({ id: item.id, name: item.name }))}
      selectedAccountIds={selectedAccountIds}
      favoriteAccountIds={favoriteAccountIds}
    />
  </>
}