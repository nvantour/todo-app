// Het datamodel van de app. Dit bestand is het contract tussen de schermen,
// de serverfuncties en externe koppelingen (zie docs/koppelingen.md).
// Datums zijn overal ISO-tekst: 'YYYY-MM-DD' voor dagen, volledige ISO voor tijdstippen.

/** 'now' = om nu te doen, 'later' = om niet te vergeten. */
export type Bucket = 'now' | 'later'

export type SourceType =
  | 'manual' // getypt in de app
  | 'voice' // ingesproken
  | 'mail' // de Mail-tab (Gmail)
  | 'meeting' // Granola
  | 'calendar' // agenda-afspraak
  | 'airtable'
  | 'chat' // Google Chat, Slack, Teams
  | 'claude' // via de MCP-koppeling
  | 'api' // Siri, Chrome-extensie, overig

export interface Source {
  type: SourceType
  /** Leesbare naam van de bron, bv. het onderwerp van de mail of de meetingtitel. */
  label?: string
  /** Link terug naar de bron. */
  url?: string
  /** Id in het bronsysteem; gebruikt om dubbele voorstellen te voorkomen. */
  externalId?: string
}

export interface Recurrence {
  freq: 'day' | 'week' | 'month' | 'year'
  /** Elke X dagen/weken/maanden/jaren. */
  interval: number
  /** Alleen bij freq 'week': 1 = maandag … 7 = zondag. */
  weekdays?: number[]
}

export interface Subtask {
  id: string
  title: string
  done: boolean
}

export interface Todo {
  id: string
  title: string
  note: string
  done: boolean
  completedAt: string | null
  due: string | null // YYYY-MM-DD
  dueTime: string | null // HH:mm
  bucket: Bucket
  projectId: string | null // null = geen klant (Overig)
  labelIds: string[]
  subtasks: Subtask[]
  estimateMin: number | null
  recurrence: Recurrence | null
  source: Source
  calendarEventId: string | null
  /** Kolom op het bord (TaskStatus.id). Ontbreekt of onbekend = de eerste open status. Afgevinkt = de Finished-status. */
  statusId?: string | null
  /** Geparkeerd in "Deze week": de maandag (YYYY-MM-DD) van die week. Een andere week = weer gewoon Vandaag. */
  weekOf?: string | null
  order: number
  createdAt: string
  updatedAt: string
}

/**
 * Een kolom op het bord. 'done' = afgevinkt: een taak die daarheen gaat wordt afgevinkt,
 * en elke afgevinkte taak staat daar. Er is precies één 'done'-status.
 */
export interface TaskStatus {
  id: string
  name: string
  kind: 'open' | 'done'
  order: number
}

/** Een project is in de praktijk meestal een klant. */
export interface Project {
  id: string
  name: string
  color: string
  /** Woorden waaraan de klant in vrije tekst herkend wordt. */
  keywords: string[]
  order: number
  archived: boolean
}

export interface Label {
  id: string
  name: string
  color: string
}

/** Een voorstel van AI of een koppeling; wordt pas een todo na akkoord. */
export interface Suggestion {
  id: string
  title: string
  note: string
  due: string | null
  projectId: string | null
  bucket: Bucket
  source: Source
  /** Waarom dit wordt voorgesteld, in één zin. */
  reason: string
  status: 'open' | 'accepted' | 'dismissed'
  createdAt: string
}

/** Regel voor de agenda-scan, bv. "QBR" → "QBR voorbereiden", 3 werkdagen ervoor. */
export interface CalendarRule {
  id: string
  match: string
  titleTemplate: string // {titel} wordt vervangen door de naam van de afspraak
  workdaysBefore: number
  enabled: boolean
}

/** Een punt op een overlegtje; een regel die eindigt op ':' is een tussenkopje (geen vinkje). */
export interface DiscussionItem {
  id: string
  text: string
  done: boolean
  doneAt: string | null
}

/** Een groep "om te bespreken": een klant of persoon met korte punten. */
export interface Discussion {
  id: string
  title: string
  projectId: string | null
  items: DiscussionItem[]
  order: number
  createdAt: string
  updatedAt: string
}

/** Kanaal van een gesprek op de tab Antwoorden. */
export type ReplyChannel = 'mail' | 'gchat' | 'slack' | 'teams' | 'airtable'

/**
 * open = wacht op Nino · approved = vinkje gezet (Teams/Slack: het verzendscript pakt hem op) ·
 * sending = wordt verstuurd · sent = verstuurd · failed = mislukt (zie error) · dismissed = genegeerd
 */
