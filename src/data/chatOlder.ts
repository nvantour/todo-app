// "Eerdere berichten laden" in het paneel met het gesprek (tab Antwoorden), alleen voor Google Chat.
// De server leest ze op dat moment uit Google Chat (`GET /api/replies/:id/older`, aanroep: `loadOlderChat` in
// sendReply.ts); ze worden nergens opgeslagen en zijn weg zodra het paneel dichtgaat.
import type { Reply, ReplyMessage } from '../model/types'

export interface OlderMessages {
  /** De berichten van vlak vóór het gevraagde tijdstip, oudste eerst. */
  messages: ReplyMessage[]
  /** Is er daarvoor nog meer? */
  more: boolean
}

/** Kan dit gesprek verder terug gelezen worden? Alleen Google Chat, en alleen als we weten waar en vanaf wanneer. */
export function canLoadOlder(reply: Pick<Reply, 'channel' | 'target' | 'messages'>): boolean {
  return reply.channel === 'gchat' && Boolean(reply.target.space) && Boolean(reply.messages[0]?.at)
}

/**
 * Nieuwe oogst vóór wat er al staat zetten. Een bericht dat er al is (op de kaart of eerder geladen) komt niet dubbel.
 * `incoming` en `older` staan oudste eerst.
 */
export function mergeOlder(incoming: ReplyMessage[], older: ReplyMessage[], onCard: ReplyMessage[]): ReplyMessage[] {
  const known = new Set([...older, ...onCard].map((m) => m.id).filter(Boolean))
  return [...incoming.filter((m) => !m.id || !known.has(m.id)), ...older]
}

const DAY_MS = 86_400_000

/**
 * Testmodus zonder server: verzonnen eerdere berichten, zodat het paneel te testen is.
 * Twee keer laden levert berichten op; daarna is het "begin van het gesprek" bereikt.
 */
export function sampleOlder(reply: Pick<Reply, 'who' | 'title' | 'messages'>, beforeISO: string): OlderMessages {
  const before = Date.parse(beforeISO)
  const first = Date.parse(reply.messages[0]?.at ?? beforeISO)
  const end = before - DAY_MS
  const who = reply.who || reply.title
  const texts = ['Voorbeeld van een eerder bericht (testmodus).', 'Nog een eerder bericht.', 'En het antwoord daarop.']
  return {
    messages: texts.map((text, i) => ({
      author: i === 2 ? 'Nino' : who,
      text,
      at: new Date(end - (texts.length - 1 - i) * 3_600_000).toISOString(),
      ...(i === 2 ? { mine: true } : {}),
      id: `voorbeeld/${end}/${i}`,
      reactions: [],
    })),
    more: first - end < 2 * DAY_MS,
  }
}
