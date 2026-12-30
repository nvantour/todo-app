import { describe, expect, it } from 'vitest'
import type { Reply, ReplyMessage } from '../model/types'
import { actionKey, answerOrder, canRunAction, canSendSide, mergeAction, orderPending, addMine, answeredByMe, buildReaction, canReact, enqueue, groupOf, mergeMessages, mergeReply, normalizeReply, recentlyClosed, sentMessage, shownReactions, snoozedReplies, stepReaction, visibleReplies, waitingReplies, type IncomingReply } from './replies'

const msg = (over: Partial<ReplyMessage> = {}): ReplyMessage => ({ author: 'Mark', text: 'Staat ID66 al live?', at: '2026-11-23T09:01:00Z', ...over })
const card = (over: Partial<Reply> = {}): Reply => ({ ...normalizeReply('r1', { channel: 'gchat', target: { space: 'spaces/A' }, messages: [msg({ id: 'spaces/A/messages/m1' })] }), ...over })

describe('emoji op berichten', () => {
  it('Google Chat alleen met bericht-id; Teams/Slack met een gesprekslink; mail en Airtable nooit', () => {
    expect(canReact(card(), msg({ id: 'spaces/A/messages/m1' }))).toBe(true)
    expect(canReact(card(), msg())).toBe(false)
    expect(canReact({ channel: 'teams', target: { url: 'https://teams.microsoft.com/l/chat/x' } }, msg())).toBe(true)
    expect(canReact({ channel: 'slack', target: {} }, msg())).toBe(false)
    expect(canReact({ channel: 'mail', target: { threadId: 't' } }, msg({ id: 'x' }))).toBe(false)
  })

  it('jouw emoji erbij: telt op bij dezelfde van een ander, niet dubbel als hij al van jou is', () => {
    expect(addMine([{ emoji: '👍', count: 2 }], '👍')).toEqual([{ emoji: '👍', count: 3, mine: true }])
    expect(addMine([{ emoji: '👍', count: 3, mine: true }], '👍')).toEqual([{ emoji: '👍', count: 3, mine: true }])
    expect(addMine(undefined, '🎉')).toEqual([{ emoji: '🎉', count: 1, mine: true }])
  })

  it('toont een emoji die nog onderweg is en een mislukte, en na "gezet" alleen de echte', () => {
    const m = msg({ id: 'spaces/A/messages/m1', reactions: [{ emoji: '👀', count: 2 }] })
    const req = buildReaction(card(), m, '👀', 'q1', '2026-11-26T10:00:00Z')
    const r = card({ messages: [m], reactionQueue: [req] })
    expect(shownReactions(r, m)).toEqual([{ emoji: '👀', count: 3, mine: true, state: 'pending', error: null }])
    const failed = stepReaction(r, 'q1', 'failed', '2026-11-26T10:00:05Z', 'Geen toestemming')!
    expect(shownReactions(failed, m)[0]).toMatchObject({ state: 'failed', error: 'Geen toestemming' })
    const sent = stepReaction(r, 'q1', 'sent', '2026-11-26T10:00:05Z')!
    expect(sent.messages[0].reactions).toEqual([{ emoji: '👀', count: 3, mine: true }])
    expect(shownReactions(sent, sent.messages[0])).toEqual([{ emoji: '👀', count: 3, mine: true }])
  })

  it('vindt het bericht ook zonder id terug (Teams), op afzender, tijd en tekst', () => {
    const m = msg()
    const r = card({ channel: 'teams', target: { url: 'u' }, messages: [m, msg({ text: 'Ander bericht', at: '2026-11-23T09:05:00Z' })] })
    const req = buildReaction(r, m, '🙏', 'q1', '2026-11-26T10:00:00Z')
    expect(req.status).toBe('queued')
    const sent = stepReaction(stepReaction({ ...r, reactionQueue: [req] }, 'q1', 'sending', 'x')!, 'q1', 'sent', 'y')!
    expect(sent.messages.map((x) => x.reactions)).toEqual([[{ emoji: '🙏', count: 1, mine: true }], undefined])
  })

  it('een nieuwe ronde: houdt id, reacties en "van jou" vast als de ronde ze niet kent', () => {
    const old = [msg({ id: '1700.1', reactions: [{ emoji: '👍', count: 1, mine: true }] })]
    expect(mergeMessages(old, [msg()])).toEqual(old)
    expect(mergeMessages(old, [msg({ id: '1700.1', reactions: [{ emoji: '👍', count: 2 }] })])).toEqual([msg({ id: '1700.1', reactions: [{ emoji: '👍', count: 2, mine: true }] })])
    expect(mergeMessages(old, [msg({ id: '1700.1', reactions: [] })])[0].reactions).toEqual([])
  })

  it('wachtrij blijft beperkt en gooit eerst afgeronde weg', () => {
    let q = [buildReaction(card(), msg(), '👍', 'open', 't')]
    for (let i = 0; i < 40; i++) q = enqueue(q, { ...buildReaction(card(), msg(), '👍', `s${i}`, 't'), status: 'sent' })
    expect(q).toHaveLength(30)
    expect(q[0].id).toBe('open')
  })
})

