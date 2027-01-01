'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { DerivativeRecord } from './derivative-routes'

export function DerivativeSettingsControl({ derivative }: { derivative: DerivativeRecord }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(derivative.name)
  const [strike, setStrike] = useState(derivative.strike ?? '')
  const [ratio, setRatio] = useState(derivative.ratio ?? '')
  const [leverage, setLeverage] = useState(derivative.leverage ?? '')
  const [financingRate, setFinancingRate] = useState(derivative.financingRate)
  const [referenceDate, setReferenceDate] = useState(derivative.referenceDate)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const response = await fetch('/api/derivatives', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          symbol: derivative.symbol,
          name,
          strike,
          ratio,
          leverage,
          financingRate,
          referenceDate,
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setError(body?.error ?? 'Settings could not be updated')
        return
      }
      setSaved('Saved. Click "Refresh prices" above to recalculate the derivative price.')
      router.refresh()
    } catch {
      setError('Settings could not be updated. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card" aria-label="Derivative settings">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ marginBottom: '0.2rem' }}>Derivative parameters</h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            {derivative.derivativeType === 'KNOCKOUT' ? 'Knock-Out / Turbo' : 'Factor'} {derivative.direction} on{' '}
            <strong>{derivative.underlyingSymbol}</strong>
            {derivative.derivativeType === 'KNOCKOUT'
              ? ` · Strike ${derivative.strike} ${derivative.currency} · Ratio ${derivative.ratio}`
              : ` · Leverage ${derivative.leverage}x`}
            {` · Financing ${derivative.financingRate}% p.a. (as of ${derivative.referenceDate})`}
          </p>
        </div>
        <button type="button" className="quiet" onClick={() => { setOpen((v) => !v); setError(''); setSaved('') }}>
          {open ? 'Close' : 'Edit parameters'}
        </button>
      </div>

      {open && (
        <form onSubmit={(e) => void save(e)} style={{ display: 'grid', gap: '0.75rem', marginTop: '1rem', maxWidth: '34rem' }}>
          <label style={{ display: 'grid', gap: '0.25rem' }}>
            <span>Display name</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>

          {derivative.derivativeType === 'KNOCKOUT' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <label style={{ display: 'grid', gap: '0.25rem' }}>
                <span>Strike ({derivative.currency})</span>
                <input type="text" inputMode="decimal" value={strike} onChange={(e) => setStrike(e.target.value)} disabled={busy} />
              </label>
              <label style={{ display: 'grid', gap: '0.25rem' }}>
                <span>Ratio</span>
                <input type="text" inputMode="decimal" value={ratio} onChange={(e) => setRatio(e.target.value)} disabled={busy} />
              </label>
            </div>
          ) : (
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>Leverage factor</span>
              <input type="text" inputMode="decimal" value={leverage} onChange={(e) => setLeverage(e.target.value)} disabled={busy} />
            </label>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>Financing (% p.a.)</span>
              <input type="text" inputMode="decimal" value={financingRate} onChange={(e) => setFinancingRate(e.target.value)} disabled={busy} />
            </label>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>Reference date (for strike/drift)</span>
              <input type="date" value={referenceDate} onChange={(e) => setReferenceDate(e.target.value)} disabled={busy} />
            </label>
          </div>

          {error && <p role="alert" style={{ color: 'var(--negative, #c62828)', margin: 0 }}>{error}</p>}
          {saved && <p role="status" style={{ color: 'var(--positive, #2e7d32)', margin: 0 }}>{saved}</p>}

          <div>
            <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save parameters'}</button>
          </div>
        </form>
      )}
    </section>
  )
}