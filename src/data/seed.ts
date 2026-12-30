import type { AppData, Discussion, Project, Reply, ReplyLogEntry, ReplyRule, Todo } from '../model/types'
import { addDays, todayISO } from '../lib/dates'

// Voorbeelddata voor ontwerp en ontwikkeling; alleen gebruikt zonder Firebase-config.

const PROJECTS: Array<[string, string]> = [
  ['Bidfood', '#2F9E6E'],
  ['Keesing', '#D9822B'],
  ['Mantel', '#C2410C'],
  ['Maxeda', '#0E8A9C'],
  ['Prominent', '#8B5CF6'],
  ['RAI Amsterdam', '#DB2777'],
  ['Sunny Cars', '#EAB308'],
  ['Transavia', '#16A34A'],
  ['Unilin', '#64748B'],
  ['Wehkamp', '#E11D48'],
  ['Intern', '#5B4BDB'],
]

/** Alleen de klantenlijst; dit krijgt een nieuwe gebruiker bij de eerste login (geen voorbeeldtaken). */
export function seedProjects(): Project[] {
  return PROJECTS.map(([name, color], i) => ({
    id: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    color,
    keywords: name === 'RAI Amsterdam' ? ['rai', 'rai amsterdam'] : name === 'Sunny Cars' ? ['sunny', 'sunny cars'] : [name.toLowerCase()],
    order: i,
    archived: false,
  }))
}

/** Nino's lijst uit Apple Notes, als voorbeeld voor "Om te bespreken". */
function seedDiscussions(stamp: string): Discussion[] {
  const groups: Array<[string, string | null, string[]]> = [
    ['Prominent', 'prominent', ['Surveys', 'Onderzoek modular builder', 'Onderzoek prijspercenten', 'Prio testen', 'Analyse testen', 'Planning:', 'PDP', 'Pop-ups']],
    [
      'Maxeda',
      'maxeda',
      [
        'Process mining',
        'CRO Specialist',
        'Sessie over A/B testen - Brico',
        'AI Feature:',
        'In stappen uitvoeren -> eerst interne pijlen',
        'Daarna model testen / verbeteren ... testen.',
        'Maandag vertellen of anders lossen met Alex/Benthe.',
      ],
    ],
    ['Wehkamp', 'wehkamp', ['QA flow', 'Airtable migration', 'Experiments']],
    ['Nicola / Ewald', null, ['Coming to the office', 'Omoda / Wehkamp deck', 'Additional ideas Florien', 'USP tests']],
  ]
  return groups.map(([title, projectId, items], g) => ({
    id: `disc-${g + 1}`,
    title,
    projectId,
    items: items.map((text, i) => ({ id: `disc-${g + 1}-${i + 1}`, text, done: false, doneAt: null })),
    order: g,
    createdAt: stamp,
    updatedAt: stamp,
  }))
}

