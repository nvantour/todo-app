// Vinkjes op de tab Antwoorden: per kaart kies je wat er moet gebeuren, en "Verwerk vinkjes" doet het in één keer,
// met 6 seconden om het terug te draaien. Zonder vinkje gebeurt er niets.
// De stand staat buiten de schermen (module), zodat het aftellen doorloopt als je even naar een andere tab gaat.
import { useSyncExternalStore } from 'react'
import type { ReplyCompose } from '../model/types'
import type { OutgoingFile } from '../mail/mail'
import { store } from './store'
import { approveReply, archiveMail, dismissReply, taskFromReply } from './sendReply'

/** send = versturen (mail ook doorsturen), dismiss = geen antwoord nodig (mail: archiveren), task = op je lijst. */
export type ReplyAction = 'send' | 'dismiss' | 'task'

export const UNDO_SECONDS = 6

interface BatchState {
  checks: Record<string, ReplyAction[]>
  /** Aftellen loopt: over hoeveel seconden het gebeurt. */
  pending: { left: number; ids: string[] } | null
  /** Korte uitslag van de laatste keer. */
  done: string | null
}

const KEY = 'todo-app:reply-checks'

function loadChecks(): BatchState['checks'] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' ? (raw as BatchState['checks']) : {}
  } catch {
    return {}
  }
}

let state: BatchState = { checks: typeof localStorage === 'undefined' ? {} : loadChecks(), pending: null, done: null }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

let doneTimer: ReturnType<typeof setTimeout> | null = null

function set(next: Partial<BatchState>) {
  state = { ...state, ...next }
  if (next.checks && typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state.checks))
  // De melding "Gedaan: …" verdwijnt na 8 seconden vanzelf, anders ligt hij over de kaarten.
  if ('done' in next) {
    if (doneTimer) clearTimeout(doneTimer)
    doneTimer = next.done ? setTimeout(() => set({ done: null }), 8000) : null
  }
  listeners.forEach((l) => l())
}

/** Wat de kaarten nu tonen: het tekstvak, de mailopties en gekozen bijlagen (nog niet opgeslagen). */
const live = { drafts: new Map<string, string>(), compose: new Map<string, ReplyCompose>(), files: new Map<string, OutgoingFile[]>() }
export const liveCard = {
  draft: (id: string, text: string) => live.drafts.set(id, text),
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

/** Vinkje aan of uit. Versturen en "geen antwoord nodig" sluiten elkaar uit; "op je lijst" kan erbij. */
export function toggleCheck(id: string, a: ReplyAction): void {
  const cur = state.checks[id] ?? []
  let next = cur.includes(a) ? cur.filter((x) => x !== a) : [...cur.filter((x) => (a === 'send' ? x !== 'dismiss' : a === 'dismiss' ? x !== 'send' : true)), a]
  next = next.filter((x, i) => next.indexOf(x) === i)
  const checks = { ...state.checks }
  if (next.length) checks[id] = next
  else delete checks[id]
  set({ checks, done: null })
}

/** Vinkjes van kaarten die er niet meer open staan, opruimen (bijvoorbeeld elders afgehandeld). */
export function pruneChecks(openIds: Set<string>): void {
  const stale = Object.keys(state.checks).filter((id) => !openIds.has(id))
  if (!stale.length || state.pending) return
  const checks = { ...state.checks }
  stale.forEach((id) => delete checks[id])
  set({ checks })
}

export function startBatch(): void {
  const ids = Object.keys(state.checks)
  if (!ids.length || state.pending) return
  startedAt = Date.now()
  set({ pending: { left: UNDO_SECONDS, ids }, done: null })
  timer = setInterval(() => {
    const p = state.pending
    if (!p) return stopTimer()
    if (p.left > 1) return set({ pending: { ...p, left: p.left - 1 } })
    stopTimer()
    void runBatch(p.ids)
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

/** Uitvoeren wat aangevinkt is, kaart voor kaart. Mislukt versturen, dan staat de kaart rood met de reden. */
export async function runBatch(ids: string[]): Promise<void> {
  const replies = store.getSnapshot().replies
  const count = { sent: 0, fwd: 0, queued: 0, task: 0, archived: 0, dismissed: 0 }
  const checks = { ...state.checks }
  const jobs: Promise<void>[] = []
  for (const id of ids) {
    const actions = checks[id] ?? []
    delete checks[id]
    const r = replies.find((x) => x.id === id)
    if (!r || (r.status !== 'open' && r.status !== 'failed')) continue
    if (actions.includes('task')) {
      taskFromReply(r)
      count.task++
    }
    if (actions.includes('send')) {
      const compose = r.channel === 'mail' ? (live.compose.get(id) ?? r.compose) : undefined
      const text = live.drafts.get(id) ?? r.draft
      if (compose) store.updateReply(id, { compose })
      if (compose?.mode === 'fwd') count.fwd++
      else if (r.channel === 'teams' || r.channel === 'slack') count.queued++
      else count.sent++
      jobs.push(approveReply(r, text, { compose, files: live.files.get(id) }).catch(() => undefined))
      live.files.delete(id)
    } else if (actions.includes('dismiss')) {
      if (r.channel === 'mail') {
        jobs.push(archiveMail(r).catch(() => undefined))
        dismissReply(r, 'gearchiveerd zonder antwoord')
        count.archived++
      } else {
        dismissReply(r, 'geen antwoord nodig')
        count.dismissed++
      }
    } else if (actions.includes('task')) {
      dismissReply(r, 'taak gemaakt')
    }
  }
  set({ checks, pending: null, done: summary(count) })
  await Promise.all(jobs)
}

function summary(c: { sent: number; fwd: number; queued: number; task: number; archived: number; dismissed: number }): string {
  const parts: string[] = []
  if (c.sent) parts.push(`${c.sent} verstuurd`)
  if (c.queued) parts.push(`${c.queued} gaat via je laptop de deur uit`)
  if (c.fwd) parts.push(`${c.fwd} doorgestuurd`)
  if (c.task) parts.push(`${c.task} ${c.task === 1 ? 'taak' : 'taken'} in Taken`)
  if (c.archived) parts.push(`${c.archived} gearchiveerd`)
  if (c.dismissed) parts.push(`${c.dismissed} zonder antwoord afgehandeld`)
  return parts.length ? `Gedaan: ${parts.join(' · ')}.` : 'Er was niets meer te doen.'
}

/** Alleen voor tests. */
export function resetBatchForTests(): void {
  stopTimer()
  live.drafts.clear()
  live.compose.clear()
  live.files.clear()
  set({ checks: {}, pending: null, done: null })
}

