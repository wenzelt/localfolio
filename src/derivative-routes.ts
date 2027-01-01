import type { Sql } from 'postgres'
import { InputError } from './input-error'
import { localDate } from './local-date'
import { addTransaction, DuplicateTransactionError } from './ledger-entry'
import { parseCryptoSymbol, quoteCryptoSymbol } from './crypto'
import { quoteSymbol } from './yahoo'
import { refuse, reply } from './route-guard'
import type { Session } from './route-guard'

export type DerivativeRecord = {
  symbol: string
  name: string
  underlyingSymbol: string
  derivativeType: 'KNOCKOUT' | 'FACTOR'
  direction: 'LONG' | 'SHORT'
  strike: string | null
  ratio: string | null
  leverage: string | null
  financingRate: string
  referenceDate: string
  referencePrice: string | null
  currency: 'EUR' | 'USD'
}

type Deps = Session & { sql: Sql; fetch?: typeof fetch; yahooBase?: string }
const recordable = ['EUR', 'USD']

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => reply(status, { error, ...extra })
const unreachable = (provider = 'Yahoo Finance') => fail(502, `${provider} is not reachable right now`)

async function ensureDerivativesTable(sql: Sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS derivatives (
      symbol TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      underlying_symbol TEXT NOT NULL,
      derivative_type TEXT NOT NULL CHECK (derivative_type IN ('KNOCKOUT', 'FACTOR')),
      direction TEXT NOT NULL CHECK (direction IN ('LONG', 'SHORT')),
      strike NUMERIC,
      ratio NUMERIC,
      leverage NUMERIC,
      financing_rate NUMERIC NOT NULL DEFAULT 0,
      reference_date DATE NOT NULL,
      reference_price NUMERIC,
      currency TEXT NOT NULL CHECK (currency IN ('EUR', 'USD')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `
}

export async function readDerivativeBySymbol(sql: Sql, symbol: string): Promise<DerivativeRecord | null> {
  const [{ name }] = await sql`SELECT to_regclass('derivatives') AS name`
  if (name === null) return null
  const rows = await sql`
    SELECT symbol, name, underlying_symbol, derivative_type, direction,
           strike::text, ratio::text, leverage::text, financing_rate::text,
           to_char(reference_date, 'YYYY-MM-DD') AS reference_date,
           reference_price::text, currency
    FROM derivatives
    WHERE symbol = ${symbol.trim().toUpperCase()}
  `
  if (rows.length === 0) return null
  const r = rows[0]
  return {
    symbol: r.symbol as string,
    name: r.name as string,
    underlyingSymbol: r.underlying_symbol as string,
    derivativeType: r.derivative_type as 'KNOCKOUT' | 'FACTOR',
    direction: r.direction as 'LONG' | 'SHORT',
    strike: (r.strike as string | null) ?? null,
    ratio: (r.ratio as string | null) ?? null,
    leverage: (r.leverage as string | null) ?? null,
    financingRate: (r.financing_rate as string) ?? '0',
    referenceDate: r.reference_date as string,
    referencePrice: (r.reference_price as string | null) ?? null,
    currency: r.currency as 'EUR' | 'USD',
  }
}

export async function listDerivativesRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: false })
  if (refused) return refused
  const [{ name }] = await deps.sql`SELECT to_regclass('derivatives') AS name`
  if (name === null) return reply(200, { derivatives: [] })
  const rows = await deps.sql`
    SELECT symbol, name, underlying_symbol, derivative_type, direction,
           strike::text, ratio::text, leverage::text, financing_rate::text,
           to_char(reference_date, 'YYYY-MM-DD') AS reference_date,
           reference_price::text, currency
    FROM derivatives
    ORDER BY symbol
  `
  return reply(200, { derivatives: rows })
}

export async function createDerivativeBuyRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: true })
  if (refused) return refused

  let raw: unknown
  try {
    raw = JSON.parse(await request.text())
  } catch {
    return fail(400, 'The derivative form could not be read')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail(400, 'The derivative form could not be read')
  }
  const body = raw as Record<string, unknown>
  const str = (key: string) => (typeof body[key] === 'string' ? (body[key] as string).trim() : '')

  const accountId = str('accountId')
  const symbol = str('symbol').toUpperCase()
  const name = str('name')
  const underlyingSymbol = str('underlyingSymbol').toUpperCase()
  const derivativeType = str('derivativeType')
  const direction = str('direction')
  const date = str('date')
  const quantity = str('quantity')
  const unitPrice = str('unitPrice')
  const currency = str('currency').toUpperCase()
  const financingRate = str('financingRate') || '0'
  const strike = str('strike') || null
  const ratio = str('ratio') || null
  const leverage = str('leverage') || null
  const fee = str('fee') || undefined
  const comment = str('comment') || undefined
  const force = body.force === true

  if (!accountId || !symbol || !name || !underlyingSymbol || !date || !quantity || !unitPrice) {
    return fail(400, 'Required fields are missing')
  }
  if (derivativeType !== 'KNOCKOUT' && derivativeType !== 'FACTOR') {
    return fail(400, 'derivativeType must be KNOCKOUT or FACTOR')
  }
  if (direction !== 'LONG' && direction !== 'SHORT') {
    return fail(400, 'direction must be LONG or SHORT')
  }
  if (!recordable.includes(currency)) {
    return fail(400, 'Only EUR and USD can be recorded')
  }
  if (date.slice(0, 10) > localDate(deps.now)) {
    return fail(400, 'A buy cannot be dated in the future')
  }
  if (derivativeType === 'KNOCKOUT' && (!strike || !ratio)) {
    return fail(400, 'Strike and ratio are required for Knock-Out derivatives')
  }
  if (derivativeType === 'FACTOR' && !leverage) {
    return fail(400, 'Leverage is required for Factor certificates')
  }

  const isCrypto = parseCryptoSymbol(underlyingSymbol) !== null
  let quote: { currency: string } | null
  if (isCrypto) {
    try {
      quote = await quoteCryptoSymbol(underlyingSymbol, deps.fetch)
    } catch {
      return unreachable('Bitvavo')
    }
    if (quote === null) return fail(400, `${underlyingSymbol} was not found on Bitvavo`)
  } else {
    try {
      quote = await quoteSymbol(underlyingSymbol, deps.fetch, deps.yahooBase)
    } catch {
      return unreachable('Yahoo Finance')
    }
    if (quote === null) return fail(400, `${underlyingSymbol} was not found on Yahoo Finance`)
  }
  if (!recordable.includes(quote.currency)) {
    return fail(400, `${underlyingSymbol} is quoted in ${quote.currency}; only EUR and USD are supported`)
  }

  try {
    await ensureDerivativesTable(deps.sql)
    await deps.sql`
      INSERT INTO derivatives (
        symbol, name, underlying_symbol, derivative_type, direction,
        strike, ratio, leverage, financing_rate, reference_date, reference_price, currency
      )
      VALUES (
        ${symbol}, ${name}, ${underlyingSymbol}, ${derivativeType}, ${direction},
        ${strike}, ${ratio}, ${leverage}, ${financingRate}, ${date}, ${unitPrice}, ${quote.currency}
      )
      ON CONFLICT (symbol) DO UPDATE SET
        name = EXCLUDED.name,
        underlying_symbol = EXCLUDED.underlying_symbol,
        derivative_type = EXCLUDED.derivative_type,
        direction = EXCLUDED.direction,
        strike = EXCLUDED.strike,
        ratio = EXCLUDED.ratio,
        leverage = EXCLUDED.leverage,
        financing_rate = EXCLUDED.financing_rate,
        reference_date = EXCLUDED.reference_date,
        reference_price = EXCLUDED.reference_price,
        currency = EXCLUDED.currency
    `

    const { id } = await addTransaction(deps.sql, {
      accountId,
      type: 'BUY',
      date,
      currency,
      symbol,
      quantity,
      unitPrice,
      fee,
      comment: comment ?? `${derivativeType === 'KNOCKOUT' ? 'Turbo' : 'Factor'} ${direction} on ${underlyingSymbol}`,
      force,
    })

    return reply(201, { id, priced: false })
  } catch (error) {
    if (error instanceof DuplicateTransactionError) return fail(409, error.message, { duplicate: true })
    if (error instanceof InputError) return fail(400, error.message)
    return fail(500, 'The derivative buy could not be saved')
  }
}

const parsePositiveDecimal = (value: string) => {
  const normalized = value.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(normalized) && /[1-9]/.test(normalized) ? normalized : null
}

const parseSignedDecimal = (value: string) => {
  const normalized = value.trim().replace(',', '.')
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? normalized : null
}

export async function updateDerivativeRoute(request: Request, deps: Deps): Promise<Response> {
  const refused = refuse(request, deps, { write: true })
  if (refused) return refused

  let raw: unknown
  try {
    raw = JSON.parse(await request.text())
  } catch {
    return fail(400, 'The update could not be read')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail(400, 'The update could not be read')
  }
  const body = raw as Record<string, unknown>
  const str = (key: string) => (typeof body[key] === 'string' ? (body[key] as string).trim() : '')

  const symbol = str('symbol').toUpperCase()
  if (!symbol) return fail(400, 'Derivative symbol is required')

  const existing = await readDerivativeBySymbol(deps.sql, symbol)
  if (!existing) return fail(404, `Derivative ${symbol} was not found`)

  const name = str('name') || existing.name
  const financingRateRaw = str('financingRate')
  const financingRate = financingRateRaw === '' ? '0' : parseSignedDecimal(financingRateRaw)
  if (financingRate === null) return fail(400, 'Financing rate must be a number')

  const referenceDate = str('referenceDate') || existing.referenceDate
  if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) return fail(400, 'Reference date must be YYYY-MM-DD')

  let strike = existing.strike
  let ratio = existing.ratio
  let leverage = existing.leverage

  if (existing.derivativeType === 'KNOCKOUT') {
    const parsedStrike = parsePositiveDecimal(str('strike'))
    const parsedRatio = parsePositiveDecimal(str('ratio'))
    if (!parsedStrike) return fail(400, 'Strike must be greater than zero')
    if (!parsedRatio) return fail(400, 'Ratio must be greater than zero')
    strike = parsedStrike
    ratio = parsedRatio
  } else {
    const parsedLeverage = parsePositiveDecimal(str('leverage'))
    if (!parsedLeverage) return fail(400, 'Leverage must be greater than zero')
    leverage = parsedLeverage
  }

  try {
    await deps.sql`
      UPDATE derivatives
      SET name = ${name},
          strike = ${strike},
          ratio = ${ratio},
          leverage = ${leverage},
          financing_rate = ${financingRate},
          reference_date = ${referenceDate}
      WHERE symbol = ${symbol}
    `
    await deps.sql`
      INSERT INTO security_names (symbol, name)
      VALUES (${symbol}, ${name})
      ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name
    `
    return reply(200, { updated: true, symbol })
  } catch {
    return fail(500, 'The derivative settings could not be updated')
  }
}