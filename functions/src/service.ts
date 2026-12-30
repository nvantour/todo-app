import { randomUUID } from 'node:crypto'
import type { AppData, Bucket, NewTodo, Project, ReactionRequest, ReactionStatus, Reply, AirtableAction, ReplyChannel, ReplyLogEntry, ReplyRule, ReplyStatus, Suggestion, Todo, ToolLogin } from '../../src/model/types'
import { normalizeLogin } from '../../src/data/logins'
import { answerOrder, closing, mergeReply, orderPending, type OrderAnswer, stepReaction, type ReplyChange } from '../../src/data/replies'
import { QUIET_KINDS, buildReplyRule, quietOn } from '../../src/data/replyRules'
import { addDays, nextOccurrence } from '../../src/lib/dates'
import { detectProject } from '../../src/lib/detect'
import { effectiveBucket, todosInBucket } from '../../src/lib/selectors'
import { todayAmsterdam } from './clock'
import { HttpError, badRequest, notFound } from './errors'
import type { Repo } from './repo'
import type { IncomingReplyInput, NewTodoInput, PatchTodoInput, SuggestionInput } from './schemas'

export interface ServiceOptions {
  now?: () => Date
  newId?: () => string
}

/** Zelfde standaardwaarden als `buildTodo()` in src/data/store.ts (dat bestand hangt aan React en kan hier niet gebundeld worden). */
export function buildTodo(input: NewTodo, order: number, id: string, stamp: string): Todo {
  return {
    note: '',
    done: false,
    completedAt: null,
    due: null,
    dueTime: null,
    bucket: 'now',
    projectId: null,
    labelIds: [],
    subtasks: [],
    estimateMin: null,
    recurrence: null,
    source: { type: 'manual' },
    calendarEventId: null,
    order,
    ...input,
    id,
    createdAt: stamp,
    updatedAt: stamp,
  }
}

/** Klant herkennen in één of meer stukken tekst (titel, bronlabel, e-mailadres …). */
export function detectClient(texts: (string | undefined)[], projects: Project[]): string | null {
  return detectProject(texts.filter(Boolean).join('\n'), projects)
}

export type TodoFilter =
  | { kind: 'all' }
  | { kind: 'now' }
  | { kind: 'later' }
  | { kind: 'overdue' }
  | { kind: 'upcoming'; days: number }
  | { kind: 'project'; projectId: string | null }

export function parseFilter(raw: string | undefined): TodoFilter {
  if (!raw || raw === 'all') return { kind: 'all' }
  if (raw === 'now' || raw === 'later' || raw === 'overdue') return { kind: raw }
  const up = /^upcoming:(\d{1,3})$/.exec(raw)
  if (up) return { kind: 'upcoming', days: Number(up[1]) }
  const pr = /^project:(.+)$/.exec(raw)
  if (pr) return { kind: 'project', projectId: pr[1] === 'none' ? null : pr[1] }
  throw badRequest('Onbekend filter. Gebruik now, later, overdue, upcoming:<dagen> of project:<id>.', 'bad_filter')
}

export interface CompleteResult {
  todo: Todo
  /** Een terugkerende taak is niet afgevinkt maar doorgeschoven naar de volgende datum. */
  recurred: boolean
  alreadyDone: boolean
}

export class TodoService {
  private now: () => Date
  private newId: () => string

