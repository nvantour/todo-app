// Onthouden threads, zodat een mail die al eens is opgehaald meteen opent.
// Alleen in het geheugen: de inhoud van mails komt niet in de opslag van de browser.
//
// Elke wijziging aan een thread (map, Klaar, concept, versturen) gooit de kopie weg. Een ophaling die
// toen al liep is dan ook verouderd: `ticket` legt vast hoe het stond toen de ophaling begon.

import type { Thread } from './gmail/api'

const MAX = 60

/** `h` = de stand (historyId) die de lijst toonde bij het ophalen; verandert die, dan is er iets nieuws. */
interface Entry { thread: Thread; h?: string }

const entries = new Map<string, Entry>()
const versions = new Map<string, number>()
let all = 0  // telt mee voor elke thread (bij een wijziging waarvan we de thread niet weten)

const key = (email: string, id: string) => `${email}/${id}`

export function peek(email: string, id: string): Entry | undefined {
  return entries.get(key(email, id))
}

export type Ticket = string
export const ticket = (email: string, id: string): Ticket => `${all}.${versions.get(key(email, id)) ?? 0}`

/** Bewaart de thread, tenzij hij intussen gewijzigd is. Geeft terug of hij nog actueel was. */
export function put(email: string, id: string, thread: Thread, t: Ticket, h?: string): boolean {
  if (t !== ticket(email, id)) return false
  const k = key(email, id)
  entries.delete(k)  // achteraan zetten: het langst ongebruikte gaat er als eerste uit
  entries.set(k, { thread, h })
  while (entries.size > MAX) entries.delete(entries.keys().next().value!)
  return true
}

/** De thread is gewijzigd: kopie weg, lopende ophalingen verouderd. */
export function drop(email: string, id: string) {
  const k = key(email, id)
  entries.delete(k)
  versions.set(k, (versions.get(k) ?? 0) + 1)
}

/** Een concept is weg of gewijzigd; bij welke thread het hoort weten we alleen uit de kopieën. */
export function dropDraft(draftId: string) {
  for (const [k, e] of entries) if (e.thread.draft?.id === draftId) entries.delete(k)
  all++
}

export function clearThreads() {
  entries.clear()
  all++
}
