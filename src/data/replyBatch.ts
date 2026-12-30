// Vinkjes op de tab Antwoorden: per kaart kies je wat er moet gebeuren, en "Verwerk vinkjes" doet het in één keer,
// met 6 seconden om het terug te draaien. Zonder vinkje gebeurt er niets.
// De stand staat buiten de schermen (module), zodat het aftellen doorloopt als je even naar een andere tab gaat.
import { useSyncExternalStore } from 'react'
import type { ReplyCompose } from '../model/types'
import type { OutgoingFile } from '../mail/mail'
import { store } from './store'
import { approveReply, archiveMail, dismissReply, runAction, scheduleReply, sendSide, taskFromReply } from './sendReply'
import { momentLabel, sendMoment, type SendWhen } from './sendTime'

/** send = versturen (mail ook doorsturen), dismiss = geen antwoord nodig (mail: archiveren), task = op je lijst, later = herinner me, action = de wijziging in Airtable die Claude voorstelde, side = het bericht aan iemand anders. */
export type ReplyAction = 'send' | 'dismiss' | 'task' | 'later' | 'action' | 'side'

/** Wanneer "Herinner me" de kaart terugzet. Altijd om 9:00, op een werkdag. */
export const LATER_CHOICES = [
  { key: 'morgen', label: 'morgen' },
  { key: 'twee', label: 'over 2 werkdagen' },
  { key: 'maandag', label: 'maandag' },
  { key: 'week', label: 'over een week' },
] as const
export type LaterKey = (typeof LATER_CHOICES)[number]['key']
export const DEFAULT_LATER: LaterKey = 'twee'

/** Het moment voor een keuze, vanaf `now`: om 9:00 lokale tijd, op een werkdag. */
export function laterAt(key: LaterKey, now = new Date()): Date {
  const d = new Date(now)
  d.setHours(9, 0, 0, 0)
  const nextWorkday = () => {
    do d.setDate(d.getDate() + 1)
    while (d.getDay() === 0 || d.getDay() === 6)
  }
  if (key === 'morgen') nextWorkday()
  else if (key === 'twee') {
    nextWorkday()
    nextWorkday()
  } else if (key === 'maandag') {
    do d.setDate(d.getDate() + 1)
    while (d.getDay() !== 1)
  } else {
    d.setDate(d.getDate() + 7)
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1)
  }
  return d
}

export const UNDO_SECONDS = 6

interface BatchState {
  checks: Record<string, ReplyAction[]>
  /** Bij "Herinner me": wanneer (ontbreekt = DEFAULT_LATER). */
  later: Record<string, LaterKey>
  /** Bij een actie: de vingerafdruk (actionKey) van wat Nino aanvinkte. Alleen precies die actie wordt uitgevoerd. */
  actionKeys: Record<string, string>
  /** Aftellen loopt: over hoeveel seconden het gebeurt. */
  pending: { left: number; ids: string[]; sendAt: Date | null } | null
  /** Wanneer de antwoorden weggaan; `custom` is de waarde van het datum-tijdveld. Na elke ronde weer 'nu'. */
  when: SendWhen
  custom: string
  /** Korte uitslag van de laatste keer. */
  done: string | null
}

const KEY = 'todo-app:reply-checks'
const ACTION_KEY = 'todo-app:reply-action-keys'

function loadChecks<T = BatchState['checks']>(key = KEY): T {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown
    return (raw && typeof raw === 'object' ? raw : {}) as T
  } catch {
    return {} as T
  }
}

const stored = typeof localStorage !== 'undefined'
let state: BatchState = { checks: stored ? loadChecks() : {}, later: {}, actionKeys: stored ? loadChecks<Record<string, string>>(ACTION_KEY) : {}, pending: null, when: 'nu', custom: '', done: null }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

let doneTimer: ReturnType<typeof setTimeout> | null = null

function set(next: Partial<BatchState>) {
  state = { ...state, ...next }
  if (next.checks && typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state.checks))
  if (next.actionKeys && typeof localStorage !== 'undefined') localStorage.setItem(ACTION_KEY, JSON.stringify(state.actionKeys))
  // De melding "Gedaan: …" verdwijnt na 8 seconden vanzelf, anders ligt hij over de kaarten.
  if ('done' in next) {
    if (doneTimer) clearTimeout(doneTimer)
    doneTimer = next.done ? setTimeout(() => set({ done: null }), 8000) : null
  }
  listeners.forEach((l) => l())
}

/** Wat de kaarten nu tonen: het tekstvak, de mailopties en gekozen bijlagen (nog niet opgeslagen). */
const live = { drafts: new Map<string, string>(), sides: new Map<string, string>(), compose: new Map<string, ReplyCompose>(), files: new Map<string, OutgoingFile[]>() }
export const liveCard = {
  draft: (id: string, text: string) => live.drafts.set(id, text),
  side: (id: string, text: string) => live.sides.set(id, text),
  compose: (id: string, c: ReplyCompose) => live.compose.set(id, c),
  files: (id: string, f: OutgoingFile[]) => live.files.set(id, f),
  getFiles: (id: string) => live.files.get(id) ?? [],
}

