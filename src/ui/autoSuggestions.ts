import { useEffect } from 'react'
import { useAppData } from '../data/store'
import { openSuggestions } from '../lib/selectors'
import { openSuggestionsPopup } from './overlays'

const SEEN_KEY = 'todo-app:suggestions-seen'

function readSeen(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeSeen(ids: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids))
  } catch {
    /* alleen voor deze sessie */
  }
}

/**
 * Opent de pop-up vanzelf zodra er een voorstel is dat je nog niet hebt gezien (bv. na de
 * agenda-scan van 07:00). Wat je al eens zag, laat hem niet opnieuw opengaan: daarvoor is de
 * balk op Vandaag en Taken. `paused`: niet storen (bv. tijdens het schrijven van een mail).
 */
export function useAutoOpenSuggestions(paused: boolean) {
  const data = useAppData()
  const ids = openSuggestions(data).map((s) => s.id)
  const key = ids.join(',')

  useEffect(() => {
    if (paused || ids.length === 0) return
    const seen = readSeen()
    const fresh = ids.some((id) => !seen.has(id))
    // alleen de open voorstellen bewaren, zodat de lijst niet blijft groeien
    writeSeen(ids)
    if (fresh) openSuggestionsPopup()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` vat `ids` samen
  }, [key, paused])
}
