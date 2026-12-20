// Google Chat lezen voor de antwoorden-scan: in welke gesprekken wacht iemand op jou?
// Vaste herkenning, geen AI. replyScan.ts zet de vondsten als kaart op de tab Antwoorden.
import type { IncomingReply } from '../../src/data/replies'
import type { Reply, ReplyMessage, ReplyReaction } from '../../src/model/types'
import { HttpError, badRequest } from './errors'
import type { ChatEmoji, ChatMessage, ChatSpace, ChatUser, GoogleApi } from './googleApi'

/** Hoeveel dagen terug we kijken. */
export const CHAT_DAYS = 3
const MAX_SPACES = 80
const CONCURRENCY = 5

export interface SpaceMessages {
  space: ChatSpace
  messages: ChatMessage[]
  /** De berichten van deze space waren deze ronde niet te lezen. */
  unread?: boolean
}

export interface ReplyCandidate {
  kind: 'dm' | 'mention'
  space: ChatSpace
  message: ChatMessage
  senderId: string | null
  senderName: string | null
}

const t = (m: ChatMessage) => Date.parse(m.createTime ?? '') || 0

/** Per bericht (`spaces/X/messages/Y`) de emoji die jij erop zette. Google zegt dat alleen als je het per bericht vraagt. */
export type MyReactions = ReadonlyMap<string, string[]>

const reactedByMe = (m: ChatMessage | null | undefined, mine?: MyReactions) => !!m?.name && (mine?.get(m.name)?.length ?? 0) > 0

/**
 * Het laatste bericht van een ander (een mens) in het gesprek: in de thread, of bij een DM of een space zonder
 * threads in de hele space. Op dat bericht telt een emoji van jou als reactie.
 */
export function lastOtherMessage(found: SpaceMessages, meId: string, thread?: string): ChatMessage | null {
  const me = `users/${meId}`
  const perThread = !!thread && found.space.spaceType !== 'DIRECT_MESSAGE' && found.space.spaceThreadingState !== 'UNTHREADED_MESSAGES'
  const msgs = found.messages.filter((m) => !m.deleteTime && m.createTime && (!perThread || m.thread?.name === thread)).sort((a, b) => t(a) - t(b))
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].sender?.name !== me && msgs[i].sender?.type !== 'BOT') return msgs[i]
  return null
}

/**
 * Waar moet jij nog op reageren?
 * - Directe berichten: het laatste bericht van het gesprek is niet van jou.
 * - Vermeldingen (@jou) in spaces en groepsgesprekken: er is daarna geen bericht van jou in dezelfde thread
 *   (in een space zonder threads: daarna geen bericht van jou in de space).
 * Berichten van bots, verwijderde berichten en @iedereen tellen niet.
 * Zette jij een emoji op het laatste bericht van de ander in dat gesprek (`mine`), dan heb je ook gereageerd.
 */
export function findReplyCandidates(data: SpaceMessages[], meId: string, myReactions?: MyReactions): ReplyCandidate[] {
  const me = `users/${meId}`
  const out: ReplyCandidate[] = []
  for (const { space, messages } of data) {
    if (space.singleUserBotDm) continue
    const msgs = messages.filter((m) => !m.deleteTime && m.createTime).sort((a, b) => t(a) - t(b))
    if (!msgs.length) continue
    const human = (m: ChatMessage) => m.sender?.type !== 'BOT'
    const mine = (m: ChatMessage) => m.sender?.name === me
    const mk = (kind: ReplyCandidate['kind'], message: ChatMessage): ReplyCandidate => ({
      kind,
      space,
      message,
      senderId: message.sender?.name?.replace(/^users\//, '') ?? null,
      senderName: message.sender?.displayName ?? null,
    })

    if (space.spaceType === 'DIRECT_MESSAGE') {
      const last = msgs[msgs.length - 1]
      if (!mine(last) && human(last) && !reactedByMe(last, myReactions)) out.push(mk('dm', last))
      continue
    }

    const threaded = space.spaceThreadingState !== 'UNTHREADED_MESSAGES'
    const perThread = new Map<string, ChatMessage>()
    for (const m of msgs) {
      const mentionsMe = m.annotations?.some((a) => a.type === 'USER_MENTION' && a.userMention?.user?.name === me && (a.userMention.type ?? 'MENTION') === 'MENTION')
      if (!mentionsMe || mine(m) || !human(m)) continue
      const thread = threaded ? m.thread?.name : undefined
      const answered = msgs.some((o) => mine(o) && t(o) > t(m) && (!thread || o.thread?.name === thread))
      if (answered) continue
      perThread.set(thread ?? space.name, m) // de laatste vermelding per thread wint (msgs staan op tijd)
    }
    for (const m of perThread.values()) {
      const thread = threaded ? m.thread?.name : undefined
      if (reactedByMe(lastOtherMessage({ space, messages: msgs }, meId, thread), myReactions)) continue
      out.push(mk('mention', m))
    }
  }
  return out
}

export function spaceUrl(space: ChatSpace): string {
  return space.spaceUri ?? `https://mail.google.com/mail/u/0/#chat/space/${space.name.replace(/^spaces\//, '')}`
}

export async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i])
      }
    }),
  )
  return out
}