export function useReplyBatch(): BatchState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export const isChecked = (id: string, a: ReplyAction) => !!state.checks[id]?.includes(a)

/** Deze drie sluiten elkaar uit: versturen, geen antwoord nodig, en herinner me (= nu nog niet). "Op je lijst" kan erbij. */
const EXCLUSIVE: ReplyAction[] = ['send', 'dismiss', 'later']

/** Vinkje aan of uit. Bij een actie hoort de vingerafdruk van wat er op dat moment op de kaart staat (`key`). */
export function toggleCheck(id: string, a: ReplyAction, key?: string): void {
  const cur = state.checks[id] ?? []
  if (a === 'action') {
    const actionKeys = { ...state.actionKeys }
    if (cur.includes(a) || !key) delete actionKeys[id]
    else actionKeys[id] = key
    if (!cur.includes(a) && !key) return
    set({ actionKeys })
  }
  let next = cur.includes(a) ? cur.filter((x) => x !== a) : [...cur.filter((x) => !(EXCLUSIVE.includes(a) && EXCLUSIVE.includes(x))), a]
  next = next.filter((x, i) => next.indexOf(x) === i)
  const checks = { ...state.checks }
  if (next.length) checks[id] = next
  else delete checks[id]
  set({ checks, done: null })
}

/** Kies wanneer "Herinner me" de kaart terugzet, en zet het vinkje aan. */
export function setLater(id: string, key: LaterKey): void {
  set({ later: { ...state.later, [id]: key }, done: null })
  if (!isChecked(id, 'later')) toggleCheck(id, 'later')
}

/** Vinkjes van kaarten die er niet meer open staan, opruimen (bijvoorbeeld elders afgehandeld). */
export function pruneChecks(openIds: Set<string>): void {
  const stale = Object.keys(state.checks).filter((id) => !openIds.has(id))
  if (!stale.length || state.pending) return
  const checks = { ...state.checks }
  const actionKeys = { ...state.actionKeys }
  stale.forEach((id) => {
    delete checks[id]
    delete actionKeys[id]
  })
  set({ checks, actionKeys })
}

/** Staat er een antwoord aangevinkt? Alleen dan doet het tijdstip ertoe. */
export const hasSend = (checks: BatchState['checks']) => Object.values(checks).some((a) => a.includes('send'))

export const setWhen = (when: SendWhen, custom = state.custom) => set({ when, custom })

export function startBatch(): void {
  const ids = Object.keys(state.checks)
  if (!ids.length || state.pending) return
  const sendAt = hasSend(state.checks) ? sendMoment(state.when, state.custom) : null
  if (sendAt === undefined) return
  startedAt = Date.now()
  set({ pending: { left: UNDO_SECONDS, ids, sendAt }, done: null })
  timer = setInterval(() => {
    const p = state.pending
    if (!p) return stopTimer()
    if (p.left > 1) return set({ pending: { ...p, left: p.left - 1 } })
    stopTimer()
    void runBatch(p.ids, p.sendAt)
  }, 1000)
}

// Ongedaan maken verschijnt op de plek van Verwerk vinkjes: een dubbelklik mag het niet meteen terugdraaien.
let startedAt = 0
const UNDO_GUARD_MS = 600

export function undoBatch(): void {
  if (!state.pending || Date.now() - startedAt < UNDO_GUARD_MS) return
  stopTimer()
  set({ pending: null, done: 'Niets gedaan. Je vinkjes staan er nog.' })
}

function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}

/**
 * Uitvoeren wat aangevinkt is, kaart voor kaart. Mislukt versturen, dan staat de kaart rood met de reden.
 * Een actie in Airtable gaat altijd eerst: lukt die niet, dan gaat de rest van die kaart (versturen, afhandelen,
 * herinneren) niet door. Met `sendAt` worden alleen de antwoorden ingepland; al het andere gebeurt meteen. Anders zegt het antwoord "gedaan" terwijl er niets veranderd is.
 */
