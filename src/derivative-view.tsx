'use client'

import { useRouter } from 'next/navigation'
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { debounce, latestOnly, submitOutcome } from './buy-form-logic'
import {
  type DerivativeDirection,
  type DerivativeFields,
  type DerivativeType,
  derivativeRequest,
  previewKnockout,
} from './derivative-form-logic'
import type { DerivativeRecord } from './derivative-routes'

type Account = { id: string; name: string; currency: string; comment: string | null }
type Match = { symbol: string; name: string; exchange: string; type: string }
type Quote = { symbol: string; currency: string; price: string | null; name: string | null; supported: boolean }

const minimumSearch = 2
const pause = 250

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url)
  return { status: response.status, body: await response.json().catch(() => null) }
}

const messageOf = (body: unknown, fallback: string) =>
  typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
    ? (body as { error: string }).error
    : fallback

export function DerivativeView({
  accounts,
  today,
  account,
  existing,
}: {
  accounts: Account[]
  today: string
  account?: string
  existing?: DerivativeRecord | null
}) {
  return (
    <main>
      <header>
        <a href="/" className="brand">
          <span>Localfolio</span>
        </a>
        <div className="actions">
          <a className="back" href="/buy">
            Add buy
          </a>
          <a className="back" href="/">
            Back to portfolio
          </a>
        </div>
      </header>
      <section className="card buy">
        <h1>{existing ? `Buy more ${existing.symbol}` : 'Add a derivative'}</h1>
        {accounts.length === 0 ? (
          <p>
            No account yet. <a href="/accounts">Add an account</a> first, then come back here.
          </p>
        ) : (
          <DerivativeForm accounts={accounts} today={today} account={account} existing={existing} />
        )}
      </section>
    </main>
  )
}