/** Hoeveel berichten van het gesprek op de kaart komen. */
const SHOWN = 8
const MAX_TEXT = 4000

const live = (messages: ChatMessage[]) => messages.filter((m) => !m.deleteTime && m.createTime).sort((a, b) => t(a) - t(b))
const toIso = (v: string | undefined) => (v && Date.parse(v) ? new Date(v).toISOString() : null)

const emojiText = (e: ChatEmoji | undefined) => e?.unicode ?? (e?.customEmoji?.emojiName ? `:${e.customEmoji.emojiName.replace(/^:|:$/g, '')}:` : null)

/**
 * Emoji onder een Chat-bericht. De optelling zegt niet wie ze gaf; `mine` staat er alleen als we het per bericht
 * hebben nagevraagd (`myReactions`). Anders blijft het open en onthoudt de app de eigen.
 */
export function chatReactions(m: ChatMessage, myReactions?: MyReactions): ReplyReaction[] {
  const out: ReplyReaction[] = []
  const mine = m.name ? myReactions?.get(m.name) : undefined
  for (const s of m.emojiReactionSummaries ?? []) {
    const emoji = emojiText(s.emoji)
    const count = s.reactionCount ?? 0
    if (emoji && count > 0) out.push({ emoji, count, ...(mine?.includes(emoji) ? { mine: true } : {}) })
  }
  return out
}

const hasReactions = (m: ChatMessage) => (m.emojiReactionSummaries ?? []).some((s) => (s.reactionCount ?? 0) > 0)
/** Hooguit zoveel berichten per ronde nakijken op emoji van jou. */
const MAX_REACTION_LOOKUPS = 40

/**
 * Welke emoji zette jij? Alleen nagevraagd voor de berichten waar het toe doet: het laatste bericht van de ander
 * in elk gesprek dat op jou lijkt te wachten (nieuw gevonden of al een open kaart), en alleen als er emoji onder staan.
 */
export async function readMyReactions(
  api: GoogleApi,
  data: SpaceMessages[],
  meId: string,
  openCards: Pick<Reply, 'channel' | 'status' | 'target'>[],
  onError?: (e: unknown) => void,
  /** Waar de berichten van open kaarten staan (ook oudere); standaard `data`. */
  cardData: SpaceMessages[] = data,
): Promise<Map<string, string[]>> {
  const wanted = new Map<string, ChatMessage>()
  const add = (m: ChatMessage | null) => {
    if (m?.name && hasReactions(m)) wanted.set(m.name, m)
  }
  for (const c of findReplyCandidates(data, meId)) {
    const found = data.find((d) => d.space.name === c.space.name)
    if (found) add(lastOtherMessage(found, meId, c.kind === 'mention' ? c.message.thread?.name : undefined))
  }
  for (const r of openCards) {
    if (r.channel !== 'gchat' || (r.status !== 'open' && r.status !== 'failed')) continue
    const found = cardData.find((d) => d.space.name === r.target.space)
    if (found && !found.unread) add(lastOtherMessage(found, meId, r.target.thread))
  }
  const out = new Map<string, string[]>()
  await pool([...wanted.keys()].slice(0, MAX_REACTION_LOOKUPS), CONCURRENCY, async (name) => {
    try {
      const emoji = (await api.listUserReactions(name, meId)).map(emojiText).filter((e): e is string => !!e)
      if (emoji.length) out.set(name, emoji)
    } catch (e) {
      onError?.(e)
    }
  })
  return out
}