export async function runBatch(ids: string[], sendAt: Date | null = null): Promise<void> {
  const replies = store.getSnapshot().replies
  const count = { planned: 0, action: 0, side: 0, sent: 0, fwd: 0, queued: 0, task: 0, archived: 0, dismissed: 0, later: 0 }
  const checks = { ...state.checks }
  const actionKeys = { ...state.actionKeys }
  const jobs: Promise<void>[] = []
  let actionFailed = 0
  let sideFailed = 0
  for (const id of ids) {
    const actions = checks[id] ?? []
    const key = actionKeys[id] ?? ''
    delete checks[id]
    delete actionKeys[id]
    const r = replies.find((x) => x.id === id)
    if (!r || (r.status !== 'open' && r.status !== 'failed')) continue
    if (actions.includes('task')) {
      taskFromReply(r)
      count.task++
    }
    // Wat er met de kaart zelf gebeurt. Bij een actie pas daarna, en alleen als die gelukt is.
    let rest: () => Promise<void> | void = () => undefined
    if (actions.includes('send')) {
      const compose = r.channel === 'mail' ? (live.compose.get(id) ?? r.compose) : undefined
      const text = live.drafts.get(id) ?? r.draft
      const files = live.files.get(id)
      if (sendAt) count.planned++
      else if (compose?.mode === 'fwd') count.fwd++
      else if (r.channel === 'teams' || r.channel === 'slack') count.queued++
      else count.sent++
      live.files.delete(id)
      rest = () => {
        if (compose) store.updateReply(id, { compose })
        return (sendAt ? scheduleReply(r, text, sendAt, { compose, files }) : approveReply(r, text, { compose, files })).catch(() => undefined)
      }
    } else if (actions.includes('dismiss')) {
      if (r.channel === 'mail') {
        count.archived++
        rest = () => {
          dismissReply(r, 'gearchiveerd zonder antwoord')
          return archiveMail(r).catch(() => undefined)
        }
      } else {
        count.dismissed++
        rest = () => dismissReply(r, 'geen antwoord nodig')
      }
    } else if (actions.includes('later')) {
      const until = laterAt(state.later[id] ?? DEFAULT_LATER).toISOString()
      count.later++
      rest = () => store.updateReply(id, { snoozeUntil: until })
    } else if (actions.includes('task')) {
      rest = () => dismissReply(r, 'taak gemaakt')
    }
    // Daarna het bericht aan iemand anders, en dan pas het antwoord: "ik vraag het aan Yuran" gaat niet weg als dat mislukte.
    if (actions.includes('side')) {
      count.side++
      const after = rest
      const sideText = live.sides.get(id) ?? r.side?.text ?? ''
      rest = async () => {
        if (await sendSide(r, sideText).catch(() => false)) return after()
        sideFailed++
      }
    }
    if (actions.includes('action')) {
      count.action++
      jobs.push(
        runAction(r, key)
          .catch(() => false)
          .then((ok) => {
            if (ok) return rest()
            actionFailed++
          }),
      )
    } else {
      const job = rest()
      if (job) jobs.push(job)
    }
  }
  set({ checks, actionKeys, pending: null, when: 'nu', custom: '', done: summary(count, sendAt) })
  await Promise.all(jobs)
  if (actionFailed) set({ done: `Let op: ${actionFailed === 1 ? 'een actie in Airtable is' : `${actionFailed} acties in Airtable zijn`} niet gelukt. Op die kaart is verder niets verstuurd of afgehandeld; de reden staat erbij.` })
  else if (sideFailed) set({ done: 'Let op: het bericht aan iemand anders is niet verstuurd. Op die kaart is verder niets verstuurd of afgehandeld; de reden staat erbij.' })
}

function summary(c: { planned: number; action: number; side: number; sent: number; fwd: number; queued: number; task: number; archived: number; dismissed: number; later: number }, sendAt: Date | null): string {
  const parts: string[] = []
  if (c.action) parts.push(`${c.action} ${c.action === 1 ? 'actie' : 'acties'} in Airtable`)
  if (c.side) parts.push(`${c.side} ${c.side === 1 ? 'bericht' : 'berichten'} aan iemand anders`)
  if (c.planned && sendAt) parts.push(`${c.planned} ingepland voor ${momentLabel(sendAt)}`)
  if (c.sent) parts.push(`${c.sent} verstuurd`)
  if (c.queued) parts.push(`${c.queued} gaat via je laptop de deur uit`)
  if (c.fwd) parts.push(`${c.fwd} doorgestuurd`)
  if (c.task) parts.push(`${c.task} ${c.task === 1 ? 'taak' : 'taken'} in Taken`)
  if (c.archived) parts.push(`${c.archived} gearchiveerd`)
  if (c.dismissed) parts.push(`${c.dismissed} zonder antwoord afgehandeld`)
  if (c.later) parts.push(`${c.later} komt later terug`)
  return parts.length ? `Gedaan: ${parts.join(' · ')}.` : 'Er was niets meer te doen.'
}

/** Alleen voor tests. */
export function resetBatchForTests(): void {
  stopTimer()
  live.drafts.clear()
  live.compose.clear()
  live.sides.clear()
  live.files.clear()
  set({ checks: {}, later: {}, actionKeys: {}, pending: null, when: 'nu', custom: '', done: null })
}

