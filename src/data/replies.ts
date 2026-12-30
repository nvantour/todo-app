import type { AppData, ReactionRequest, ReactionStatus, Reply, AirtableAction, AirtableStep, ReplyChannel, ReplyGroup, ReplyMessage, ReplyOrder, ReplyReaction, ReplyStatus, ReplyTarget, ReplyTest, ReplyZaak, SideMessage } from '../model/types'

/** Wat Claude (met concept) of de scan op de server (zonder concept: `draft` leeg) aanlevert voor één gesprek. */
export interface IncomingReply {
  channel: ReplyChannel
  externalId: string
  title: string
  who: string
  projectId?: string | null
  url?: string | null
  target: ReplyTarget
  messages: ReplyMessage[]
  draft: string
  reason?: string
  /** Groep op de tab (Claude). Ontbreekt = wat er al stond. */
  group?: ReplyGroup
  /** Voorstel voor "Op je lijst" (Claude). Ontbreekt = wat er al stond. */
  task?: string
  /** Een beslissing met opties en advies (Claude). Ontbreekt = wat er al stond. */
  zaak?: ReplyZaak
  /** Stand van de tests uit Airtable (Claude). Ontbreekt = wat er al stond. */
  tests?: ReplyTest[]
  /** Opvolgen (scan): het laatste bericht is van Nino zelf; dat telt hier niet als "al beantwoord". */
  followUp?: boolean
  /** Voorstel voor een wijziging in Airtable (Claude). Ontbreekt = wat er al stond. */
  action?: Pick<AirtableAction, 'label' | 'steps' | 'letOp'>
  /** Antwoord op een opdracht van Nino waar Claude geen actie van kon maken: waarom niet, en wat dan wel. */
  orderNote?: string
}

/** Groepen op de tab, in volgorde, met de uitleg eronder. */
/** 'zaken' kiest Claude niet zelf: een kaart met een zaak staat daar vanzelf. */
export type GroupKey = ReplyGroup | 'zaken' | 'ingepland'

export const GROUPS: { key: GroupKey; title: string; hint: string }[] = [
  { key: 'vandaag', title: 'Vandaag', hint: 'Vervalt vandaag, of doet schade als het blijft liggen.' },
  { key: 'zaken', title: 'Zaken', hint: 'Hier moet jij iets beslissen. Open de zaak voor de opties en het advies.' },
  { key: 'checken', title: 'Even checken', hint: 'Een kort antwoord, een afspraak, even kijken.' },
  { key: 'opvolgen', title: 'Opvolgen', hint: 'Jij vroeg iets en er kwam nog geen antwoord.' },
  { key: 'lijst', title: 'Naar je lijst', hint: 'Later lezen of doen.' },
  { key: 'archiveren', title: 'Archiveren', hint: 'Hoeft volgens Claude geen antwoord.' },
  { key: 'ingepland', title: 'Ingepland', hint: 'Wordt op het gekozen moment verstuurd. Toch niet? Zet hem terug.' },
]

const CLAUDE_GROUPS: ReplyGroup[] = ['vandaag', 'checken', 'opvolgen', 'lijst', 'archiveren']

/** Waar een kaart staat. Een zaak staat onder Zaken; een herinnering die afging, en een opvolgkaart, onder Opvolgen. */
export function groupOf(r: Pick<Reply, 'group' | 'zaak' | 'snoozeUntil' | 'followUp'> & Partial<Pick<Reply, 'status'>>): GroupKey {
  if (r.status === 'scheduled') return 'ingepland'
  if (r.zaak) return 'zaken'
  if (r.snoozeUntil || r.followUp) return 'opvolgen'
  return r.group && CLAUDE_GROUPS.includes(r.group) ? r.group : 'checken'
}

/** Weggezet met "Herinner me" en nog niet aan de beurt. */
export const isSnoozed = (r: Pick<Reply, 'snoozeUntil'>, now = Date.now()) => !!r.snoozeUntil && Date.parse(r.snoozeUntil) > now

/** De herinneringen die nog moeten komen, eerstvolgende eerst. */
export function snoozedReplies(data: AppData, now = Date.now()): Reply[] {
  return data.replies
    .filter((r) => (r.status === 'open' || r.status === 'failed') && isSnoozed(r, now))
    .sort((a, b) => (a.snoozeUntil ?? '').localeCompare(b.snoozeUntil ?? ''))
}

