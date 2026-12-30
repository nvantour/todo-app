import { LoginNeeded } from '../errors';
import { expire, getToken, serverSession } from './auth';
import { attachments, bodyHtml, bodyText, header, htmlToText, inlineParts, person, type Attachment, type Header, type InlinePart, type Part } from './parse';
import { splitForward, toFilter, toRule, type RawFilter, type Rule, type RuleSpec } from './rules';
import { buildContacts, type Contact } from '../contacts';
import { createQueue, type QueueOptions } from './queue';
import { NoAnswer, READ_LIMITS, WRITE_LIMIT, within } from './limit';
import { clearThreads, drop, dropDraft, peek, put, ticket } from '../threadStore';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/*
 * Gmail staat per gebruiker maar een beperkt aantal verzoeken per seconde toe. Daarom:
 * hooguit een paar verzoeken tegelijk (de rest wacht in een rij), en bij "te druk" zelf
 * even wachten en opnieuw proberen in plaats van meteen een foutmelding te tonen.
 * Achtergrondwerk (`low`) krijgt hooguit de helft van de plekken en wacht op wat Nino aanklikt.
 */
const queue = createQueue(4, 2);
interface GmailInit extends RequestInit, QueueOptions {
  limit?: number;  // eigen tijdslimiet in ms (grote bijlage)
  once?: boolean;  // bij "te druk" niet blijven proberen (vooraf ophalen: dan maar niet)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BACKOFF = [1000, 2000, 4000, 8000, 16000];  // samen ruim een halve minuut

async function gmail<T>(email: string, path: string, { low, first, tag, once, limit, ...init }: GmailInit = {}, retry = true): Promise<T> {
  const reading = !init.method;
  let silent = 0;  // pogingen zonder antwoord
  for (let attempt = 0; ; attempt++) {
    let res: Response, body: string;
    try {
      [res, body] = await queue.run(async () => {
        const token = await getToken(email);
        return within(limit ?? (reading ? READ_LIMITS[silent] : WRITE_LIMIT), async (signal) => {
          const r = await fetch(BASE + path, { ...init, signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
            .catch(() => { throw new NoAnswer(!reading); });
          return [r, await r.text().catch(() => { throw new NoAnswer(!reading); })] as const;
        }, !reading);
      }, { low, first, tag });
    } catch (e) {
      // Alleen lezen proberen we opnieuw: bij versturen weten we niet of het toch gelukt is.
      if (!(e instanceof NoAnswer) || !reading || once || ++silent >= READ_LIMITS.length) throw e;
      attempt--;
      await sleep(1000 * silent);  // meteen geweigerd (geen wifi): even adempauze
      continue;
    }
    if (res.status === 401) {
      expire(email);
      // Met een server-sessie haalt getToken stil een nieuw toegangsbewijs; één keer opnieuw proberen.
      if (retry && serverSession(email)) return gmail<T>(email, path, { ...init, low, first, tag, once, limit }, false);
      throw new LoginNeeded(email);
    }
    if (res.ok) return JSON.parse(body) as T;
    const busy = res.status === 429 || res.status === 503 || /quota exceeded|rateLimitExceeded|userRateLimitExceeded/i.test(body);
    if (busy && !once && attempt < BACKOFF.length) {
      const after = Number(res.headers.get('Retry-After')) * 1000;
      await sleep(Math.max(after || 0, BACKOFF[attempt] + Math.random() * 500));
      continue;
    }
    if (busy) throw new Error('Gmail vraagt om even rustiger aan te doen (te veel verzoeken per minuut). Probeer het over een minuut opnieuw.');
    throw new Error(`Gmail ${res.status}: ${body.slice(0, 200)}`);
  }
}

interface RawMessage { id: string; labelIds?: string[]; internalDate: string; snippet: string; payload: Part & { headers: Header[] } }

export interface ThreadSummary {
  id: string; who: string; subject: string; snippet: string; date: number; unread: boolean; count: number;
  labels: string[];  // id's van eigen mappen (Gmail-labels van het type "user")
  saved: boolean;    // Opgeslagen = ster in Gmail
  draft: boolean;    // er staat een Gmail-concept in (bijv. door Claude gemaakt)
}
export interface Message {
  id: string; from: string; fromEmail: string; to: string; date: number; me: boolean;
  snippet: string; body: string; attachments: Attachment[];
  html?: string;  // HTML-versie, als die er is (alleen Gmail)
  inline?: InlinePart[];  // afbeeldingen in de mail zelf (cid:)
  // ruwe kopregels, nodig om te beantwoorden en door te sturen
  fromRaw: string; replyTo: string; toRaw: string; ccRaw: string; messageId: string; references: string;
}
export interface Thread {
  id: string; subject: string; messages: Message[]; labels: string[];
  inInbox: boolean; inTrash: boolean; inSpam: boolean; saved: boolean;
  draft: GmailDraft | null;  // concept in Gmail, bijv. door Claude via de Gmail-koppeling
}
/** Een concept zoals het in Gmail staat. */
export interface GmailDraft { id: string; to: string; cc: string; bcc: string; subject: string; body: string }
export interface Label { id: string; name: string }

const decodeEntities = (s: string) => new DOMParser().parseFromString(s, 'text/html').documentElement.textContent ?? s;
const first = (name: string) => name.split(/[\s@]/)[0];
const userLabels = (ids: string[]) => ids.filter((l) => l.startsWith('Label_'));

/** Wat de lijst toont: een label (INBOX = Nieuw), alle mail (geen label) en/of een zoekopdracht in Gmail-taal. */
export interface ListQuery { label?: string; q?: string }

// Gmail geeft bij een lijst alleen id's; de details kosten één verzoek per thread en tellen mee
// voor het limiet per minuut. Daarom onthouden we ze per account, met Gmail's historyId:
// verandert er iets aan een thread (nieuw bericht, gelezen, label), dan verandert die ook.
type Cached = Record<string, { h: string; s: ThreadSummary }>;
const CACHE_MAX = 800;  // genoeg voor de lijsten van Nieuw en de klaargezette mappen
const caches = new Map<string, Cached>();
const cacheKey = (email: string) => `ec.threads.v3.${email}`;  // v3: met saved en draft
function cacheFor(email: string): Cached {
  if (!caches.has(email)) {
    let c: Cached = {};
    try { c = JSON.parse(localStorage.getItem(cacheKey(email)) || '{}') as Cached; } catch { /* leeg beginnen */ }
    caches.set(email, c);
  }
  return caches.get(email)!;
}
function saveCache(email: string) {
  const entries = Object.entries(cacheFor(email)).sort((a, b) => b[1].s.date - a[1].s.date).slice(0, CACHE_MAX);
  caches.set(email, Object.fromEntries(entries));
  try { localStorage.setItem(cacheKey(email), JSON.stringify(caches.get(email))); } catch { /* vol of geblokkeerd */ }
}

/** Bij uitloggen of ontkoppelen: alles wat van dit account onthouden is weggooien. */
export function forget(email: string) {
  caches.delete(email);
  clearThreads();
  for (const k of [cacheKey(email), listsKey(email), labelsKey(email), contactsKey(email)]) {
    try { localStorage.removeItem(k); } catch { /* geen opslag */ }
  }
}

/* ---------- laatst getoonde lijsten: meteen iets op het scherm, daarna bijwerken ---------- */

const LISTS_MAX = 20;
const listsKey = (email: string) => `ec.lists.v1.${email}`;
const listName = (q: ListQuery) => `${q.label ?? ''}|${q.q ?? ''}`;
/** Zoekopdrachten bewaren we niet, wel Nieuw › Ongelezen. */
const keepList = (q: ListQuery) => !q.q || q.q === 'is:unread';
function readLists(email: string): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(listsKey(email)) || '{}') as Record<string, string[]>; } catch { return {}; }
}
function writeList(email: string, query: ListQuery, ids: string[]) {
  if (!keepList(query)) return;
  const lists = readLists(email), name = listName(query);
  delete lists[name];
  const kept = Object.entries({ ...lists, [name]: ids }).slice(-LISTS_MAX);
  try { localStorage.setItem(listsKey(email), JSON.stringify(Object.fromEntries(kept))); } catch { /* vol of geblokkeerd */ }
}
/** De lijst zoals hij het laatst was, zonder Gmail te vragen; leeg als we hem niet kennen. */
export function cachedList(email: string, query: ListQuery): ThreadSummary[] {
  if (!keepList(query)) return [];
  const cache = cacheFor(email);
  return (readLists(email)[listName(query)] ?? []).flatMap((id) => (cache[id] ? [cache[id].s] : []));
}
/** Deze threads zijn net uit de lijst gehaald (Klaar, prullenbak). */
export function dropFromList(email: string, query: ListQuery, ids: string[]) {
  const now = readLists(email)[listName(query)];
  if (now) writeList(email, query, now.filter((id) => !ids.includes(id)));
}