/** Leest de chats van de laatste dagen. Geeft een fout als geen enkele chat te lezen was. */
export async function readChats(api: GoogleApi, cutoff: string, onError?: (e: unknown) => void): Promise<SpaceMessages[]> {
  const spaces = (await api.listSpaces())
    .filter((s) => !s.singleUserBotDm && (!s.lastActiveTime || s.lastActiveTime >= cutoff))
    .sort((a, b) => (b.lastActiveTime ?? '').localeCompare(a.lastActiveTime ?? ''))
    .slice(0, MAX_SPACES)

  let failed = 0
  const data = await pool(spaces, CONCURRENCY, async (space): Promise<SpaceMessages> => {
    try {
      return { space, messages: await api.listMessages(space.name, cutoff) }
    } catch (e) {
      failed++
      onError?.(e)
      return { space, messages: [], unread: true }
    }
  })
  if (spaces.length > 0 && failed === spaces.length) throw new HttpError(502, 'google_unavailable', 'Geen enkele chat was te lezen. Is de Google Chat API aangezet?')
  return data
}

/** Hooguit zoveel spaces per ronde extra nalezen voor oudere open kaarten. */
const MAX_CARD_SPACES = 15

/**
 * Open Chat-kaarten die ouder zijn dan het leesvenster (`cutoff`) kan de scan anders niet nakijken: hun berichten
 * vallen buiten de gelezen dagen. Lees die spaces opnieuw vanaf het laatste bericht van de ander op de kaart en
 * voeg dat toe aan wat er al gelezen is. Alleen bedoeld om te controleren of je al reageerde (bericht of emoji),
 * niet om er nieuwe kaarten mee te zoeken.
 */
export async function readForOpenCards(
  api: GoogleApi,
  data: SpaceMessages[],
  openCards: Pick<Reply, 'channel' | 'status' | 'target' | 'messages' | 'createdAt'>[],
  cutoff: string,
  onError?: (e: unknown) => void,
): Promise<SpaceMessages[]> {
  const since = new Map<string, number>()
  for (const r of openCards) {
    if (r.channel !== 'gchat' || (r.status !== 'open' && r.status !== 'failed') || !r.target.space) continue
    const from = lastOtherAt(r) - 1000
    if (from >= Date.parse(cutoff)) continue
    since.set(r.target.space, Math.min(since.get(r.target.space) ?? Infinity, from))
  }
  if (!since.size) return data
  const out = data.map((d) => ({ ...d }))
  await pool([...since.entries()].slice(0, MAX_CARD_SPACES), CONCURRENCY, async ([space, from]) => {
    let found = out.find((d) => d.space.name === space)
    try {
      const older = await api.listMessages(space, new Date(from).toISOString())
      if (!found) {
        // Space was niet recent actief en dus niet gelezen. Zonder thread op de kaart telt de hele space als
        // één gesprek, met thread alleen die thread (zie lastOtherMessage en chatAnswered).
        found = { space: { name: space, spaceType: 'SPACE' }, messages: [] }
        out.push(found)
      }
      const known = new Set(found.messages.map((m) => m.name))
      found.messages = [...older.filter((m) => !known.has(m.name)), ...found.messages]
      found.unread = false
    } catch (e) {
      onError?.(e)
    }
  })
  return out
}

