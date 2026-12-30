// "@Naam" in een Google Chat-antwoord omzetten naar een echte tag. Bron (nagelezen 2026-12-30):
//   https://developers.google.com/workspace/chat/format-messages   `<users/123>` tagt iemand, `<users/all>` iedereen
// Alleen leden van het gesprek: hun naam geeft Google door, en alleen zij lezen het bericht.
import { HttpError, badRequest } from './errors'
import type { GoogleApi } from './googleApi'
import { AT, addMentions } from './mentions'

export async function withChatMentions(api: Pick<GoogleApi, 'listMembers'>, space: string, text: string): Promise<string> {
  const ready = text.replace(/(?<![\p{L}\p{N}._%+-])@all(?![\p{L}\p{N}])/gu, '<users/all>')
  if (!ready.match(AT)) return ready
  const members = await api.listMembers(space).catch((e: unknown) => {
    if (e instanceof HttpError) throw new HttpError(e.status, e.code, `Niet verstuurd: de namen in dit gesprek ophalen lukte niet, dus taggen ook niet. ${e.message}`)
    throw e
  })
  const people = members.flatMap((m) => (m.name && m.displayName ? [{ id: m.name, name: m.displayName }] : []))
  const { text: out, missing } = addMentions(ready, [people], (id) => `<${id}>`)
  if (missing.length) throw badRequest(`Niet verstuurd: ${missing.join(', ')} kan ik niet vinden in dit gesprek in Google Chat. Schrijf de volledige naam, of haal de @ weg.`, 'unknown_mention')
  return out
}
