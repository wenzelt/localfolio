'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { PerformancePeriod } from './performance-period'

type AccountOption = {
  id: string
  name: string
}

const FAVORITE_COOKIE = 'lf_favorite_accounts'

function readFavoriteCookie(): string[] {
  if (typeof document === 'undefined') return []
  const raw = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${FAVORITE_COOKIE}=`))
    ?.slice(FAVORITE_COOKIE.length + 1)
  if (!raw) return []

  const decoded = decodeURIComponent(raw).trim()
  if (!decoded) return []

  // Backwards-compatible if a JSON array cookie was stored earlier
  if (decoded.startsWith('[')) {
    try {
      const parsed = JSON.parse(decoded)
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
    } catch {
      return []
    }
  }

  return decoded
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
}

function writeFavoriteCookie(ids: string[]) {
  const maxAge = 60 * 60 * 24 * 365
  const value = ids.map((id) => encodeURIComponent(id)).join(',')
  document.cookie = `${FAVORITE_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax`
}

function sameSet(a: string[], b: string[]) {
  if (a.length !== b.length || a.length === 0) return false
  const setA = new Set(a)
  return b.every((id) => setA.has(id))
}

export function AccountFilter({
  accounts,
  selectedAccountIds,
  favoriteAccountIds = [],
  period,
  hidden = false,
}: {
  accounts: AccountOption[]
  selectedAccountIds: string[]
  favoriteAccountIds?: string[]
  period: PerformancePeriod
  hidden?: boolean
}) {
  const router = useRouter()
  const [favoriteIds, setFavoriteIds] = useState<string[]>(favoriteAccountIds)
  const [draftIds, setDraftIds] = useState<string[]>(selectedAccountIds)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (favoriteAccountIds.length === 0) {
      const fromCookie = readFavoriteCookie()
      if (fromCookie.length > 0) {
        setFavoriteIds(fromCookie)
        // Normalize any legacy JSON cookie to comma-separated format
        writeFavoriteCookie(fromCookie)
      }
    }
  }, [favoriteAccountIds])

  useEffect(() => {
    setDraftIds(selectedAccountIds)
  }, [selectedAccountIds])

  const buildHref = (ids: string[]) => {
    const params = new URLSearchParams()
    if (ids.length === 1) params.set('account', ids[0])
    else if (ids.length > 1) params.set('accounts', ids.join(','))
    params.set('period', period)
    if (hidden) params.set('hide', '1')
    const query = params.toString()
    return query ? `/?${query}` : '/'
  }

  const validFavoriteIds = favoriteIds.filter((id) => accounts.some((acc) => acc.id === id))
  const isAllActive = selectedAccountIds.length === 0
  const isFavoriteActive = validFavoriteIds.length > 0 && sameSet(selectedAccountIds, validFavoriteIds)

  const toggleDraft = (id: string) => {
    setDraftIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const applySelection = (ids: string[]) => {
    setEditing(false)
    router.push(buildHref(ids))
  }

  const saveCurrentAsFavorite = () => {
    const target = selectedAccountIds.length > 0 ? selectedAccountIds : draftIds
    if (target.length === 0) return
    setFavoriteIds(target)
    writeFavoriteCookie(target)
    setEditing(false)
    router.refresh()
  }

  return (
    <div
      className="account-filter"
      style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center', marginTop: '0.5rem' }}
    >
      <a className="quiet" href={buildHref([])} style={{ fontWeight: isAllActive ? 700 : undefined }}>
        All accounts
      </a>

      {validFavoriteIds.length > 0 && (
        <a
          className="quiet"
          href={buildHref(validFavoriteIds)}
          style={{ fontWeight: isFavoriteActive ? 700 : undefined }}
          title="Open your saved favorite account selection"
        >
          ★ Favorite
        </a>
      )}

      {accounts.map((account) => {
        const active = selectedAccountIds.length === 1 && selectedAccountIds[0] === account.id
        return (
          <a
            key={account.id}
            className="quiet"
            href={buildHref([account.id])}
            style={{ fontWeight: active ? 700 : undefined }}
          >
            {account.name}
          </a>
        )
      })}

      <button
        type="button"
        className="quiet"
        onClick={() => setEditing((open) => !open)}
        style={{ fontSize: '0.85rem' }}
      >
        {editing ? 'Close filter' : 'Custom selection'}
      </button>

      {selectedAccountIds.length > 0 && !isFavoriteActive && (
        <button
          type="button"
          className="quiet"
          onClick={saveCurrentAsFavorite}
          style={{ fontSize: '0.85rem' }}
          title="Save the currently selected accounts as your favorite view"
        >
          Save favorite
        </button>
      )}

      {editing && (
        <div
          className="card"
          style={{
            width: '100%',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.75rem',
            alignItems: 'center',
            padding: '0.75rem 1rem',
            marginTop: '0.25rem',
          }}
        >
          {accounts.map((account) => (
            <label
              key={account.id}
              style={{ display: 'inline-flex', gap: '0.35rem', alignItems: 'center', cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={draftIds.includes(account.id)}
                onChange={() => toggleDraft(account.id)}
              />
              <span>{account.name}</span>
            </label>
          ))}
          <div style={{ display: 'flex', gap: '0.5rem', marginLeft: 'auto' }}>
            <button type="button" onClick={() => applySelection(draftIds)}>
              Apply
            </button>
            {draftIds.length > 0 && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setFavoriteIds(draftIds)
                  writeFavoriteCookie(draftIds)
                  applySelection(draftIds)
                }}
              >
                Save as favorite
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}