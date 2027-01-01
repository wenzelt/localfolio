import type { readPerformanceReport } from './performance-report'
import { InteractiveChart } from './chart'
import { formatEur, formatPercent, formatUsd, tone } from './dashboard-view'
import { decimalToFraction, formatFraction, multiply } from './fraction'
import { dailySummary } from './daily-summary'
import { DailyHeatmap } from './heatmap'
import { CountryMap } from './country-map'
import type { CountryComposition } from './country-exposure'
import { RefreshButton } from './refresh-button'
import { RemovePositionControl } from './remove-position-control'
import { PeriodControl } from './period-control'
import { ThemePicker } from './theme-picker'
import { StarBanner, StarMark, StarPattern, StarSticker } from './stars'
import type { Theme } from './theme-choice'
import { PositionsTable } from './positions-table'
import type { PositionHoldingRow } from './positions-table'
import { AccountFilter } from './account-filter'
import type { DerivativeRecord } from './derivative-routes'
import { DerivativeSettingsControl } from './derivative-settings-control'
import { PositionTransactions } from './position-transactions'
import type { PositionTransactionRow } from './position-transactions'

type Report = Awaited<ReturnType<typeof readPerformanceReport>>
type Position = (
  | {
      symbol: string
      accounts: { id: string; name: string }[]
      status: 'historical-fx-required'
    }
  | {
      symbol: string
      accounts: { id: string; name: string }[]
      status: 'calculated'
      currency: string
      quantity: string
      averageCost: string
      invested: string
      realizedGain: string
      nativeInvested?: string
    }
) & { name?: string | null }
type AccountOption = { id: string; name: string }

const icon = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function formatUnitEur(value: string) {
  const amount = Number(value)
  if (!Number.isFinite(amount)) return value
  const abs = Math.abs(amount)
  const minimumFractionDigits = abs > 0 && abs < 0.1 ? 4 : 2
  const maximumFractionDigits = abs >= 10 ? 2 : abs >= 0.1 ? 4 : 6
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(amount)
}

function sameAccountSet(a: string[], b: string[]) {
  if (a.length !== b.length || a.length === 0) return false
  const setA = new Set(a)
  return b.every((id) => setA.has(id))
}

function PrivacyToggle({ href, hidden }: { href: string; hidden: boolean }) {
  return <a className="privacy-toggle" href={href} data-hidden={hidden}>
    <svg {...icon} aria-hidden="true" focusable="false">{hidden
      ? <><path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 8.5 4.2 9.5 7a11.6 11.6 0 0 1-2.6 3.9M6.6 6.7A11.7 11.7 0 0 0 2.5 12c1 2.8 4.5 7 9.5 7a9.6 9.6 0 0 0 4.2-1" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>
      : <><path d="M2.5 12C3.5 9.2 7 5 12 5s8.5 4.2 9.5 7c-1 2.8-4.5 7-9.5 7s-8.5-4.2-9.5-7z" /><circle cx="12" cy="12" r="3" /></>}</svg>
    <span>{hidden ? 'Show values' : 'Hide values'}</span>
  </a>
}

const Mark = () => <svg className="mark" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
  <rect x="1.5" y="1.5" width="21" height="21" rx="6" stroke="currentColor" strokeWidth="1.5" />
  <path d="M6 16l4-4.5 3 2.5 5-6" stroke="var(--chart)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
</svg>