  constructor(
    public repo: Repo,
    opts: ServiceOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date())
    this.newId = opts.newId ?? randomUUID
  }

  today(): string {
    return todayAmsterdam(this.now())
  }
  stamp(): string {
    return this.now().toISOString()
  }

  private async data(uid: string): Promise<AppData> {
    const [todos, projects, suggestions] = await Promise.all([
      this.repo.listTodos(uid),
      this.repo.listProjects(uid),
      this.repo.listSuggestions(uid),
    ])
    return { todos, projects, suggestions, labels: [], calendarRules: [], discussions: [], statuses: [], replies: [], replyRules: [], replyLog: [], logins: [] }
  }

  async listProjects(uid: string): Promise<Project[]> {
    return (await this.repo.listProjects(uid)).filter((p) => !p.archived).sort((a, b) => a.order - b.order)
  }

  async listTodos(uid: string, filter: TodoFilter = { kind: 'all' }, limit?: number): Promise<Todo[]> {
    const data = await this.data(uid)
    const today = this.today()
    const open = data.todos.filter((t) => !t.done)
    const byDue = (a: Todo, b: Todo) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.order - b.order
    let out: Todo[]
    switch (filter.kind) {
      case 'all':
        out = open.sort(byDue)
        break
      case 'now':
        out = todosInBucket(data, 'now', today)
        break
      case 'later':
        out = todosInBucket(data, 'later', today)
        break
      case 'overdue':
        out = open.filter((t) => t.due !== null && t.due < today).sort(byDue)
        break
      case 'upcoming': {
        const end = addDays(today, filter.days)
        out = open.filter((t) => t.due !== null && t.due > today && t.due <= end).sort(byDue)
        break
      }
      case 'project':
        out = open.filter((t) => t.projectId === filter.projectId).sort(byDue)
        break
    }
    return limit ? out.slice(0, limit) : out
  }

  async getTodo(uid: string, id: string): Promise<Todo> {
    const t = await this.repo.getTodo(uid, id)
    if (!t) throw notFound('Deze taak bestaat niet')
    return t
  }

  async addTodo(uid: string, input: NewTodoInput, projects?: Project[]): Promise<Todo> {
    const [existing, projs] = await Promise.all([this.repo.listTodos(uid), projects ?? this.repo.listProjects(uid)])
    const order = Math.max(0, ...existing.map((t) => t.order)) + 1
    const projectId = input.projectId ?? detectClient([input.title, input.source?.label], projs)
    const { source, ...rest } = input
    const todo = buildTodo({ ...stripUndefined(rest), projectId, source: source ?? { type: 'api' } }, order, this.newId(), this.stamp())
    await this.repo.saveTodo(uid, todo)
    return todo
  }

  async updateTodo(uid: string, id: string, patch: PatchTodoInput): Promise<Todo> {
    const todo = await this.getTodo(uid, id)
    const { done, ...fields } = patch
    let next: Todo = { ...todo, ...stripUndefined(fields), updatedAt: this.stamp() }
    if (done === true) return (await this.completeTodo(uid, id, next)).todo
    if (done === false && todo.done) next = { ...next, done: false, completedAt: null }
    await this.repo.saveTodo(uid, next)
    return next
  }

  /** Zelfde gedrag als de app: een terugkerende taak schuift door, een gewone wordt afgevinkt. */
  async completeTodo(uid: string, id: string, base?: Todo): Promise<CompleteResult> {
    const todo = base ?? (await this.getTodo(uid, id))
    if (todo.done) return { todo, recurred: false, alreadyDone: true }
    const stamp = this.stamp()
    let next: Todo
    let recurred = false
    if (todo.recurrence) {
      recurred = true
      next = {
        ...todo,
        due: nextOccurrence(todo.due ?? this.today(), todo.recurrence, this.today()),
        subtasks: todo.subtasks.map((s) => ({ ...s, done: false })),
        updatedAt: stamp,
      }
    } else {
      next = { ...todo, done: true, completedAt: stamp, updatedAt: stamp }
    }
    await this.repo.saveTodo(uid, next)
    return { todo: next, recurred, alreadyDone: false }
  }

  async suggest(uid: string, input: SuggestionInput): Promise<{ created: boolean; duplicateOf?: 'suggestion' | 'todo'; suggestion?: Suggestion; todo?: Todo }> {
    const { source } = input
    if (source.externalId) {
      const same = (s: { type: string; externalId?: string }) => s.type === source.type && s.externalId === source.externalId
      const [suggestions, todos] = await Promise.all([this.repo.listSuggestions(uid), this.repo.listTodos(uid)])
      const dupS = suggestions.find((s) => same(s.source))
      if (dupS) return { created: false, duplicateOf: 'suggestion', suggestion: dupS }
      const dupT = todos.find((t) => same(t.source))
      if (dupT) return { created: false, duplicateOf: 'todo', todo: dupT }
    }
    const projects = await this.repo.listProjects(uid)
    const suggestion: Suggestion = {
      id: this.newId(),
      title: input.title,
      note: input.note ?? '',
      due: input.due ?? null,
      projectId: input.projectId ?? detectClient([input.title, source.label], projects),
      bucket: (input.bucket ?? 'later') as Bucket,
      source,
      reason: input.reason ?? '',
      status: 'open',
      createdAt: this.stamp(),
    }
    await this.repo.saveSuggestion(uid, suggestion)
    return { created: true, suggestion }
  }

  // --- Antwoorden ---

  /** Een ronde van Claude: kaarten aanmaken of bijwerken (zie mergeReply). Zet nooit iets op goedgekeurd. */
  async saveReplies(uid: string, inputs: IncomingReplyInput[]): Promise<Record<ReplyChange, number>> {
    const [existing, projects] = await Promise.all([this.repo.listReplies(uid), this.repo.listProjects(uid)])
    const counts: Record<ReplyChange, number> = { created: 0, updated: 0, reopened: 0, closed: 0, skipped: 0 }
    const stamp = this.stamp()
    for (const input of inputs) {
      const old = existing.find((r) => r.channel === input.channel && r.externalId === input.externalId)
      const projectId = input.projectId ?? old?.projectId ?? detectClient([input.title, input.who, ...input.messages.map((m) => m.author)], projects)
      const { reply, change } = mergeReply(old, { ...input, projectId }, stamp, () => this.newId())
      counts[change]++
      if (change === 'skipped') continue
      // Ingepland: de verzendronde kan hem net nu versturen. Alleen opslaan als hij nog steeds wacht.
      if (old?.status === 'scheduled') await this.repo.updateReplyIf(uid, old.id, (cur) => (cur.status === 'scheduled' ? reply : null))
      else await this.repo.saveReply(uid, reply)
    }
    return counts
  }

  // --- Regels en stijl ---

  /**
   * Voor Claude, vóór het schrijven van concepten: welke regels gelden, wat hij onlangs leerde (30 dagen),
   * wat al als voorstel klaarstaat en wat Nino afwees (niet opnieuw voorstellen), en welke stille archivering aan staat.
   */
  async replyRulesOverview(uid: string) {
    const all = await this.repo.listReplyRules(uid)
    const now = Date.parse(this.stamp())
    const pick = (r: ReplyRule) => ({ id: r.id, text: r.text, ...(r.who ? { who: r.who } : {}), ...(r.basis ? { basis: r.basis } : {}), source: r.source, createdAt: r.createdAt })
    return {
      rules: all.filter((r) => r.kind === 'rule' && r.status === 'active').map(pick),
      lessons: all.filter((r) => r.kind === 'lesson' && r.status === 'active' && now - Date.parse(r.createdAt) < 30 * 86_400_000).map(pick),
      proposed: all.filter((r) => r.kind === 'rule' && r.status === 'proposed').map(pick),
      rejected: all.filter((r) => r.kind !== 'quiet' && r.status === 'rejected').map(pick),
      quiet: Object.fromEntries(QUIET_KINDS.map((q) => [q.kind, quietOn(all, q.kind)])),
    }
  }

  /**
   * Lessen en voorstellen van Claude. Een les geldt meteen (Nino kan hem met "Klopt niet" afkeuren);
   * een voorstel wordt pas een regel als Nino Ja zegt. Dezelfde tekst nog een keer wordt overgeslagen.
   */
  async saveReplyLessons(uid: string, items: { kind: 'lesson' | 'proposal'; text: string; who?: string; basis?: string }[]): Promise<{ created: number; skipped: number }> {
    const all = await this.repo.listReplyRules(uid)
    const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const seen = new Set(all.map((r) => norm(r.text)))
    const stamp = this.stamp()
    let created = 0
    let skipped = 0
    for (const item of items) {
      const key = norm(item.text)
      if (!key || seen.has(key)) {
        skipped++
        continue
      }
      seen.add(key)
      const lesson = item.kind === 'lesson'
      await this.repo.saveReplyRule(uid, buildReplyRule({ text: item.text, who: item.who, basis: item.basis, kind: lesson ? 'lesson' : 'rule', status: lesson ? 'active' : 'proposed', source: 'claude' }, this.newId(), stamp))
      created++
    }
    return { created, skipped }
  }

  /** Verstuurde antwoorden van de laatste `days` dagen, nieuwste eerst (voor het leren van aanpassingen). */
  async listReplyLog(uid: string, days: number, editedOnly = false): Promise<ReplyLogEntry[]> {
    const since = new Date(Date.parse(this.stamp()) - days * 86_400_000).toISOString()
    const log = await this.repo.listReplyLog(uid, since)
    return log.filter((e) => !editedOnly || (e.hadDraft && e.edited)).sort((a, b) => b.at.localeCompare(a.at))
  }

  /**
   * Kaarten weghalen omdat Nino in het gesprek zelf al reageerde (bericht of emoji). Voor kanalen die de server
   * niet zelf kan nakijken (Slack, Teams, Airtable): Claude kijkt en meldt het. Alleen open of mislukte kaarten.
   */
  async closeReplies(uid: string, ids: string[], note = 'je reageerde in het gesprek'): Promise<{ closed: string[]; skipped: { id: string; reason: string }[] }> {
    const closed: string[] = []
    const skipped: { id: string; reason: string }[] = []
    const stamp = this.stamp()
    for (const id of ids) {
      const r = await this.repo.getReply(uid, id)
      if (!r) skipped.push({ id, reason: 'bestaat niet' })
      else if (r.status !== 'open' && r.status !== 'failed' && r.status !== 'scheduled') skipped.push({ id, reason: `status is ${r.status}` })
      else {
        await this.repo.saveReply(uid, { ...r, ...closing('answered', note, stamp), sendAt: null, updatedAt: stamp })
        closed.push(id)
      }
    }
    return { closed, skipped }
  }

  /** Balk "opnieuw inloggen" in de app aan- of uitzetten (zie LoginBanner.tsx). */
  async setLogin(uid: string, id: string, status: ToolLogin['status'], url = ''): Promise<ToolLogin> {
    const login = normalizeLogin(id, { status, url: status === 'needed' ? url : '', updatedAt: this.stamp() })
    await this.repo.saveLogin(uid, login)
    return login
  }

  async listReplies(uid: string, filter: { status?: ReplyStatus[]; channel?: ReplyChannel[] } = {}): Promise<Reply[]> {
    const all = await this.repo.listReplies(uid, filter.status)
    return all
      .filter((r) => (!filter.channel || filter.channel.includes(r.channel)))
      .sort((a, b) => (a.approvedAt ?? a.createdAt).localeCompare(b.approvedAt ?? b.createdAt))
  }

  async getReply(uid: string, id: string): Promise<Reply> {
    const r = await this.repo.getReply(uid, id)
    if (!r) throw notFound('Dit antwoord bestaat niet')
    return r
  }

  /** Opdrachten van Nino ("Opdracht aan Claude") die nog niemand oppakte, oudste eerst. */
  async listOrders(uid: string): Promise<Reply[]> {
    const open = (await this.repo.listRepliesWithOrder(uid)).filter((r) => orderPending(r) && (r.status === 'open' || r.status === 'failed'))
    return open.sort((a, b) => (a.order?.at ?? '').localeCompare(b.order?.at ?? ''))
  }

  /** Claude antwoordt op een opdracht. Zet alleen voorstellen klaar; zonder openstaande opdracht gebeurt er niets. */
  async answerOrder(uid: string, id: string, input: OrderAnswer): Promise<Reply> {
    if (!input.draft && !input.side && !input.action && !input.note) throw badRequest('Geef minstens een draft, side, action of note mee.', 'empty_answer')
    const next = answerOrder(await this.getReply(uid, id), input, this.stamp())
    if (!next) throw new HttpError(409, 'no_order', 'Op deze kaart staat geen opdracht open.')
    await this.repo.saveReply(uid, next)
    return next
  }

  /** Stand van de actie op een kaart bijwerken (alleen de server, tijdens het uitvoeren). De stappen zelf blijven zoals ze zijn. */
  async setReplyAction(uid: string, id: string, patch: Pick<AirtableAction, 'status' | 'error'> & { stepsDone?: number }): Promise<Reply> {
    const r = await this.getReply(uid, id)
    if (!r.action) throw badRequest('Op deze kaart staat geen actie.', 'no_action')
    const stamp = this.stamp()
    const action: AirtableAction = { ...r.action, ...patch, ...(patch.status === 'running' ? { startedAt: stamp } : { doneAt: stamp }) }
    const next: Reply = { ...r, action }
    await this.repo.saveReply(uid, next)
    return next
  }

  /**
   * Voortgang van het verzendscript. Alleen deze stappen mogen: goedgekeurd → bezig → verstuurd/mislukt
   * (of meteen mislukt). Zo kan niets buiten de app om een antwoord laten versturen.
   */
  async setReplyResult(uid: string, id: string, status: 'sending' | 'sent' | 'failed', error?: string): Promise<Reply> {
    const r = await this.getReply(uid, id)
    const allowed: Record<string, ReplyStatus[]> = { sending: ['approved'], sent: ['sending'], failed: ['approved', 'sending'] }
    if (!allowed[status].includes(r.status)) throw new HttpError(409, 'bad_transition', `Kan niet van "${r.status}" naar "${status}".`)
    const stamp = this.stamp()
    const next: Reply = { ...r, status, updatedAt: stamp, error: status === 'failed' ? (error ?? 'Versturen mislukt.') : null, sentAt: status === 'sent' ? stamp : r.sentAt }
    await this.repo.saveReply(uid, next)
    return next
  }

  /**
   * Emoji-verzoeken die de app op kaarten heeft gezet, voor het verzendscript (Teams/Slack).
   * Ook van afgehandelde kaarten: "Klaar zo?" sluit de kaart terwijl de emoji nog moet.
   */
  async listReactions(uid: string, filter: { status?: ReactionStatus[]; channel?: ReplyChannel[] } = {}): Promise<{ replyId: string; channel: ReplyChannel; title: string; url: string | null; target: Reply['target']; reaction: ReactionRequest }[]> {
    // De wachter vraagt dit elke 15 s: met een status alleen de kaarten lezen waar iets klaarstaat.
    const all = await (filter.status ? this.repo.listRepliesWithReactions(uid, filter.status) : this.repo.listReplies(uid))
    const out = []
    for (const r of all) {
      if (filter.channel && !filter.channel.includes(r.channel)) continue
      for (const q of r.reactionQueue ?? []) {
        if (filter.status && !filter.status.includes(q.status)) continue
        out.push({ replyId: r.id, channel: r.channel, title: r.title, url: r.url, target: r.target, reaction: q })
      }
    }
    return out.sort((a, b) => a.reaction.createdAt.localeCompare(b.reaction.createdAt))
  }

  /** Voortgang van een emoji (verzendscript): alleen wachtend → bezig → gezet/mislukt (of meteen mislukt). */
  async setReactionResult(uid: string, replyId: string, reactionId: string, status: 'sending' | 'sent' | 'failed', error?: string): Promise<ReactionRequest> {
    const r = await this.getReply(uid, replyId)
    const req = r.reactionQueue?.find((q) => q.id === reactionId)
    if (!req) throw notFound('Deze emoji staat niet (meer) op de kaart')
    // Het tijdstip van de kaart blijft staan: een emoji is geen nieuw bericht (zie mergeReply).
    const next = stepReaction(r, reactionId, status, this.stamp(), error)
    if (!next) throw new HttpError(409, 'bad_transition', `Kan niet van "${req.status}" naar "${status}".`)
    await this.repo.saveReply(uid, next)
    return next.reactionQueue!.find((q) => q.id === reactionId)!
  }

  /** Voor de brief en de uitvoer: de effectieve plek (nu/later) van een taak. */
  bucketOf(todo: Todo): Bucket {
    return effectiveBucket(todo, this.today())
  }
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
}
