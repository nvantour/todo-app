import type { Reply, ReplyCompose, ReplyMessage } from '../model/types'
import { sampleOlder, type OlderMessages } from './chatOlder'
import type { OutgoingFile } from '../mail/mail'
import { store } from './store'
import { ServerError, apiCall, hasServer } from './server'
import { newId, nowISO } from './logic'
import { CHANNEL_NAME, actionKey, buildReaction, canRunAction, canSendSide, closing, enqueue, stepReaction } from './replies'
import { logEntry } from './replyRules'

/**
 * Het vinkje op een kaart. Nino keurt de tekst goed; daarna:
 * - mail: de app verstuurt zelf via Gmail, als antwoord in de thread (en haalt hem uit Nieuw, zoals in Mail);
 * - Google Chat: de server verstuurt met de Google-koppeling;
 * - Airtable: de server plaatst een reactie op het record (als antwoord op de reactie waar je op reageert);
 * - Teams en Slack: status "approved"; de wachter op de laptop (claude-sender/) laat Claude precies deze tekst versturen.
 * Claude verstuurt nooit zelf: alleen deze klik zet iets in gang.
 */
export async function approveReply(reply: Reply, draft: string, mailExtra: { compose?: ReplyCompose; files?: OutgoingFile[] } = {}): Promise<void> {
  const text = draft.trim()
  const forwarding = reply.channel === 'mail' && mailExtra.compose?.mode === 'fwd'
  if (!text && !forwarding) throw new Error('Het antwoord is leeg.')
  const stamp = nowISO()
  const edited = reply.draftEdited || text !== reply.draft.trim()
  // Voor de meting: ging het concept van Claude ongewijzigd de deur uit? (Doorsturen telt niet mee.)
  const log = (at: string) => {
    if (!forwarding) store.logReply(logEntry({ ...reply, draftEdited: edited }, text, newId(), at))
  }

  if (reply.channel === 'teams' || reply.channel === 'slack') {
    store.updateReply(reply.id, { draft: text, draftEdited: edited, status: 'approved', approvedAt: stamp, error: null })
    log(stamp)
    return
  }

  // Testmodus zonder server: doen alsof, zodat de kaart te testen is.
  if (!hasServer()) {
    store.updateReply(reply.id, { draft: text, draftEdited: edited, status: 'sent', approvedAt: stamp, sentAt: stamp, error: null })
    log(stamp)
    return
  }

  store.updateReply(reply.id, { draft: text, draftEdited: edited, status: 'sending', approvedAt: stamp, error: null })
  dropPlannedDraft(reply)
  try {
    if (reply.channel === 'mail') await sendMail(reply, text, mailExtra.compose, mailExtra.files)
    else await apiCall(`/replies/${encodeURIComponent(reply.id)}/send`, { method: 'POST', body: JSON.stringify({ text }) })
    const sentAt = nowISO()
    store.updateReply(reply.id, { status: 'sent', sentAt, error: null })
    log(sentAt)
  } catch (e) {
    store.updateReply(reply.id, { status: 'failed', error: e instanceof Error ? e.message : 'Versturen mislukt.' })
  }
}

/**
 * Inplannen: de server verstuurt op `at` (elke 5 minuten kijkt hij, zie functions/src/scheduledSend.ts), ook als de app
 * dicht is. Teams en Slack gaan dan naar de wachter op de laptop. Een mail zetten we nu al compleet (handtekening,
 * bijlagen) als concept in Gmail; de server verstuurt precies dat concept.
 */
export async function scheduleReply(reply: Reply, draft: string, at: Date, mailExtra: { compose?: ReplyCompose; files?: OutgoingFile[] } = {}): Promise<void> {
  const text = draft.trim()
  const isMail = reply.channel === 'mail'
  if (!text && !(isMail && mailExtra.compose?.mode === 'fwd')) throw new Error('Het antwoord is leeg.')
  const stamp = nowISO()
  const base = { draft: text, draftEdited: reply.draftEdited || text !== reply.draft.trim(), approvedAt: stamp, error: null }
  const planned = { ...base, status: 'scheduled' as const, sendAt: at.toISOString() }
  if (!isMail || !hasServer()) return store.updateReply(reply.id, planned)
  store.updateReply(reply.id, { ...base, status: 'sending' })
  dropPlannedDraft(reply)
  try {
    const { mail, email, message } = await prepareMail(reply, text, mailExtra.compose, mailExtra.files)
    const { id } = await mail.createDraft(email, message)
    store.updateReply(reply.id, { ...planned, gmailDraftId: id })
  } catch (e) {
    store.updateReply(reply.id, { status: 'failed', error: `Inplannen mislukt: ${e instanceof Error ? e.message : 'onbekende fout'}` })
  }
}