function DerivativeForm({
  accounts,
  today,
  account,
  existing,
}: {
  accounts: Account[]
  today: string
  account?: string
  existing?: DerivativeRecord | null
}) {
  const router = useRouter()
  const defaultAccount =
    accounts.find((candidate) => candidate.id === account) ?? (accounts.length === 1 ? accounts[0] : undefined)

  const [fields, setFields] = useState<DerivativeFields>({
    accountId: defaultAccount?.id ?? '',
    symbol: existing?.symbol ?? '',
    name: existing?.name ?? '',
    underlyingSymbol: existing?.underlyingSymbol ?? '',
    derivativeType: existing?.derivativeType ?? 'KNOCKOUT',
    direction: existing?.direction ?? 'LONG',
    strike: existing?.strike ?? '',
    ratio: existing?.ratio ?? '0.1',
    leverage: existing?.leverage ?? '3',
    financingRate: existing?.financingRate ?? '0',
    date: today,
    quantity: '',
    unitPrice: '',
    currency: existing?.currency ?? defaultAccount?.currency ?? 'EUR',
    fee: '',
    comment: '',
  })

  const [query, setQuery] = useState(existing?.underlyingSymbol ?? '')
  const [matches, setMatches] = useState<Match[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [searchNote, setSearchNote] = useState('')
  const [picked, setPicked] = useState<Quote | null>(null)
  const [problem, setProblem] = useState('')
  const [duplicate, setDuplicate] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)

  const newestSearch = useRef(latestOnly()).current
  const newestQuote = useRef(latestOnly()).current

  useEffect(() => {
    if (!existing?.underlyingSymbol) return
    let cancelled = false
    void getJson(`/api/symbols/quote?symbol=${encodeURIComponent(existing.underlyingSymbol)}`).then(({ status, body }) => {
      if (!cancelled && status === 200 && body) setPicked(body as Quote)
    })
    return () => {
      cancelled = true
    }
  }, [existing?.underlyingSymbol])

  const search = useMemo(
    () =>
      debounce(async (text: string) => {
        const current = newestSearch()
        const trimmed = text.trim()
        if (trimmed.length < minimumSearch) {
          setMatches([])
          setOpen(false)
          setSearchNote('')
          return
        }
        try {
          const { status, body } = await getJson(`/api/symbols?q=${encodeURIComponent(trimmed)}`)
          if (!current()) return
          const found =
            status === 200 && typeof body === 'object' && body !== null
              ? ((body as { matches?: Match[] }).matches ?? [])
              : null
          if (found === null) {
            setMatches([])
            setOpen(false)
            setSearchNote(messageOf(body, 'Search is not available right now'))
            return
          }
          setMatches(found)
          setActive(-1)
          setOpen(found.length > 0)
          setSearchNote(found.length === 0 ? `Nothing found for "${trimmed}"` : '')
        } catch {
          if (current()) {
            setMatches([])
            setOpen(false)
            setSearchNote('Search is not available right now')
          }
        }
      }, pause),
    [newestSearch],
  )

  useEffect(() => () => search.cancel(), [search])

  const change = (patch: Partial<DerivativeFields>) => {
    setFields((now) => ({ ...now, ...patch }))
    setSaved('')
    setDuplicate('')
    setProblem('')
  }

  const typeUnderlying = (text: string) => {
    setQuery(text)
    setPicked(null)
    change({ underlyingSymbol: '' })
    search(text)
  }

  const chooseUnderlying = async (match: Match) => {
    const current = newestQuote()
    search.cancel()
    newestSearch()
    setQuery(match.symbol)
    setOpen(false)
    setMatches([])
    change({ underlyingSymbol: match.symbol })
    try {
      const { status, body } = await getJson(`/api/symbols/quote?symbol=${encodeURIComponent(match.symbol)}`)
      if (!current()) return
      if (status !== 200) {
        setProblem(messageOf(body, `No price could be fetched for ${match.symbol}`))
        return
      }
      const quote = body as Quote
      setPicked(quote)
      if (!quote.supported) {
        setProblem(`${quote.symbol} is quoted in ${quote.currency}; only EUR and USD can be used as underlying`)
        return
      }
      setFields((now) => ({
        ...now,
        underlyingSymbol: quote.symbol,
        currency: quote.currency,
        name:
          now.name === ''
            ? `${quote.name ?? quote.symbol} ${now.derivativeType === 'KNOCKOUT' ? 'Turbo' : 'Factor'} ${now.direction}`
            : now.name,
      }))
    } catch {
      if (current()) setProblem(`No price could be fetched for ${match.symbol}`)
    }
  }

  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && matches.length > 0) {
      event.preventDefault()
      setOpen(true)
      setActive((now) => (now + 1) % matches.length)
    } else if (event.key === 'ArrowUp' && matches.length > 0) {
      event.preventDefault()
      setOpen(true)
      setActive((now) => (now <= 0 ? matches.length - 1 : now - 1))
    } else if (event.key === 'Enter' && open && matches[active]) {
      event.preventDefault()
      void chooseUnderlying(matches[active])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    }
  }

  const underlyingPrice = picked?.price ? Number(picked.price) : null
  const koPreview =
    fields.derivativeType === 'KNOCKOUT'
      ? previewKnockout({
          underlyingPrice,
          strike: fields.strike,
          ratio: fields.ratio,
          direction: fields.direction,
        })
      : null

  const submit = async (event: FormEvent, force = false) => {
    event.preventDefault()
    const request = derivativeRequest(fields, today, force)
    if (!request.ok) {
      setProblem(request.error)
      return
    }
    if (picked && !picked.supported) {
      setProblem(`${picked.symbol} is quoted in ${picked.currency}; only EUR and USD can be used`)
      return
    }
    setBusy(true)
    setProblem('')
    setDuplicate('')
    try {
      const response = await fetch('/api/derivatives', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request.body),
      })
      const outcome = submitOutcome(response.status, await response.json().catch(() => null))
      if (outcome.kind === 'duplicate') {
        setDuplicate(outcome.message)
      } else if (outcome.kind === 'error') {
        setProblem(outcome.message)
      } else {
        setSaved(
          `Saved ${request.body.quantity} × ${request.body.symbol}. Click "Refresh prices" on the dashboard to calculate its full price history.`,
        )
        setFields((now) => ({ ...now, quantity: '', fee: '', comment: '' }))
        router.refresh()
      }
    } catch {
      setProblem('The derivative buy could not be saved. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e, false)} style={{ display: 'grid', gap: '1rem', maxWidth: '34rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Derivative type</span>
          <select
            value={fields.derivativeType}
            onChange={(e) => change({ derivativeType: e.target.value as DerivativeType })}
          >
            <option value="KNOCKOUT">Knock-Out / Turbo</option>
            <option value="FACTOR">Factor Certificate</option>
          </select>
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Direction</span>
          <select
            value={fields.direction}
            onChange={(e) => change({ direction: e.target.value as DerivativeDirection })}
          >
            <option value="LONG">Long</option>
            <option value="SHORT">Short</option>
          </select>
        </label>
      </div>

      <label style={{ display: 'grid', gap: '0.25rem', position: 'relative' }}>
        <span>Underlying asset (e.g. ASME.DE, NVDA, BTC-EUR)</span>
        <input
          type="text"
          value={query}
          onChange={(e) => typeUnderlying(e.target.value)}
          onKeyDown={keys}
          placeholder="Search underlying ticker or name..."
          autoComplete="off"
        />
        {searchNote && <small style={{ opacity: 0.75 }}>{searchNote}</small>}
        {open && matches.length > 0 && (
          <ul
            role="listbox"
            style={{
              listStyle: 'none',
              margin: 0,
              padding: '0.25rem',
              border: '1px solid var(--border, #ccc)',
              background: 'var(--surface, #fff)',
              borderRadius: '0.5rem',
              maxHeight: '14rem',
              overflowY: 'auto',
            }}
          >
            {matches.map((match, idx) => (
              <li key={match.symbol}>
                <button
                  type="button"
                  onClick={() => void chooseUnderlying(match)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '0.45rem 0.6rem',
                    border: 'none',
                    background: idx === active ? 'var(--accent-soft, rgba(127,127,127,0.15))' : 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    borderRadius: '0.35rem',
                  }}
                >
                  <strong>{match.symbol}</strong> — {match.name} <small>({match.exchange})</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {picked && (
          <small style={{ opacity: 0.85 }}>
            Underlying: <strong>{picked.symbol}</strong> · Current price:{' '}
            <strong>
              {picked.price ?? 'n/a'} {picked.currency}
            </strong>
          </small>
        )}
      </label>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>ISIN / Symbol</span>
          <input
            type="text"
            value={fields.symbol}
            onChange={(e) => change({ symbol: e.target.value })}
            placeholder="e.g. DE000VP97HC6"
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Display name</span>
          <input
            type="text"
            value={fields.name}
            onChange={(e) => change({ name: e.target.value })}
            placeholder="e.g. ASML Turbo Long 415.05"
          />
        </label>
      </div>

      {fields.derivativeType === 'KNOCKOUT' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Strike ({picked?.currency ?? fields.currency})</span>
            <input
              type="text"
              inputMode="decimal"
              value={fields.strike}
              onChange={(e) => change({ strike: e.target.value })}
              placeholder="415.05"
            />
          </label>

          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Ratio (Bezugsverh.)</span>
            <input
              type="text"
              inputMode="decimal"
              value={fields.ratio}
              onChange={(e) => change({ ratio: e.target.value })}
              placeholder="0.1"
            />
          </label>

          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Financing (% p.a.)</span>
            <input
              type="text"
              inputMode="decimal"
              value={fields.financingRate}
              onChange={(e) => change({ financingRate: e.target.value })}
              placeholder="0"
            />
          </label>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Leverage factor</span>
            <input
              type="text"
              inputMode="decimal"
              value={fields.leverage}
              onChange={(e) => change({ leverage: e.target.value })}
              placeholder="3"
            />
          </label>

          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Financing (% p.a.)</span>
            <input
              type="text"
              inputMode="decimal"
              value={fields.financingRate}
              onChange={(e) => change({ financingRate: e.target.value })}
              placeholder="0"
            />
          </label>
        </div>
      )}

      {koPreview && (koPreview.price !== null || koPreview.knockedOut) && (
        <div
          style={{
            padding: '0.65rem 0.85rem',
            borderRadius: '0.5rem',
            border: '1px solid var(--border, #ccc)',
            fontSize: '0.9rem',
          }}
        >
          {koPreview.knockedOut ? (
            <strong>Knocked out at current underlying price!</strong>
          ) : (
            <span>
              Estimated current price:{' '}
              <strong>
                {koPreview.price?.toFixed(2)} {picked?.currency ?? fields.currency}
              </strong>
              {koPreview.leverage !== null && (
                <>
                  {' '}
                  · Current leverage: <strong>{koPreview.leverage.toFixed(2)}x</strong>
                </>
              )}
            </span>
          )}
        </div>
      )}

      <hr style={{ border: 'none', borderTop: '1px solid var(--border, #ccc)', margin: '0.25rem 0' }} />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Account</span>
          <select value={fields.accountId} onChange={(e) => change({ accountId: e.target.value })}>
            <option value="">Choose account...</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name} ({acc.currency})
              </option>
            ))}
          </select>
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Purchase date (reference date)</span>
          <input type="date" value={fields.date} max={today} onChange={(e) => change({ date: e.target.value })} />
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Quantity</span>
          <input
            type="text"
            inputMode="decimal"
            value={fields.quantity}
            onChange={(e) => change({ quantity: e.target.value })}
            placeholder="2"
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Buy price / unit</span>
          <input
            type="text"
            inputMode="decimal"
            value={fields.unitPrice}
            onChange={(e) => change({ unitPrice: e.target.value })}
            placeholder="26.61"
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Currency</span>
          <select value={fields.currency} onChange={(e) => change({ currency: e.target.value })}>
            <option value="EUR">EUR</option>
            <option value="USD">USD</option>
          </select>
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.75rem' }}>
        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Fee (optional)</span>
          <input
            type="text"
            inputMode="decimal"
            value={fields.fee}
            onChange={(e) => change({ fee: e.target.value })}
            placeholder="1.00"
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem' }}>
          <span>Comment (optional)</span>
          <input
            type="text"
            value={fields.comment}
            onChange={(e) => change({ comment: e.target.value })}
            placeholder="e.g. Vontobel Open-End Turbo"
          />
        </label>
      </div>

      {problem && <p role="alert" style={{ color: 'var(--negative, #c62828)', margin: 0 }}>{problem}</p>}
      {duplicate && (
        <div role="alert" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <span>{duplicate}</span>
          <button type="button" disabled={busy} onClick={(e) => void submit(e, true)}>
            Save anyway
          </button>
        </div>
      )}
      {saved && <p role="status" style={{ color: 'var(--positive, #2e7d32)', margin: 0 }}>{saved}</p>}

      <div>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving...' : 'Save derivative buy'}
        </button>
      </div>
    </form>
  )
}