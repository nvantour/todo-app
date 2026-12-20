import { describe, expect, it } from 'vitest'
import { setQuiet } from '../../src/data/replyRules'
import { quietKind } from '../src/mailScan'
import { runReplyScan } from '../src/replyScan'
import { UID } from './helpers'
import { MY_MAIL, mailMsg, mailThread, scanSetup } from './sources.helpers'

const ME = MY_MAIL
const AT = '2026-11-17T09:00:00Z'
const news = (from = 'Frankwatching <nieuwsbrief@frankwatching.com>', subject = '7 CRO-trends voor 2027', extra: Record<string, string> = { 'List-Unsubscribe': '<mailto:x@y.nl>' }) =>
  mailMsg(from, { subject, at: AT, headers: extra })

describe('stil archiveren: welke mail mag weg', () => {
  it('herkent nieuwsbrieven, bezorgmeldingen en meldingen van apps', () => {
    expect(quietKind(mailThread('n', news()), ME)).toBe('newsletter')
    expect(quietKind(mailThread('d', mailMsg('PostNL <noreply@notificatie.postnl.nl>', { subject: 'Je pakket komt vandaag', at: AT })), ME)).toBe('delivery')
    expect(quietKind(mailThread('d2', news('Coolblue <info@coolblue.nl>', 'Je bestelling is verzonden')), ME)).toBe('delivery')
    expect(quietKind(mailThread('a', mailMsg('Notion <notify@mail.notion.so>', { subject: 'Je weekoverzicht', at: AT })), ME)).toBe('app')
  })

  it('laat staan: mensen, jij, ster, facturen, beveiliging, uitnodigingen, iemand die je noemt, en mail van vóór het aanzetten', () => {
    expect(quietKind(mailThread('p', mailMsg('Anna de Vries <anna@wehkamp.nl>', { at: AT })), ME)).toBeNull()
    expect(quietKind(mailThread('m', news(), mailMsg(`Nino <${ME}>`, { labels: ['SENT'], at: '2026-11-17T10:00:00Z' })), ME)).toBeNull()
    expect(quietKind(mailThread('s', mailMsg('Frankwatching <nieuwsbrief@frankwatching.com>', { at: AT, labels: ['INBOX', 'STARRED'], headers: { 'List-Unsubscribe': '<x>' } })), ME)).toBeNull()
    expect(quietKind(mailThread('f', news('Stripe <invoice+statements@stripe.com>', 'Your receipt from Figma')), ME)).toBeNull()
    expect(quietKind(mailThread('b', mailMsg('Google <no-reply@accounts.google.com>', { subject: 'Beveiligingsmelding', at: AT })), ME)).toBeNull()
    expect(quietKind(mailThread('u', mailMsg('Google Agenda <calendar-notification@google.com>', { subject: 'Uitnodiging: QBR Wehkamp', at: AT })), ME)).toBeNull()
    expect(quietKind(mailThread('c', mailMsg('Figma <notifications@figma.com>', { subject: 'Sanne commented on Checkout v3', at: AT })), ME)).toBeNull()
    expect(quietKind(mailThread('o', news()), ME, Date.parse('2026-11-18T00:00:00Z'))).toBeNull()
    expect(quietKind(mailThread('x', { ...news(), labelIds: ['CATEGORY_UPDATES'] }), ME)).toBeNull() // niet meer in de inbox
  })
})

describe('stil archiveren in de scan', () => {
  const depsOf = (ctx: ReturnType<typeof scanSetup>) => ({ repo: ctx.repo, service: ctx.service, google: ctx.google, ai: null, onError: () => undefined })
  const mail = () => [
    mailThread('news', news()),
    mailThread('pakket', mailMsg('PostNL <noreply@notificatie.postnl.nl>', { subject: 'Je pakket komt vandaag', at: AT })),
    mailThread('anna', mailMsg('Anna de Vries <anna@wehkamp.nl>', { subject: 'Offerte', at: AT })),
  ]

  it('doet niets zolang Nino niets aanzette', async () => {
    const ctx = scanSetup({ mail: mail() })
    const r = await runReplyScan(depsOf(ctx), UID)
    expect(r.quiet).toBeUndefined()
    expect(ctx.modified).toEqual([])
  })

  it('archiveert alleen de soort die aan staat, met een dichte kaart; terugzetten blijft terug', async () => {
    const ctx = scanSetup({ mail: mail() })
    await ctx.repo.saveReplyRule(UID, setQuiet(undefined, 'newsletter', true, '2026-11-01T00:00:00Z'))
    const r = await runReplyScan(depsOf(ctx), UID)
    expect(r.quiet).toBe(1)
    expect(ctx.modified).toEqual([{ id: 'news', add: [], remove: ['INBOX'] }])
    const card = (await ctx.repo.listReplies(UID)).find((x) => x.externalId === 'gmail:news')
    expect(card).toMatchObject({ status: 'dismissed', closedBy: 'quiet', closedNote: 'stil opgeruimd: nieuwsbrief', who: 'Frankwatching', title: '7 CRO-trends voor 2027' })
    // Anna blijft een gewone kaart, het pakket blijft in de inbox
    expect((await ctx.repo.listReplies(UID)).find((x) => x.externalId === 'gmail:anna')?.status).toBe('open')

    // Nino zet hem terug in de inbox: de volgende ronde archiveert hem niet opnieuw
    const back = mail()
    const ctx2 = scanSetup({ mail: back })
    for (const reply of await ctx.repo.listReplies(UID)) await ctx2.repo.saveReply(UID, reply)
    await ctx2.repo.saveReplyRule(UID, setQuiet(undefined, 'newsletter', true, '2026-11-01T00:00:00Z'))
    expect((await runReplyScan(depsOf(ctx2), UID)).quiet).toBeUndefined()
    expect(ctx2.modified).toEqual([])
  })

  it('aangezet ná de mail: blijft staan', async () => {
    const ctx = scanSetup({ mail: mail() })
    await ctx.repo.saveReplyRule(UID, setQuiet(undefined, 'newsletter', true, '2026-11-18T00:00:00Z'))
    await runReplyScan(depsOf(ctx), UID)
    expect(ctx.modified).toEqual([])
  })
})