interface ListOptions {
  max?: number;
  low?: boolean;
  /** Krijgt het begin van de lijst zodra dat compleet is, in de goede volgorde (voor een map die we nog niet kennen). */
  onPart?: (part: ThreadSummary[]) => void;
}
const PART = 8;  // zoveel rijen vullen ongeveer het scherm

/** Threads met deelnemers, onderwerp en eigen mappen. */
export async function listThreads(email: string, query: ListQuery, { max = 30, low = false, onPart }: ListOptions = {}): Promise<ThreadSummary[]> {
  const p = new URLSearchParams({ maxResults: String(max) });
  if (query.label) p.set('labelIds', query.label);
  if (query.q) p.set('q', query.q);
  if (query.label === 'SPAM' || query.label === 'TRASH') p.set('includeSpamTrash', 'true');
  const { threads = [] } = await gmail<{ threads?: { id: string; snippet: string; historyId: string }[] }>(email, `/threads?${p}`, { low });
  const cache = cacheFor(email);
  const list: ThreadSummary[] = [];
  let next = 0, ready = 0, shown = 0;
  const worker = async () => {
    while (next < threads.length) {
      const i = next++, t = threads[i], hit = cache[t.id];
      if (hit && hit.h === t.historyId) list[i] = hit.s;
      else {
        const s = await summarize(email, t, low);
        cache[t.id] = { h: t.historyId, s };
        list[i] = s;
      }
      while (list[ready]) ready++;
      if (onPart && ready >= shown + PART && ready < threads.length) { shown = ready; onPart(list.slice(0, ready)); }
    }
  };
  // Op de achtergrond steeds twee tegelijk, zodat vooraf ophalen van mails er tussendoor kan.
  await Promise.all(Array.from({ length: low ? 2 : threads.length }, worker));
  saveCache(email);
  writeList(email, query, list.map((t) => t.id));
  return list;
}

