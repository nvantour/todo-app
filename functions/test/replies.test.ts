import { describe, expect, it, vi } from 'vitest'
import type { Reply } from '../../src/model/types'
import type { GoogleService } from '../src/google'
import { UID, call, personalToken, setup } from './helpers'

const incoming = (over: Record<string, unknown> = {}) => ({
  channel: 'teams',
  externalId: 'teams:chat-1',
  title: 'CRO Wehkamp',
  who: 'Rick',
  target: { url: 'https://teams.microsoft.com/l/chat/1' },
  messages: [{ author: 'Rick', text: 'Wanneer kan het?', at: '2026-11-18T09:00:00Z' }],
  draft: 'Donderdag kan ik.',
  reason: 'Rick vraagt om een moment.',
  ...over,
})

async function withToken() {
  const ctx = setup()
  const token = await personalToken(ctx.repo)
  return { ...ctx, auth: { authorization: `Bearer ${token}` } }
}

describe('antwoorden: ophalen door Claude', () => {
  it('maakt kaarten aan als open, herkent de klant en voorkomt dubbele', async () => {
    const { deps, repo, auth } = await withToken()
    const first = await call(deps, 'POST', '/replies', { replies: [incoming()] }, auth)
    expect(first.body).toEqual({ created: 1, updated: 0, reopened: 0, closed: 0, skipped: 0 })
    const [r] = await repo.listReplies(UID)
    expect(r).toMatchObject({ status: 'open', projectId: 'wehkamp', draft: 'Donderdag kan ik.', draftEdited: false })
    const again = await call(deps, 'POST', '/replies', { replies: [incoming({ draft: 'Vrijdag kan ik.' })] }, auth)
    expect(again.body).toMatchObject({ updated: 1 })
    expect((await repo.listReplies(UID))[0].draft).toBe('Vrijdag kan ik.')
  })

  it('een ronde zonder concept (de scan) werkt de berichten bij en laat het voorstel van Claude staan', async () => {
    const { repo, service } = setup()
    await service.saveReplies(UID, [incoming() as never])
    const later = { author: 'Rick', text: 'Lukt het nog?', at: '2026-11-18T09:30:00Z' }
    const r = await service.saveReplies(UID, [incoming({ draft: '', messages: [...incoming().messages, later] }) as never])
    expect(r).toMatchObject({ updated: 1 })
    const [card] = await repo.listReplies(UID)
    expect(card.draft).toBe('Donderdag kan ik.')
    expect(card.messages).toHaveLength(2)
    // een nieuw gesprek zonder concept wordt gewoon een lege kaart
    await service.saveReplies(UID, [incoming({ externalId: 'teams:chat-2', draft: '' }) as never])
    expect((await repo.listReplies(UID)).find((x) => x.externalId === 'teams:chat-2')).toMatchObject({ status: 'open', draft: '' })
  })

  it('overschrijft een door Nino aangepast antwoord niet', async () => {
    const { deps, repo, auth } = await withToken()
    await call(deps, 'POST', '/replies', { replies: [incoming()] }, auth)
    const [r] = await repo.listReplies(UID)
    await repo.saveReply(UID, { ...r, draft: 'Mijn eigen tekst', draftEdited: true })
    await call(deps, 'POST', '/replies', { replies: [incoming({ draft: 'Nieuw voorstel' })] }, auth)
    expect((await repo.listReplies(UID))[0].draft).toBe('Mijn eigen tekst')
  })

  it('een goedgekeurd antwoord blijft onaangeroerd; verstuurd gaat alleen open bij een nieuw bericht', async () => {
    const { deps, repo, auth } = await withToken()
    await call(deps, 'POST', '/replies', { replies: [incoming()] }, auth)
    const [r] = await repo.listReplies(UID)
    await repo.saveReply(UID, { ...r, status: 'approved' })
    expect((await call(deps, 'POST', '/replies', { replies: [incoming({ draft: 'x' })] }, auth)).body).toMatchObject({ skipped: 1 })
    await repo.saveReply(UID, { ...r, status: 'sent', sentAt: '2026-11-18T09:30:00Z' })
    expect((await call(deps, 'POST', '/replies', { replies: [incoming()] }, auth)).body).toMatchObject({ skipped: 1 })
    const fresh = incoming({ messages: [{ author: 'Rick', text: 'En vrijdag?', at: '2026-11-18T10:00:00Z' }], draft: 'Vrijdag ook.' })
    expect((await call(deps, 'POST', '/replies', { replies: [fresh] }, auth)).body).toMatchObject({ reopened: 1 })
    expect((await repo.listReplies(UID))[0]).toMatchObject({ status: 'open', draft: 'Vrijdag ook.' })
  })

  it('genegeerd na een eerdere verzending: een bericht van vóór het negeren heropent niet', async () => {
    const { deps, repo, auth } = await withToken()
    await call(deps, 'POST', '/replies', { replies: [incoming()] }, auth)
    const [r] = await repo.listReplies(UID)
    const answer = incoming({ messages: [{ author: 'Rick', text: 'En vrijdag?', at: '2026-11-18T10:00:00Z' }] })
    await repo.saveReply(UID, { ...r, status: 'dismissed', sentAt: '2026-11-18T09:30:00Z', updatedAt: '2026-11-18T11:00:00Z' })
    expect((await call(deps, 'POST', '/replies', { replies: [answer] }, auth)).body).toMatchObject({ skipped: 1 })
    const later = incoming({ messages: [{ author: 'Rick', text: 'Nog een vraag', at: '2026-11-18T12:00:00Z' }] })
    expect((await call(deps, 'POST', '/replies', { replies: [later] }, auth)).body).toMatchObject({ reopened: 1 })
  })

  it('kan nooit zelf op goedgekeurd zetten: status in de invoer wordt genegeerd', async () => {
    const { deps, repo, auth } = await withToken()
    await call(deps, 'POST', '/replies', { replies: [incoming({ status: 'approved' })] }, auth)
    expect((await repo.listReplies(UID))[0].status).toBe('open')
  })
})