/** Dichte kaarten van de laatste 24 uur, voor het paneel onder de kanalen. Nieuwste eerst. */
export function recentlyClosed(data: AppData, now = Date.now()): Reply[] {
  const day = 24 * 3600_000
  return data.replies
    .filter((r) => r.status === 'dismissed' && r.closedAt && now - Date.parse(r.closedAt) < day)
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))
}

/** Velden om een kaart te sluiten, met de reden erbij. */
export const closing = (by: 'answered' | 'me' | 'quiet', note: string, stamp: string): Pick<Reply, 'status' | 'closedBy' | 'closedNote' | 'closedAt' | 'error'> => ({
  status: 'dismissed',
  closedBy: by,
  closedNote: note,
  closedAt: stamp,
  error: null,
})

export const CHANNEL_NAME: Record<ReplyChannel, string> = { mail: 'Mail', gchat: 'Google Chat', slack: 'Slack', teams: 'Teams', airtable: 'Airtable' }

/** Volgorde van de kanalen op de tab. */
export const CHANNELS: ReplyChannel[] = ['mail', 'gchat', 'teams', 'slack', 'airtable']

/** Kanalen die de app (of de server) zelf verstuurt; de rest gaat via de wachter op de laptop (claude-sender/). */
export const SENT_BY_APP: ReplyChannel[] = ['mail', 'gchat', 'airtable']

const STATUSES: ReplyStatus[] = ['open', 'scheduled', 'approved', 'sending', 'sent', 'failed', 'dismissed']

type Raw = Record<string, unknown>

export function normalizeReply(id: string, raw: Raw): Reply {
  const r = raw as Partial<Reply>
  return {
    channel: 'mail',
    title: '',
    who: '',
    projectId: null,
    url: null,
    externalId: id,
    messages: [],
    draft: '',
    draftEdited: false,
    reason: '',
    error: null,
    approvedAt: null,
    sentAt: null,
    createdAt: '',
    updatedAt: '',
    ...r,
    reactionQueue: Array.isArray(r.reactionQueue) ? r.reactionQueue : [],
    target: (r.target as ReplyTarget) ?? {},
    status: STATUSES.includes(r.status as ReplyStatus) ? (r.status as ReplyStatus) : 'open',
    id,
  }
}

/** Kaarten op de tab: alles wat nog niet klaar is, en wat de laatste dag verstuurd is. Nieuwste bovenaan. */
export function visibleReplies(data: AppData, now = Date.now()): Reply[] {
  const day = 24 * 3600_000
  return data.replies
    .filter((r) => r.status !== 'dismissed' && !isSnoozed(r, now) && (r.status !== 'sent' || (r.sentAt && now - Date.parse(r.sentAt) < day)))
    .sort((a, b) => rank(a) - rank(b) || lastAt(b).localeCompare(lastAt(a)))
}

const rank = (r: Reply) => (r.status === 'failed' ? 0 : r.status === 'open' ? 1 : r.status === 'sent' ? 3 : 2)
const lastAt = (r: Reply) => r.messages.at(-1)?.at ?? r.createdAt

/** Teller in het menu: wat op Nino wacht (open of mislukt). */
export const waitingReplies = (data: AppData, now = Date.now()) => data.replies.filter((r) => (r.status === 'open' || r.status === 'failed') && !isSnoozed(r, now)).length

/**
 * Een nieuwe ronde van Claude samenvoegen met wat er al staat (zelfde kanaal + externalId = zelfde gesprek).
 * - Nieuw gesprek → nieuwe kaart.
 * - Open kaart → berichten bijwerken; het antwoord alleen als Nino het niet zelf heeft aangepast
 *   en er een nieuw voorstel is (de scan levert er geen, dan blijft het voorstel van Claude staan).
 * - Verstuurd of genegeerd, maar er is sindsdien een nieuw bericht van een ander → weer open met het nieuwe voorstel.
 * - Goedgekeurd of bezig met versturen → niet aanraken.
 * - Nino heeft in het gesprek zelf al gereageerd (bericht of emoji, zie answeredByMe) → geen nieuwe kaart,
 *   een open kaart gaat weg (`dismissed`, ook als hij het concept had aangepast) en niets gaat weer open.
 */
