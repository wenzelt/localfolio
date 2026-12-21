import type { Sql } from 'postgres'
import { InputError } from './input-error'
import { localDate } from './local-date'
import { addTransaction, DuplicateTransactionError, hasCachedPrice } from './ledger-entry'
import { parseCryptoSymbol, quoteCryptoSymbol, searchCryptoSymbols } from './crypto'
import { quoteSymbol, searchSymbols } from './yahoo'
import { refuse, reply } from './route-guard'
import type { Session } from './route-guard'

type Deps = Session & { fetch?: typeof fetch; yahooBase?: string }
const recordable = ['EUR', 'USD']

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => reply(status, { error, ...extra })
const unreachable = (provider = 'Yahoo Finance') => fail(502, `${provider} is not reachable right now`)

// Messages from the Yahoo client that describe the person's input rather than an outage.
const inputProblem = (error: unknown) => error instanceof Error && /^(Search text is too long|Invalid symbol)/.test(error.message)

export async function searchSymbolsRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: false })
  if (refused) return refused
  const query = new URL(request.url).searchParams.get('q') ?? ''
  const cryptoMatches = searchCryptoSymbols(query)
  try {
    const yahooMatches = await searchSymbols(query, deps.fetch, deps.yahooBase)
    const seen = new Set(cryptoMatches.map((item) => item.symbol))
    const matches = [...cryptoMatches, ...yahooMatches.filter((item) => !seen.has(item.symbol))]
    return reply(200, { matches })
  } catch (error) {
    if (cryptoMatches.length > 0) return reply(200, { matches: cryptoMatches })
    return inputProblem(error) ? fail(400, (error as Error).message) : unreachable()
  }
}

export async function quoteSymbolRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: false })
  if (refused) return refused
  const symbol = new URL(request.url).searchParams.get('symbol') ?? ''
  if (parseCryptoSymbol(symbol) !== null) {
    try {
      const quote = await quoteCryptoSymbol(symbol, deps.fetch)
      if (quote === null) return fail(404, `${symbol} was not found on CoinGecko`)
      return reply(200, { ...quote, supported: recordable.includes(quote.currency) })
    } catch {
      return unreachable('CoinGecko')
    }
  }
  try {
    const quote = await quoteSymbol(symbol, deps.fetch, deps.yahooBase)
    if (quote === null) return fail(404, `${symbol} was not found on Yahoo Finance`)
    return reply(200, { ...quote, supported: recordable.includes(quote.currency) })
  } catch (error) {
    return inputProblem(error) ? fail(400, (error as Error).message) : unreachable()
  }
}

const required = ['accountId', 'symbol', 'date', 'quantity', 'unitPrice', 'currency'] as const
const optional = ['fee', 'comment'] as const

function parseBuy(text: string) {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const fields = body as Record<string, unknown>
  if (required.some((name) => typeof fields[name] !== 'string')) return null
  if (optional.some((name) => fields[name] !== undefined && typeof fields[name] !== 'string')) return null
  if (fields.force !== undefined && typeof fields.force !== 'boolean') return null
  return fields as Record<(typeof required)[number], string> & { fee?: string; comment?: string; force?: boolean }
}

export async function createBuy(request: Request, deps: Deps & { sql: Sql }): Promise<Response> {
  const refused = refuse(request, deps, { write: true })
  if (refused) return refused
  const buy = parseBuy(await request.text())
  if (buy === null) return fail(400, 'The buy form could not be read')
  const symbol = buy.symbol.trim().toUpperCase()
  if (buy.date.slice(0, 10) > localDate(deps.now)) return fail(400, 'A buy cannot be dated in the future')

  const isCrypto = parseCryptoSymbol(symbol) !== null
  let quote: { currency: string } | null
  if (isCrypto) {
    try {
      quote = await quoteCryptoSymbol(symbol, deps.fetch)
    } catch {
      return unreachable('CoinGecko')
    }
    if (quote === null) return fail(400, `${symbol} was not found on CoinGecko`)
  } else {
    // Checked against Yahoo again here, so a mistyped or forged symbol cannot create a position the worker could never price.
    try {
      quote = await quoteSymbol(symbol, deps.fetch, deps.yahooBase)
    } catch (error) {
      return inputProblem(error) ? fail(400, (error as Error).message) : unreachable()
    }
    if (quote === null) return fail(400, `${symbol} was not found on Yahoo Finance`)
  }

  if (!recordable.includes(quote.currency)) return fail(400, `${symbol} is quoted in ${quote.currency}; only EUR and USD can be recorded`)
  try {
    const { id } = await addTransaction(deps.sql, {
      accountId: buy.accountId, type: 'BUY', date: buy.date, currency: buy.currency, symbol,
      quantity: buy.quantity, unitPrice: buy.unitPrice, fee: buy.fee, comment: buy.comment, force: buy.force,
    })
    return reply(201, { id, priced: await hasCachedPrice(deps.sql, symbol) })
  } catch (error) {
    if (error instanceof DuplicateTransactionError) return fail(409, error.message, { duplicate: true })
    if (error instanceof InputError) return fail(400, error.message)
    return fail(500, 'The buy could not be saved')
  }
}