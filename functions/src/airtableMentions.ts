// "@Naam" in een Airtable-reactie omzetten naar een echte tag, zodat die persoon een melding krijgt.
// Airtable kent alleen `@[userId]`; een naam blijft gewone tekst. Bronnen (nagelezen 2026-12-30):
//   https://airtable.com/developers/web/api/create-comment          tag = @[usr…] in `text`
//   https://airtable.com/developers/web/api/list-comments           author {id, email, name} en `mentioned` (scope data.recordComments:read)
//   https://airtable.com/developers/web/api/get-base-collaborators  userId en email, geen naam (scopes schema.bases:read, workspacesAndBases:read)
import { badRequest } from './errors'
import type { Fetch } from './googleAuth'

export interface Person {
  id: string
  /** Volledige naam; bij mensen uit de base afgeleid van het mailadres (`yentl.vanhees` → "yentl vanhees"). */
  name: string
}

/** Kleine letters, zonder accenten en tekens: "Maïté FREITAS" en "maite.freitas" worden gelijk. */
const key = (s: string) =>
  s
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}]/gu, '')

const firstName = (name: string) => key(name.trim().split(/\s+/)[0] ?? '')

/** De enige persoon die past, of null (niemand, of meer dan één). */
function only(people: Person[], fits: (p: Person) => boolean): string | null {
  const ids = new Set(people.filter(fits).map((p) => p.id))
  return ids.size === 1 ? [...ids][0] : null
}

// Een @ aan het begin van een woord (dus geen mailadres), met hooguit zes woorden erachter op dezelfde regel.
const AT = /(?<![\p{L}\p{N}._%+-])@(\p{L}[\p{L}'’-]*(?: \p{L}[\p{L}'’-]*){0,5})/gu

/**
 * Zet elke "@Naam" om. `groups` staat op volgorde van zekerheid: eerst wie al in de reacties voorkomt, dan de hele base.
 * De langste naam die klopt wint. Alleen een voornaam mag als er één iemand zo heet en er geen achternaam op volgt.
 */
export function addMentions(text: string, groups: Person[][]): { text: string; missing: string[] } {
  const missing: string[] = []
  const out = text.replace(AT, (all, run: string) => {
    const words = run.split(' ')
    const bare = (w: string) => w.replace(/['’]s$/, '')
    const tagged = (id: string, n: number) => {
      const used = words.slice(0, n).join(' ')
      const last = words[n - 1]
      return `@[${id}]${last.slice(bare(last).length)}${run.slice(used.length)}`
    }
    for (let n = words.length; n > 1; n--) {
      const wanted = key([...words.slice(0, n - 1), bare(words[n - 1])].join(' '))
      for (const people of groups) {
        const id = only(people, (p) => key(p.name) === wanted)
        if (id) return tagged(id, n)
      }
    }
    // "@Lotte Jansen" mag nooit een andere Lotte worden: volgt er een hoofdletter, dan is de voornaam niet genoeg.
    if (!words[1] || !/^\p{Lu}/u.test(words[1])) {
      const wanted = key(bare(words[0]))
      for (const people of groups) {
        const id = only(people, (p) => firstName(p.name) === wanted)
        if (id) return tagged(id, 1)
        if (people.some((p) => firstName(p.name) === wanted)) break // meer dan één: niet gokken
      }
    }
    const surname = words.slice(1).findIndex((w) => /^\p{Ll}/u.test(w) && !/^(van|de|der|den|het|ten|ter|la|le|di|da|von)$/u.test(w))
    missing.push(`@${words.slice(0, surname === -1 ? words.length : surname + 1).join(' ')}`)
    return all
  })
  return { text: out, missing }
}

interface CommentPage {
  comments?: { author?: { id?: string; name?: string }; mentioned?: Record<string, { id?: string; type?: string; displayName?: string }> }[]
}
interface BaseInfo {
  individualCollaborators?: Record<'baseCollaborators' | 'workspaceCollaborators', { userId?: string; email?: string }[] | undefined>
}

/**
 * De tekst met echte tags, klaar om te plaatsen. Is iemand niet te vinden, dan gaat er niets weg: anders lijkt het alsof
 * die persoon een melding kreeg.
 */
export async function withAirtableMentions(token: string, t: { baseId: string; tableId: string; recordId: string }, text: string, fetchImpl: Fetch = fetch): Promise<string> {
  if (!text.match(AT)) return text
  const get = async <T>(path: string): Promise<T | null> => {
    try {
      const res = await fetchImpl(`https://api.airtable.com/v0${path}`, { headers: { Authorization: `Bearer ${token}` } })
      return res.ok ? ((await res.json()) as T) : null
    } catch {
      return null
    }
  }
  const [page, base] = await Promise.all([
    get<CommentPage>(`/${t.baseId}/${t.tableId}/${t.recordId}/comments?pageSize=100`),
    get<BaseInfo>(`/meta/bases/${t.baseId}?include[]=collaborators`),
  ])
  if (!page && !base) throw badRequest('Niet verstuurd: Airtable gaf de namen niet door, dus taggen lukte niet. Probeer het zo nog eens.', 'mentions_unavailable')
  const inThread: Person[] = (page?.comments ?? []).flatMap((c) => [
    ...(c.author?.id && c.author.name ? [{ id: c.author.id, name: c.author.name }] : []),
    ...Object.values(c.mentioned ?? {}).flatMap((m) => (m.type === 'user' && m.id && m.displayName ? [{ id: m.id, name: m.displayName }] : [])),
  ])
  const c = base?.individualCollaborators
  const inBase: Person[] = [...(c?.baseCollaborators ?? []), ...(c?.workspaceCollaborators ?? [])].flatMap((p) => {
    const local = p.email?.split('@')[0] ?? ''
    // Zonder punt is het geen naam (info@, design@).
    return p.userId && local.includes('.') ? [{ id: p.userId, name: local.replace(/\./g, ' ') }] : []
  })
  const { text: out, missing } = addMentions(text, [inThread, inBase])
  if (missing.length) throw badRequest(`Niet verstuurd: ${missing.join(', ')} kan ik niet taggen in Airtable. Schrijf de volledige naam, of haal de @ weg.`, 'unknown_mention')
  return out
}