describe('antwoorden: verzendscript', () => {
  async function approved() {
    const ctx = await withToken()
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming(), incoming({ channel: 'slack', externalId: 's1', target: { url: 'https://app.slack.com/client/T/C' } })] }, ctx.auth)
    const list = await ctx.repo.listReplies(UID)
    await ctx.repo.saveReply(UID, { ...list[0], status: 'approved', approvedAt: '2026-11-18T09:40:00Z' })
    return { ...ctx, reply: list[0] as Reply }
  }

  it('haalt alleen goedgekeurde Teams/Slack-antwoorden op', async () => {
    const { deps, auth, reply } = await approved()
    const res = await call(deps, 'GET', '/replies', undefined, auth, { status: 'approved', channel: 'teams,slack' })
    expect((res.body as { replies: Reply[] }).replies.map((r) => r.id)).toEqual([reply.id])
  })

  it('volgt de stappen goedgekeurd → bezig → verstuurd; andere stappen worden geweigerd', async () => {
    const { deps, auth, reply, repo } = await approved()
    const path = `/replies/${reply.id}/result`
    expect((await call(deps, 'POST', path, { status: 'sent' }, auth)).status).toBe(409)
    expect((await call(deps, 'POST', path, { status: 'sending' }, auth)).status).toBe(200)
    expect((await call(deps, 'POST', path, { status: 'sending' }, auth)).status).toBe(409)
    expect((await call(deps, 'POST', path, { status: 'sent' }, auth)).status).toBe(200)
    expect((await repo.getReply(UID, reply.id))!).toMatchObject({ status: 'sent', error: null })
    expect((await repo.getReply(UID, reply.id))!.sentAt).toBeTruthy()
  })

  it('mislukt met reden', async () => {
    const { deps, auth, reply, repo } = await approved()
    await call(deps, 'POST', `/replies/${reply.id}/result`, { status: 'failed', error: 'Niet ingelogd bij Teams' }, auth)
    expect((await repo.getReply(UID, reply.id))!).toMatchObject({ status: 'failed', error: 'Niet ingelogd bij Teams' })
  })

  it('een open antwoord kan het script niet versturen', async () => {
    const { deps, auth, repo } = await approved()
    const open = (await repo.listReplies(UID)).find((r) => r.status === 'open')!
    expect((await call(deps, 'POST', `/replies/${open.id}/result`, { status: 'sending' }, auth)).status).toBe(409)
  })
})

