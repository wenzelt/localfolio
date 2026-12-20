'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

function formatUpdated(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null

  let date: Date | null = null
  if (value instanceof Date) {
    date = value
  } else if (typeof value === 'number') {
    date = new Date(value)
  } else if (typeof value === 'string') {
    const trimmed = value.trim()
    // Postgres-Timestamps wie "2026-12-20 11:30:00+00" in ISO-Format bringen
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(' ', 'T')
      : trimmed
    const parsed = new Date(normalized)
    if (!Number.isNaN(parsed.getTime())) {
      date = parsed
    } else if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 16)
    }
  }

  if (!date || Number.isNaN(date.getTime())) return null

  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function RefreshButton({ fetchedAt }: { fetchedAt?: string | Date | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ kind: 'idle' | 'info' | 'ok' | 'error'; text: string }>({
    kind: 'idle',
    text: '',
  })

  const formattedDate = formatUpdated(fetchedAt)

  const onRefresh = async () => {
    setBusy(true)
    setStatus({ kind: 'info', text: 'Fetching latest prices…' })
    try {
      const response = await fetch('/api/refresh', { method: 'POST' })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setStatus({ kind: 'error', text: body?.error ?? `Refresh failed (${response.status})` })
        return
      }
      setStatus({ kind: 'ok', text: body?.summary ? `Done: ${body.summary}` : 'Prices updated' })
      router.refresh()
    } catch {
      setStatus({ kind: 'error', text: 'Could not reach refresh service.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <span style={{ display: 'inline-flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <button
        type="button"
        onClick={onRefresh}
        disabled={busy}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.4rem',
          padding: '0.3rem 0.7rem',
          minHeight: '32px',
          borderRadius: 'var(--radius-control, 6px)',
          border: '1px solid var(--control, var(--border))',
          background: 'var(--raised, var(--surface))',
          color: 'var(--text)',
          fontSize: '0.85rem',
          fontWeight: 600,
          cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.75 : 1,
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={busy ? { animation: 'spin 800ms linear infinite' } : undefined}
        >
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <polyline points="21 3 21 9 15 9" />
        </svg>
        <span>{busy ? 'Refreshing…' : 'Refresh prices'}</span>
      </button>

      {formattedDate && (
        <small className="muted" title={String(fetchedAt)}>
          Updated {formattedDate}
        </small>
      )}

      {status.text && (
        <small
          className={
            status.kind === 'error'
              ? 'negative'
              : status.kind === 'ok'
                ? 'positive'
                : 'muted'
          }
          style={{ fontWeight: status.kind === 'error' ? 600 : 400 }}
        >
          {status.text}
        </small>
      )}
    </span>
  )
}