export function seedData(): AppData {
  const today = todayISO()
  const stamp = new Date().toISOString()
  const projects = seedProjects()

  let order = 0
  const todo = (title: string, extra: Partial<Todo> = {}): Todo => ({
    id: `seed-${++order}`,
    title,
    note: '',
    done: false,
    completedAt: null,
    due: today,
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
    createdAt: stamp,
    updatedAt: stamp,
    ...extra,
  })

  return {
    projects,
    labels: [
      { id: 'wacht-op', name: 'wacht op', color: '#D9822B' },
      { id: 'idee', name: 'idee', color: '#8B5CF6' },
    ],
    todos: [
      todo('Testanalyse PDP-badges afronden', { projectId: 'wehkamp', due: addDays(today, -1), estimateMin: 90 }),
      todo('Hypotheses checkout aanscherpen', { projectId: 'keesing', due: addDays(today, -2) }),
      todo('QBR-deck voorbereiden', {
        projectId: 'transavia',
        estimateMin: 120,
        source: { type: 'calendar', label: 'QBR Transavia · di 24 nov' },
        subtasks: [
          { id: 'a', title: 'Resultaten Q3 ophalen', done: true },
          { id: 'b', title: 'Roadmap Q1 schetsen', done: false },
          { id: 'c', title: 'Slides nalopen', done: false },
        ],
      }),
      todo('Reageren op vraag over sample ratio mismatch', {
        projectId: 'mantel',
        bucket: 'now',
        source: { type: 'mail', label: 'Re: SRM in test 42' },
      }),
      todo('Dev-ticket verrijken met element-HTML', { projectId: 'unilin', bucket: 'later', estimateMin: 30, source: { type: 'airtable', label: 'UNI-118' } }),
      todo('Testplanning bijwerken in Airtable', { projectId: 'wehkamp', bucket: 'later', due: addDays(today, 7), recurrence: { freq: 'week', interval: 1, weekdays: [3] } }),
      todo('Uren schrijven', { projectId: 'intern', dueTime: '17:00', recurrence: { freq: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5] } }),
      todo('Actiepunten weekstart uitwerken', { projectId: 'maxeda', due: addDays(today, 1), source: { type: 'meeting', label: 'Weekstart Maxeda' } }),
      todo('LinkedIn-post over novelty effect schrijven', { due: null, bucket: 'later' }),
      todo('Reageren op vraag over de planning', { projectId: 'keesing', due: null, source: { type: 'chat', label: 'Google Chat · Keesing-team' } }),
      todo('Onderzoeksopzet kaartsortering', { projectId: 'bidfood', due: addDays(today, 3), bucket: 'later' }),
      todo('Factuur november controleren', { due: null, bucket: 'later' }),
    ],
    suggestions: [
      {
        id: 'sug-1',
        title: 'QBR Wehkamp voorbereiden',
        note: '',
        due: addDays(today, 5),
        projectId: 'wehkamp',
        bucket: 'now',
        source: { type: 'calendar', label: 'QBR Wehkamp · do 26 nov 10:00' },
        reason: 'Over 6 werkdagen staat een QBR in je agenda.',
        status: 'open',
        createdAt: stamp,
      },
      {
        id: 'sug-2',
        title: 'Testresultaten delen met Sanne',
        note: '',
        due: addDays(today, 1),
        projectId: 'keesing',
        bucket: 'later',
        source: { type: 'meeting', label: 'Bi-weekly Keesing' },
        reason: 'Jij zei in de meeting dat je dit deze week zou sturen.',
        status: 'open',
        createdAt: stamp,
      },
    ],
    discussions: seedDiscussions(stamp),
    statuses: [],
    replies: seedReplies(stamp),
    replyRules: seedReplyRules(),
    replyLog: seedReplyLog(),
    logins: [{ id: 'teams-transavia', label: 'Teams Transavia', status: 'needed', url: 'claude://code/continue?session=local_voorbeeld', updatedAt: stamp }],
    calendarRules: [{ id: 'qbr', match: 'QBR', titleTemplate: '{titel} voorbereiden', workdaysBefore: 3, enabled: true }],
  }
}