export type ReplyStatus = 'open' | 'scheduled' | 'approved' | 'sending' | 'sent' | 'failed' | 'dismissed'

export interface ReplyMessage {
  author: string
  text: string
  /** ISO-tijd, als bekend. */
  at: string | null
  /** Van Nino zelf. */
  mine?: boolean
  /**
   * Id van het bericht in het bronsysteem, nodig om er een emoji op te zetten.
   * gchat `spaces/X/messages/Y` · slack de ts (`1732612345.123456`) · teams het bericht-id uit Teams.
   */
  id?: string
  /** Emoji-reacties op dit bericht. Ontbreekt = onbekend (niet gelezen); leeg = geen reacties. */
  reactions?: ReplyReaction[]
}

/** Eén emoji onder een bericht, met hoe vaak hij gegeven is. */
export interface ReplyReaction {
  /** Het teken zelf (👍), of `:naam:` voor een eigen emoji van Slack of Chat. */
  emoji: string
  count: number
  /** Nino zelf zit erbij. */
  mine?: boolean
}

/** queued = wacht op de wachter op de laptop (Teams/Slack, claude-sender/) · sending = bezig · sent = staat erop · failed = mislukt (zie error) */
export type ReactionStatus = 'queued' | 'sending' | 'sent' | 'failed'

/** Een emoji die Nino vanuit de app op een bericht zet. Alleen de app maakt deze aan. */
export interface ReactionRequest {
  id: string
  emoji: string
  /** ReplyMessage.id van het bericht, als bekend. */
  messageId: string | null
  /** Om het bericht terug te vinden als er geen id is (Teams): begin van de tekst, afzender en tijd. */
  messageText: string
  messageAuthor: string
  messageAt: string | null
  status: ReactionStatus
  error: string | null
  createdAt: string
  doneAt: string | null
}

/** Waar het antwoord heen gaat. Per kanaal gebruik je andere velden; zie docs/antwoorden.md. */
export interface ReplyTarget {
  /** mail: Gmail-thread-id. */
  threadId?: string
  /** gchat: `spaces/<id>`; thread: `spaces/<id>/threads/<id>` (leeg = nieuw bericht in de space). */
  space?: string
  thread?: string
  /** teams en slack: de webpagina met het invoerveld van het juiste gesprek of de juiste thread. */
  url?: string
  /** airtable: het record en (bij een antwoord op een reactie) de reactie waarop je reageert. */
  baseId?: string
  tableId?: string
  recordId?: string
  parentCommentId?: string
  /** slack: kanaal-id en (thread-)ts, ter info. */
  channel?: string
  ts?: string
}