describe('al gereageerd? (bericht of emoji)', () => {
  const mine = (over: Partial<ReplyMessage> = {}) => msg({ author: 'Nino', mine: true, at: '2026-11-23T10:00:00Z', text: 'Ja, staat live', ...over })

  it('bericht van jou na het laatste van de ander, of jouw emoji op dat laatste bericht = gereageerd', () => {
    expect(answeredByMe([msg()])).toBe(false)
    expect(answeredByMe([msg(), mine()])).toBe(true)
    expect(answeredByMe([mine(), msg()])).toBe(false)
    expect(answeredByMe([msg({ reactions: [{ emoji: '👍', count: 1, mine: true }] })])).toBe(true)
    expect(answeredByMe([msg({ reactions: [{ emoji: '👍', count: 2 }] })])).toBe(false)
    // jouw emoji op een óuder bericht telt niet als er daarna nog iets kwam
    expect(answeredByMe([msg({ reactions: [{ emoji: '👍', count: 1, mine: true }] }), msg({ text: 'En de planning?', at: '2026-11-23T11:00:00Z' })])).toBe(false)
    expect(answeredByMe([])).toBe(false)
  })

  it('een emoji die je vanuit de app zette telt niet (daar vraagt de kaart zelf of je klaar bent)', () => {
    const m = msg({ id: 'spaces/A/messages/m1', reactions: [{ emoji: '👍', count: 1, mine: true }] })
    const req = buildReaction(card(), m, '👍', 'q1', '2026-11-26T10:00:00Z')
    expect(answeredByMe([m], [{ ...req, status: 'sent' }])).toBe(false)
    expect(answeredByMe([m], [{ ...req, status: 'failed' }])).toBe(true)
  })

  const input = (messages: ReplyMessage[], over: Partial<IncomingReply> = {}): IncomingReply => ({ channel: 'slack', externalId: 'slack:C1:1', title: '#kanaal', who: 'Mark', target: { channel: 'C1', ts: '1' }, messages, draft: 'Top!', ...over })
  const STAMP = '2026-11-23T12:00:00Z'
  const id = () => 'nieuw'

  it('nieuwe ronde: al beantwoord = geen kaart; open kaart gaat weg, ook met aangepast concept; niets gaat weer open', () => {
    expect(mergeReply(undefined, input([msg(), mine()]), STAMP, id).change).toBe('skipped')
    const open = card({ channel: 'slack', externalId: 'slack:C1:1', messages: [msg()], draft: 'Mijn tekst', draftEdited: true })
    const closed = mergeReply(open, input([msg(), mine()]), STAMP, id)
    expect(closed.change).toBe('closed')
    expect(closed.reply).toMatchObject({ status: 'dismissed', draft: 'Mijn tekst' })
    const dismissed = card({ status: 'dismissed', updatedAt: '2026-11-23T08:00:00Z' })
    expect(mergeReply(dismissed, input([msg(), mine()]), STAMP, id).change).toBe('skipped')
    // emoji van jou in Slack zelf op het laatste bericht
    expect(mergeReply(open, input([msg({ reactions: [{ emoji: '✅', count: 1, mine: true }] })]), STAMP, id).change).toBe('closed')
    // daarna een nieuw bericht van de ander → gewoon weer een open kaart
    const again = mergeReply(closed.reply, input([msg(), mine(), msg({ text: 'Nog één ding', at: '2026-11-23T13:00:00Z' })]), '2026-11-23T13:05:00Z', id)
    expect(again).toMatchObject({ change: 'reopened', reply: { status: 'open' } })
  })
})

