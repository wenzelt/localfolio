'use client'

import { useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { PerformancePeriod } from './performance-period'
import { formatEur, formatPercent, tone } from './dashboard-view'

export type PositionHoldingRow = {
  symbol: string
  name?: string | null
  quantity: string | null
  averageCost: string | null
  currentPrice: string | null
  invested: string | null
  value: string | null
  pnl: string | null
  pnlPercent: string | null
}

type SortKey = 'position' | 'quantity' | 'avgBuy' | 'current' | 'invested' | 'share' | 'value' | 'pnl' | 'pnlPercent'
type SortDir = 'asc' | 'desc'

const thBase: CSSProperties = {
  padding: '0.55rem 0.65rem',
  borderBottom: '1px solid var(--rule)',
  fontSize: '0.78rem',
  fontWeight: 700,
  color: 'var(--muted)',
  whiteSpace: 'nowrap',
  cursor: 'help',
  userSelect: 'none',
}

const tdBase: CSSProperties = {
  padding: '0.6rem 0.65rem',
  borderBottom: '1px solid var(--rule)',
  verticalAlign: 'middle',
}

export function formatUnitEur(value: string) {
  const num = Number(value)
  if (!Number.isFinite(num)) return value
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: num < 10 ? 4 : 2,
    maximumFractionDigits: num < 10 ? 4 : 2,
  }).format(num)
}

function resolveHeading(title?: string): string {
  if (!title || title === 'All positions' || title === 'Positions breakdown') {
    return 'All positions - detailed analysis'
  }
  return title
    .replace(/·\s*All positions$/i, '· Detailed analysis')
    .replace(/·\s*Positions breakdown$/i, '· Detailed analysis')
}

export function PositionsTable({
  items,
  period,
  hidden = false,
  accountId,
  accountIds,
  title = 'All positions - detailed analysis',
}: {
  items: PositionHoldingRow[]
  period: PerformancePeriod
  hidden?: boolean
  accountId?: string
  accountIds?: string[]
  title?: string
}) {
  const [sortKey, setSortKey] = useState<SortKey>('value')
  const [sortDir, setSortDir] = useState<SortDir>('desc')

  const heading = resolveHeading(title)
  const mask = <span className="mask" role="img" aria-label="Value hidden">••••</span>

  const totalValue = useMemo(
    () => items.reduce((sum, item) => sum + (item.value !== null && Number.isFinite(Number(item.value)) ? Number(item.value) : 0), 0),
    [items],
  )

  const scopedIds = accountIds && accountIds.length > 0 ? accountIds : accountId ? [accountId] : []
  const href = (symbol: string) => {
    const params = new URLSearchParams()
    if (scopedIds.length === 1) params.set('account', scopedIds[0])
    else if (scopedIds.length > 1) params.set('accounts', scopedIds.join(','))
    params.set('symbol', symbol)
    params.set('period', period)
    params.set('hide', hidden ? '1' : '0')
    return `/?${params.toString()}`
  }

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortKey(key)
      setSortDir(key === 'position' ? 'asc' : 'desc')
    }
  }

  const sorted = useMemo(() => {
    const numOrNull = (val: string | null) => (val === null || !Number.isFinite(Number(val)) ? null : Number(val))
    const factor = sortDir === 'asc' ? 1 : -1

    return [...items].sort((a, b) => {
      if (sortKey === 'position') {
        const aLabel = (a.name || a.symbol).toLowerCase()
        const bLabel = (b.name || b.symbol).toLowerCase()
        return aLabel.localeCompare(bLabel) * factor
      }

      const pick = (row: PositionHoldingRow): number | null => {
        switch (sortKey) {
          case 'quantity':
            return numOrNull(row.quantity)
          case 'avgBuy':
            return numOrNull(row.averageCost)
          case 'current':
            return numOrNull(row.currentPrice)
          case 'invested':
            return numOrNull(row.invested)
          case 'share': {
            const v = numOrNull(row.value)
            return v === null || totalValue <= 0 ? null : (v / totalValue) * 100
          }
          case 'value':
            return numOrNull(row.value) ?? numOrNull(row.invested)
          case 'pnl':
            return numOrNull(row.pnl)
          case 'pnlPercent':
            return numOrNull(row.pnlPercent)
        }
      }

      const av = pick(a)
      const bv = pick(b)
      if (av === null && bv === null) return a.symbol.localeCompare(b.symbol)
      if (av === null) return 1
      if (bv === null) return -1
      if (av === bv) return a.symbol.localeCompare(b.symbol)
      return (av - bv) * factor
    })
  }, [items, sortKey, sortDir, totalValue])

  const indicator = (key: SortKey) => (sortKey === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '')

  const renderHeader = (
    key: SortKey,
    label: string,
    tooltip: string,
    align: 'left' | 'right',
  ) => (
    <th
      style={{ ...thBase, textAlign: align }}
      title={tooltip}
      onClick={() => toggleSort(key)}
    >
      {label}
      {indicator(key)}
    </th>
  )

  return (
    <section className="card" aria-label={heading}>
      <h2 style={{ marginBottom: '0.2rem' }}>{heading}</h2>
      <p className="muted" style={{ marginTop: 0, marginBottom: '0.75rem' }}>
        Total holdings, weighted average buy price, invested capital, and unrealized P/L in EUR.
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {renderHeader('position', 'Position', 'Asset name and ticker symbol. Click a row to open the position view; click header to sort.', 'left')}
              {renderHeader('quantity', 'Qty', 'Current number of shares or units held across the selected accounts.', 'right')}
              {renderHeader('avgBuy', 'Avg. buy', 'Weighted average purchase price per unit in EUR (including fees and FX conversion).', 'right')}
              {renderHeader('current', 'Current', 'Latest available market price per unit in EUR.', 'right')}
              {renderHeader('invested', 'Invested', 'Total cost basis (amount invested) in EUR for this position.', 'right')}
              {renderHeader('share', 'Share %', 'Position weight as a percentage of the total value shown in this table.', 'right')}
              {renderHeader('value', 'Value', 'Current market value in EUR (quantity × latest price).', 'right')}
              {renderHeader('pnl', 'P/L', 'Unrealized profit or loss in EUR vs. invested cost basis.', 'right')}
              {renderHeader('pnlPercent', '%', 'Unrealized profit or loss in percent vs. invested cost basis.', 'right')}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const share =
                row.value !== null && totalValue > 0 && Number.isFinite(Number(row.value))
                  ? ((Number(row.value) / totalValue) * 100).toFixed(2)
                  : null
              return (
                <tr key={row.symbol}>
                  <td style={tdBase}>
                    <a href={href(row.symbol)} style={{ fontWeight: 600, textDecoration: 'none' }}>
                      {row.name || row.symbol}
                    </a>
                    {row.name && <div className="muted" style={{ fontSize: '0.8rem' }}>{row.symbol}</div>}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {hidden ? mask : row.quantity ?? '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {hidden ? mask : row.averageCost !== null ? formatUnitEur(row.averageCost) : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {hidden ? mask : row.currentPrice !== null ? formatUnitEur(row.currentPrice) : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {hidden ? mask : row.invested !== null ? formatEur(row.invested) : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {share !== null ? `${share}%` : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {hidden ? mask : row.value !== null ? formatEur(row.value) : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} className={tone(row.pnl)}>
                    {hidden ? mask : row.pnl !== null ? formatEur(row.pnl) : '—'}
                  </td>
                  <td style={{ ...tdBase, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} className={tone(row.pnlPercent)}>
                    {formatPercent(row.pnlPercent)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}