/** Een gesprek dat op Nino's antwoord wacht, met een voorstel van Claude. */
export interface Reply {
  id: string
  channel: ReplyChannel
  /** Onderwerp, chatnaam of kanaal. */
  title: string
  /** Met wie: afzender of deelnemers. */
  who: string
  projectId: string | null
  /** Link naar het gesprek zelf. */
  url: string | null
  target: ReplyTarget
  /** Uniek per gesprek in het bronsysteem; voorkomt dubbele kaarten. */
  externalId: string
  /** Laatste berichten, oudste eerst. */
  messages: ReplyMessage[]
  /** Het antwoord dat verstuurd wordt. */
  draft: string
  /** Nino heeft het antwoord aangepast: een nieuwe ronde overschrijft het dan niet. */
  draftEdited: boolean
  /** Wat er gevraagd wordt, in één zin. */
  reason: string
  status: ReplyStatus
  error: string | null
  approvedAt: string | null
  sentAt: string | null
  /** Ingepland (status 'scheduled'): op dit moment (ISO) verstuurt de server hem. */
  sendAt?: string | null
  /** Ingeplande mail: het volledige bericht staat als concept in Gmail; de server verstuurt dat concept. */
  gmailDraftId?: string | null
  createdAt: string
  updatedAt: string
  /** Emoji die Nino vanuit de app op berichten van dit gesprek zet (nieuwste laatst). */
  reactionQueue?: ReactionRequest[]
  /**
   * De statussen die in `reactionQueue` voorkomen. Alleen om op te zoeken: de database kan niet in de wachtrij zelf
   * filteren, en alle kaarten lezen kost geld. Wordt bij elke opslag afgeleid (zie reactionStatuses).
   */
  reactionStatuses?: ReactionStatus[]
  /** Groep op de tab, gekozen door Claude. Ontbreekt = "Even checken". */
  group?: ReplyGroup
  /** Voorstel voor het vinkje "Op je lijst", in één zin (Claude). Ontbreekt = geen taakvoorstel. */
  task?: string
  /** Mail: hoe het antwoord eruit gaat. Ontbreekt = gewoon beantwoorden (of allen, als er iemand in cc stond). */
  compose?: ReplyCompose
  /** Waarom de kaart dicht is: 'answered' = Nino reageerde zelf in het gesprek (of elders), 'me' = afgehandeld met een vinkje, 'quiet' = stil gearchiveerd (Regels en stijl). */
  closedBy?: 'answered' | 'me' | 'quiet'
  /** Korte uitleg bij het sluiten, voor het paneel "al beantwoord" ("via Google Chat", "taak gemaakt"). */
  closedNote?: string
  closedAt?: string
  /** Een vraag waar Nino over moet beslissen (Claude). Een kaart met een zaak staat onder Zaken en heeft een eigen pagina. */
  zaak?: ReplyZaak
  /** Tests uit Airtable waar het gesprek over gaat, met hun stand (Claude). */
  tests?: ReplyTest[]
  /** "Herinner me": de kaart is weg tot dit moment (ISO) en komt dan terug onder Opvolgen. */
  snoozeUntil?: string
  /** Opvolgen: Nino stuurde het laatste bericht en wacht op antwoord (de scan, uit Verzonden). Gaat dicht zodra er antwoord komt. */
  followUp?: boolean
  /** Het concept zoals Claude het schreef, voor de meting en om van je aanpassingen te leren. */
  claudeDraft?: string
  /** Een wijziging in Airtable die Claude voorstelt. Alleen het vinkje in de app voert hem uit. `null` = weggehaald. */
  action?: AirtableAction | null
  /** "Opdracht aan Claude": wat Nino in de app typte. Claude maakt er een voorstel (`action`) van. `null` = ingetrokken. */
  order?: ReplyOrder | null
  /** Zoekveld: staat er een opdracht open? Zo leest de wachter op de laptop alleen de kaarten waar Claude iets mee moet. */
  orderOpen?: boolean
  /** Een bericht aan iemand anders dan met wie dit gesprek is ("vraag het aan Yuran"). Alleen het vinkje verstuurt het. `null` = weggehaald. */
  side?: SideMessage | null
}

/** Bericht aan een ander, door Claude klaargezet op een opdracht van Nino. Voorlopig alleen Google Chat. */
export interface SideMessage {
  /** Naam van de ontvanger zoals in Google Chat, bijv. "Yuran van den Bosch"; bij een groep de naam van de space. */
  to: string
  /** `spaces/<id>`: de DM of groep waar het bericht heen gaat. */
  space: string
  /** De tekst; Nino kan hem op de kaart aanpassen. */
  text: string
  status: 'proposed' | 'sending' | 'sent' | 'failed'
  error?: string | null
  sentAt?: string | null
}

/** Soort mail die de scan stil mag archiveren, als Nino dat per soort aanzet. */
export type QuietKind = 'newsletter' | 'delivery' | 'app'

/**
 * Regels en stijl (tab Antwoorden):
 * - rule: een vaste regel voor de concepten en de indeling ('proposed' = voorstel van Claude, Nino zegt Ja of Nee);
 * - lesson: iets wat Claude uit een aanpassing leerde ("Klopt niet" zet hem op 'rejected');
 * - quiet: stil archiveren van één soort mail (id `quiet-<soort>`, 'active' = aan).
 */
export interface ReplyRule {
  id: string
  kind: 'rule' | 'lesson' | 'quiet'
  status: 'active' | 'proposed' | 'rejected'
  /** De regel of les in één zin, in het Nederlands. */
  text: string
  /** Van wie: Nino typte hem zelf, of Claude stelde hem voor. */
  source: 'nino' | 'claude'
  /** Geldt alleen voor deze persoon (naam); leeg = voor iedereen. */
  who?: string
  /** Waar Claude het uit leerde, kort ("2x quick reminder geschrapt bij Lotte"). */
  basis?: string
  /** Alleen bij kind 'quiet'. */
  quiet?: QuietKind
  createdAt: string
  updatedAt: string
}

/** Eén verstuurd antwoord, voor de meting: verstuurde Nino het concept van Claude ongewijzigd? */
export interface ReplyLogEntry {
  id: string
  replyId: string
  channel: ReplyChannel
  who: string
  /** Moment van versturen (of goedkeuren, bij Teams en Slack). */
  at: string
  /** Er was een concept van Claude. */
  hadDraft: boolean
  /** Nino veranderde iets aan dat concept. */
  edited: boolean
  /** Concept van Claude en wat er echt uitging (ingekort), om van te leren. */
  claudeDraft?: string
  sent: string
}