describe('groepen en sluitreden (mailronde)', () => {
  const input = (over: Partial<IncomingReply> = {}): IncomingReply => ({ channel: 'gchat', externalId: 'spaces/A', title: 'Mark', who: 'Mark', target: { space: 'spaces/A' }, messages: [msg()], draft: 'Ja', ...over })

  it('zonder groep: Even checken; een onbekende groep ook', () => {
    expect(groupOf({})).toBe('checken')
    expect(groupOf({ group: 'vandaag' })).toBe('vandaag')
    expect(groupOf({ group: 'raar' as never })).toBe('checken')
  })

  it('groep en taak van Claude blijven staan als de scan later zonder komt', () => {
    const first = mergeReply(undefined, input({ group: 'vandaag', task: 'Cijfers ID66 sturen' }), '2026-12-20T09:00:00Z', () => 'r1').reply
    const later = mergeReply(first, input({ draft: '' }), '2026-12-20T10:00:00Z', () => 'x').reply
    expect(later.group).toBe('vandaag')
    expect(later.task).toBe('Cijfers ID66 sturen')
  })

  it('al beantwoord: dicht met reden en tijd; weer open zonder die reden', () => {
    const open = mergeReply(undefined, input(), '2026-12-20T09:00:00Z', () => 'r1').reply
    const answered = mergeReply(open, input({ messages: [msg(), msg({ author: 'Nino', mine: true, at: '2026-11-23T09:05:00Z', text: 'Ja' })] }), '2026-12-20T10:00:00Z', () => 'x')
    expect(answered.change).toBe('closed')
    expect(answered.reply).toMatchObject({ status: 'dismissed', closedBy: 'answered', closedNote: 'je reageerde in het gesprek', closedAt: '2026-12-20T10:00:00Z' })
    const again = mergeReply(answered.reply, input({ messages: [msg({ at: '2026-12-20T11:00:00Z', text: 'En nu?' })] }), '2026-12-20T11:05:00Z', () => 'x')
    expect(again.change).toBe('reopened')
    expect(again.reply.closedBy).toBeUndefined()
    expect(again.reply.closedNote).toBeUndefined()
  })

  it('paneel: alleen dichte kaarten met een sluittijd van de laatste 24 uur, nieuwste eerst', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    const data = { replies: [card({ id: 'a', status: 'dismissed', closedAt: '2026-12-20T08:00:00Z' }), card({ id: 'b', status: 'dismissed', closedAt: '2026-12-20T11:00:00Z' }), card({ id: 'c', status: 'dismissed', closedAt: '2026-12-18T11:00:00Z' }), card({ id: 'd', status: 'dismissed' }), card({ id: 'e', status: 'open', closedAt: '2026-12-20T11:30:00Z' })] } as never
    expect(recentlyClosed(data, now).map((r) => r.id)).toEqual(['b', 'a'])
  })
})