/** Namen die de API niet bij het bericht meegaf, opgezocht via de ledenlijst van de space. */
async function memberNames(api: GoogleApi, spaces: string[], onError?: (e: unknown) => void): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  await pool([...new Set(spaces)], CONCURRENCY, async (space) => {
    try {
      const members: ChatUser[] = await api.listMembers(space)
      for (const m of members) if (m.name && m.displayName) names.set(`${space}|${m.name}`, m.displayName)
    } catch (e) {
      onError?.(e)
    }
  })
  return names
}

/**
 * Kaarten voor de tab Antwoorden: één per gesprek waar iemand op jou wacht, met de laatste berichten
 * en zonder conceptantwoord (dat schrijft Claude later, of jij zelf).
 * Een DM of een space zonder threads is één gesprek; in een space met threads is elke thread er een.
 */
export async function chatCards(api: GoogleApi, data: SpaceMessages[], meId: string, onError?: (e: unknown) => void, myReactions?: MyReactions): Promise<IncomingReply[]> {
  const me = `users/${meId}`
  const picked = findReplyCandidates(data, meId, myReactions).map((c) => {
    const all = live(data.find((d) => d.space.name === c.space.name)?.messages ?? [])
    const threaded = c.kind === 'mention' && c.space.spaceThreadingState !== 'UNTHREADED_MESSAGES'
    const thread = threaded ? c.message.thread?.name : undefined
    return { c, thread, shown: (thread ? all.filter((m) => m.thread?.name === thread) : all).slice(-SHOWN) }
  })
  const nameless = picked.filter((p) => p.shown.some((m) => !m.sender?.displayName)).map((p) => p.c.space.name)
  const names = await memberNames(api, nameless, onError)

  return picked.map(({ c, thread, shown }): IncomingReply => {
    const nameOf = (m: ChatMessage) => m.sender?.displayName ?? names.get(`${c.space.name}|${m.sender?.name}`) ?? null
    const who = nameOf(c.message) ?? 'een collega'
    return {
      channel: 'gchat',
      externalId: thread ?? c.space.name,
      title: c.kind === 'dm' ? `DM ${who}` : (c.space.displayName ?? `Gesprek met ${who}`),
      who,
      url: spaceUrl(c.space),
      target: thread ? { space: c.space.name, thread } : { space: c.space.name },
      messages: shown.map((m): ReplyMessage => ({
        author: nameOf(m) ?? 'Onbekend',
        text: (m.text ?? '').slice(0, MAX_TEXT),
        at: toIso(m.createTime),
        ...(m.sender?.name === me ? { mine: true } : {}),
        id: m.name,
        reactions: chatReactions(m, myReactions),
      })),
      draft: '',
      reason:
        c.kind === 'dm'
          ? `${who} stuurde je een bericht waar je nog niet op hebt gereageerd.`
          : `${who} noemde je in ${c.space.displayName ?? 'een gesprek'}; je hebt nog niet gereageerd.`,
    }
  })
}

/** Hoeveel eerdere berichten het paneel per keer ophaalt. */
export const OLDER_PAGE = 20
/** Hoe ver terug we zoeken, in stappen: eerst twee weken, dan drie maanden, dan twee jaar. */
const OLDER_STEPS_DAYS = [14, 90, 730]
const DAY_MS = 86_400_000
const SPACE_NAME = /^spaces\/[A-Za-z0-9_-]+$/
const THREAD_NAME = /^spaces\/[A-Za-z0-9_-]+\/threads\/[A-Za-z0-9_.-]+$/

export interface OlderMessages {
  /** Hooguit `OLDER_PAGE` berichten van vlak voor `before`, oudste eerst. */
  messages: ReplyMessage[]
  /** Is er daarvoor nog meer? */
  more: boolean
}

/**
 * De berichten van één Chat-gesprek van vlak vóór `beforeISO`, voor het paneel in de app ("Eerdere berichten laden").
 * Alleen lezen; er wordt niets opgeslagen. Een kaart voor een thread leest alleen die thread, anders de hele space.
 * We vragen een tijdvak op dat stap voor stap groter wordt en nemen daaruit de laatste berichten: zo hangt het
 * niet af van de sorteervolgorde van Google.
 */