async function summarize(email: string, t: { id: string; snippet: string }, low: boolean): Promise<ThreadSummary> {
  const th = await gmail<{ messages: RawMessage[] }>(email,
    `/threads/${t.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`, { low });
  const ms = th.messages;
  const names = [...new Set(ms.map((m) => {
    const p = person(header(m.payload.headers, 'From'));
    return p.email === email ? 'Jij' : p.name;
  }))];
  return {
    id: t.id,
    who: names.length > 1 ? names.map(first).join(', ') : names[0] ?? '',
    subject: header(ms[0].payload.headers, 'Subject') || '(geen onderwerp)',
    snippet: decodeEntities(t.snippet),
    date: Number(ms[ms.length - 1].internalDate),
    unread: ms.some((m) => m.labelIds?.includes('UNREAD')),
    count: ms.length,
    labels: [...new Set(ms.flatMap((m) => userLabels(m.labelIds ?? [])))],
    saved: ms.some((m) => m.labelIds?.includes('STARRED')),
    draft: ms.some((m) => m.labelIds?.includes('DRAFT')),
  };
}

/** Haalt de thread op. Is `id` een bericht-id (zo geeft Claude een mail soms door), dan via dat bericht de thread. */
async function fetchThread(email: string, id: string, init: GmailInit): Promise<{ id: string; messages: RawMessage[] }> {
  try {
    return await gmail<{ id: string; messages: RawMessage[] }>(email, `/threads/${id}?format=full`, init);
  } catch (e) {
    if (init.low) throw e;
    let threadId: string | undefined;
    try { threadId = (await gmail<{ threadId?: string }>(email, `/messages/${id}?format=minimal`)).threadId; } catch { /* geen bericht-id */ }
    if (!threadId || threadId === id) throw e;
    return gmail<{ id: string; messages: RawMessage[] }>(email, `/threads/${threadId}?format=full`);
  }
}

