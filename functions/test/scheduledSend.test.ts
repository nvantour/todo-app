import { describe, expect, it } from 'vitest'
import type { Reply } from '../../src/model/types'
import { sendDue, type ScheduledDeps } from '../src/scheduledSend'
import { HttpError } from '../src/errors'
import { UID, setup } from './helpers'

const NOW = new Date('2026-12-31T07:00:00Z')
const card = (id: string, over: Partial<Reply> = {}): Reply => ({
  id, channel: 'gchat', externalId: id, title: id, who: 'Saskia', projectId: null, url: null, target: { space: 'spaces/A' },
  messages: [{ author: 'Saskia', text: 'Lukt het?', at: '2026-12-30T10:00:00Z' }], draft: 'Ja hoor', draftEdited: false, reason: '',
  status: 'scheduled', error: null, approvedAt: '2026-12-30T20:30:00Z', sentAt: null, sendAt: '2026-12-31T07:00:00.000Z',
  createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-30T20:30:00Z', ...over,
})

async function ctx(cards: Reply[], over: Partial<ScheduledDeps> = {}) {
  const { repo, service } = setup({ now: NOW })
  for (const c of cards) await repo.saveReply(UID, c)
  const chat: unknown[] = []
  const mail: unknown[] = []
  const pushed: unknown[] = []
  const deps: ScheduledDeps = {
    repo, now: () => NOW,
    google: { sendChat: async (...a) => void chat.push(a), sendMailDraft: async (...a) => void mail.push(a) },
    push: { sendToUser: async (_u, p) => (pushed.push(p), 1) },
    ...over,
  }
  const get = async (id: string) => (await repo.getReply(UID, id))!
  return { repo, service, deps, chat, mail, pushed, get }
}

describe('ingeplande antwoorden', () => {
  it('verstuurt wat aan de beurt is, één keer, en laat de rest wachten', async () => {
    const c = await ctx([card('a'), card('later', { sendAt: '2026-12-31T07:05:00.000Z' }), card('open', { status: 'open' })])
    expect(await sendDue(c.deps, UID)).toEqual({ sent: 1, queued: 0, failed: 0 })
    await sendDue(c.deps, UID)
    expect(c.chat).toEqual([[UID, 'spaces/A', 'Ja hoor', undefined]])
    expect(await c.get('a')).toMatchObject({ status: 'sent', sentAt: NOW.toISOString(), sendAt: null })
    expect((await c.get('later')).status).toBe('scheduled')
    expect(await c.repo.listReplyLog(UID, '2026-01-01')).toHaveLength(1)
  })

  it('Teams gaat naar de wachtrij van de laptop, mail via het klaargezette concept', async () => {
    const c = await ctx([card('t', { channel: 'teams', target: { url: 'https://teams' } }), card('m', { channel: 'mail', target: { threadId: 'th1' }, gmailDraftId: 'd1' })])
    expect(await sendDue(c.deps, UID)).toEqual({ sent: 1, queued: 1, failed: 0 })
    expect((await c.get('t')).status).toBe('approved')
    expect(c.mail).toEqual([[UID, 'd1', 'th1']])
  })

  it('mislukt: reden op de kaart, een melding, en geen nieuwe poging vanzelf', async () => {
    const c = await ctx([card('a')], { google: { sendChat: async () => { throw new HttpError(409, 'x', 'Koppel Google opnieuw.') }, sendMailDraft: async () => undefined } })
    expect(await sendDue(c.deps, UID)).toMatchObject({ failed: 1 })
    expect(await c.get('a')).toMatchObject({ status: 'failed', error: 'Koppel Google opnieuw.' })
    expect(c.pushed).toHaveLength(1)
    expect(await sendDue(c.deps, UID)).toEqual({ sent: 0, queued: 0, failed: 0 })
  })

  const round = (messages: unknown[]) => [{ channel: 'gchat', externalId: 'a', title: 'a', who: 'Saskia', target: { space: 'spaces/A' }, messages, draft: '' }] as never
  const first = { author: 'Saskia', text: 'Lukt het?', at: '2026-12-30T10:00:00Z' }

  it('nieuw bericht van de ander: niet versturen; zelf al geantwoord: kaart dicht; niets nieuws: blijft staan', async () => {
    const c = await ctx([card('a')])
    await c.service.saveReplies(UID, round([first]))
    expect((await c.get('a')).status).toBe('scheduled')
    await c.service.saveReplies(UID, round([first, { author: 'Saskia', text: 'Laat maar', at: '2026-12-30T22:00:00Z' }]))
    expect(await c.get('a')).toMatchObject({ status: 'failed', draft: 'Ja hoor', sendAt: null })
    const d = await ctx([card('a')])
    await d.service.saveReplies(UID, round([first, { author: 'Nino', mine: true, text: 'Ja!', at: '2026-12-30T22:00:00Z' }]))
    expect((await d.get('a')).status).toBe('dismissed')
    await sendDue(c.deps, UID)
    await sendDue(d.deps, UID)
    expect([...c.chat, ...d.chat]).toEqual([])
  })
})
