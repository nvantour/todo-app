// Een Airtable-link omzetten naar de naam van het record en de base.
// Bronnen:
//   https://airtable.com/developers/web/api/get-record        (GET /v0/{baseId}/{tableIdOrName}/{recordId}, scope data.records:read)
//   https://airtable.com/developers/web/api/get-base-schema   (GET /v0/meta/bases/{baseId}/tables, scope schema.bases:read)
//   https://airtable.com/developers/web/api/list-bases        (GET /v0/meta/bases, scope schema.bases:read)
import { parseAirtableUrl } from '../../src/lib/airtable'
import { READONLY_BASES } from '../../src/data/replies'
import type { AirtableStep } from '../../src/model/types'
import { HttpError, badRequest } from './errors'
import type { Fetch } from './googleAuth'

export interface AirtableResolved {
  url: string
  baseId: string
  baseName: string | null
  tableId: string | null
  recordId: string
  recordName: string | null
  /** Leesbare bron: "Recordnaam (Basenaam)". */
  label: string
}

const API = 'https://api.airtable.com/v0'

/** Een celwaarde als korte tekst; Airtable geeft ook lijsten en objecten terug. */
export function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'string') return v.trim() || null
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(cellText).filter(Boolean).join(', ') || null
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return cellText(o.name ?? o.text ?? o.value ?? o.email)
  }
  return null
}

export function buildLabel(recordName: string | null, baseName: string | null): string {
  if (recordName && baseName) return `${recordName} (${baseName})`
  return recordName ?? (baseName ? `Airtable-record in ${baseName}` : 'Airtable-record')
}

export async function resolveAirtable(url: string, token: string, fetchImpl: Fetch = fetch): Promise<AirtableResolved> {
  const ref = parseAirtableUrl(url)
  if (!ref) throw badRequest('Dit is geen link naar een Airtable-record.', 'bad_airtable_url')
  const headers = { Authorization: `Bearer ${token}` }

  async function get<T>(path: string): Promise<T | null> {
    const res = await fetchImpl(`${API}${path}`, { headers })
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'airtable_forbidden', 'Airtable weigerde de toegang. Controleer de rechten van het token (data.records:read en schema.bases:read) en of de base erbij zit.')
    if (res.status === 404) return null
    if (!res.ok) throw new HttpError(502, 'airtable_unavailable', `Airtable gaf een fout (${res.status}).`)
    return (await res.json()) as T
  }

  // naam van de base (alleen wat het token mag zien)
  let baseName: string | null = null
  try {
    let offset: string | undefined
    for (let i = 0; i < 5 && baseName === null; i++) {
      const page = await get<{ bases: { id: string; name: string }[]; offset?: string }>(`/meta/bases${offset ? `?offset=${encodeURIComponent(offset)}` : ''}`)
      baseName = page?.bases.find((b) => b.id === ref.baseId)?.name ?? null
      offset = page?.offset
      if (!offset) break
    }
  } catch (e) {
    if (!(e instanceof HttpError) || e.code !== 'airtable_forbidden') throw e
    // zonder schema-rechten blijft de basenaam leeg; het record zelf proberen we toch
  }

  // het record en de naam van het eerste veld (de "primaire" kolom)
  let tables: { id: string; primaryFieldId: string }[] = []
  try {
    tables = (await get<{ tables: { id: string; primaryFieldId: string }[] }>(`/meta/bases/${ref.baseId}/tables`))?.tables ?? []
  } catch (e) {
    if (!(e instanceof HttpError) || e.code !== 'airtable_forbidden') throw e
  }
  // Staat er geen tabel in de link, dan werkt het record-adres ook met een andere tabel van de base:
  // Airtable zoekt het record dan in de hele base (zie de documentatie van get-record).
  const tableForCall = ref.tableId ?? tables[0]?.id
  let recordName: string | null = null
  let tableId = ref.tableId
  if (tableForCall) {
    const rec = await get<{ id: string; fields: Record<string, unknown> }>(`/${ref.baseId}/${tableForCall}/${ref.recordId}?returnFieldsByFieldId=true`)
    if (!rec) throw new HttpError(404, 'not_found', 'Dit Airtable-record is niet gevonden (of het token heeft er geen toegang toe).')
    const table = tables.find((t) => t.id === tableId) ?? tables.find((t) => t.primaryFieldId in rec.fields) ?? tables.find((t) => t.id === tableForCall)
    if (table) {
      tableId = table.id
      recordName = cellText(rec.fields[table.primaryFieldId])
    }
  }

  return { url: ref.url, baseId: ref.baseId, baseName, tableId, recordId: ref.recordId, recordName, label: buildLabel(recordName, baseName) }
}