/**
 * Heeft Nino in dit gesprek al gereageerd? Ja als er na het laatste bericht van een ander een bericht van hem
 * staat, of als hij een emoji op dat laatste bericht zette. Berichten staan oudste eerst.
 * Alleen berichten van Nino zelf (en geen van een ander): ook klaar. Geen berichten: onbekend, dus nee.
 * Een emoji die hij vanuit de app zette (`fromApp`, de wachtrij van de kaart) telt niet: daar vraagt de kaart
 * zelf "Klaar met dit gesprek?", en "Ik antwoord ook" moet dan open blijven.
 */
export function answeredByMe(messages: ReplyMessage[], fromApp: ReactionRequest[] = []): boolean {
  let lastOther = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].mine) {
      lastOther = i
      break
    }
  }
  if (lastOther === -1) return messages.length > 0
  if (messages.slice(lastOther + 1).some((m) => m.mine)) return true
  const last = messages[lastOther]
  return !!last.reactions?.some((r) => r.mine && !fromApp.some((q) => q.status !== 'failed' && q.emoji === r.emoji && requestMatches(q, last)))
}

/**
 * Je verstuurde antwoord als bericht voor in het gesprek, zodat je daar ziet dat het weg is. Alleen bij status `sent`:
 * die komt pas als het kanaal het bericht heeft aangenomen. Wordt niet opgeslagen; heeft een ronde het echte bericht
 * al binnengehaald, of is er niets te tonen, dan `null`.
 */
export function sentMessage(r: Pick<Reply, 'status' | 'draft' | 'approvedAt' | 'sentAt' | 'messages' | 'compose'>): ReplyMessage | null {
  if (r.status !== 'sent' || !r.sentAt || !r.draft.trim() || r.compose?.mode === 'fwd') return null
  // Een minuut speling: de klok van het kanaal loopt niet precies gelijk, en Airtable rondt af op de seconde.
  const from = Date.parse(r.approvedAt ?? r.sentAt) - 60_000
  if (r.messages.some((m) => m.mine && m.at && Date.parse(m.at) >= from)) return null
  return { author: 'Nino van Tour', text: r.draft.trim(), at: r.sentAt, mine: true }
}

export type ReplyChange = 'created' | 'updated' | 'reopened' | 'closed' | 'skipped'

/** Het concept van Claude apart bewaren (voor de meting); een leeg concept (scan) telt niet. */
const claudeDraftOf = (draft: string): Pick<Reply, 'claudeDraft'> => (draft.trim() ? { claudeDraft: draft } : {})