/** Het concept van een eerdere planning opruimen in Gmail. Lukt dat niet, dan blijft er alleen een concept staan. */
function dropPlannedDraft(reply: Reply): void {
  const id = reply.gmailDraftId
  if (!id || !hasServer()) return
  store.updateReply(reply.id, { gmailDraftId: null })
  void Promise.all([import('../mail/gmail/auth'), import('../mail/mail')])
    .then(async ([{ checkAccess }, mail]) => {
      const access = await checkAccess()
      if (access.ok) await mail.deleteDraft(access.email, id)
    })
    .catch(() => undefined)
}

async function sendMail(reply: Reply, text: string, compose?: ReplyCompose, files: OutgoingFile[] = []) {
  const { mail, email, thread, message } = await prepareMail(reply, text, compose, files)
  await mail.send(email, message)
  await mail.setInInbox(email, thread.id, false).catch(() => undefined)
}

/** De mail zoals hij de deur uitgaat: tekst, handtekening, citaat, adressen en bijlagen. */
async function prepareMail(reply: Reply, text: string, compose?: ReplyCompose, files: OutgoingFile[] = []) {
  const threadId = reply.target.threadId
  if (!threadId) throw new Error('Onbekend welke mail-thread dit is.')
  // De mailcode pas laden als hij nodig is (hij is groot).
  const [{ checkAccess }, mail, { draftFor, outgoing }] = await Promise.all([import('../mail/gmail/auth'), import('../mail/mail'), import('../mail/compose')])
  const access = await checkAccess()
  if (!access.ok) throw new Error('Mail is niet gekoppeld. Koppel Google opnieuw in Instellingen.')
  const email = access.email
  const [thread, sig] = await Promise.all([mail.getThread(email, threadId), mail.getSignature(email).catch(() => ({ html: '', text: '' }))])
  // Zoals in de Mail-tab: beantwoorden, allen beantwoorden of doorsturen, met wat Nino in Aan/Cc/Bcc zette.
  const mode = compose?.mode ?? 'reply'
  const draft = draftFor(thread, mode, email, text)
  if (compose?.to?.trim()) draft.to = compose.to
  if (compose?.cc !== undefined) draft.cc = compose.cc
  if (compose?.bcc !== undefined) draft.bcc = compose.bcc
  if (mode === 'fwd' && !draft.to.trim()) throw new Error('Vul in aan wie je de mail doorstuurt.')
  // Doorsturen: de bijlagen van het oorspronkelijke bericht gaan mee, net als in de Mail-tab.
  const original = mode === 'fwd' ? await originalFiles(mail, email, thread) : []
  draft.att = [...original, ...files]
  return { mail, email, thread, message: outgoing(draft, thread, sig) }
}

async function originalFiles(mail: typeof import('../mail/mail'), email: string, t: import('../mail/mail').Thread): Promise<OutgoingFile[]> {
  const m = t.messages.at(-1)
  const list = (m?.attachments ?? []).filter((a) => a.id)
  return Promise.all(
    list.map(async (a) => {
      const bytes = await mail.getAttachment(email, m!.id, a.id!)
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { name: a.name, mime: a.mime ?? 'application/octet-stream', size: a.size, data: btoa(bin) }
    }),
  )
}

/** Mail zonder antwoord archiveren (uit Nieuw). Mislukt het, dan blijft de mail gewoon in de inbox staan. */
export async function archiveMail(reply: Reply): Promise<void> {
  const threadId = reply.target.threadId
  if (reply.channel !== 'mail' || !threadId || !hasServer()) return
  const [{ checkAccess }, mail] = await Promise.all([import('../mail/gmail/auth'), import('../mail/mail')])
  const access = await checkAccess()
  if (access.ok) await mail.setInInbox(access.email, threadId, false)
}