/**
 * Reactie plaatsen op een record, als de eigenaar van het token (Nino). Met parentCommentId als antwoord
 * in die draad. Bron: https://airtable.com/developers/web/api/create-comment (scope data.recordComments:write).
 */
export async function postAirtableComment(token: string, t: { baseId: string; tableId: string; recordId: string; parentCommentId?: string }, text: string, fetchImpl: Fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${API}/${t.baseId}/${t.tableId}/${t.recordId}/comments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(t.parentCommentId ? { text, parentCommentId: t.parentCommentId } : { text }),
  })
  if (res.ok) return
  const body = (await res.json().catch(() => ({}))) as { error?: { type?: string; message?: string } | string }
  const msg = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.error?.type ?? `status ${res.status}`)
  if (res.status === 403 || res.status === 401) throw new HttpError(502, 'airtable_forbidden', `Airtable weigerde de reactie (${msg}). Heeft het token het recht "data.recordComments:write" op deze base?`)
  throw new HttpError(502, 'airtable_unavailable', `Airtable gaf een fout: ${msg}`)
}

// --- Actie op de tab Antwoorden: velden van records bijwerken ---
// Bronnen (nagelezen 2026-12-20):
//   https://airtable.com/developers/web/api/update-record    PATCH /v0/{baseId}/{tableIdOrName}/{recordId}, body {fields}; PATCH laat de
//     overige velden staan. `typecast` staat standaard uit: een keuze die niet bestaat geeft INVALID_MULTIPLE_CHOICE_OPTIONS in plaats
//     van een nieuwe keuze. Scope data.records:write.
//   https://airtable.com/developers/web/api/get-record       lege velden komen niet terug in `fields`.
//   https://airtable.com/developers/web/api/get-base-schema  velden met naam, type en (bij een keuzeveld) options.choices.
// Een veld leegmaken staat niet in de documentatie beschreven en kan hier dus niet.

/** Veldtypes die een actie mag wijzigen. De rest (koppelingen, formules, meerkeuze, getallen) niet. */
export const ACTION_FIELD_TYPES = ['singleSelect', 'singleLineText', 'date'] as const

export interface ActionOutcome {
  /** Alles uitgevoerd en nagelezen. */
  done: boolean
  /** Hoeveel stappen er (al) goed staan. */
  stepsDone: number
  /** Nederlandse uitleg als het niet (helemaal) gelukt is. */
  error?: string
}

type AirtableField = { id: string; name: string; type: string; options?: { choices?: { name: string }[] } }
type AirtableError = { error?: { type?: string; message?: string } | string }

const errText = (body: AirtableError, status: number) => (typeof body.error === 'string' ? body.error : (body.error?.message ?? body.error?.type ?? `status ${status}`))

/**
 * Voert de stappen van een actie uit, als de eigenaar van het token (Nino).
 * Eerst alles controleren, dan pas schrijven: is één stap niet in orde, dan wordt er niets gewijzigd.
 * - de base staat niet op de lijst "alleen lezen" (Mantel);
 * - het veld bestaat in die tabel en is een keuzeveld, tekstregel of datum;
 * - bij een keuzeveld bestaat de nieuwe keuze al, bij een datum is het YYYY-MM-DD;
 * - de waarde is nu nog `from` (of al `to`: dan is die stap al gedaan).
 * Na elke schrijfactie leest de functie het antwoord van Airtable na. Gaat er onderweg toch iets mis, dan stopt hij
 * en zegt de uitleg welke stappen wel zijn uitgevoerd.
 */
