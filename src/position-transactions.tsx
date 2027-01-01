'use client'

import { useState } from 'react'
import type { CSSProperties } from 'react'
import { useRouter } from 'next/navigation'

export type PositionTransactionRow = {
  id: string
  date: string
  accountName: string
  type: string
  quantity: string
  unitPrice: string
  fee: string
  currency: string
  comment: string | null
}

const thStyle: CSSProperties = {
  padding: '0.5rem 0.6rem',
  borderBottom: '1px solid var(--rule, #e0e0e0)',
  fontSize: '0.78rem',
  fontWeight: 700,
  color: 'var(--muted)',
  whiteSpace: 'nowrap',
}

const tdStyle: CSSProperties = {
  padding: '0.55rem 0.6rem',
  borderBottom: '1px solid var(--rule, #e0e0e0)',
  verticalAlign: 'middle',
  fontVariantNumeric: 'tabular-nums',
}

function formatMoney(value: string, currency: string) {
  const num = Number(value)
  if (!Number.isFinite(num)) return value
  const abs = Math.abs(num)
  const minimumFractionDigits = abs > 0 && abs < 0.1 ? 4 : 2
  const maximumFractionDigits = abs >= 10 ? 2 : abs >= 0.1 ? 4 : 6
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency === 'USD' ? 'USD' : 'EUR',
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(num)
}

export function PositionTransactions({
  items,
  hidden = false,
}: {
  items: PositionTransactionRow[]
  hidden?: boolean
}) {
  const router = useRouter()
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const mask = <span className="mask" role="img" aria-label="Value hidden">••••</span>

  const remove = async (id: string) => {
    setBusyId(id)
    setError('')
    try {
      const response = await fetch(`/api/transactions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        setError(body?.error ?? 'The transaction could not be deleted')
        setBusyId(null)
        return
      }
      setConfirmId(null)
      setBusyId(null)
      router.refresh()
    } catch {
      setError('The transaction could not be deleted. Check your connection and try again.')
      setBusyId(null)
    }
  }

  return (
    <details style={{ marginTop: '1rem' }}>
      <summary
        className="card"
        style={{
          cursor: 'pointer',
          fontWeight: 600,
          padding: '0.85rem 1.15rem',
          userSelect: 'none',
        }}
      >
        Transactions ({items.length})
      </summary>
      <section className="card" style={{ marginTop: '0.5rem' }} aria-label="Position transactions">
        {error && <p role="alert" style={{ color: 'var(--negative, #c62828)', marginTop: 0 }}>{error}</p>}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...thStyle, textAlign: 'left' }}>Date</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>Account</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>Type</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Qty</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Price</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Fee</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>Comment</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => {
                const isConfirming = confirmId === row.id
                const isBusy = busyId === row.id
                return (
                  <tr key={row.id}>
                    <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>{row.date}</td>
                    <td style={tdStyle}>{row.accountName}</td>
                    <td style={tdStyle}>{row.type}</td>
                    <td style={{ ...tdStyle, textAlign: 'right' }}>{hidden ? mask : row.quantity || '—'}</td>
                    <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {hidden ? mask : row.unitPrice ? formatMoney(row.unitPrice, row.currency) : '—'}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {hidden ? mask : Number(row.fee) > 0 ? formatMoney(row.fee, row.currency) : '—'}
                    </td>
                    <td style={{ ...tdStyle, fontSize: '0.85rem', maxWidth: '16rem' }} className="muted">
                      {row.comment || '—'}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {isConfirming ? (
                        <span style={{ display: 'inline-flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void remove(row.id)}
                            style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem' }}
                          >
                            {isBusy ? 'Deleting…' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            className="quiet"
                            disabled={isBusy}
                            onClick={() => setConfirmId(null)}
                            style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem', minHeight: 'auto' }}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="quiet"
                          disabled={busyId !== null}
                          onClick={() => { setConfirmId(row.id); setError('') }}
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem', minHeight: 'auto' }}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </details>
  )
}