/** Voorbeeldgesprekken voor de tab Antwoorden (alleen testmodus). */
function seedReplies(stamp: string): Reply[] {
  const base = { projectId: null, draftEdited: false, status: 'open' as const, error: null, approvedAt: null, sentAt: null, createdAt: stamp, updatedAt: stamp }
  const list: Reply[] = [
    {
      ...base,
      id: 'r-mail',
      channel: 'mail',
      title: 'Planning Q1-tests',
      who: 'Thalia (Transavia)',
      url: '/mail#mail-voorbeeld',
      target: { threadId: 'voorbeeld' },
      externalId: 'gmail:voorbeeld',
      messages: [
        { author: 'Nino', text: 'Hoi Thalia, de resultaten van Q4 staan in het rapport. Laat je weten wat je voor Q1 nodig hebt?', at: '2026-11-20T10:00:00Z', mine: true },
        { author: 'Thalia', text: 'Hoi Nino, kun je voor vrijdag laten weten welke tests we in Q1 als eerste oppakken?', at: '2026-11-23T08:12:00Z' },
      ],
      draft: 'Hoi Thalia,\n\nDat lukt. Ik stuur je donderdag de volgorde met een korte onderbouwing per test.\n\nGroet,\nNino',
      reason: 'Thalia vraagt voor vrijdag om de volgorde van de Q1-tests.',
      group: 'vandaag',
      task: 'Volgorde Q1-tests naar Thalia sturen',
    },
    {
      ...base,
      id: 'r-gchat',
      channel: 'gchat',
      title: 'Keesing-team',
      who: 'Mark',
      url: 'https://mail.google.com/mail/u/0/#chat/space/AAAA',
      target: { space: 'spaces/AAAA', thread: 'spaces/AAAA/threads/BBBB' },
      externalId: 'spaces/AAAA/threads/BBBB',
      messages: [
        { author: 'Mark', text: 'Staat ID66 al live?', at: '2026-11-23T09:01:00Z', id: 'spaces/AAAA/messages/m1', reactions: [{ emoji: '👀', count: 2 }] },
        { author: 'Mark', text: 'Klant vraagt ernaar', at: '2026-11-23T09:02:00Z', id: 'spaces/AAAA/messages/m2', reactions: [] },
      ],
      draft: 'Nog niet, ik zet hem vandaag na de QA live. Ik laat het je weten.',
      reason: 'Mark vraagt of ID66 live staat.',
    },
    {
      ...base,
      id: 'r-slack',
      channel: 'slack',
      title: '#od_wrg_wow',
      who: 'Lisa (Wehkamp)',
      url: 'https://app.slack.com/client/T000/C000',
      target: { url: 'https://app.slack.com/client/T000/C000/thread/C000-1700000000.000100', channel: 'C000', ts: '1700000000.000100' },
      externalId: 'slack:C000:1700000000.000100',
      messages: [{ author: 'Lisa', text: 'Kunnen we de Black Friday-test een week langer laten lopen?', at: '2026-11-23T10:30:00Z', id: '1700000000.000100', reactions: [{ emoji: '👍', count: 1, mine: true }, { emoji: '🙏', count: 1 }] }],
      draft: 'Ja, dat kan. Ik verleng hem tot 7 december; dan halen we ook het weekend na Black Friday mee.',
      reason: 'Lisa vraagt of de Black Friday-test langer mag lopen.',
    },
    {
      ...base,
      id: 'r-teams',
      channel: 'teams',
      title: 'CRO Prominent x Velder',
      who: 'Rick',
      url: 'https://teams.microsoft.com/l/chat/voorbeeld',
      target: { url: 'https://teams.microsoft.com/l/chat/voorbeeld' },
      externalId: 'teams:voorbeeld',
      messages: [{ author: 'Rick', text: 'Wanneer kunnen we de eind- en startdatums doorlopen?', at: '2026-11-23T11:00:00Z' }],
      draft: 'Donderdag om 10:00 kan ik. Past dat?',
      reason: 'Rick wil een moment om de testdatums door te lopen.',
    },
    {
      ...base,
      id: 'r-airtable',
      channel: 'airtable',
      title: 'ID87 | HV, TO | Confirmation page | Switch position car rental and hotel (cartcrawler)',
      who: 'Yuran van den Bosch (Transavia)',
      url: 'https://airtable.com/appVOORBEELD/tblVOORBEELD/recVOORBEELD',
      target: { baseId: 'appVOORBEELD', tableId: 'tblVOORBEELD', recordId: 'recVOORBEELD', parentCommentId: 'comVOORBEELD' },
      externalId: 'airtable:recVOORBEELD:comVOORBEELD',
      messages: [{ author: 'Yuran van den Bosch', text: '@Nino van Tour @Ruud van der Veer @Alexandros Kakakis staat klaar voor QA!', at: '2026-11-26T11:07:00Z' }],
      draft: "Looks good to me. I've also QA'd events. Sent test to Transavia",
      reason: 'Yuran meldt dat ID87 klaar is voor QA; check wie de QA oppakt.',
      group: 'lijst',
      task: 'QA van ID87 inplannen',
    },
    {
      // Vraag in Airtable die om een wijziging vraagt: Claude stelt de actie voor, Nino vinkt hem aan.
      ...base,
      id: 'r-airtable-actie',
      channel: 'airtable',
      title: 'ID91 | HV | Choose a fare | Show included baggage per fare',
      who: 'Yuran van den Bosch (Transavia)',
      url: 'https://airtable.com/appVOORBEELD/tblVOORBEELD/recVOORBEELD2',
      target: { baseId: 'appVOORBEELD', tableId: 'tblVOORBEELD', recordId: 'recVOORBEELD2', parentCommentId: 'comVOORBEELD2' },
      externalId: 'airtable:recVOORBEELD2:comVOORBEELD2',
      messages: [{ author: 'Yuran van den Bosch', text: '@Nino van Tour we cannot build this before the fare page release. Can you move it back to Test ideas?', at: '2026-11-26T13:20:00Z' }],
      draft: "Done, moved it back to Test ideas. We'll pick it up again after the release.",
      reason: 'Yuran vraagt of ID91 terug kan naar Test ideas: bouwen kan pas na de release van de fare-pagina.',
      group: 'checken',
      tests: [{ id: 'ID91', status: 'Development', url: 'https://airtable.com/appVOORBEELD/tblVOORBEELD/recVOORBEELD2' }],
      action: {
        label: 'Terugzetten naar Test ideas',
        steps: [
          { baseId: 'appVOORBEELDVOORBE', tableId: 'tblVOORBEELDVOORBE', recordId: 'recVOORBEELDVOORBE', record: 'ID91', field: 'Status', from: 'Development', to: 'On hold' },
          { baseId: 'appVOORBEELDVOORBE', tableId: 'tblVOORBEELDIDEEEN', recordId: 'recVOORBEELDIDEE01', record: 'Idee ID91', field: 'Status', from: 'In experiment flow', to: 'A/B test backlog' },
        ],
        letOp: 'Het experiment gaat op On hold; het idee komt terug in de backlog.',
        status: 'proposed',
        error: null,
      },
    },
    {
      ...base,
      id: 'r-teams-lang',
      channel: 'teams',
      title: 'Transavia x OD',
      who: 'Thalia',
      url: 'https://teams.microsoft.com/l/chat/voorbeeld2',
      target: { url: 'https://teams.microsoft.com/l/chat/voorbeeld2' },
      externalId: 'teams:voorbeeld2',
      messages: [
        { author: 'Thalia', text: 'Hoi! Hoe staat het met ID78?', at: '2026-11-26T08:40:00Z' },
        { author: 'Nino', text: 'Staat in QA, morgen live.', at: '2026-11-26T08:52:00Z', mine: true },
        { author: 'Thalia', text: 'Top. @Nino van Tour kun je dan ook CS informeren?', at: '2026-11-26T09:05:00Z' },
        { author: 'Thalia', text: 'Graag voor 12:00', at: '2026-11-26T09:05:30Z' },
      ],
      draft: 'Doe ik, de CS-mail gaat vanochtend nog de deur uit.',
      reason: 'Thalia vraagt of je CS informeert over ID78.',
      group: 'vandaag',
      task: 'CS-mail ID78 versturen',
    },
    {
      // Nino vroeg Claude om iemand anders iets te vragen: het bericht staat klaar naast het gewone antwoord.
      ...base,
      id: 'r-side',
      channel: 'gchat',
      title: 'DM Collega A',
      who: 'Collega A',
      url: 'https://chat.google.com/dm/voorbeeldA',
      target: { space: 'spaces/voorbeeldA' },
      externalId: 'spaces/voorbeeldA',
      messages: [{ author: 'Collega A', text: 'Ik kan op het dev board nog steeds geen tickets bewerken, alleen comments plaatsen.', at: '2026-11-26T09:40:00Z', id: 'spaces/voorbeeldA/messages/1' }],
      draft: 'Hmm, dan weet ik niet zo goed wat er fout gaat. Ik vraag het even na.',
      reason: 'Collega A kan op het dev board geen tickets bewerken.',
      group: 'checken',
      order: { text: 'Vraag Collega B hoe dit kan', at: '2026-11-26T09:45:00Z', answeredAt: '2026-11-26T09:46:00Z' },
      side: { to: 'Collega B', space: 'spaces/voorbeeldB', text: 'Hey! Collega A kan op het dev board alleen comments plaatsen en geen tickets bewerken. Weet jij hoe dat kan?', status: 'proposed', error: null },
    },
    // Zo zet de scan op de server een gesprek klaar: zonder concept.
    {
      ...base,
      id: 'r-scan-gchat',
      channel: 'gchat',
      title: 'DM Maud',
      who: 'Maud',
      url: 'https://mail.google.com/mail/u/0/#chat/space/CCCC',
      target: { space: 'spaces/CCCC' },
      externalId: 'spaces/CCCC',
      messages: [{ author: 'Maud', text: 'Kun je uiterlijk donderdag de learnings van CH delen?', at: '2026-11-23T12:10:00Z' }],
      draft: '',
      reason: 'Maud stuurde je een bericht waar je nog niet op hebt gereageerd.',
    },
    // Slack-vermelding uit een meldingsmail: zonder verzendadres, antwoorden doe je in Slack zelf.
    {
      ...base,
      id: 'r-scan-slack',
      channel: 'slack',
      title: '#online-dialogue',
      who: 'Nicola (Wehkamp)',
      url: 'https://onlinedialogue-talk.slack.com/archives/C111/p1700000000000200',
      target: { channel: 'C111', ts: '1700000000.000200' },
      externalId: 'slack:C111:1700000000.000200',
      messages: [{ author: 'Nicola', text: '@Nino van Tour can OD30 go live today?', at: '2026-11-23T12:30:00Z' }],
      draft: '',
      reason: 'Nicola noemde je in #online-dialogue (Slack) terwijl je weg was.',
      group: 'vandaag',
    },
    // Zaak: een beslissing met opties en advies (Claude).
    {
      ...base,
      id: 'r-zaak',
      channel: 'mail',
      title: 'Budget Q1 en extra tests',
      who: 'Marloes (Wehkamp)',
      url: null,
      target: { threadId: 'voorbeeld-zaak' },
      externalId: 'gmail:voorbeeld-zaak',
      messages: [{ author: 'Marloes', text: 'Kunnen we in Q1 twee extra tests draaien binnen het huidige budget, of moeten we schuiven?', at: '2026-12-18T10:00:00Z' }],
      draft: 'Hoi Marloes,\n\nBinnen het huidige budget passen twee extra tests als we ID58 een maand naar achteren schuiven. Zal ik de planning zo aanpassen?\n\nGroet,\nNino',
      reason: 'Marloes vraagt of er in Q1 twee extra tests bij kunnen.',
      zaak: {
        speelt: 'Wehkamp wil in Q1 twee extra tests. Het budget is vast; de planning zit tot februari vol.',
        opties: [
          { titel: 'ID58 een maand schuiven', voor: 'Past binnen budget, geen gesprek over geld.', tegen: 'ID58 is al ontworpen; het team wacht langer.', tekst: 'Hoi Marloes,\n\nBinnen het huidige budget passen twee extra tests als we ID58 een maand naar achteren schuiven. Zal ik de planning zo aanpassen?\n\nGroet,\nNino' },
          { titel: 'Extra budget vragen', voor: 'Niets schuift.', tegen: 'Duurt langer; akkoord van Ewald nodig.', tekst: 'Hoi Marloes,\n\nTwee extra tests passen niet in het huidige budget zonder iets te schuiven. Zal ik een voorstel voor extra uren maken, zodat Ewald kan beslissen?\n\nGroet,\nNino' },
        ],
        advies: 'ID58 schuiven: de extra tests zijn sneller klaar dan een budgetronde.',
        letOp: 'ID58 heeft een harde datum als de campagne in februari start; check dat eerst.',
        dossier: [
          { wanneer: '2 dec', wat: 'Q1-planning gedeeld met Marloes.' },
          { wanneer: '18 dec', wat: 'Marloes vraagt om twee extra tests.' },
        ],
      },
      tests: [
        { id: 'ID58', status: 'Design', live: '2027-01-12', url: 'https://airtable.com/' },
        { id: 'ID61', status: 'Development', live: '2027-01-19' },
      ],
    },
    // Weggezet met Herinner me (komt later terug).
    {
      ...base,
      id: 'r-later',
      channel: 'gchat',
      title: 'DM Sanne',
      who: 'Sanne',
      url: null,
      target: { space: 'spaces/LATER' },
      externalId: 'spaces/LATER',
      messages: [{ author: 'Sanne', text: 'Zullen we in januari even bijpraten?', at: '2026-12-18T09:00:00Z' }],
      draft: 'Goed idee! Ik stuur je begin januari een uitnodiging.',
      reason: 'Sanne wil in januari bijpraten.',
      snoozeUntil: '2027-01-04T08:00:00.000Z',
    },
    // Al beantwoord via een ander kanaal: staat in het paneel "niet in de lijst".
    {
      ...base,
      id: 'r-closed',
      channel: 'mail',
      title: 'Datum evaluatie',
      who: 'Mark de Jong (Keesing)',
      url: null,
      target: { threadId: 'voorbeeld-closed' },
      externalId: 'gmail:voorbeeld-closed',
      messages: [{ author: 'Mark de Jong', text: 'Wanneer plannen we de evaluatie?', at: '2026-11-23T08:00:00Z' }],
      draft: '',
      reason: 'Mark vraagt wanneer de evaluatie is.',
      status: 'dismissed',
      closedBy: 'answered',
      closedNote: 'je antwoordde via Google Chat',
      closedAt: stamp,
    },
    // Stil gearchiveerd (Regels en stijl): staat ook in het paneel, met Terug in je inbox.
    {
      ...base,
      id: 'r-quiet',
      channel: 'mail',
      title: 'Frankwatching Weekly: 7 CRO-trends voor 2027',
      who: 'Frankwatching',
      url: null,
      target: { threadId: 'voorbeeld-quiet' },
      externalId: 'gmail:voorbeeld-quiet',
      messages: [],
      draft: '',
      reason: 'Nieuwsbrief.',
      status: 'dismissed',
      closedBy: 'quiet',
      closedNote: 'stil opgeruimd: nieuwsbrief',
      closedAt: stamp,
    },
  ]
  // Het concept van Claude apart, zoals de server dat bijhoudt (voor de meting).
  return list.map((r) => (r.draft && !r.draftEdited && r.status === 'open' ? { ...r, claudeDraft: r.draft } : r))
}