describe('zaken, opvolgen en herinner me (fase 2)', () => {
  const input = (over: Partial<IncomingReply> = {}): IncomingReply => ({ channel: 'gchat', externalId: 'spaces/A', title: 'Mark', who: 'Mark', target: { space: 'spaces/A' }, messages: [msg()], draft: 'Ja', ...over })
  const zaak = { speelt: 'x', opties: [{ titel: 'a' }, { titel: 'b' }] }

  it('zaak gaat voor op de groep; opvolgen en een afgegane herinnering staan onder Opvolgen', () => {
    expect(groupOf({ group: 'vandaag', zaak })).toBe('zaken')
    expect(groupOf({ group: 'checken', followUp: true })).toBe('opvolgen')
    expect(groupOf({ group: 'lijst', snoozeUntil: '2026-12-01T08:00:00Z' })).toBe('opvolgen')
    expect(groupOf({ group: 'lijst', snoozeUntil: '' })).toBe('lijst')
  })

  it('weggezet tot later: niet in de lijst en niet in de teller, wel bij de herinneringen', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    const data = { replies: [card({ id: 'a', snoozeUntil: '2026-12-22T08:00:00Z' }), card({ id: 'b', snoozeUntil: '2026-12-19T08:00:00Z' }), card({ id: 'c' })] } as never
    expect(visibleReplies(data, now).map((r) => r.id).sort()).toEqual(['b', 'c'])
    expect(waitingReplies(data, now)).toBe(2)
    expect(snoozedReplies(data, now).map((r) => r.id)).toEqual(['a'])
  })

  it('een nieuw bericht van een ander haalt een herinnering meteen terug', () => {
    const first = mergeReply(undefined, input(), '2026-12-20T09:00:00Z', () => 'r1').reply
    const snoozed = { ...first, snoozeUntil: '2027-01-04T08:00:00Z' }
    const same = mergeReply(snoozed, input(), '2026-12-20T10:00:00Z', () => 'x').reply
    expect(same.snoozeUntil).toBe('2027-01-04T08:00:00Z')
    const fresh = mergeReply(snoozed, input({ messages: [msg(), msg({ text: 'En?', at: '2026-12-20T10:30:00Z' })] }), '2026-12-20T10:35:00Z', () => 'x').reply
    expect(fresh.snoozeUntil).toBeUndefined()
  })

  it('zaak en tests van Claude blijven staan als de scan zonder komt', () => {
    const first = mergeReply(undefined, input({ zaak, tests: [{ id: 'ID66', status: 'Live' }] }), '2026-12-20T09:00:00Z', () => 'r1').reply
    const later = mergeReply(first, input({ draft: '' }), '2026-12-20T10:00:00Z', () => 'x').reply
    expect(later.zaak).toEqual(zaak)
    expect(later.tests?.[0].id).toBe('ID66')
  })
})