/** Vinkje "Op je lijst": een taak in het werk-OS, met een link naar het gesprek. */
export function taskFromReply(reply: Reply): void {
  store.addTodo({
    title: reply.task?.trim() || `Antwoorden: ${reply.title}`,
    note: reply.reason,
    projectId: reply.projectId,
    source: {
      type: reply.channel === 'mail' ? 'mail' : reply.channel === 'airtable' ? 'airtable' : 'chat',
      label: `${CHANNEL_NAME[reply.channel]} · ${reply.title}`,
      url: reply.url ?? undefined,
      externalId: reply.externalId,
    },
  })
}

/** Negeren: kaart weg. Komt er later een nieuw bericht in dit gesprek, dan zet een nieuwe ronde hem terug. */
export function dismissReply(reply: Reply, note = 'door jou afgehandeld'): void {
  dropPlannedDraft(reply)
  store.updateReply(reply.id, closing('me', note, nowISO()))
}

/**
 * Stil gearchiveerd, maar toch van belang: terug in je Gmail-inbox. De kaart blijft dicht (er hoeft geen antwoord op);
 * omdat er een kaart voor deze thread is, archiveert de scan hem niet opnieuw.
 */
export async function restoreQuiet(reply: Reply): Promise<void> {
  const threadId = reply.target.threadId
  if (hasServer() && threadId) {
    const [{ checkAccess }, gmail] = await Promise.all([import('../mail/gmail/auth'), import('../mail/gmail/api')])
    const access = await checkAccess()
    if (!access.ok) throw new Error('Mail is niet gekoppeld. Koppel Google opnieuw in Instellingen.')
    await gmail.setInInbox(access.email, threadId, true)
  }
  store.updateReply(reply.id, closing('me', 'teruggezet in je inbox', nowISO()))
}

/** Mislukt, ingepland of per ongeluk goedgekeurd: terug naar open, zodat Nino opnieuw kan kiezen. */
export function reopenReply(reply: Reply): void {
  store.updateReply(reply.id, { status: 'open', error: null, approvedAt: null, sendAt: null })
  dropPlannedDraft(reply)
}

/**
 * Emoji op een bericht zetten. Alleen deze klik in de app zet het in gang (Claude kan het niet).
 * - Google Chat: de server zet de emoji meteen, met de Google-koppeling.
 * - Teams en Slack: het verzoek komt in de wachtrij van de kaart; de wachter op de laptop laat Claude hem zetten
 *   (Slack-koppeling, Teams in de Claude-browser). Claude zet alleen wat hier is aangeklikt.
 */
export async function reactToMessage(reply: Reply, message: ReplyMessage, emoji: string): Promise<void> {
  const req = buildReaction(reply, message, emoji, newId(), nowISO())
  const current = () => store.getSnapshot().replies.find((r) => r.id === reply.id) ?? reply
  store.updateReply(reply.id, { reactionQueue: enqueue(current().reactionQueue, req) })
  if (reply.channel !== 'gchat') return

  const finish = (status: 'sent' | 'failed', error?: string) => {
    const next = stepReaction(current(), req.id, status, nowISO(), error)
    if (next) store.updateReply(reply.id, { reactionQueue: next.reactionQueue, messages: next.messages, status: next.status })
  }
  // Testmodus zonder server: doen alsof, zodat de kaart te testen is.
  if (!hasServer()) return finish('sent')
  try {
    await apiCall(`/replies/${encodeURIComponent(reply.id)}/react`, { method: 'POST', body: JSON.stringify({ messageId: req.messageId, emoji }) })
    finish('sent')
  } catch (e) {
    finish('failed', e instanceof Error ? e.message : 'Emoji zetten mislukt.')
  }
}

/**
 * De berichten van een Google Chat-gesprek van vlak vóór `beforeISO`, voor "Eerdere berichten laden" in het paneel.
 * Alleen lezen: de server haalt ze op dat moment uit Google Chat en er wordt niets opgeslagen.
 */