export function mergeReply(existing: Reply | undefined, input: IncomingReply, stamp: string, newId: () => string): { reply: Reply; change: ReplyChange } {
  const base: Pick<Reply, 'channel' | 'externalId' | 'title' | 'who' | 'url' | 'target' | 'messages' | 'reason' | 'group' | 'task' | 'zaak' | 'tests' | 'followUp'> = {
    channel: input.channel,
    externalId: input.externalId,
    title: input.title,
    who: input.who,
    url: input.url ?? null,
    target: input.target,
    messages: mergeMessages(existing?.messages ?? [], input.messages),
    reason: input.reason ?? '',
    ...(input.group ? { group: input.group } : existing?.group ? { group: existing.group } : {}),
    ...(input.task ? { task: input.task } : existing?.task ? { task: existing.task } : {}),
    ...(input.zaak ? { zaak: input.zaak } : existing?.zaak ? { zaak: existing.zaak } : {}),
    ...(input.tests ? { tests: input.tests } : existing?.tests ? { tests: existing.tests } : {}),
  }
  // Opvolgen blijft zolang jouw bericht het laatste is; komt er antwoord, dan wordt het een gewone kaart.
  const waiting = (input.followUp || existing?.followUp) && !!base.messages.at(-1)?.mine
  if (waiting) Object.assign(base, { followUp: true })
  // Bij opvolgen is jouw bericht juist het laatste: dat is geen "al beantwoord".
  const answered = !base.followUp && answeredByMe(base.messages, existing?.reactionQueue)
  if (!existing) {
    if (answered) return { change: 'skipped', reply: { ...base, id: '', projectId: input.projectId ?? null, draft: input.draft, draftEdited: false, status: 'dismissed', error: null, approvedAt: null, sentAt: null, createdAt: stamp, updatedAt: stamp } }
    return {
      change: 'created',
      reply: { ...base, ...(input.action ? { action: proposed(input.action) } : {}), id: newId(), projectId: input.projectId ?? null, draft: input.draft, draftEdited: false, ...claudeDraftOf(input.draft), status: 'open', error: null, approvedAt: null, sentAt: null, createdAt: stamp, updatedAt: stamp },
    }
  }
  if (existing.status === 'approved' || existing.status === 'sending') return { reply: existing, change: 'skipped' }
  // Ingepland: jij reageerde zelf al → kaart dicht (hieronder). Schreef de ander intussen iets nieuws, dan gaat het oude
  // antwoord niet vanzelf weg: eerst laten zien. Anders blijft alles staan zoals Nino het inplande.
  if (existing.status === 'scheduled' && !answered) {
    const since = existing.approvedAt ?? existing.updatedAt
    if (!input.messages.some((m) => !m.mine && m.at && Date.parse(m.at) > Date.parse(since))) return { reply: existing, change: 'skipped' }
    return { change: 'updated', reply: { ...existing, ...base, status: 'failed', error: 'Er kwam een nieuw bericht binnen, dus je geplande antwoord is niet verstuurd. Lees het na en verstuur opnieuw.', sendAt: null, updatedAt: stamp } }
  }
  if (answered) {
    if (existing.status === 'open' || existing.status === 'failed' || existing.status === 'scheduled')
      return { change: 'closed', reply: { ...existing, ...base, sendAt: null, projectId: input.projectId ?? existing.projectId, ...closing('answered', 'je reageerde in het gesprek', stamp), updatedAt: stamp } }
    return { reply: existing, change: 'skipped' }
  }
  if (existing.status === 'sent' || existing.status === 'dismissed') {
    // Verstuurd: vanaf het versturen. Genegeerd: vanaf het negeren (niet een eerdere verzending, anders
    // telt een bericht van vóór het negeren elke ronde opnieuw als nieuw).
    const since = existing.status === 'sent' ? (existing.sentAt ?? existing.updatedAt) : existing.updatedAt
    const fresh = input.messages.some((m) => !m.mine && m.at && m.at > since)
    // Opvolgen: een gesprek dat je zelf beantwoordde (of verstuurde) en waar daarna niets meer op kwam. Eén keer:
    // zet je de opvolgkaart weg, dan blijft hij weg tot er weer antwoord is geweest.
    const followUpNow = !!input.followUp && !!waiting && (!existing.followUp || existing.status === 'sent')
    if (!fresh && !followUpNow) return { reply: existing, change: 'skipped' }
    const rest: Reply = { ...existing }
    delete rest.closedBy
    delete rest.closedNote
    delete rest.closedAt
    delete rest.snoozeUntil
    if (!waiting) delete rest.followUp
    delete rest.claudeDraft
    // Een nieuwe ronde in het gesprek: de oude actie en opdracht horen bij de vorige vraag.
    delete rest.action
    delete rest.order
    delete rest.side
    return { change: 'reopened', reply: { ...rest, ...base, ...(input.action ? { action: proposed(input.action) } : {}), projectId: input.projectId ?? existing.projectId, draft: input.draft, draftEdited: false, ...claudeDraftOf(input.draft), status: 'open', error: null, approvedAt: null, updatedAt: stamp } }
  }
  // open of failed
  const draft = existing.draftEdited || !input.draft ? existing.draft : input.draft
  const fromClaude = !existing.draftEdited && !!input.draft
  const updated: Reply = { ...existing, ...base, ...mergeAction(existing, input, stamp), projectId: input.projectId ?? existing.projectId, draft, ...(fromClaude ? claudeDraftOf(input.draft) : {}), updatedAt: stamp }
  if (!waiting) delete updated.followUp
  // Weggezet met "Herinner me", maar er kwam intussen een nieuw bericht van een ander: dan meteen terug.
  const lastOld = existing.messages.at(-1)
  const lastNew = base.messages.at(-1)
  if (updated.snoozeUntil && lastNew && !lastNew.mine && (!lastOld || !sameMessage(lastOld, lastNew))) delete updated.snoozeUntil
  return { change: 'updated', reply: updated }
}

// --- Actie in Airtable ---

/** Bases waar nooit iets in gewijzigd wordt: Mantel beheert zijn Airtable zelf. */
export const READONLY_BASES: Record<string, string> = { appNPjTIzRiMUhZ0M: 'Mantel' }

