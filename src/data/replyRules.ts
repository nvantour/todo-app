// Regels en stijl van de tab Antwoorden: vaste regels, voorstellen van Claude, lessen, stil archiveren
// en de meting (welk deel van de concepten van Claude je ongewijzigd verstuurt). Los van React en Firestore.
import type { QuietKind, Reply, ReplyLogEntry, ReplyRule } from '../model/types'

/** De soorten mail die stil gearchiveerd kunnen worden. Staan allemaal uit tot Nino ze aanzet. */
export const QUIET_KINDS: { kind: QuietKind; label: string; uitleg: string }[] = [
  { kind: 'newsletter', label: 'Nieuwsbrieven', uitleg: 'Nieuwsbrieven, productupdates van tools, webinars en reclame.' },
  { kind: 'delivery', label: 'Bezorgmeldingen', uitleg: 'Je bestelling is verzonden, je pakket komt eraan, track & trace.' },
  { kind: 'app', label: 'Meldingen van apps', uitleg: 'Overzichten en meldingen van tools zoals Notion, Figma of Google Agenda. Niet als iemand je noemt of op je reageert.' },
]

export const quietId = (kind: QuietKind) => `quiet-${kind}`

export const quietRule = (rules: ReplyRule[], kind: QuietKind) => rules.find((r) => r.id === quietId(kind))

export const quietOn = (rules: ReplyRule[], kind: QuietKind) => quietRule(rules, kind)?.status === 'active'

/** Stil archiveren aan- of uitzetten. Aanzetten geldt vanaf nu: oudere mail blijft staan. */
export function setQuiet(existing: ReplyRule | undefined, kind: QuietKind, on: boolean, stamp: string): ReplyRule {
  const label = QUIET_KINDS.find((q) => q.kind === kind)?.label ?? kind
  return {
    id: quietId(kind),
    kind: 'quiet',
    quiet: kind,
    status: on ? 'active' : 'rejected',
    text: `${label} stil archiveren`,
    source: 'nino',
    createdAt: existing?.createdAt ?? stamp,
    // updatedAt = het moment van aanzetten: de scan archiveert alleen mail van daarna
    updatedAt: on && existing?.status !== 'active' ? stamp : (existing?.updatedAt ?? stamp),
  }
}

export function buildReplyRule(input: Pick<ReplyRule, 'text'> & Partial<ReplyRule>, id: string, stamp: string): ReplyRule {
  return {
    id,
    kind: input.kind ?? 'rule',
    status: input.status ?? 'active',
    text: input.text.trim(),
    source: input.source ?? 'nino',
    ...(input.who?.trim() ? { who: input.who.trim() } : {}),
    ...(input.basis?.trim() ? { basis: input.basis.trim() } : {}),
    ...(input.quiet ? { quiet: input.quiet } : {}),
    createdAt: input.createdAt ?? stamp,
    updatedAt: stamp,
  }
}

const newest = (a: ReplyRule, b: ReplyRule) => b.updatedAt.localeCompare(a.updatedAt)

/** Voorstellen van Claude voor een vaste regel: Nino zegt Ja of Nee. */
export const proposals = (rules: ReplyRule[]) => rules.filter((r) => r.kind === 'rule' && r.status === 'proposed').sort(newest)

/** Vaste regels die nu gelden. */
export const activeRules = (rules: ReplyRule[]) =>
  rules.filter((r) => r.kind === 'rule' && r.status === 'active').sort((a, b) => a.createdAt.localeCompare(b.createdAt))

const DAY = 86_400_000

/** Wat Claude de afgelopen week leerde (en Nino nog niet afkeurde). */
export const recentLessons = (rules: ReplyRule[], now = Date.now(), days = 7) =>
  rules.filter((r) => r.kind === 'lesson' && r.status === 'active' && now - Date.parse(r.createdAt) < days * DAY).sort(newest)

// --- de meting ---

/** Zo ver terug houdt de app het logboek bij. */
export const LOG_WEEKS = 8
const CLIP = 2000
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
const clip = (s: string) => (s.length > CLIP ? `${s.slice(0, CLIP)}…` : s)