export async function loadOlderChat(reply: Reply, beforeISO: string): Promise<OlderMessages> {
  // Testmodus zonder server: voorbeeldberichten, zodat het paneel te testen is.
  if (!hasServer()) return sampleOlder(reply, beforeISO)
  try {
    return await apiCall<OlderMessages>(`/replies/${encodeURIComponent(reply.id)}/older?before=${encodeURIComponent(beforeISO)}`)
  } catch (e) {
    // Een server van vóór deze functie kent het adres nog niet.
    if (e instanceof ServerError && e.status === 405) throw new Error('Verder terug lezen werkt pas als de server is bijgewerkt.')
    throw e
  }
}

/** Een mislukte emoji weghalen van de kaart. */
export function forgetReaction(reply: Reply, reactionId: string): void {
  const now = store.getSnapshot().replies.find((r) => r.id === reply.id) ?? reply
  store.updateReply(reply.id, { reactionQueue: (now.reactionQueue ?? []).filter((q) => q.id !== reactionId) })
}

/**
 * Het vinkje bij een actie: de wijziging in Airtable die Claude voorstelde. Alleen deze klik zet het in gang.
 * `key` is de vingerafdruk van de actie die Nino aanvinkte; is de actie intussen vervangen, dan gebeurt er niets.
 * De server controleert alles opnieuw (veld, keuze, huidige waarde), schrijft, leest het na en zet de uitslag op
 * de kaart. Geeft true als alles is uitgevoerd; bij false gaat de rest van de kaart (versturen, afhandelen) niet door.
 */
export async function runAction(reply: Reply, key: string): Promise<boolean> {
  const action = reply.action
  if (!action || !canRunAction(reply) || key !== actionKey(action)) return false
  // Testmodus zonder server: doen alsof, zodat de kaart te testen is.
  if (!hasServer()) {
    store.updateReply(reply.id, { action: { ...action, status: 'done', error: null, stepsDone: action.steps.length, doneAt: nowISO() } })
    return true
  }
  try {
    const out = await apiCall<{ done: boolean }>(`/replies/${encodeURIComponent(reply.id)}/action`, { method: 'POST', body: JSON.stringify({ key }) })
    return out.done
  } catch (e) {
    // Loopt hij al (dubbele klik), dan zet de eerste aanroep de uitslag op de kaart.
    if (e instanceof ServerError && e.code === 'action_running') return false
    store.updateReply(reply.id, { action: { ...action, status: 'failed', error: e instanceof Error ? e.message : 'Uitvoeren mislukt.', doneAt: nowISO() } })
    return false
  }
}

/**
 * Het vinkje bij een bericht aan iemand anders. De server controleert of de ontvanger echt in dat gesprek zit en
 * verstuurt dan. Geeft true als het weg is; bij false gaat de rest van de kaart niet door.
 */
export async function sendSide(reply: Reply, draft: string): Promise<boolean> {
  const side = reply.side
  const text = draft.trim()
  if (!side || !text || !canSendSide(reply)) return false
  const put = (patch: Partial<typeof side>) => store.updateReply(reply.id, { side: { ...side, text, error: null, ...patch } })
  if (hasServer()) {
    put({ status: 'sending' })
    try {
      await apiCall(`/replies/${encodeURIComponent(reply.id)}/side`, { method: 'POST', body: JSON.stringify({ text, space: side.space }) })
    } catch (e) {
      put({ status: 'failed', error: e instanceof Error ? e.message : 'Versturen mislukt.' })
      return false
    }
  }
  put({ status: 'sent', sentAt: nowISO() })
  return true
}

/** Het bericht aan iemand anders toch niet: weg van de kaart. */
export const dropSide = (reply: Reply) => store.updateReply(reply.id, { side: null })

/** "Opdracht aan Claude": Nino typt wat er moet gebeuren; de wachter op de laptop laat Claude er meteen een voorstel van maken (anders de uurronde). */
export const giveOrder = (reply: Reply, text: string) => store.updateReply(reply.id, { order: { text: text.trim(), at: nowISO() }, orderOpen: true })

/** De opdracht intrekken zolang Claude hem nog niet heeft opgepakt. Een eerder voorstel komt dan weer in beeld. */
export const withdrawOrder = (reply: Reply) => store.updateReply(reply.id, { order: null, orderOpen: false })