const threadTag = (id: string) => `thread:${id}`;
const loading = new Map<string, { t: string; p: Promise<{ thread: Thread; fresh: boolean }> }>();

/**
 * Haalt de thread op en onthoudt hem. Loopt dezelfde ophaling al (vooraf ophalen), dan sluiten we daarop aan.
 * `fresh` is false als de thread tijdens het ophalen gewijzigd is: toon hem dan niet over iets nieuwers heen.
 */
export async function loadThread(email: string, id: string, low = false): Promise<{ thread: Thread; fresh: boolean }> {
  const k = `${email}/${id}`, t = ticket(email, id), busy = loading.get(k);
  if (busy?.t === t) {
    if (low) return busy.p;
    queue.promote(threadTag(id));
    try { return await busy.p; } catch { /* vooraf ophalen gaf het op: nu gewoon ophalen */ }
  }
  const h = cacheFor(email)[id]?.h;
  const p = getThread(email, id, low ? { low, once: true, tag: threadTag(id) } : { first: true })
    .then((thread) => ({ thread, fresh: put(email, id, thread, t, h) }));
  const mine = { t, p };
  loading.set(k, mine);
  try { return await p; }
  finally { if (loading.get(k) === mine) loading.delete(k); }
}

/** De onthouden thread, meteen; undefined als we hem niet hebben. */
export const cachedThread = (email: string, id: string) => peek(email, id)?.thread;

/** Alvast ophalen wat Nino waarschijnlijk zo opent. Mislukken is niet erg, dan gaat het bij de klik. */
export function prefetchThread(email: string, id: string) {
  const hit = peek(email, id);
  if (hit && hit.h === cacheFor(email)[id]?.h) return;
  loadThread(email, id, true).catch(() => {});
}

export async function getThread(email: string, id: string, init: GmailInit = {}): Promise<Thread> {
  const th = await fetchThread(email, id, init);
  const all = th.messages.flatMap((m) => m.labelIds ?? []);
  // Gmail-concept in deze thread: het draft-id staat niet in het bericht, dus via de conceptenlijst.
  const draftMsg = th.messages.filter((m) => m.labelIds?.includes('DRAFT')).at(-1);
  let draft: GmailDraft | null = null;
  if (draftMsg) {
    const { drafts = [] } = await gmail<{ drafts?: { id: string; message: { id: string } }[] }>(email, '/drafts?maxResults=100', init);
    const d = drafts.find((x) => x.message.id === draftMsg.id);
    const h = draftMsg.payload.headers;
    if (d) draft = { id: d.id, to: header(h, 'To'), cc: header(h, 'Cc'), bcc: header(h, 'Bcc'), subject: header(h, 'Subject'), body: bodyText(draftMsg.payload) };
  }
  const messages = th.messages
    .filter((m) => !m.labelIds?.includes('DRAFT'))
    .map((m) => {
      const h = m.payload.headers;
      const from = person(header(h, 'From'));
      return {
        id: m.id,
        from: from.email === email ? 'Jij' : from.name,
        fromEmail: from.email,
        to: header(h, 'To').split(',').map((x) => person(x).name).filter(Boolean).join(', '),
        date: Number(m.internalDate),
        me: from.email === email,
        snippet: decodeEntities(m.snippet),
        body: bodyText(m.payload),
        html: bodyHtml(m.payload),
        attachments: attachments(m.payload),
        inline: inlineParts(m.payload),
        fromRaw: header(h, 'From'),
        replyTo: header(h, 'Reply-To'),
        toRaw: header(h, 'To'),
        ccRaw: header(h, 'Cc'),
        messageId: header(h, 'Message-ID'),
        references: header(h, 'References'),
      };
    });
  return {
    id: th.id,
    subject: header(th.messages[0]?.payload.headers, 'Subject') || '(geen onderwerp)',
    messages,
    labels: [...new Set(userLabels(all))],
    inInbox: all.includes('INBOX'),
    inTrash: all.includes('TRASH'),
    inSpam: all.includes('SPAM'),
    saved: all.includes('STARRED'),
    draft,
  };
}