export function Dashboard({
  report,
  hidden = false,
  theme = 'ledger',
  position,
  derivative = null,
  positionTransactions = [],
  daily = [],
  holdings = [],
  countries = {},
  accounts = [],
  selectedAccountIds = [],
  favoriteAccountIds = [],
}: {
  report: Report
  hidden?: boolean
  theme?: Theme
  position?: Position
  derivative?: DerivativeRecord | null
  positionTransactions?: PositionTransactionRow[]
  daily?: Parameters<typeof DailyHeatmap>[0]['items']
  holdings?: PositionHoldingRow[]
  countries?: Record<string, CountryComposition>
  accounts?: AccountOption[]
  selectedAccountIds?: string[]
  favoriteAccountIds?: string[]
}) {
  const period = report?.period ?? 'MAX'
  const selectedAccounts = accounts.filter((account) => selectedAccountIds.includes(account.id))
  const isAccountScoped = selectedAccountIds.length > 0
  const isFavoriteActive = sameAccountSet(selectedAccountIds, favoriteAccountIds)
  const scopeName = selectedAccounts.map((account) => account.name).join(' + ')

  const scopeParts = [
    ...(position ? [`symbol=${encodeURIComponent(position.symbol)}`] : []),
    ...(selectedAccountIds.length === 1 ? [`account=${encodeURIComponent(selectedAccountIds[0])}`] : []),
    ...(selectedAccountIds.length > 1 ? [`accounts=${encodeURIComponent(selectedAccountIds.join(','))}`] : []),
  ]
  const scope = scopeParts.length > 0 ? `${scopeParts.join('&')}&` : ''

  const scopeHref = (targetIds: string[]) => {
    const params = new URLSearchParams()
    if (targetIds.length === 1) params.set('account', targetIds[0])
    else if (targetIds.length > 1) params.set('accounts', targetIds.join(','))
    params.set('period', period)
    if (hidden) params.set('hide', '1')
    return `/?${params.toString()}`
  }

  const holders = position?.accounts.map((account) => account.name).join(', ')
  const buyBase = position && derivative ? '/derivatives' : '/buy'
  const buyMore = position
    ? `${buyBase}?${position.accounts.length === 1 ? `account=${encodeURIComponent(position.accounts[0].id)}&` : ''}symbol=${encodeURIComponent(position.symbol)}`
    : selectedAccountIds.length === 1
      ? `/buy?account=${encodeURIComponent(selectedAccountIds[0])}`
      : '/buy'
  const mask = <span className="mask" role="img" aria-label="Value hidden">••••</span>
  const summary = position ? null : dailySummary(daily)
  const today = summary?.date ? summary : null
  const lastPrice = (report?.series.at(-1) as { price?: { close: string; currency: string } | null } | undefined)?.price
  const nativeValue = position?.status === 'calculated' && position.nativeInvested !== undefined && lastPrice?.currency === 'USD'
    ? formatFraction(multiply(decimalToFraction(position.quantity), decimalToFraction(lastPrice.close))) : null
  const pop = theme === 'popart'

  const backHref = position && isAccountScoped ? scopeHref(selectedAccountIds) : scopeHref([])
  const backLabel = position && isAccountScoped
    ? `Back to ${isFavoriteActive && selectedAccounts.length > 1 ? 'Favorite' : scopeName}`
    : 'Back to portfolio'
  const headingTitle = position?.name
    || position?.symbol
    || (isFavoriteActive && selectedAccounts.length > 1 ? '★ Favorite' : scopeName)
    || 'Your portfolio'

  return <main>
    <header>
      <a href={hidden ? '/?hide=1' : '/'} className="brand">{pop ? <StarMark className="mark star-mark" /> : <Mark />}<span>Localfolio</span></a>
      <div className="actions">
        <a className="quiet add-buy" href={buyMore}>Add buy</a>
        <a className="quiet add-buy" href="/derivatives">Add derivative</a>
        <PrivacyToggle href={`/?${scope}period=${period}${hidden ? '&hide=0' : '&hide=1'}`} hidden={hidden} />
        <ThemePicker theme={theme} />
        <form action="/logout" method="post"><button type="submit" className="quiet">Log out</button></form>
      </div>
    </header>
    <div style={{ marginTop: '0.5rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.15rem 0.25rem' }}>
        <a className="quiet" href="/import">Import positions</a>
        <span className="muted" aria-hidden="true">·</span>
        <a className="quiet" href="/api/transactions/export">Export transactions</a>
        <span className="muted" aria-hidden="true">·</span>
        <a className="quiet" href="/accounts">Manage accounts</a>
      </div>
      {!position && accounts.length > 0 && (
        <AccountFilter
          accounts={accounts}
          selectedAccountIds={selectedAccountIds}
          favoriteAccountIds={favoriteAccountIds}
          period={period}
          hidden={hidden}
        />
      )}
    </div>
    {!report ? <section className="card">{pop && <StarMark className="star-empty" />}<h1>No portfolio imported</h1><p>Import your Ghostfolio export, or record transactions by hand, then refresh market data.</p>
      <p><a className="quiet" href="/import/ghostfolio">Upload your Ghostfolio export</a></p><p><code>npm run import:ghostfolio -- {'<file>'}</code></p><p><code>npm run ledger:add -- account --name {'<name>'} --currency EUR</code></p></section> : <>
      {pop && <StarBanner />}
      <section className="heading">
        <div>
          {(position || isAccountScoped) && <a className="back" href={backHref}>{backLabel}</a>}
          <h1>{headingTitle}</h1>
          {position?.name && <p className="muted">{position.symbol}</p>}
          <p className="meta" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span>{position ? `${holders ? `${holders} · ` : ''}EUR` : `${scopeName || 'Overview'} · EUR`}</span>
            <span aria-hidden="true">·</span>
            <RefreshButton fetchedAt={report.freshness.fetchedAt} />
          </p>
          {!position && <a className="quiet buy-more overview-buy" href={buyMore}>Add buy</a>}
          {position && <a className="quiet buy-more" href={buyMore}>Buy more</a>}
        </div>
        <PeriodControl period={report.period} />
      </section>
      {position && <section className="card">
        <h2>Position</h2>
        {position.status === 'calculated' ? <dl className="stats">
          <div><dt>Quantity</dt><dd>{hidden ? mask : position.quantity}</dd></div>
          <div><dt>Avg. buy · {position.currency}</dt><dd>{hidden ? mask : position.currency === 'EUR' ? formatUnitEur(position.averageCost) : position.averageCost}</dd></div>
          <div><dt>Cost basis · {position.currency}</dt><dd>{hidden ? mask : position.currency === 'EUR' ? formatEur(position.invested) : position.invested}</dd></div>
          {position.nativeInvested !== undefined && <div><dt>Cost basis · USD</dt><dd>{hidden ? mask : formatUsd(position.nativeInvested)}</dd></div>}
          {nativeValue !== null && <div><dt>Value · USD</dt><dd>{hidden ? mask : formatUsd(nativeValue)}</dd></div>}
        </dl> : <p role="status">Historical FX required to calculate this position.</p>}
      </section>}
      {position && derivative && <DerivativeSettingsControl derivative={derivative} />}
      {position && positionTransactions.length > 0 && <PositionTransactions items={positionTransactions} hidden={hidden} />}
      {position?.accounts.map((account) => <RemovePositionControl key={account.id} accountId={account.id} accountName={account.name} symbol={position.symbol} named={position.accounts.length > 1} />)}
      <section className="card">
        {pop && <StarSticker label="Stars & stripes" />}
        <div className="summary">
          <div>
            <p className="label">Net invested value</p>
            <div className="value">{hidden ? mask : formatEur(report.value)}</div>
          </div>
          <dl className="stats">
            <div><dt>Change</dt><dd className={tone(report.change)}>{hidden ? mask : formatEur(report.change)}</dd></div>
            <div><dt>Return</dt><dd className={tone(report.changePercent)}>{formatPercent(report.changePercent)}</dd></div>
            {today && <div>
              <dt title={`Latest available session per holding, in EUR, including exchange-rate moves on USD holdings. ${today.excluded} holding(s) without a comparable move excluded.`}>{`Today · ${today.date}`}</dt>
              <dd className={tone(today.changePercent)}>
                {hidden ? mask : formatEur(today.change)} · {formatPercent(today.changePercent)}
                {today.staleCount > 0 && <small className="muted"> {today.staleCount} {today.staleCount === 1 ? 'holding' : 'holdings'} still on {today.oldestDate} or earlier</small>}
              </dd>
            </div>}
          </dl>
        </div>
        <InteractiveChart key={`${selectedAccountIds.join(',') || 'all'}-${report.period}`} series={report.series} tone={tone(report.changePercent)} hidden={hidden} />
        <div className="dates"><time>{report.from}</time><time>{report.to}</time></div>
      </section>
      {!position && <>
        <DailyHeatmap
          items={daily}
          period={report.period}
          hidden={hidden}
          accountIds={isAccountScoped ? selectedAccountIds : undefined}
        />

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
            {isAccountScoped && scopeName ? `${scopeName} · Positions` : 'All positions'} ({holdings.length})
          </summary>
          <div style={{ marginTop: '0.5rem' }}>
            <PositionsTable
              items={holdings}
              period={report.period}
              hidden={hidden}
              accountIds={isAccountScoped ? selectedAccountIds : undefined}
              title={isAccountScoped && scopeName ? `${scopeName} · Positions` : 'All positions'}
            />
          </div>
        </details>

        <details style={{ marginTop: '0.75rem' }}>
          <summary
            className="card"
            style={{
              cursor: 'pointer',
              fontWeight: 600,
              padding: '0.85rem 1.15rem',
              userSelect: 'none',
            }}
          >
            Country exposure
          </summary>
          <div style={{ marginTop: '0.5rem' }}>
            <CountryMap positions={daily} compositions={countries} hidden={hidden} />
          </div>
        </details>
      </>}
      {report.freshness.stale.includes('prices') && <aside className="warning" role="status">{report.freshness.pricesThrough ? `Prices are out of date (latest close ${report.freshness.pricesThrough})` : 'Prices are unavailable'}</aside>}
      {report.freshness.stale.includes('fx') && <aside className="warning" role="status">{report.freshness.ratesThrough ? `Exchange rates are out of date (latest rate ${report.freshness.ratesThrough})` : 'Exchange rates are unavailable'}</aside>}
      {report.unpriced.length > 0 && <aside className="warning" role="status">{report.unpriced.length} positions unpriced and excluded: {report.unpriced.join(', ')}</aside>}
      <p className="footnote">Modified Dietz return · Daily closing prices · Excluded accounts omitted · Cash and dividends not included</p>
    </>}
    {pop && <div className="star-footer"><StarPattern /></div>}
  </main>
}

export function LoginForm({ error }: { error: boolean }) {
  return <main className="login"><section className="card"><p className="brand"><Mark />Localfolio</p><h1>Welcome back</h1><p className="muted">Sign in to your personal portfolio.</p>
    <form action="/login/submit" method="post"><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required maxLength={1024} />
      {error && <p role="alert" className="negative">Incorrect password</p>}<button type="submit">Sign in</button>
    </form></section></main>
}

function formatFetchedAt(fetchedAt: string | null | undefined) {
  if (!fetchedAt) return 'Last updated: never'
  const date = new Date(fetchedAt)
  if (Number.isNaN(date.getTime())) return `Last updated: ${fetchedAt}`
  return `Last updated: ${new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)}`
}