/** Een nieuw voorstel van Claude: wacht op het vinkje. */
const proposed = (a: Pick<AirtableAction, 'label' | 'steps' | 'letOp'>): AirtableAction => ({ label: a.label, steps: a.steps, ...(a.letOp ? { letOp: a.letOp } : {}), status: 'proposed', error: null })

const stepKey = (s: AirtableStep) => [s.baseId, s.tableId, s.recordId, s.field, s.from, s.to].join('|')

/**
 * Vingerafdruk van wat een actie doet. Het vinkje onthoudt hem; de server voert alleen uit als de actie op de kaart
 * nog dezelfde is. Zo kan een nieuwe ronde van Claude nooit iets laten uitvoeren dat Nino niet gezien heeft.
 */
export const actionKey = (a: Pick<AirtableAction, 'steps'>): string => a.steps.map(stepKey).join(' // ')

/** Nino gaf een opdracht en Claude heeft er nog niets mee gedaan. */
export const orderPending = (r: Pick<Reply, 'order'>): boolean => !!r.order && !r.order.answeredAt

/** Kan het bericht aan iemand anders verstuurd worden? Alleen een voorstel (of mislukte poging) zonder openstaande opdracht. */
export const canSendSide = (r: Pick<Reply, 'side' | 'order'>): boolean => !!r.side && (r.side.status === 'proposed' || r.side.status === 'failed') && !orderPending(r)

/** Wat Claude op een opdracht teruggeeft. Minstens één ervan. */
export interface OrderAnswer {
  /** Het antwoord op de kaart, herschreven zoals Nino vroeg. */
  draft?: string
  /** Bericht aan iemand anders. */
  side?: Pick<SideMessage, 'to' | 'space' | 'text'>
  /** Wijziging in Airtable. */
  action?: Pick<AirtableAction, 'label' | 'steps' | 'letOp'>
  /** Uitleg of antwoord in woorden. */
  note?: string
}

/**
 * Het antwoord van Claude op de kaart zetten. Raakt alleen aan wat Claude meegeeft; het gesprek zelf blijft zoals het is.
 * Een herschreven concept vervangt ook tekst die Nino zelf aanpaste: daar vroeg hij om. Een oud voorstel (actie of
 * bericht) dat nog niet is uitgevoerd vervalt als Claude alleen met uitleg komt, want Nino vroeg om iets anders.
 * Geeft null als er geen opdracht openstaat: zonder vraag van Nino verandert Claude hier niets.
 */
export function answerOrder(reply: Reply, input: OrderAnswer, stamp: string): Reply | null {
  if (!orderPending(reply) || !reply.order || (reply.status !== 'open' && reply.status !== 'failed')) return null
  const note = input.note?.trim()
  const draft = input.draft?.trim()
  const next: Reply = { ...reply, order: { ...reply.order, answeredAt: stamp, ...(note ? { note } : {}) }, updatedAt: stamp }
  if (draft) Object.assign(next, { draft, draftEdited: false, claudeDraft: draft })
  if (input.action) next.action = proposed(input.action)
  if (input.side) next.side = { ...input.side, status: 'proposed', error: null }
  if (note && !draft && !input.action && !input.side) {
    if (reply.action && reply.action.status !== 'done') next.action = null
    if (reply.side && reply.side.status !== 'sent') next.side = null
  }
  return next
}

/** Kan het vinkje voor de actie aan? Alleen een voorstel (of een mislukte poging) zonder openstaande opdracht. */
export const canRunAction = (r: Pick<Reply, 'action' | 'order'>): boolean => !!r.action && (r.action.status === 'proposed' || r.action.status === 'failed') && !orderPending(r)

/**
 * Actie en opdracht van een open kaart na een nieuwe ronde van Claude.
 * - Geeft Claude geen actie mee, dan blijft staan wat er stond.
 * - Een actie die bezig of klaar is blijft staan, behalve als Nino daarna om iets anders vroeg.
 * - Dezelfde actie opnieuw aanleveren verandert niets (een mislukte poging blijft zichtbaar).
 * - Een openstaande opdracht is beantwoord zodra Claude een actie of een uitleg (`orderNote`) meegeeft.
 *   Alleen een uitleg: dan vervalt ook het oude voorstel, want Nino vroeg om iets anders.
 */