/** Regels en stijl in testmodus: twee regels, een voorstel, twee lessen; stil archiveren staat uit. */
function seedReplyRules(): ReplyRule[] {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  return [
    { id: 'rule-1', kind: 'rule', status: 'active', text: 'Transavia en Keesing: altijd in het Engels.', source: 'nino', createdAt: ago(40), updatedAt: ago(40) },
    { id: 'rule-2', kind: 'rule', status: 'active', text: 'Airtable-reacties met een vraag over een test gaan naar je lijst.', source: 'claude', basis: 'Je zette er 3 op je lijst', createdAt: ago(20), updatedAt: ago(12) },
    { id: 'rule-3', kind: 'rule', status: 'proposed', text: 'Bij Lotte geen "quick reminder" in een herinnering, gewoon de vraag.', source: 'claude', who: 'Lotte', basis: '2x geschrapt in je antwoord aan Lotte', createdAt: ago(1), updatedAt: ago(1) },
    { id: 'lesson-1', kind: 'lesson', status: 'active', text: 'Bij Marloes kort en zonder aanhef.', source: 'claude', who: 'Marloes', basis: 'Je haalde "Hoi Marloes," weg', createdAt: ago(2), updatedAt: ago(2) },
    { id: 'lesson-2', kind: 'lesson', status: 'active', text: 'Een afspraak bevestig je met dag en tijd erbij, niet alleen "top".', source: 'claude', basis: 'Je vulde 2x de tijd aan', createdAt: ago(4), updatedAt: ago(4) },
  ]
}

/** Logboek in testmodus: zes weken verstuurde concepten, langzaam vaker ongewijzigd. */
function seedReplyLog(): ReplyLogEntry[] {
  const out: ReplyLogEntry[] = []
  const per = [[6, 2], [8, 4], [7, 4], [9, 6], [10, 7], [4, 3]] // [verstuurd, ongewijzigd] per week, oudste eerst
  per.forEach(([total, same], w) => {
    for (let i = 0; i < total; i++) {
      const daysAgo = (per.length - 1 - w) * 7 + (i % 5)
      out.push({
        id: `log-${w}-${i}`,
        replyId: `seed-log-${w}-${i}`,
        channel: i % 3 === 0 ? 'gchat' : 'mail',
        who: ['Marloes', 'Thalia', 'Mark', 'Lotte'][i % 4],
        at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
        hadDraft: true,
        edited: i >= same,
        sent: '',
      })
    }
  })
  return out
}
