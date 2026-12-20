import type { Sql } from 'postgres'
import { add, decimalToFraction, divide, formatFraction, multiply, subtract } from './fraction'
import type { Fraction } from './fraction'
import { readRateHistory } from './fx-cache'
import { readLedger, tradesOf } from './ledger-store'
import { latest } from './performance'
import type { RateRow } from './performance'
import { readPriceHistory } from './price-history'
import type { HistoricalPrice } from './price-history'

// One position per symbol: it does not matter which account holds it, so the accounts are only named.
export type DailyMovementItem = {
  accountNames: string[]
  symbol: string
  currentPrice: string | null
  value: string | null
  change: string | null
  changePercent: string | null
  observedOn: string | null
  previousOn: string | null
}
type MovementTrade = { accountId: string; symbol: string; type: 'BUY' | 'SELL'; quantity: string; date: string }

const dayMilliseconds = 86_400_000
const maxGapDays = 7
const zero = decimalToFraction('0')
const hundred = decimalToFraction('100')

const gapInDays = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMilliseconds

// Newest bar vs the bar before it, in the quote currency. A missing, distant, zero or
// differently denominated reference gives null rather than a misleading 0.
export function dailyMovement(
  input: { accounts: { id: string; name: string }[]; trades: MovementTrade[]; prices: HistoricalPrice[]; rates: RateRow[] },
  asOf: string,
): DailyMovementItem[] {
  const rates = input.rates.map((rate) => ({ date: rate.date, eurPerUsd: decimalToFraction(rate.eurPerUsd) })).sort((a, b) => a.date.localeCompare(b.date))
  const barsBySymbol = new Map<string, (HistoricalPrice & { date: string })[]>()
  for (const price of input.prices) {
    if (price.observedOn > asOf) continue
    barsBySymbol.set(price.symbol, [...(barsBySymbol.get(price.symbol) ?? []), { ...price, date: price.observedOn }])
  }
  for (const bars of barsBySymbol.values()) bars.sort((a, b) => a.observedOn.localeCompare(b.observedOn))

  const held = new Map<string, Fraction>()
  for (const trade of input.trades) {
    if (trade.date.slice(0, 10) > asOf) continue
    const key = JSON.stringify([trade.accountId, trade.symbol])
    const quantity = decimalToFraction(trade.quantity)
    held.set(key, trade.type === 'BUY' ? add(held.get(key) ?? zero, quantity) : subtract(held.get(key) ?? zero, quantity))
  }

  // Each account is still checked on its own, so a sale beyond one account's holding is never hidden by another account's shares.
  const holdings = new Map<string, { accountNames: string[]; quantity: Fraction }>()
  for (const account of input.accounts) {
    for (const symbol of new Set(input.trades.filter((trade) => trade.accountId === account.id).map((trade) => trade.symbol))) {
      const quantity = held.get(JSON.stringify([account.id, symbol])) ?? zero
      if (quantity.numerator < 0n) throw new Error('Sold more than held')
      if (quantity.numerator === 0n) continue
      const entry = holdings.get(symbol) ?? { accountNames: [], quantity: zero }
      holdings.set(symbol, { accountNames: [...entry.accountNames, account.name], quantity: add(entry.quantity, quantity) })
    }
  }

  return [...holdings.keys()].sort().flatMap((symbol): DailyMovementItem[] => {
    const holding = holdings.get(symbol)
    if (holding === undefined) return []
    const { accountNames, quantity } = holding
    const identity = { accountNames, symbol }
    const bars = barsBySymbol.get(symbol) ?? []
    const newest = latest(bars, asOf)
    if (newest === undefined) {
      return [{ ...identity, currentPrice: null, value: null, change: null, changePercent: null, observedOn: null, previousOn: null }]
    }
    const close = decimalToFraction(newest.close)
    const rate = newest.currency === 'EUR' ? decimalToFraction('1') : latest(rates, asOf)?.eurPerUsd
    const previous = bars[bars.indexOf(newest) - 1]
    const reference = previous && gapInDays(previous.observedOn, newest.observedOn) <= maxGapDays && previous.currency === newest.currency ? previous : undefined
    const base = reference && decimalToFraction(reference.close)
    // The previous close is valued at the rate of its own day, as the chart values that day.
    const baseRate = reference && (reference.currency === 'EUR' ? decimalToFraction('1') : latest(rates, reference.observedOn)?.eurPerUsd)
    const unitEur = rate === undefined ? null : multiply(close, rate)
    return [{
      ...identity,
      currentPrice: unitEur === null ? null : formatFraction(unitEur),
      value: unitEur === null ? null : formatFraction(multiply(quantity, unitEur)),
      // The session's gain in EUR, including what the exchange rate did to the previous close, so it matches the chart.
      change: unitEur === null || base === undefined || baseRate === undefined || base.numerator === 0n ? null
        : formatFraction(multiply(quantity, subtract(unitEur, multiply(base, baseRate)))),
      changePercent: base === undefined || base.numerator === 0n ? null : formatFraction(multiply(divide(subtract(close, base), base), hundred)),
      observedOn: newest.observedOn,
      previousOn: reference?.observedOn ?? null,
    }]
  })
}

export async function readDailyMovement(sql: Sql, asOf: string, accountFilter?: string | string[]): Promise<DailyMovementItem[]> {
  const ledger = await readLedger(sql)
  const allowed = accountFilter === undefined
    ? null
    : new Set(Array.isArray(accountFilter) ? accountFilter : [accountFilter])
  const included = ledger.accounts.filter((account) => !account.isExcluded && (allowed === null || allowed.has(account.id)))
  const ids = new Set(included.map((account) => account.id))
  const trades = tradesOf(ledger.activities).filter((trade) => ids.has(trade.accountId))
  if (trades.length === 0) return []
  const prices = await readPriceHistory(sql, [...new Set(trades.map((trade) => trade.symbol))], asOf)
  const rates = await readRateHistory(sql, asOf)
  return dailyMovement({ accounts: included.map(({ id, name }) => ({ id, name })), trades, prices, rates }, asOf)
}