export function mergeAction(existing: Reply, input: Pick<IncomingReply, 'action' | 'orderNote'>, stamp: string): Pick<Reply, 'action' | 'order'> {
  const out: Pick<Reply, 'action' | 'order'> = {}
  const asked = orderPending(existing)
  const note = input.orderNote?.trim()
  if (asked && (input.action || note)) {
    const order: ReplyOrder = { ...(existing.order as ReplyOrder), answeredAt: stamp }
    if (note && !input.action) order.note = note
    out.order = order
  }
  const old = existing.action ?? null
  if (input.action) {
    const busy = old && (old.status === 'running' || old.status === 'done')
    const same = old && actionKey(old) === actionKey(input.action)
    if ((!busy || asked) && !same) out.action = proposed(input.action)
  } else if (asked && note && old) out.action = null
  return out
}

// --- Emoji op berichten ---

/** Kanalen waar je vanuit de app een emoji op een bericht kunt zetten. */
export const REACT_CHANNELS: ReplyChannel[] = ['gchat', 'slack', 'teams']

/** De emoji in de kiezer. Alle acht bestaan in Google Chat, Slack en Teams. */
export const REACTION_CHOICES = ['👍', '❤️', '😂', '🙏', '✅', '👀', '🎉', '🙌'] as const

/** Hoeveel emoji-verzoeken een kaart onthoudt. */
const QUEUE_MAX = 30

/** Hetzelfde bericht? Op id als beide er een hebben, anders op afzender, tijd en tekst. */
export function sameMessage(a: Pick<ReplyMessage, 'id' | 'author' | 'at' | 'text'>, b: Pick<ReplyMessage, 'id' | 'author' | 'at' | 'text'>): boolean {
  if (a.id && b.id) return a.id === b.id
  return a.author === b.author && (a.at ?? '') === (b.at ?? '') && a.text.trim() === b.text.trim()
}

const requestMatches = (q: ReactionRequest, m: ReplyMessage) =>
  q.messageId && m.id ? q.messageId === m.id : sameMessage({ id: undefined, author: q.messageAuthor, at: q.messageAt, text: q.messageText }, { ...m, id: undefined, text: m.text.slice(0, q.messageText.length) })

/**
 * Berichten van een nieuwe ronde samenvoegen met wat er al stond. De ronde is leidend, maar:
 * - een id dat de ronde niet meegeeft blijft staan (de scan van meldingsmails kent geen id's);
 * - reacties die de ronde niet meegeeft (`reactions` ontbreekt) blijven staan;
 * - "jij zat erbij" blijft staan als de bron dat niet zelf zegt (Google Chat vertelt het niet).
 */
export function mergeMessages(old: ReplyMessage[], incoming: ReplyMessage[]): ReplyMessage[] {
  if (!old.length) return incoming
  return incoming.map((m) => {
    const prev = old.find((o) => sameMessage(o, m))
    if (!prev) return m
    const id = m.id ?? prev.id
    let reactions = m.reactions ?? prev.reactions
    if (m.reactions && prev.reactions) {
      const mineBefore = new Set(prev.reactions.filter((r) => r.mine).map((r) => r.emoji))
      reactions = m.reactions.map((r) => (r.mine === undefined && mineBefore.has(r.emoji) ? { ...r, mine: true } : r))
    }
    return { ...m, ...(id ? { id } : {}), ...(reactions ? { reactions } : {}) }
  })
}

/** Kan Nino op dit bericht een emoji zetten? Google Chat heeft het bericht-id nodig; Teams en Slack de link naar het gesprek. */
export function canReact(reply: Pick<Reply, 'channel' | 'target'>, m: ReplyMessage): boolean {
  if (reply.channel === 'gchat') return Boolean(m.id?.startsWith('spaces/'))
  if (reply.channel === 'slack' || reply.channel === 'teams') return Boolean(reply.target.url) && Boolean(m.id || m.text.trim())
  return false
}

/** Een emoji van Nino toevoegen aan de reacties van een bericht (na het versturen). */
export function addMine(reactions: ReplyReaction[] | undefined, emoji: string): ReplyReaction[] {
  const list = reactions ?? []
  const hit = list.find((r) => r.emoji === emoji)
  if (hit?.mine) return list
  if (hit) return list.map((r) => (r === hit ? { ...r, count: r.count + 1, mine: true } : r))
  return [...list, { emoji, count: 1, mine: true }]
}

/** Berichten met de verstuurde emoji erbij. */
export const withReaction = (messages: ReplyMessage[], req: ReactionRequest): ReplyMessage[] =>
  messages.map((m) => (requestMatches(req, m) ? { ...m, reactions: addMine(m.reactions, req.emoji) } : m))