/** Eén wijziging in Airtable: één veld van één record. */
export interface AirtableStep {
  baseId: string
  tableId: string
  recordId: string
  /** Hoe Nino het record kent, bijv. "ID87" of "Idee: ID87 | Switch position". */
  record: string
  /** Naam van het veld in Airtable, bijv. "Status". */
  field: string
  /** Wat er nu hoort te staan. Staat er iets anders, dan gaat de hele actie niet door. */
  from: string
  /** Wat er moet komen te staan. Nooit leeg: een veld leegmaken kan hier niet. */
  to: string
}

/** proposed = wacht op het vinkje · running = bezig · done = uitgevoerd en nagelezen · failed = niet (helemaal) gelukt, zie error */
export type AirtableActionStatus = 'proposed' | 'running' | 'done' | 'failed'

export interface AirtableAction {
  /** Tekst van het vinkje, bijv. "Terugzetten naar Test ideas". */
  label: string
  /** De wijzigingen, in deze volgorde (1-4). */
  steps: AirtableStep[]
  /** Waar Nino op moet letten, bijv. een automation die afgaat. */
  letOp?: string
  status: AirtableActionStatus
  error?: string | null
  /** Hoeveel stappen er gelukt zijn (bij failed kan dat minder zijn dan alle). */
  stepsDone?: number
  /** Wanneer het uitvoeren begon (ISO); een actie die langer dan 2 minuten 'running' is, mag opnieuw. */
  startedAt?: string
  doneAt?: string | null
}

export interface ReplyOrder {
  text: string
  /** Wanneer Nino hem gaf (ISO). */
  at: string
  /** Wanneer Claude hem oppakte (ISO). Ontbreekt = wacht nog op Claude. */
  answeredAt?: string
  /** Antwoord van Claude in woorden: wat hij uitzocht of deed, of waarom het niet kan. */
  note?: string
}

export interface ReplyZaak {
  /** Wat er speelt, in 1-3 zinnen. */
  speelt: string
  /** De keuzes, met voor en tegen. `tekst` = het antwoord als Nino deze kiest. */
  opties: { titel: string; voor?: string; tegen?: string; tekst?: string }[]
  /** Welke optie Claude zou kiezen en waarom (titel van de optie + korte reden). */
  advies?: string
  /** Waar Nino op moet letten voor hij beslist. */
  letOp?: string
  /** Eerdere momenten in dit dossier, oudste eerst. */
  dossier?: { wanneer: string; wat: string }[]
}

export interface ReplyTest {
  /** Test-ID zoals in Airtable, bijv. "ID66". */
  id: string
  status: string
  /** Geplande of echte livedatum (YYYY-MM-DD). */
  live?: string
  url?: string
}

/** Groepen op de tab Antwoorden, in deze volgorde. */
export type ReplyGroup = 'vandaag' | 'checken' | 'opvolgen' | 'lijst' | 'archiveren'

/** Mailopties op een kaart: zoals in de Mail-tab. Leeg veld = wat Gmail-regels voor die modus geven. */
export interface ReplyCompose {
  mode: 'reply' | 'all' | 'fwd'
  to?: string
  cc?: string
  bcc?: string
}

/** Een inlog in een andere tool die Claude nodig heeft (nu: Teams, per organisatie). Gezet door de uurronde van Antwoorden. */
export interface ToolLogin {
  /** bv. "teams-transavia" */
  id: string
  /** "Teams Transavia" */
  label: string
  status: 'needed' | 'ok'
  /** Link naar de Claude-sessie waar het inlogscherm openstaat (claude://…); leeg als die er niet is. */
  url: string
  updatedAt: string
}

export interface AppData {
  todos: Todo[]
  projects: Project[]
  labels: Label[]
  suggestions: Suggestion[]
  calendarRules: CalendarRule[]
  discussions: Discussion[]
  /** Leeg = de standaardstatussen (zie DEFAULT_STATUSES in data/logic.ts). */
  statuses: TaskStatus[]
  /** Tab Antwoorden. */
  replies: Reply[]
  /** Regels en stijl van Antwoorden: regels, lessen en stil archiveren. */
  replyRules: ReplyRule[]
  /** Verstuurde antwoorden van de laatste weken, voor de meting. */
  replyLog: ReplyLogEntry[]
  /** Inlogs die Claude nodig heeft; `needed` geeft een balk bovenin de app. */
  logins: ToolLogin[]
}

export type NewTodo = Pick<Todo, 'title'> & Partial<Omit<Todo, 'id' | 'createdAt' | 'updatedAt'>>