export async function olderChatMessages(
  api: GoogleApi,
  target: { space?: string; thread?: string },
  beforeISO: string,
  meId: string,
  onError?: (e: unknown) => void,
): Promise<OlderMessages> {
  const { space, thread } = target
  const before = Date.parse(beforeISO)
  if (!space || !SPACE_NAME.test(space)) throw badRequest('Onbekend in welke space dit gesprek staat.', 'no_target')
  if (thread && (!THREAD_NAME.test(thread) || !thread.startsWith(`${space}/threads/`))) throw badRequest('Deze thread hoort niet bij dit gesprek.', 'no_target')
  if (!before) throw badRequest('Geef mee vanaf welk bericht je terug wilt lezen (before).')

  let found: ChatMessage[] = []
  // De bovengrens telt niet mee; het bericht op `before` zelf staat al in de app.
  let hi = before
  let reachedEnd = false
  for (const [i, days] of OLDER_STEPS_DAYS.entries()) {
    const lo = before - days * DAY_MS
    const batch = live(await api.listMessagesBetween(space, new Date(lo).toISOString(), new Date(hi).toISOString(), thread))
    found = [...batch, ...found]
    // Het volgende, oudere tijdvak sluit hier precies op aan (de ondergrens telt ook niet mee).
    hi = lo + 1
    reachedEnd = i === OLDER_STEPS_DAYS.length - 1
    if (found.length >= OLDER_PAGE) break
  }
  const shown = found.slice(-OLDER_PAGE)
  const names = shown.some((m) => !m.sender?.displayName) ? await memberNames(api, [space], onError) : new Map<string, string>()
  const me = `users/${meId}`
  return {
    messages: shown.map(
      (m): ReplyMessage => ({
        author: m.sender?.displayName ?? names.get(`${space}|${m.sender?.name}`) ?? 'Onbekend',
        text: (m.text ?? '').slice(0, MAX_TEXT),
        at: toIso(m.createTime),
        ...(m.sender?.name === me ? { mine: true } : {}),
        id: m.name,
        reactions: chatReactions(m),
      }),
    ),
    more: found.length > OLDER_PAGE || !reachedEnd,
  }
}

/** Wanneer de ander voor het laatst iets zei op deze kaart (ms); zonder tijden: wanneer de kaart is gemaakt. */
export function lastOtherAt(reply: Pick<Reply, 'messages' | 'createdAt'>): number {
  const times = reply.messages.filter((m) => !m.mine && m.at).map((m) => Date.parse(m.at!) || 0)
  return times.length ? Math.max(...times) : Date.parse(reply.createdAt) || 0
}

/**
 * Heb jij in dit gesprek gereageerd ná het laatste bericht van de ander op de kaart?
 * Alleen "ja" met bewijs: de space is deze ronde gelezen en er staat een later bericht van jou in,
 * of je zette een emoji op het laatste bericht van de ander (`myReactions`).
 */
export function chatAnswered(reply: Pick<Reply, 'target' | 'messages' | 'createdAt' | 'reactionQueue'>, data: SpaceMessages[], meId: string, myReactions?: MyReactions): boolean {
  const found = data.find((d) => d.space.name === reply.target.space)
  if (!found || found.unread) return false
  const me = `users/${meId}`
  const since = lastOtherAt(reply)
  const perThread = found.space.spaceType !== 'DIRECT_MESSAGE' && found.space.spaceThreadingState !== 'UNTHREADED_MESSAGES' && !!reply.target.thread
  if (live(found.messages).some((m) => m.sender?.name === me && t(m) > since && (!perThread || m.thread?.name === reply.target.thread))) return true
  // Een emoji die je vanuit de app zette telt niet: daar vroeg de kaart zelf "Klaar met dit gesprek?".
  const last = lastOtherMessage(found, meId, reply.target.thread)
  const fromApp = new Set((reply.reactionQueue ?? []).filter((q) => q.status !== 'failed' && q.messageId === last?.name).map((q) => q.emoji))
  return !!last?.name && (myReactions?.get(last.name) ?? []).some((e) => !fromApp.has(e))
}