/** Een regel voor het logboek, op het moment dat een antwoord de deur uitgaat. */
export function logEntry(reply: Reply, sent: string, id: string, stamp: string): ReplyLogEntry {
  const claude = reply.claudeDraft?.trim() ?? ''
  const hadDraft = claude.length > 0
  return {
    id,
    replyId: reply.id,
    channel: reply.channel,
    who: reply.who,
    at: stamp,
    hadDraft,
    edited: hadDraft ? norm(claude) !== norm(sent) : reply.draftEdited,
    ...(hadDraft ? { claudeDraft: clip(claude) } : {}),
    sent: clip(sent.trim()),
  }
}

export interface WeekScore {
  /** Maandag van die week (YYYY-MM-DD). */
  start: string
  /** "14 dec" */
  label: string
  /** Verstuurde concepten van Claude. */
  total: number
  /** Daarvan ongewijzigd. */
  unchanged: number
  /** Ongewijzigd in procenten; null als er die week niets verstuurd is. */
  pct: number | null
}

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Maandag 0:00 (lokale tijd) van de week waar `d` in valt. */
function monday(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7))
  return m
}

/** Per week (oudste eerst, de huidige week laatst): hoeveel concepten van Claude je ongewijzigd verstuurde. */
export function weekScores(log: ReplyLogEntry[], now = new Date(), weeks = 6): WeekScore[] {
  const first = monday(now)
  first.setDate(first.getDate() - 7 * (weeks - 1))
  const out: WeekScore[] = []
  for (let i = 0; i < weeks; i++) {
    const start = new Date(first)
    start.setDate(first.getDate() + 7 * i)
    const end = new Date(start)
    end.setDate(start.getDate() + 7)
    const inWeek = log.filter((e) => e.hadDraft && Date.parse(e.at) >= start.getTime() && Date.parse(e.at) < end.getTime())
    const unchanged = inWeek.filter((e) => !e.edited).length
    out.push({
      start: iso(start),
      label: `${start.getDate()} ${MONTHS[start.getMonth()]}`,
      total: inWeek.length,
      unchanged,
      pct: inWeek.length ? Math.round((unchanged / inWeek.length) * 100) : null,
    })
  }
  return out
}

// --- inlezen uit Firestore (oudere of onvolledige documenten) ---

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)

export function normalizeReplyRule(id: string, raw: Record<string, unknown>): ReplyRule {
  const kind = raw.kind === 'lesson' || raw.kind === 'quiet' ? raw.kind : 'rule'
  const status = raw.status === 'proposed' || raw.status === 'rejected' ? raw.status : 'active'
  const quiet = raw.quiet === 'newsletter' || raw.quiet === 'delivery' || raw.quiet === 'app' ? raw.quiet : undefined
  const stamp = str(raw.createdAt, new Date(0).toISOString())
  return {
    id,
    kind,
    status,
    text: str(raw.text),
    source: raw.source === 'claude' ? 'claude' : 'nino',
    ...(str(raw.who) ? { who: str(raw.who) } : {}),
    ...(str(raw.basis) ? { basis: str(raw.basis) } : {}),
    ...(quiet ? { quiet } : {}),
    createdAt: stamp,
    updatedAt: str(raw.updatedAt, stamp),
  }
}

export function normalizeLogEntry(id: string, raw: Record<string, unknown>): ReplyLogEntry {
  const channel = ['mail', 'gchat', 'slack', 'teams', 'airtable'].includes(str(raw.channel)) ? (raw.channel as ReplyLogEntry['channel']) : 'mail'
  return {
    id,
    replyId: str(raw.replyId),
    channel,
    who: str(raw.who),
    at: str(raw.at, new Date(0).toISOString()),
    hadDraft: raw.hadDraft === true,
    edited: raw.edited === true,
    ...(str(raw.claudeDraft) ? { claudeDraft: str(raw.claudeDraft) } : {}),
    sent: str(raw.sent),
  }
}