/** Inhoud van een bijlage als bytes. */
export async function getAttachment(email: string, messageId: string, id: string): Promise<Uint8Array> {
  const { data } = await gmail<{ data: string }>(email, `/messages/${messageId}/attachments/${id}`, { limit: WRITE_LIMIT });
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Wijziging aan een thread: de onthouden kopie klopt niet meer, ook niet als hij tijdens de wijziging is opgehaald. */
async function changing<T>(email: string, id: string | undefined, run: () => Promise<T>): Promise<T> {
  if (id) drop(email, id);
  try { return await run(); } finally { if (id) drop(email, id); }
}

const labelsBody = (add: string[], remove: string[]) => ({ method: 'POST', body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }) });
const modify = (email: string, id: string, add: string[], remove: string[]) =>
  changing(email, id, () => gmail(email, `/threads/${id}/modify`, labelsBody(add, remove)));

// Gelezen of niet staat niet in de onthouden thread, dus die mag blijven.
export const markRead = (email: string, id: string) => gmail(email, `/threads/${id}/modify`, labelsBody([], ['UNREAD']));
export const markUnread = (email: string, id: string) => gmail(email, `/threads/${id}/modify`, labelsBody(['UNREAD'], []));
/** Opgeslagen = ster. Gmail zet een nieuw antwoord op een gearchiveerde thread vanzelf terug in Nieuw. */
export const setSaved = (email: string, id: string, on: boolean) => on ? modify(email, id, ['STARRED'], []) : modify(email, id, [], ['STARRED']);
/** Staat de thread in Nieuw? (Nodig voor ongedaan maken: prullenbak en spam halen hem uit Nieuw.) */
export async function inInbox(email: string, id: string) {
  const th = await gmail<{ messages: { labelIds?: string[] }[] }>(email, `/threads/${id}?format=minimal`);
  return th.messages.some((m) => m.labelIds?.includes('INBOX'));
}
/** Naar de prullenbak (Gmail wist na 30 dagen) of terug. Let op: terugzetten zet hem niet terug in Nieuw. */
export const setTrash = (email: string, id: string, on: boolean) =>
  changing(email, id, () => gmail(email, `/threads/${id}/${on ? 'trash' : 'untrash'}`, { method: 'POST' }));
/** Spam haalt de thread ook uit Nieuw; "geen spam" zet hem terug in Nieuw. */
export const setSpam = (email: string, id: string, on: boolean) =>
  on ? modify(email, id, ['SPAM'], ['INBOX']) : modify(email, id, ['INBOX'], ['SPAM']);
export const setInInbox = (email: string, id: string, on: boolean) => on ? modify(email, id, ['INBOX'], []) : modify(email, id, [], ['INBOX']);
export const setLabel = (email: string, id: string, label: string, on: boolean) => on ? modify(email, id, [label], []) : modify(email, id, [], [label]);

/** Eigen mappen, alfabetisch. */
export async function listLabels(email: string): Promise<Label[]> {
  const { labels = [] } = await gmail<{ labels?: (Label & { type: string })[] }>(email, '/labels');
  const own = labels.filter((l) => l.type === 'user').map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  try { localStorage.setItem(labelsKey(email), JSON.stringify(own)); } catch { /* vol of geblokkeerd */ }
  return own;
}
const labelsKey = (email: string) => `ec.labels.v1.${email}`;
/** De mappen van de vorige keer, zodat het menu er meteen staat. */
export function cachedLabels(email: string): Label[] {
  try { return JSON.parse(localStorage.getItem(labelsKey(email)) || '[]') as Label[]; } catch { return []; }
}

/**
 * Aantal threads per label (systeemlabels zoals INBOX en STARRED, of eigen mappen); bij de labels in `unread`
 * alleen de ongelezen threads. Een label dat faalt telt niet mee.
 */
export async function labelCounts(email: string, ids: string[], unread: string[] = []): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const l = await gmail<{ threadsTotal?: number; threadsUnread?: number }>(email, `/labels/${encodeURIComponent(id)}`, { low: true });
      out[id] = (unread.includes(id) ? l.threadsUnread : l.threadsTotal) ?? 0;
    } catch { /* overslaan */ }
  }));
  return out;
}

export const createLabel = (email: string, name: string) =>
  gmail<Label>(email, '/labels', { method: 'POST', body: JSON.stringify({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }) });

