import { describe, expect, it } from 'vitest'
import { mergeReply } from '../../src/data/replies'
import { followUpCandidate, followUpCard, workdaysBefore } from '../src/mailScan'
import { MY_MAIL, mailMsg, mailThread } from './sources.helpers'

const ME = MY_MAIL
const NOW = Date.parse('2026-12-21T08:00:00Z') // maandag
const mine = (at: string, text = 'Hoi Anna, kun je de cijfers van ID66 sturen?', to = 'Anna de Vries <anna@wehkamp.nl>') =>
  mailMsg(`Nino <${ME}>`, { labels: ['SENT'], to, at, text, subject: 'Cijfers ID66' })
const anna = (at: string) => mailMsg('Anna de Vries <anna@wehkamp.nl>', { at, text: 'Ik kijk ernaar.', subject: 'Re: Cijfers ID66' })

describe('opvolgen: jouw vraag zonder antwoord', () => {
  it('telt alleen werkdagen terug', () => {
    expect(new Date(workdaysBefore(NOW, 5)).toISOString().slice(0, 10)).toBe('2026-12-14')
    expect(new Date(workdaysBefore(Date.parse('2026-12-18T08:00:00Z'), 1)).toISOString().slice(0, 10)).toBe('2026-12-17')
  })

  it('wordt een kaart onder Opvolgen na 5 werkdagen, met wie en wanneer', () => {
    const card = followUpCard(mailThread('t1', mine('2026-12-11T10:00:00Z')), ME, NOW)
    expect(card).toMatchObject({ channel: 'mail', externalId: 'gmail:t1', group: 'opvolgen', followUp: true, who: 'Anna de Vries', draft: '' })
    expect(card?.reason).toMatch(/^Je vroeg Anna de Vries iets op /)
  })

  it('niet te vroeg, niet te oud, niet zonder vraag, niet als er al antwoord is, niet aan een no-reply', () => {
    expect(followUpCandidate(mailThread('t', mine('2026-12-17T10:00:00Z')), ME, NOW)).toBe(false)
    expect(followUpCandidate(mailThread('t', mine('2026-11-20T10:00:00Z')), ME, NOW)).toBe(false)
    expect(followUpCard(mailThread('t', mine('2026-12-11T10:00:00Z', 'Top, dank je!')), ME, NOW)).toBeNull()
    expect(followUpCandidate(mailThread('t', mine('2026-12-10T10:00:00Z'), anna('2026-12-11T10:00:00Z')), ME, NOW)).toBe(false)
    expect(followUpCandidate(mailThread('t', mine('2026-12-11T10:00:00Z', 'Klopt dit?', 'noreply@airtable.com')), ME, NOW)).toBe(false)
  })

  it('een vraagteken in een link is geen vraag (livegang-mail, maandmail)', () => {
    const live = 'Hi everyone,\n\nThere is a new A/B test live.\n\nYou can find all live tests here <https://www.google.com/url?q=https://airtable.com/app1/shr1&source=gmail&ust=1>.\n\nCheers,'
    const card = (text: string) => followUpCard(mailThread('t', mine('2026-12-11T10:00:00Z', text)), ME, NOW)
    expect(card(live)).toBeNull()
    expect(card('The budget split (https://docs.google.com/spreadsheets/d/1/edit?gid=0#gid=0).')).toBeNull()
    expect(card(`${live}\n\nCould you check the copy?`)).not.toBeNull()
    expect(card('Kun je dit nakijken: https://airtable.com/app1/shr1?')).not.toBeNull()
  })

  it('een rondmail aan meer dan 5 mensen (weekmail) wordt nooit een kaart, ook niet met een vraag', () => {
    const to = (n: number) => Array.from({ length: n }, (_, i) => `Collega ${i} <c${i}@transavia.com>`).join(', ')
    const card = (n: number) => followUpCard(mailThread('t', mine('2026-12-11T10:00:00Z', 'Any questions?', to(n))), ME, NOW)
    expect(card(5)).not.toBeNull()
    expect(card(6)).toBeNull()
  })

  it('een gesprek dat je zelf beantwoordde komt als opvolgkaart terug; weggezet blijft weg; antwoord maakt er een gewone kaart van', () => {
    const card = followUpCard(mailThread('t1', anna('2026-12-09T10:00:00Z'), mine('2026-12-11T10:00:00Z')), ME, NOW)!
    const first = mergeReply(undefined, { ...card, followUp: undefined, group: undefined, messages: card.messages.slice(0, 1) }, '2026-12-09T11:00:00Z', () => 'r1').reply
    const closedNormal = { ...first, status: 'dismissed' as const, updatedAt: '2026-12-11T10:05:00Z' }
    const back = mergeReply(closedNormal, card, '2026-12-21T08:00:00Z', () => 'x')
    expect(back.change).toBe('reopened')
    expect(back.reply).toMatchObject({ status: 'open', followUp: true })

    const awayByMe = { ...back.reply, status: 'dismissed' as const, closedBy: 'me' as const }
    expect(mergeReply(awayByMe, card, '2026-12-22T08:00:00Z', () => 'x').change).toBe('skipped')

    const answered = mergeReply(back.reply, { ...card, followUp: undefined, messages: [...card.messages, { author: 'Anna de Vries', text: 'Hier zijn ze', at: '2026-12-21T09:00:00Z' }] }, '2026-12-21T09:05:00Z', () => 'x')
    expect(answered.reply.followUp).toBeUndefined()
    expect(answered.reply.status).toBe('open')
  })
})