/** Wat er onder een bericht staat: de reacties uit de bron, plus emoji van Nino die nog onderweg of mislukt zijn. */
export type ShownReaction = ReplyReaction & { state?: 'pending' | 'failed'; error?: string | null }

/** Zoekveld voor de database: welke statussen staan er in de wachtrij? Meeschrijven zodra `reactionQueue` verandert. */
export function reactionStatuses(queue: ReactionRequest[] | undefined): ReactionStatus[] {
  return [...new Set((queue ?? []).map((q) => q.status))].sort()
}

/** Klopt het zoekveld niet (meer) met de wachtrij? Een kaart zonder emoji en zonder zoekveld is goed. */
export function staleReactionStatuses(r: Pick<Reply, 'reactionQueue' | 'reactionStatuses'>): boolean {
  return reactionStatuses(r.reactionQueue).join() !== [...(r.reactionStatuses ?? [])].sort().join()
}

export function shownReactions(reply: Pick<Reply, 'reactionQueue'>, m: ReplyMessage): ShownReaction[] {
  const out: ShownReaction[] = [...(m.reactions ?? [])].filter((r) => r.count > 0)
  for (const q of reply.reactionQueue ?? []) {
    if (q.status === 'sent' || !requestMatches(q, m)) continue
    const state = q.status === 'failed' ? 'failed' : 'pending'
    const i = out.findIndex((r) => r.emoji === q.emoji)
    if (i >= 0 && out[i].mine && !out[i].state) continue // staat er al als die van jou
    if (i >= 0) out[i] = { ...out[i], count: out[i].count + 1, mine: true, state, error: q.error }
    else out.push({ emoji: q.emoji, count: 1, mine: true, state, error: q.error })
  }
  return out
}

/** Nieuw emoji-verzoek voor een bericht. Google Chat gaat meteen ("sending"), Teams en Slack wachten op de wachter op de laptop. */
export function buildReaction(reply: Pick<Reply, 'channel'>, m: ReplyMessage, emoji: string, id: string, stamp: string): ReactionRequest {
  return {
    id,
    emoji,
    messageId: m.id ?? null,
    messageText: m.text.slice(0, 300),
    messageAuthor: m.author,
    messageAt: m.at,
    status: reply.channel === 'gchat' ? 'sending' : 'queued',
    error: null,
    createdAt: stamp,
    doneAt: null,
  }
}

/** Het verzoek achteraan de wachtrij; de oudste afgeronde vallen eraf. */
export function enqueue(queue: ReactionRequest[] | undefined, req: ReactionRequest): ReactionRequest[] {
  const next = [...(queue ?? []), req]
  while (next.length > QUEUE_MAX) {
    const done = next.findIndex((q) => q.status === 'sent' || q.status === 'failed')
    next.splice(done >= 0 ? done : 0, 1)
  }
  return next
}

/** Toegestane stappen voor een emoji-verzoek (het verzendscript en de app). */
export const REACTION_STEPS: Record<'sending' | 'sent' | 'failed', ReactionRequest['status'][]> = {
  sending: ['queued'],
  sent: ['sending'],
  failed: ['queued', 'sending'],
}

/**
 * Een emoji-verzoek naar de volgende stap. Bij "sent" komt de emoji ook bij de reacties van het bericht.
 * Mislukt terwijl de kaart al was afgehandeld ("Klaar zo?" → ja)? Dan gaat de kaart weer open, zodat Nino het ziet.
 * Geeft null als de stap niet mag.
 */
export function stepReaction(reply: Reply, reactionId: string, status: 'sending' | 'sent' | 'failed', stamp: string, error?: string): Reply | null {
  const req = reply.reactionQueue?.find((q) => q.id === reactionId)
  if (!req || !REACTION_STEPS[status].includes(req.status)) return null
  const done: ReactionRequest = {
    ...req,
    status,
    error: status === 'failed' ? (error ?? 'Emoji zetten mislukt.') : null,
    doneAt: status === 'sending' ? null : stamp,
  }
  const reactionQueue = (reply.reactionQueue ?? []).map((q) => (q.id === reactionId ? done : q))
  const next: Reply = { ...reply, reactionQueue }
  if (status === 'sent') next.messages = withReaction(reply.messages, done)
  if (status === 'failed' && reply.status === 'dismissed') next.status = 'open'
  return next
}
