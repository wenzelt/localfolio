export type CryptoAsset = {
  ticker: string
  name: string
}

export const CRYPTO_ASSETS: CryptoAsset[] = [
  { ticker: 'BTC', name: 'Bitcoin' },
  { ticker: 'ETH', name: 'Ethereum' },
  { ticker: 'SOL', name: 'Solana' },
  { ticker: 'ALGO', name: 'Algorand' },
  { ticker: 'SUI', name: 'Sui' },
  { ticker: 'XLM', name: 'Stellar' },
  { ticker: 'HYPE', name: 'Hyperliquid' },
  { ticker: 'AVAX', name: 'Avalanche' },
  { ticker: 'ADA', name: 'Cardano' },
  { ticker: 'XRP', name: 'XRP' },
  { ticker: 'DOGE', name: 'Dogecoin' },
]

export type CryptoMatch = {
  symbol: string
  name: string
  exchange: string
  type: string
}

export type CryptoQuote = {
  symbol: string
  currency: 'EUR' | 'USD'
  price: string | null
  name: string
}

export function parseCryptoSymbol(symbol: string): { asset: CryptoAsset; currency: 'EUR'; normalized: string } | null {
  const cleaned = symbol.trim().toUpperCase()
  const suffix = '-EUR'
  if (cleaned.endsWith(suffix) && cleaned.length > suffix.length) {
    const base = cleaned.slice(0, -suffix.length)
    const asset = CRYPTO_ASSETS.find((item) => item.ticker === base)
    if (asset) return { asset, currency: 'EUR', normalized: `${asset.ticker}-EUR` }
  }
  return null
}

export function searchCryptoSymbols(query: string): CryptoMatch[] {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []

  const results: CryptoMatch[] = []
  for (const asset of CRYPTO_ASSETS) {
    const tickerLower = asset.ticker.toLowerCase()
    const nameLower = asset.name.toLowerCase()
    const symbol = `${asset.ticker}-EUR`
    const symbolLower = symbol.toLowerCase()
    if (
      symbolLower.includes(q) ||
      tickerLower.includes(q) ||
      nameLower.includes(q) ||
      q === 'crypto' ||
      q === 'krypto'
    ) {
      results.push({
        symbol,
        name: `${asset.name} (EUR)`,
        exchange: 'Bitvavo',
        type: 'CRYPTO',
      })
    }
  }
  return results
}

export async function quoteCryptoSymbol(symbol: string, fetchImpl: typeof fetch = fetch): Promise<CryptoQuote | null> {
  const parsed = parseCryptoSymbol(symbol)
  if (!parsed) return null

  const url = `https://api.bitvavo.com/v2/ticker/price?market=${encodeURIComponent(parsed.normalized)}`
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'localfolio-web/1.0',
    },
  })
  if (!response.ok) throw new Error(`Bitvavo returned HTTP ${response.status}`)

  const body = (await response.json()) as { market?: string; price?: string } | Array<{ market?: string; price?: string }>
  const rawPrice = Array.isArray(body)
    ? body.find((entry) => entry.market === parsed.normalized)?.price
    : body?.price
  const parsedPrice = typeof rawPrice === 'string' || typeof rawPrice === 'number' ? Number(rawPrice) : NaN
  const price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? String(rawPrice) : null

  return {
    symbol: parsed.normalized,
    currency: parsed.currency,
    price,
    name: `${parsed.asset.name} (${parsed.currency})`,
  }
}