describe('antwoorden: Google Chat versturen', () => {
  async function gchat() {
    const ctx = await withToken()
    const sent: unknown[] = []
    ctx.deps.google = { sendChat: async (...args: unknown[]) => void sent.push(args) } as unknown as GoogleService
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ channel: 'gchat', externalId: 'spaces/A/threads/B', target: { space: 'spaces/A', thread: 'spaces/A/threads/B' } })] }, ctx.auth)
    const [reply] = await ctx.repo.listReplies(UID)
    return { ...ctx, reply, sent }
  }

  it('alleen vanuit de app (ID-token), nooit met het token van Claude', async () => {
    const { deps, auth, reply, sent } = await gchat()
    const res = await call(deps, 'POST', `/replies/${reply.id}/send`, { text: 'Hoi' }, auth)
    expect(res.status).toBe(403)
    expect(sent).toEqual([])
  })

  it('verstuurt in de juiste thread met de tekst uit de app', async () => {
    const { deps, reply, sent } = await gchat()
    const res = await call(deps, 'POST', `/replies/${reply.id}/send`, { text: 'Donderdag 10:00' })
    expect(res.status).toBe(200)
    expect(sent).toEqual([[UID, 'spaces/A', 'Donderdag 10:00', 'spaces/A/threads/B']])
  })
})

describe('antwoorden: Airtable-reactie versturen', () => {
  it('plaatst een antwoord in de draad, alleen vanuit de app', async () => {
    const ctx = await withToken()
    const calls: { url: string; body: unknown }[] = []
    ctx.deps.airtableToken = () => 'pat-test'
    ctx.deps.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const target = { baseId: 'appAAAAAAAAAAAAAA', tableId: 'tblBBBBBBBBBBBBBB', recordId: 'recCCCCCCCCCCCCCC', parentCommentId: 'comDDDDDDDDDDDDDD' }
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ channel: 'airtable', externalId: 'airtable:comDDDDDDDDDDDDDD', target })] }, ctx.auth)
    const [reply] = await ctx.repo.listReplies(UID)
    expect((await call(ctx.deps, 'POST', `/replies/${reply.id}/send`, { text: 'Klopt' }, ctx.auth)).status).toBe(403)
    expect((await call(ctx.deps, 'POST', `/replies/${reply.id}/send`, { text: 'Klopt' })).status).toBe(200)
    expect(calls).toEqual([{ url: 'https://api.airtable.com/v0/appAAAAAAAAAAAAAA/tblBBBBBBBBBBBBBB/recCCCCCCCCCCCCCC/comments', body: { text: 'Klopt', parentCommentId: 'comDDDDDDDDDDDDDD' } }])
  })

  it('geeft een duidelijke melding als het token geen reacties mag plaatsen', async () => {
    const ctx = await withToken()
    ctx.deps.airtableToken = () => 'pat-test'
    ctx.deps.fetch = (async () => new Response(JSON.stringify({ error: { type: 'INVALID_PERMISSIONS' } }), { status: 403 })) as unknown as typeof fetch
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ channel: 'airtable', externalId: 'a2', target: { baseId: 'appAAAAAAAAAAAAAA', tableId: 'tblBBBBBBBBBBBBBB', recordId: 'recCCCCCCCCCCCCCC' } })] }, ctx.auth)
    const [reply] = await ctx.repo.listReplies(UID)
    const res = await call(ctx.deps, 'POST', `/replies/${reply.id}/send`, { text: 'x' })
    expect(res.status).toBe(502)
    expect(JSON.stringify(res.body)).toContain('data.recordComments:write')
  })
})