describe('actie in Airtable en opdracht aan Claude', () => {
  const step = (to = 'On hold') => ({ baseId: 'appA', tableId: 'tblA', recordId: 'recA', record: 'ID87', field: 'Status', from: 'Development', to })
  const act = (to?: string) => ({ label: 'Terugzetten', steps: [step(to)] })
  const base = (over: Partial<Reply> = {}): Reply => ({ ...normalizeReply('r1', { channel: 'airtable', status: 'open' }), ...over })
  const T = '2026-12-20T12:00:00Z'

  it('een nieuw voorstel wacht op het vinkje; hetzelfde voorstel opnieuw verandert niets', () => {
    const first = mergeAction(base(), { action: act() }, T)
    expect(first.action).toMatchObject({ status: 'proposed', label: 'Terugzetten' })
    const failed = base({ action: { ...act(), status: 'failed', error: 'Mislukt' } })
    expect(mergeAction(failed, { action: act() }, T)).toEqual({})
    expect(mergeAction(failed, { action: act('Archived') }, T).action).toMatchObject({ status: 'proposed', steps: [step('Archived')] })
  })

  it('een ronde zonder actie laat het voorstel staan; een uitgevoerde actie wordt niet vervangen', () => {
    const done = base({ action: { ...act(), status: 'done', error: null } })
    expect(mergeAction(done, {}, T)).toEqual({})
    expect(mergeAction(done, { action: act('Archived') }, T)).toEqual({})
  })

  it('een open opdracht wordt beantwoord door een actie of een uitleg', () => {
    const asked = base({ action: { ...act(), status: 'done', error: null }, order: { text: 'Zet op Archived', at: '2026-12-20T11:00:00Z' } })
    expect(orderPending(asked)).toBe(true)
    expect(canRunAction(asked)).toBe(false)
    const answered = mergeAction(asked, { action: act('Archived') }, T)
    expect(answered.order).toEqual({ text: 'Zet op Archived', at: '2026-12-20T11:00:00Z', answeredAt: T })
    expect(answered.action).toMatchObject({ status: 'proposed', steps: [step('Archived')] })
    const note = mergeAction(asked, { orderNote: 'Kan hier niet.' }, T)
    expect(note.order).toMatchObject({ answeredAt: T, note: 'Kan hier niet.' })
    expect(note.action).toBeNull()
    // een gewone ronde (zonder actie of uitleg) laat de opdracht open staan
    expect(mergeAction(asked, {}, T)).toEqual({})
  })

  it('de vingerafdruk verandert bij elke andere stap, niet bij een ander label', () => {
    expect(actionKey(act())).toBe(actionKey({ steps: [step()] }))
    expect(actionKey(act())).not.toBe(actionKey(act('Archived')))
    expect(actionKey({ steps: [step(), step('Archived')] })).not.toBe(actionKey({ steps: [step('Archived'), step()] }))
  })

  it('een nieuw bericht na afhandelen begint schoon: oude actie en opdracht vervallen', () => {
    const inc: IncomingReply = { channel: 'airtable', externalId: 'x', title: 'ID87', who: 'Yuran', target: {}, messages: [{ author: 'Yuran', text: 'Kan het terug?', at: '2026-12-20T09:00:00Z' }], draft: 'Ja', action: act() }
    const made = mergeReply(undefined, inc, '2026-12-20T09:05:00Z', () => 'r1').reply
    expect(made.action?.status).toBe('proposed')
    const closed: Reply = { ...made, status: 'dismissed', action: { ...act(), status: 'done', error: null }, order: { text: 'x', at: T, answeredAt: T }, updatedAt: '2026-12-20T10:00:00Z' }
    const { action: _a, ...plain } = inc
    void _a
    const again = mergeReply(closed, { ...plain, messages: [...inc.messages, { author: 'Yuran', text: 'Toch niet', at: '2026-12-20T11:00:00Z' }] }, '2026-12-20T11:05:00Z', () => 'x')
    expect(again.change).toBe('reopened')
    expect(again.reply.action).toBeUndefined()
    expect(again.reply.order).toBeUndefined()
  })

  it('antwoord op een opdracht: alleen uitleg laat een oud voorstel vervallen, een verstuurd bericht blijft staan', () => {
    const order = { text: 'Vraag Yuran', at: '2026-12-30T10:00:00Z' }
    const side = { to: 'Yuran', space: 'spaces/B', text: 'Hoe kan dit?', status: 'proposed' as const }
    expect(canSendSide({ side, order })).toBe(false)
    const note = answerOrder(card({ order, side }), { note: 'Niet gevonden.' }, '2026-12-30T10:01:00Z')
    expect(note).toMatchObject({ side: null, order: { note: 'Niet gevonden.', answeredAt: '2026-12-30T10:01:00Z' } })
    expect(answerOrder(card({ order, side: { ...side, status: 'sent' } }), { note: 'Ok.' }, 'x')?.side?.status).toBe('sent')
    expect(answerOrder(card({ side }), { note: 'x' }, 'x')).toBeNull()
  })
})

describe('verstuurd antwoord in het gesprek', () => {
  const sent = (over: Partial<Reply> = {}) => card({ status: 'sent', draft: ' Ja, sinds vanochtend. ', approvedAt: '2026-11-23T10:00:00Z', sentAt: '2026-11-23T10:00:04Z', ...over })

  it('staat er pas in als het echt verstuurd is', () => {
    expect(sentMessage(sent())).toEqual({ author: 'Nino van Tour', text: 'Ja, sinds vanochtend.', at: '2026-11-23T10:00:04Z', mine: true })
    for (const status of ['open', 'scheduled', 'approved', 'sending', 'failed', 'dismissed'] as const) expect(sentMessage(sent({ status }))).toBeNull()
  })

  it('komt niet dubbel als een ronde het echte bericht al ophaalde; een ouder bericht van jou telt niet', () => {
    const mine = (at: string) => sent({ messages: [msg(), msg({ author: 'Nino van Tour', mine: true, text: 'x', at })] })
    expect(sentMessage(mine('2026-11-23T10:00:03Z'))).toBeNull()
    expect(sentMessage(mine('2026-11-23T09:30:00Z'))).not.toBeNull()
  })

  it('een doorgestuurde mail hoort niet als antwoord in het gesprek', () => {
    expect(sentMessage(sent({ channel: 'mail', compose: { mode: 'fwd' } }))).toBeNull()
  })
})
