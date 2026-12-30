// "@Naam" in een Airtable-reactie omzetten naar een echte tag, zodat die persoon een melding krijgt.
// Airtable kent alleen `@[userId]`; een naam blijft gewone tekst. Bronnen (nagelezen 2026-12-30):
//   https://airtable.com/developers/web/api/create-comment          tag = @[usr…] in `text`
//   https://airtable.com/developers/web/api/list-comments           author {id, email, name} en `mentioned` (scope data.recordComments:read)
//   https://airtable.com/developers/web/api/get-base-collaborators  userId en email, geen naam (scopes schema.bases:read, workspacesAndBases:read)
import { badRequest } from './errors'
import type { Fetch } from './googleAuth'
import { AT, addMentions, type Person } from './mentions'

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
  const { text: out, missing } = addMentions(text, [inThread, inBase], (id) => `@[${id}]`)
  if (missing.length) throw badRequest(`Niet verstuurd: ${missing.join(', ')} kan ik niet taggen in Airtable. Schrijf de volledige naam, of haal de @ weg.`, 'unknown_mention')
  return out
}
