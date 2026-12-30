import { describe, expect, it } from 'vitest'
import type { Reply } from '../../src/model/types'
import { mergeReply } from '../../src/data/replies'
import { runReplyScan } from '../src/replyScan'
import { UID } from './helpers'
import { MY_MAIL, mailMsg, mailThread, scanSetup } from './sources.helpers'

const AT = '2026-11-10T10:00:00Z' // ruim 5 werkdagen vóór de testklok
const mine = () => mailMsg(`Nino <${MY_MAIL}>`, { labels: ['SENT'], to: 'Anna <anna@wehkamp.nl>', at: AT, text: 'Kun je de cijfers sturen?', subject: 'Cijfers' })

/** Een herinneringskaart zoals de scan die vóór 2026-12-30 maakte. */
const oldCard = (over: Partial<Reply> = {}): Reply => ({
  ...mergeReply(
    undefined,
    { channel: 'mail', externalId: 'gmail:t1', title: 'Cijfers', who: 'Anna', target: { threadId: 't1' }, messages: [{ author: 'Nino', text: 'Kun je de cijfers sturen?', at: AT, mine: true }], draft: 'Kleine herinnering', group: 'opvolgen', followUp: true },
    AT,
    () => 'r1',
  ).reply,
  ...over,
})

describe('geen herinneringen op Antwoorden', () => {
  it('een eigen mail zonder antwoord geeft geen kaart', async () => {
    const ctx = scanSetup({ mail: [mailThread('t1', mine())] })
    await runReplyScan({ ...ctx, ai: null }, UID)
    expect(await ctx.repo.listReplies(UID)).toEqual([])
  })

  it('een oude herinneringskaart gaat dicht en blijft dicht', async () => {
    const ctx = scanSetup({ mail: [mailThread('t1', mine())] })
    await ctx.repo.saveReply(UID, oldCard())
    await runReplyScan({ ...ctx, ai: null }, UID)
    await runReplyScan({ ...ctx, ai: null }, UID)
    expect(await ctx.repo.listReplies(UID)).toMatchObject([{ id: 'r1', status: 'dismissed', closedBy: 'me' }])
  })

  it('een kaart die je zelf met Herinner me wegzette blijft staan', async () => {
    const ctx = scanSetup({ mail: [mailThread('t1', mine())] })
    await ctx.repo.saveReply(UID, oldCard({ snoozeUntil: '2027-01-04T08:00:00.000Z' }))
    await runReplyScan({ ...ctx, ai: null }, UID)
    expect((await ctx.repo.listReplies(UID))[0].status).toBe('open')
  })
})