describe('antwoorden: emoji', () => {
  const queued = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    emoji: '👍',
    messageId: null,
    messageText: 'Wanneer kan het?',
    messageAuthor: 'Rick',
    messageAt: '2026-11-18T09:00:00Z',
    status: 'queued' as const,
    error: null,
    createdAt: '2026-11-18T10:00:00Z',
    doneAt: null,
    ...over,
  })

  async function withQueue(status: Reply['status'] = 'open') {
    const ctx = await withToken()
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming()] }, ctx.auth)
    const [reply] = await ctx.repo.listReplies(UID)
    await ctx.repo.saveReply(UID, { ...reply, status, reactionQueue: [queued('q1')] })
    return { ...ctx, reply }
  }

  it('Claude kan reacties en bericht-id meegeven; een ronde zonder reacties laat ze staan', async () => {
    const ctx = await withToken()
    const msg = { author: 'Rick', text: 'Wanneer kan het?', at: '2026-11-18T09:00:00Z', id: '1700000000.0001', reactions: [{ emoji: '👍', count: 2, mine: false }] }
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ messages: [msg] })] }, ctx.auth)
    // De scan van meldingsmails kent geen id en geen reacties.
    await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ messages: [{ author: 'Rick', text: 'Wanneer kan het?', at: '2026-11-18T09:00:00Z' }] })] }, ctx.auth)
    const [r] = await ctx.repo.listReplies(UID)
    expect(r.messages[0]).toMatchObject({ id: '1700000000.0001', reactions: [{ emoji: '👍', count: 2, mine: false }] })
  })

  it('verzendscript: wachtrij ophalen, ook van een afgehandelde kaart', async () => {
    const { deps, auth, reply } = await withQueue('dismissed')
    const res = await call(deps, 'GET', '/reactions', undefined, auth, { status: 'queued', channel: 'teams,slack' })
    const list = (res.body as { reactions: { replyId: string; reaction: { id: string } }[] }).reactions
    expect(list.map((x) => [x.replyId, x.reaction.id])).toEqual([[reply.id, 'q1']])
  })

  it('wachtrijen lezen alleen kaarten waar iets klaarstaat, nooit de hele verzameling', async () => {
    const { deps, auth, reply, repo } = await withQueue('approved')
    const all = vi.spyOn(repo, 'listReplies')
    const found = vi.spyOn(repo, 'listRepliesWithReactions')
    await call(deps, 'GET', '/replies', undefined, auth, { status: 'approved', channel: 'teams,slack' })
    await call(deps, 'GET', '/reactions', undefined, auth, { status: 'queued', channel: 'teams,slack' })
    expect(all.mock.calls).toEqual([[UID, ['approved']]])
    expect(found.mock.calls).toEqual([[UID, ['queued']]])
    // na het zetten van de emoji komt de kaart niet meer mee
    await call(deps, 'POST', `/replies/${reply.id}/reactions/q1/result`, { status: 'sending' }, auth)
    expect(await repo.listRepliesWithReactions(UID, ['queued'])).toEqual([])
    expect(await repo.listRepliesWithReactions(UID, ['sending'])).toHaveLength(1)
  })

  it('repareert het zoekveld van een kaart die een oude app-versie schreef', async () => {
    const { repo, reply } = await withQueue()
    const raw = (repo as unknown as { list(m: unknown, uid: string): Reply[]; replies: unknown }).list((repo as unknown as { replies: unknown }).replies, UID)
    delete raw.find((r) => r.id === reply.id)!.reactionStatuses
    expect(await repo.listRepliesWithReactions(UID, ['queued'])).toEqual([])
    expect(await repo.repairReactionStatuses(UID, await repo.listReplies(UID))).toBe(1)
    expect(await repo.listRepliesWithReactions(UID, ['queued'])).toHaveLength(1)
    expect(await repo.repairReactionStatuses(UID, await repo.listReplies(UID))).toBe(0)
  })

  it('verzendscript: wachtend → bezig → gezet; de emoji komt onder het bericht', async () => {
    const { deps, auth, reply, repo } = await withQueue()
    const path = `/replies/${reply.id}/reactions/q1/result`
    expect((await call(deps, 'POST', path, { status: 'sent' }, auth)).status).toBe(409)
    expect((await call(deps, 'POST', path, { status: 'sending' }, auth)).status).toBe(200)
    expect((await call(deps, 'POST', path, { status: 'sent' }, auth)).status).toBe(200)
    const r = (await repo.getReply(UID, reply.id))!
    expect(r.reactionQueue![0]).toMatchObject({ status: 'sent', error: null })
    expect(r.messages[0].reactions).toEqual([{ emoji: '👍', count: 1, mine: true }])
    expect(r.updatedAt).toBe(reply.updatedAt)
    expect((await call(deps, 'POST', `/replies/${reply.id}/reactions/bestaat-niet/result`, { status: 'sending' }, auth)).status).toBe(404)
  })

  it('mislukt op een afgehandelde kaart: kaart gaat weer open met de reden', async () => {
    const { deps, auth, reply, repo } = await withQueue('dismissed')
    await call(deps, 'POST', `/replies/${reply.id}/reactions/q1/result`, { status: 'failed', error: 'Emoji-knop niet gevonden' }, auth)
    const r = (await repo.getReply(UID, reply.id))!
    expect(r.status).toBe('open')
    expect(r.reactionQueue![0]).toMatchObject({ status: 'failed', error: 'Emoji-knop niet gevonden' })
  })

  describe('Google Chat', () => {
    async function gchat() {
      const ctx = await withToken()
      const reacted: unknown[] = []
      ctx.deps.google = { reactChat: async (...args: unknown[]) => void reacted.push(args) } as unknown as GoogleService
      await call(ctx.deps, 'POST', '/replies', { replies: [incoming({ channel: 'gchat', externalId: 'spaces/A', target: { space: 'spaces/A' } })] }, ctx.auth)
      const [reply] = await ctx.repo.listReplies(UID)
      return { ...ctx, reply, reacted }
    }

    it('alleen vanuit de app, en alleen op een bericht uit dit gesprek', async () => {
      const { deps, auth, reply, reacted } = await gchat()
      const path = `/replies/${reply.id}/react`
      expect((await call(deps, 'POST', path, { messageId: 'spaces/A/messages/m1', emoji: '👍' }, auth)).status).toBe(403)
      expect((await call(deps, 'POST', path, { messageId: 'spaces/ANDER/messages/m1', emoji: '👍' })).status).toBe(400)
      expect((await call(deps, 'POST', path, { messageId: 'spaces/A/messages/m1', emoji: '🎉' })).status).toBe(200)
      expect(reacted).toEqual([[UID, 'spaces/A/messages/m1', '🎉']])
    })

    it('Teams en Slack gaan niet via de server', async () => {
      const ctx = await withToken()
      await call(ctx.deps, 'POST', '/replies', { replies: [incoming()] }, ctx.auth)
      const [reply] = await ctx.repo.listReplies(UID)
      expect((await call(ctx.deps, 'POST', `/replies/${reply.id}/react`, { messageId: 'spaces/A/messages/m1', emoji: '👍' })).status).toBe(400)
    })
  })
})

describe('Google Chat-API: emoji', () => {
  it('409 (staat er al) telt als gelukt; een andere fout niet', async () => {
    const { createGoogleApi } = await import('../src/googleApi')
    const calls: string[] = []
    const ok409 = createGoogleApi('t', (async (url: string) => {
      calls.push(url)
      return new Response(JSON.stringify({ error: { message: 'exists' } }), { status: 409 })
    }) as typeof fetch)
    await expect(ok409.createReaction('spaces/A/messages/m1', '👍')).resolves.toBeUndefined()
    expect(calls).toEqual(['https://chat.googleapis.com/v1/spaces/A/messages/m1/reactions'])
    const bad = createGoogleApi('t', (async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 403 })) as typeof fetch)
    await expect(bad.createReaction('spaces/A/messages/m1', '👍')).rejects.toThrow(/weigerde de emoji/)
  })
})
