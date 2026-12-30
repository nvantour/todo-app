// Ingeplande antwoorden (tab Antwoorden): Nino koos bij "Verwerk vinkjes" een tijdstip. Elke 5 minuten kijkt de
// server wat aan de beurt is. Alleen de app kan een kaart op 'scheduled' zetten; Claude kan dat niet.
import { randomUUID } from 'node:crypto'
import type { Reply } from '../../src/model/types'
import { logEntry } from '../../src/data/replyRules'
import { postAirtableComment } from './airtable'
import { withAirtableMentions } from './airtableMentions'
import { HttpError, badRequest } from './errors'
import type { GoogleService } from './google'
import type { PushService } from './push'
import type { Repo } from './repo'

export interface DeliverDeps {
  google?: Pick<GoogleService, 'sendChat' | 'sendMailDraft'> | null
  airtableToken?: () => string | undefined
  fetch?: typeof fetch
}

/** Google Chat of Airtable: het antwoord plaatsen. Mail gaat via een klaargezet Gmail-concept (alleen ingepland). */
export async function deliver(deps: DeliverDeps, uid: string, reply: Reply, text: string): Promise<void> {
  const google = () => {
    if (!deps.google) throw new HttpError(503, 'not_configured', 'Koppelen met Google is nog niet ingesteld op de server.')
    return deps.google
  }
  if (reply.channel === 'gchat') {
    if (!reply.target.space) throw badRequest('Onbekend in welke space dit gesprek staat.', 'no_target')
    return google().sendChat(uid, reply.target.space, text, reply.target.thread)
  }
  if (reply.channel === 'airtable') {
    const token = deps.airtableToken?.()
    if (!token) throw new HttpError(503, 'not_configured', 'Airtable is nog niet ingesteld op de server (AIRTABLE_API_TOKEN).')
    const { baseId, tableId, recordId, parentCommentId } = reply.target
    if (!baseId || !tableId || !recordId) throw badRequest('Onbekend op welk Airtable-record deze reactie hoort.', 'no_target')
    // "@Naam" wordt een echte tag; lukt dat niet, dan gaat er niets weg.
    const tagged = await withAirtableMentions(token, { baseId, tableId, recordId }, text, deps.fetch)
    return postAirtableComment(token, { baseId, tableId, recordId, parentCommentId }, tagged, deps.fetch)
  }
  throw badRequest('Dit kanaal verstuurt niet via de server.', 'wrong_channel')
}

export interface ScheduledDeps extends DeliverDeps {
  repo: Repo
  push?: Pick<PushService, 'sendToUser'>
  now?: () => Date
  onError?: (e: unknown) => void
}

/** Is deze kaart ingepland en is het zover? */
const due = (r: Reply, now: string) => r.status === 'scheduled' && !!r.sendAt && Date.parse(r.sendAt) <= Date.parse(now)

/** Verstuurt wat aan de beurt is. Teams en Slack gaan naar de wachtrij van de wachter op de laptop. */
export async function sendDue(deps: ScheduledDeps, uid: string): Promise<{ sent: number; queued: number; failed: number }> {
  const stamp = () => (deps.now?.() ?? new Date()).toISOString()
  const out = { sent: 0, queued: 0, failed: 0 }
  const start = stamp()
  for (const { id } of (await deps.repo.listReplies(uid, ['scheduled'])).filter((r) => due(r, start))) {
    // In één stap claimen: zette Nino hem net terug, of loopt er nog een ronde, dan gaat er niets (dubbel) uit.
    const r = await deps.repo.updateReplyIf(uid, id, (cur) =>
      due(cur, start) ? { ...cur, status: cur.channel === 'teams' || cur.channel === 'slack' ? 'approved' : 'sending', approvedAt: start, updatedAt: start } : null,
    )
    if (!r) continue
    try {
      if (r.status === 'approved') out.queued++
      else {
        if (r.channel === 'mail') {
          if (!r.gmailDraftId) throw badRequest('Het klaargezette concept ontbreekt.', 'no_draft')
          if (!deps.google) throw new HttpError(503, 'not_configured', 'Koppelen met Google is nog niet ingesteld op de server.')
          await deps.google.sendMailDraft(uid, r.gmailDraftId, r.target.threadId)
        } else await deliver(deps, uid, r, r.draft)
        out.sent++
      }
    } catch (e) {
      deps.onError?.(e)
      out.failed++
      const error = e instanceof HttpError ? e.message : 'Versturen op het geplande moment mislukte. Kijk in het gesprek of het er staat.'
      await deps.repo.updateReplyIf(uid, id, (cur) => ({ ...cur, status: 'failed', error, sendAt: null, updatedAt: stamp() }))
      continue
    }
    // Vanaf hier is het bericht weg: een fout in de administratie mag de kaart niet op mislukt zetten.
    try {
      const at = stamp()
      if (r.status === 'sending') await deps.repo.updateReplyIf(uid, id, (cur) => ({ ...cur, status: 'sent', sentAt: at, error: null, sendAt: null, gmailDraftId: null, updatedAt: at }))
      if (r.compose?.mode !== 'fwd' || r.channel !== 'mail') await deps.repo.saveReplyLog(uid, logEntry(r, r.draft, randomUUID(), at))
    } catch (e) {
      deps.onError?.(e)
    }
  }
  if (out.failed) {
    await deps.push
      ?.sendToUser(uid, { title: 'Ingepland antwoord niet verstuurd', body: `${out.failed} ${out.failed === 1 ? 'antwoord is' : 'antwoorden zijn'} mislukt. De reden staat op de kaart.`, url: '/antwoorden', tag: 'ingepland' })
      .catch((e: unknown) => deps.onError?.(e))
  }
  return out
}