/* ---------- regels = Gmail-filters (werken ook als de app dicht is) ---------- */

export type { Rule, RuleRow, RuleSpec } from './rules';
export { groupRules, parseAddresses, ruleProblem, sameRule, splitForward, toggleAddress } from './rules';

export async function listRules(email: string): Promise<Rule[]> {
  const { filter = [] } = await gmail<{ filter?: RawFilter[] }>(email, '/settings/filters');
  return filter.map(toRule);
}

/** Maakt het Gmail-filter bij een regel. Gmail stuurt alleen door naar adressen die het kent; dat leggen we uit. */
export async function createRule(email: string, spec: RuleSpec): Promise<Rule> {
  try {
    return toRule(await gmail<RawFilter>(email, '/settings/filters', { method: 'POST', body: JSON.stringify(toFilter(spec)) }));
  } catch (e) {
    const msg = (e as Error).message;
    if (/^Gmail 400/.test(msg) && /already exists/i.test(msg)) throw new Error('Deze regel bestaat al.');
    if (spec.forward && /^Gmail 4\d\d/.test(msg) && /forward/i.test(msg))
      throw new Error(`Gmail stuurt alleen door naar een adres dat het kent. Voeg ${spec.forward} eerst toe in Gmail (Instellingen › Doorsturen) en laat de ontvanger bevestigen; daarna kan de regel gemaakt worden.`);
    throw e;
  }
}

/**
 * Maakt een regel uit het formulier. Staan er meer doorstuuradressen in, dan één Gmail-filter per adres
 * (Gmail kent er per filter maar één). Alles of niets: mislukt er één, dan halen we de andere weer weg.
 */
export async function createRules(email: string, parts: RuleSpec[]): Promise<Rule[]> {
  const made: Rule[] = [];
  try {
    for (const part of parts.flatMap(splitForward)) made.push(await createRule(email, part));
    return made;
  } catch (e) {
    await Promise.allSettled(made.map((r) => deleteRule(email, r.id)));
    throw e;
  }
}

/** Adressen waar Gmail naar mag doorsturen: in Gmail toegevoegd en door de ontvanger bevestigd. */
export async function listForwardAddresses(email: string): Promise<string[]> {
  const { forwardingAddresses = [] } = await gmail<{ forwardingAddresses?: { forwardingEmail: string; verificationStatus?: string }[] }>(email, '/settings/forwardingAddresses');
  return forwardingAddresses.filter((a) => a.verificationStatus === 'accepted').map((a) => a.forwardingEmail).sort((a, b) => a.localeCompare(b, 'nl'));
}

/** Verwijdert alleen regels die de app zelf kan beschrijven (de controle zit in de app). */
export async function deleteRule(email: string, id: string) {
  const res = await fetch(`${BASE}/settings/filters/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${await getToken(email)}` } });
  if (res.status === 401) { expire(email); throw new LoginNeeded(email); }
  if (!res.ok) throw new Error(`Gmail ${res.status}: regel verwijderen mislukt`);
}

/* ---------- afwezigheidsmelding (Gmail "vacation responder") ---------- */

export interface Vacation {
  enableAutoReply: boolean;
  responseSubject?: string;
  responseBodyPlainText?: string;
  responseBodyHtml?: string;
  restrictToContacts?: boolean;
  restrictToDomain?: boolean;
  startTime?: string;  // ms sinds 1970, als tekst
  endTime?: string;
}

export const getVacation = (email: string) => gmail<Vacation>(email, '/settings/vacation');
export const setVacation = (email: string, v: Vacation) => gmail<Vacation>(email, '/settings/vacation', { method: 'PUT', body: JSON.stringify(v) });

/** Handtekening van het hoofdadres, zoals ingesteld in Gmail. */
export async function getSignature(email: string): Promise<{ html: string; text: string }> {
  const { sendAs = [] } = await gmail<{ sendAs?: { sendAsEmail: string; isPrimary?: boolean; signature?: string }[] }>(email, '/settings/sendAs');
  const html = (sendAs.find((s) => s.sendAsEmail.toLowerCase() === email) ?? sendAs.find((s) => s.isPrimary))?.signature ?? '';
  return { html, text: html ? htmlToText(html) : '' };
}