export async function runAirtableAction(token: string, steps: AirtableStep[], fetchImpl: Fetch = fetch): Promise<ActionOutcome> {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const stop = (error: string, stepsDone = 0): ActionOutcome => ({ done: false, stepsDone, error })
  if (!steps.length) return stop('Deze actie heeft geen stappen.')

  for (const s of steps) {
    const owner = READONLY_BASES[s.baseId]
    if (owner) return stop(`In de Airtable van ${owner} wijzigen we niets. Er is niets gewijzigd.`)
    if (!s.to.trim()) return stop(`${s.record}: een veld leegmaken kan hier niet. Er is niets gewijzigd.`)
  }

  // 1. Controleren, zonder iets te schrijven.
  const schemas = new Map<string, { id: string; name: string; fields: AirtableField[] }[]>()
  const already: boolean[] = []
  for (const s of steps) {
    if (!schemas.has(s.baseId)) {
      const res = await fetchImpl(`${API}/meta/bases/${s.baseId}/tables`, { headers })
      if (!res.ok) return stop(`Airtable gaf de opbouw van de base niet (${errText((await res.json().catch(() => ({}))) as AirtableError, res.status)}). Er is niets gewijzigd.`)
      schemas.set(s.baseId, ((await res.json()) as { tables: { id: string; name: string; fields: AirtableField[] }[] }).tables ?? [])
    }
    const table = schemas.get(s.baseId)!.find((t) => t.id === s.tableId)
    if (!table) return stop(`${s.record}: de tabel bestaat niet (meer) in deze base. Er is niets gewijzigd.`)
    const field = table.fields.find((f) => f.name === s.field)
    if (!field) return stop(`${s.record}: het veld "${s.field}" bestaat niet in ${table.name}. Er is niets gewijzigd.`)
    if (!(ACTION_FIELD_TYPES as readonly string[]).includes(field.type)) return stop(`${s.record}: het veld "${s.field}" is geen keuzeveld, tekstregel of datum en kan hier niet gewijzigd worden. Er is niets gewijzigd.`)
    if (field.type === 'singleSelect' && !field.options?.choices?.some((c) => c.name === s.to)) return stop(`${s.record}: "${s.to}" is geen keuze van het veld "${s.field}". Er is niets gewijzigd.`)
    if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s.to)) return stop(`${s.record}: "${s.to}" is geen datum (JJJJ-MM-DD). Er is niets gewijzigd.`)

    const res = await fetchImpl(`${API}/${s.baseId}/${s.tableId}/${s.recordId}`, { headers })
    if (res.status === 404) return stop(`${s.record}: dit record is niet gevonden. Er is niets gewijzigd.`)
    if (!res.ok) return stop(`${s.record}: Airtable gaf het record niet (${errText((await res.json().catch(() => ({}))) as AirtableError, res.status)}). Er is niets gewijzigd.`)
    const now = cellText(((await res.json()) as { fields: Record<string, unknown> }).fields?.[s.field]) ?? ''
    if (now === s.to) already.push(true)
    else if (now === s.from.trim()) already.push(false)
    else return stop(`${s.record}: "${s.field}" staat nu op "${now || 'leeg'}", niet op "${s.from || 'leeg'}". Er is niets gewijzigd; kijk even wat er intussen veranderd is.`)
  }

  // 2. Schrijven, stap voor stap, en elk antwoord nalezen.
  let stepsDone = 0
  const sofar = () => (stepsDone ? ` De eerste ${stepsDone === 1 ? 'stap is' : `${stepsDone} stappen zijn`} wel uitgevoerd.` : ' Er is niets gewijzigd.')
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    if (already[i]) {
      stepsDone++
      continue
    }
    const res = await fetchImpl(`${API}/${s.baseId}/${s.tableId}/${s.recordId}`, { method: 'PATCH', headers, body: JSON.stringify({ fields: { [s.field]: s.to } }) })
    if (!res.ok) return stop(`${s.record}: Airtable weigerde de wijziging (${errText((await res.json().catch(() => ({}))) as AirtableError, res.status)}).${sofar()}`, stepsDone)
    const after = cellText(((await res.json()) as { fields?: Record<string, unknown> }).fields?.[s.field]) ?? ''
    if (after !== s.to) return stop(`${s.record}: na het wijzigen staat "${s.field}" op "${after || 'leeg'}" in plaats van "${s.to}". Kijk dit na in Airtable.${sofar()}`, stepsDone)
    stepsDone++
  }
  return { done: true, stepsDone }
}
