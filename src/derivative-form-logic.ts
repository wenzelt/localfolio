export type DerivativeType = 'KNOCKOUT' | 'FACTOR'
export type DerivativeDirection = 'LONG' | 'SHORT'

export type DerivativeFields = {
  accountId: string
  symbol: string
  name: string
  underlyingSymbol: string
  derivativeType: DerivativeType
  direction: DerivativeDirection
  strike: string
  ratio: string
  leverage: string
  financingRate: string
  date: string
  quantity: string
  unitPrice: string
  currency: string
  fee: string
  comment: string
}

export type DerivativeBody = {
  accountId: string
  symbol: string
  name: string
  underlyingSymbol: string
  derivativeType: DerivativeType
  direction: DerivativeDirection
  strike?: string
  ratio?: string
  leverage?: string
  financingRate: string
  date: string
  quantity: string
  unitPrice: string
  currency: string
  fee?: string
  comment?: string
  force?: true
}

export type DerivativeRequest = { ok: true; body: DerivativeBody } | { ok: false; error: string }

const decimal = (text: string) => {
  const value = text.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(value) ? value : null
}

const signedDecimal = (text: string) => {
  const value = text.trim().replace(',', '.')
  return /^-?\d+(?:\.\d+)?$/.test(value) ? value : null
}

const positive = (value: string | null): value is string => value !== null && /[1-9]/.test(value)

export function previewKnockout(input: {
  underlyingPrice: number | null
  strike: string
  ratio: string
  direction: DerivativeDirection
}): { price: number | null; leverage: number | null; knockedOut: boolean } {
  if (input.underlyingPrice === null || !Number.isFinite(input.underlyingPrice) || input.underlyingPrice <= 0) {
    return { price: null, leverage: null, knockedOut: false }
  }
  const s = Number(input.strike.trim().replace(',', '.'))
  const r = Number(input.ratio.trim().replace(',', '.'))
  if (!Number.isFinite(s) || s <= 0 || !Number.isFinite(r) || r <= 0) {
    return { price: null, leverage: null, knockedOut: false }
  }
  const diff = input.direction === 'LONG' ? input.underlyingPrice - s : s - input.underlyingPrice
  if (diff <= 0) {
    return { price: 0, leverage: null, knockedOut: true }
  }
  const price = diff * r
  const leverage = (input.underlyingPrice * r) / price
  return { price, leverage, knockedOut: false }
}

export function derivativeRequest(fields: DerivativeFields, today: string, force = false): DerivativeRequest {
  const fail = (error: string): DerivativeRequest => ({ ok: false, error })

  const symbol = fields.symbol.trim().toUpperCase()
  const name = fields.name.trim()
  const underlyingSymbol = fields.underlyingSymbol.trim().toUpperCase()
  const quantity = decimal(fields.quantity)
  const unitPrice = decimal(fields.unitPrice)
  const fee = decimal(fields.fee)
  const financingRate = fields.financingRate.trim() === '' ? '0' : signedDecimal(fields.financingRate)

  if (fields.accountId === '') return fail('Choose an account')
  if (underlyingSymbol === '') return fail('Search for an underlying symbol and pick it from the list')
  if (symbol === '' || !/^[A-Z0-9._-]{2,32}$/.test(symbol)) {
    return fail('Enter a valid ISIN or symbol (letters, numbers, ., -, _)')
  }
  if (symbol === underlyingSymbol) return fail('Derivative symbol must differ from the underlying symbol')
  if (name === '') return fail('Enter a display name for the derivative')
  if (fields.date === '') return fail('Enter the date of the purchase')
  if (fields.date > today) return fail('A buy cannot be dated in the future')
  if (!positive(quantity)) return fail('Enter a quantity greater than zero')
  if (!positive(unitPrice)) return fail('Enter the purchase price per unit (> 0)')
  if (fields.fee.trim() !== '' && fee === null) return fail('Enter the fee as a number, or leave it empty')
  if (financingRate === null) return fail('Enter financing costs (% p.a.) as a number, or leave empty')
  if (fields.currency !== 'EUR' && fields.currency !== 'USD') return fail('Only EUR and USD can be recorded')

  let strike: string | undefined
  let ratio: string | undefined
  let leverage: string | undefined

  if (fields.derivativeType === 'KNOCKOUT') {
    const parsedStrike = decimal(fields.strike)
    const parsedRatio = decimal(fields.ratio)
    if (!positive(parsedStrike)) return fail('Enter a strike price greater than zero')
    if (!positive(parsedRatio)) return fail('Enter a ratio greater than zero (e.g. 0.1 or 0.01)')
    strike = parsedStrike
    ratio = parsedRatio
  } else {
    const parsedLeverage = decimal(fields.leverage)
    if (!positive(parsedLeverage)) return fail('Enter a leverage factor greater than zero (e.g. 3)')
    leverage = parsedLeverage
  }

  const comment = fields.comment.trim()
  return {
    ok: true,
    body: {
      accountId: fields.accountId,
      symbol,
      name,
      underlyingSymbol,
      derivativeType: fields.derivativeType,
      direction: fields.direction,
      ...(strike ? { strike } : {}),
      ...(ratio ? { ratio } : {}),
      ...(leverage ? { leverage } : {}),
      financingRate,
      date: fields.date,
      quantity,
      unitPrice,
      currency: fields.currency,
      ...(fee === null ? {} : { fee }),
      ...(comment === '' ? {} : { comment }),
      ...(force ? { force: true as const } : {}),
    },
  }
}