export interface Outgoing {
  to: string; cc: string; bcc: string; subject: string; text: string; html: string;
  threadId?: string; inReplyTo?: string; references?: string;
  attachments?: OutgoingFile[];
}
/** Bijlage om mee te sturen; data is gewone base64. */
export interface OutgoingFile { name: string; mime: string; size: number; data: string }

/** Gmail weigert berichten boven ±25 MB. */
export const MAX_SEND_BYTES = 25 * 1024 * 1024;

// UTF-8 → base64 zonder btoa-fout op tekens buiten Latin-1.
function b64(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const wrap = (s: string) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const encHeader = (v: string) => /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${b64(v)}?=`;
const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();

export const deleteDraft = async (email: string, id: string) => {
  dropDraft(id);
  const res = await fetch(`${BASE}/drafts/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${await getToken(email)}` } });
  if (res.status === 401) { expire(email); throw new LoginNeeded(email); }
  if (!res.ok && res.status !== 404) throw new Error(`Gmail ${res.status}: concept verwijderen mislukt`);
  dropDraft(id);
};

/** Concept opnieuw in Gmail zetten (voor ongedaan maken van weggooien). */
export const createDraft = (email: string, m: Outgoing) =>
  changing(email, m.threadId, () => gmail<{ id: string; message: { id: string; threadId: string } }>(email, '/drafts', { method: 'POST', body: JSON.stringify({ message: { raw: mime(m), threadId: m.threadId } }) }));

export const updateDraft = (email: string, id: string, m: Outgoing) =>
  changing(email, m.threadId, () => gmail<{ id: string }>(email, `/drafts/${id}`, { method: 'PUT', body: JSON.stringify({ id, message: { raw: mime(m), threadId: m.threadId } }) }));

/**
 * Versturen. Met bijlagen via Gmail's upload-adres (het gewone adres kent een lage limiet);
 * dat neemt het bericht als RFC 2822 met de thread erbij in één multipart-verzoek.
 */
export const send = (email: string, m: Outgoing) => changing(email, m.threadId, () => sendNow(email, m));

async function sendNow(email: string, m: Outgoing): Promise<{ id: string; threadId: string }> {
  if (!m.attachments?.length) {
    return gmail(email, '/messages/send', { method: 'POST', body: JSON.stringify({ raw: mime(m), threadId: m.threadId }) });
  }
  const boundary = 'ec-up-' + crypto.randomUUID();
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(m.threadId ? { threadId: m.threadId } : {}),
    `--${boundary}`, 'Content-Type: message/rfc822', '', mimeRaw(m),
    `--${boundary}--`, '',
  ].join('\r\n');
  const res = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', {
    method: 'POST', body,
    headers: { Authorization: `Bearer ${await getToken(email)}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
  if (res.status === 401) { expire(email); throw new LoginNeeded(email); }
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Volledig bericht (RFC 2822), base64url, zoals Gmail het wil hebben. */
export const rawMessage = (m: Outgoing) => mime(m);
const mime = (m: Outgoing) => b64(mimeRaw(m)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function mimeRaw(m: Outgoing) {
  const boundary = 'ec-' + crypto.randomUUID();
  const mixed = m.attachments?.length ? 'ec-mix-' + crypto.randomUUID() : '';
  const head = [
    `To: ${oneLine(m.to)}`,
    m.cc.trim() && `Cc: ${oneLine(m.cc)}`,
    m.bcc.trim() && `Bcc: ${oneLine(m.bcc)}`,
    `Subject: ${encHeader(oneLine(m.subject))}`,
    m.inReplyTo && `In-Reply-To: ${oneLine(m.inReplyTo)}`,
    m.references && `References: ${oneLine(m.references)}`,
    'MIME-Version: 1.0',
    mixed ? `Content-Type: multipart/mixed; boundary="${mixed}"` : `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].filter(Boolean);
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap(b64(body))].join('\r\n');
  const alternative = [part('text/plain', m.text), part('text/html', m.html), `--${boundary}--`].join('\r\n');
  if (!mixed) return [...head, '', alternative, ''].join('\r\n');
  const files = m.attachments!.map((f) => {
    const name = encHeader(f.name.replace(/["\r\n]/g, ''));
    return [`--${mixed}`, `Content-Type: ${f.mime || 'application/octet-stream'}; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', wrap(f.data)].join('\r\n');
  });
  return [...head, '', `--${mixed}`, `Content-Type: multipart/alternative; boundary="${boundary}"`, '', alternative,
    ...files, `--${mixed}--`, ''].join('\r\n');
}

/* ---------- meeting-acceptaties: niet in Nieuw, gelezen en weg ---------- */

/** "Geaccepteerd: …" en "Accepted: …" met de agenda-uitnodiging erbij (zo vallen gewone mails met dat woord erbuiten). */
export const ACCEPTED_QUERY = 'subject:(Accepted OR Geaccepteerd OR Akzeptiert) filename:ics';

/** Gmail-filter dat nieuwe acceptaties meteen gelezen in de prullenbak zet (werkt ook als de app dicht is). Eén keer aanmaken. */
export async function ensureAcceptedRule(email: string) {
  const { filter = [] } = await gmail<{ filter?: RawFilter[] }>(email, '/settings/filters');
  if (filter.some((f) => f.criteria?.query === ACCEPTED_QUERY)) return;
  const make = (add: string[]) => gmail(email, '/settings/filters', {
    method: 'POST', body: JSON.stringify({ criteria: { query: ACCEPTED_QUERY }, action: { addLabelIds: add, removeLabelIds: ['INBOX', 'UNREAD'] } }),
  });
  // Lukt de prullenbak als filteractie niet, dan in elk geval gelezen en uit Nieuw; de app ruimt de rest op.
  try { await make(['TRASH']); } catch { await make([]); }
}

/** Acceptaties die nog in Nieuw staan: gelezen en naar de prullenbak. Geeft het aantal terug. */
export async function cleanAccepted(email: string): Promise<number> {
  const p = new URLSearchParams({ q: `in:inbox ${ACCEPTED_QUERY}`, maxResults: '100' });
  const { threads = [] } = await gmail<{ threads?: { id: string }[] }>(email, `/threads?${p}`);
  await Promise.all(threads.map(async (t) => { await markRead(email, t.id); await setTrash(email, t.id, true); }));
  return threads.length;
}

/* ---------- adresboek (voor aanvullen in de adresvelden) ---------- */

const CONTACTS_TTL = 24 * 3600_000;
const contactsKey = (email: string) => `ec.contacts.v1.${email}`;

/** Adresboek uit je eigen mail: wie je mailde (verzonden) en wie jou mailde. Een dag bewaard in de browser. */
export async function loadContacts(email: string, force = false): Promise<Contact[]> {
  try {
    const c = JSON.parse(localStorage.getItem(contactsKey(email)) ?? 'null') as { at: number; list: Contact[] } | null;
    if (c && !force && Date.now() - c.at < CONTACTS_TTL) return c.list;
  } catch { /* geen of kapotte opslag */ }
  const ids = async (q: string, max: number) =>
    (await gmail<{ messages?: { id: string }[] }>(email, `/messages?maxResults=${max}&q=${encodeURIComponent(q)}`, { low: true })).messages ?? [];
  const [sent, got] = await Promise.all([
    ids('in:sent newer_than:1y', 200),
    ids('-in:sent newer_than:6m -category:promotions -category:social -category:updates -category:forums', 100),
  ]);
  // Steeds twee tegelijk, niet alle 300 in de rij: dan komt ander achtergrondwerk er tussendoor.
  const todo = [...sent.map((m) => ({ m, sent: true })), ...got.map((m) => ({ m, sent: false }))];
  const rows: { from: string; to: string; cc: string; date: number; sent: boolean }[] = [];
  const worker = async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      try {
        const r = await gmail<RawMessage>(email, `/messages/${next.m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`, { low: true });
        const h = r.payload.headers;
        rows.push({ from: header(h, 'From'), to: header(h, 'To'), cc: header(h, 'Cc'), date: Number(r.internalDate), sent: next.sent });
      } catch { /* dit bericht niet; de rest wel */ }
    }
  };
  await Promise.all([worker(), worker()]);
  const list = buildContacts(rows, email).slice(0, 1500);
  try { localStorage.setItem(contactsKey(email), JSON.stringify({ at: Date.now(), list })); } catch { /* vol */ }
  return list;
}
