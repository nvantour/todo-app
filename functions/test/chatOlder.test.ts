import { describe, expect, it } from 'vitest'
import { OLDER_PAGE, olderChatMessages } from '../src/chatScan'
import { createGoogleApi, type ChatMessage } from '../src/googleApi'
import type { GoogleService } from '../src/google'
import { UID, call, personalToken, setup } from './helpers'
import { ME, fakeGoogle } from './sources.helpers'

const SPACE = 'spaces/A'
const BEFORE = '2026-11-23T10:00:00.000Z'
const DAY = 86_400_000

/** Een bericht `hoursAgo` uur vóór BEFORE. */
const msg = (n: number, hoursAgo: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  name: `${SPACE}/messages/m${n}`,
  sender: { name: 'users/2002', displayName: 'Mark' },
  createTime: new Date(Date.parse(BEFORE) - hoursAgo * 3_600_000).toISOString(),
  text: `bericht ${n}`,
  ...over,
})

describe('eerdere berichten van een Chat-gesprek', () => {
  it('geeft de laatste berichten vóór het tijdstip, oudste eerst, en zegt dat er meer is', async () => {
    const all = Array.from({ length: 30 }, (_, i) => msg(i, 30 - i))
    const { api, between } = fakeGoogle({ messages: { [SPACE]: all } })
    const r = await olderChatMessages(api, { space: SPACE }, BEFORE, ME)
    expect(r.messages).toHaveLength(OLDER_PAGE)
    expect(r.messages[0].text).toBe('bericht 10')
    expect(r.messages.at(-1)).toMatchObject({ text: 'bericht 29', author: 'Mark', id: `${SPACE}/messages/m29` })
    expect(r.more).toBe(true)
    // Genoeg gevonden in de eerste twee weken: één aanroep.
    expect(between).toHaveLength(1)
    expect(between[0]).toMatchObject({ space: SPACE, beforeISO: BEFORE, thread: undefined })
  })

  it('het bericht op het tijdstip zelf en latere berichten komen niet mee', async () => {
    const { api } = fakeGoogle({ messages: { [SPACE]: [msg(1, 2), msg(2, 0), msg(3, -1)] } })
    const r = await olderChatMessages(api, { space: SPACE }, BEFORE, ME)
    expect(r.messages.map((m) => m.text)).toEqual(['bericht 1'])
  })

  it('zoekt verder terug als er weinig is, tot twee jaar, en zegt dan dat dit het begin is', async () => {
    const old = [msg(1, 24 * 400), msg(2, 24 * 60), msg(3, 24 * 5)]
    const { api, between } = fakeGoogle({ messages: { [SPACE]: old } })
    const r = await olderChatMessages(api, { space: SPACE }, BEFORE, ME)
    expect(r.messages.map((m) => m.text)).toEqual(['bericht 1', 'bericht 2', 'bericht 3'])
    expect(r.more).toBe(false)
    expect(between).toHaveLength(3)
    // De tijdvakken sluiten op elkaar aan: geen gat en geen overlap op de milliseconde.
    expect(Date.parse(between[1].beforeISO)).toBe(Date.parse(between[0].afterISO) + 1)
    expect(Date.parse(between[2].afterISO)).toBe(Date.parse(BEFORE) - 730 * DAY)
  })

  it('een bericht precies op de grens van twee tijdvakken komt één keer mee', async () => {
    const edge = msg(1, 24 * 14)
    const { api } = fakeGoogle({ messages: { [SPACE]: [edge] } })
    const r = await olderChatMessages(api, { space: SPACE }, BEFORE, ME)
    expect(r.messages.map((m) => m.id)).toEqual([edge.name])
  })

  it('niets gevonden: leeg, en er is niet meer', async () => {
    const { api } = fakeGoogle({ messages: { [SPACE]: [] } })
    expect(await olderChatMessages(api, { space: SPACE }, BEFORE, ME)).toEqual({ messages: [], more: false })
  })

  it('een kaart voor een thread leest alleen die thread', async () => {
    const thread = `${SPACE}/threads/T1`
    const { api, between } = fakeGoogle({ messages: { [SPACE]: [msg(1, 3, { thread: { name: thread } }), msg(2, 2, { thread: { name: `${SPACE}/threads/T2` } })] } })
    const r = await olderChatMessages(api, { space: SPACE, thread }, BEFORE, ME)
    expect(r.messages.map((m) => m.text)).toEqual(['bericht 1'])
    expect(between[0].thread).toBe(thread)
  })

  it('eigen berichten, verwijderde berichten, emoji en namen uit de ledenlijst', async () => {
    const { api, memberLookups } = fakeGoogle({
      messages: {
        [SPACE]: [
          msg(1, 5, { sender: { name: `users/${ME}`, displayName: 'Nino' } }),
          msg(2, 4, { deleteTime: '2026-11-23T07:00:00Z' }),
          msg(3, 3, { sender: { name: 'users/3003' }, emojiReactionSummaries: [{ emoji: { unicode: '👍' }, reactionCount: 2 }] }),
        ],
      },
      members: { [SPACE]: [{ name: 'users/3003', displayName: 'Lisa' }] },
    })
    const r = await olderChatMessages(api, { space: SPACE }, BEFORE, ME)
    expect(r.messages).toHaveLength(2)
    expect(r.messages[0]).toMatchObject({ author: 'Nino', mine: true })
    expect(r.messages[1]).toMatchObject({ author: 'Lisa', reactions: [{ emoji: '👍', count: 2 }] })
    expect(r.messages[1].mine).toBeUndefined()
    expect(memberLookups).toEqual([SPACE])
  })

  it('weigert een vreemde space, een thread uit een andere space en een ongeldig tijdstip', async () => {
    const { api, between } = fakeGoogle()
    await expect(olderChatMessages(api, {}, BEFORE, ME)).rejects.toMatchObject({ status: 400 })
    await expect(olderChatMessages(api, { space: 'spaces/A" OR createTime > "2000' }, BEFORE, ME)).rejects.toMatchObject({ status: 400 })
    await expect(olderChatMessages(api, { space: SPACE, thread: 'spaces/B/threads/T1' }, BEFORE, ME)).rejects.toMatchObject({ status: 400 })
    await expect(olderChatMessages(api, { space: SPACE, thread: `${SPACE}/threads/T1 AND x` }, BEFORE, ME)).rejects.toMatchObject({ status: 400 })
    await expect(olderChatMessages(api, { space: SPACE }, 'gisteren', ME)).rejects.toMatchObject({ status: 400 })
    expect(between).toEqual([])
  })
})

describe('Google Chat-API: berichten tussen twee tijdstippen', () => {
  it('vraagt het filter zoals de documentatie het voorschrijft', async () => {
    const urls: string[] = []
    const api = createGoogleApi('t', (async (url: string) => {
      urls.push(url)
      return new Response(JSON.stringify({ messages: [{ name: 'spaces/A/messages/m1' }] }), { status: 200 })
    }) as typeof fetch)
    const a = '2026-11-09T10:00:00.000Z'
    const b = '2026-11-23T10:00:00.000Z'
    expect(await api.listMessagesBetween(SPACE, a, b)).toEqual([{ name: 'spaces/A/messages/m1' }])
    await api.listMessagesBetween(SPACE, a, b, `${SPACE}/threads/T1`)
    const filters = urls.map((u) => new URL(u).searchParams.get('filter'))
    expect(new URL(urls[0]).pathname).toBe('/v1/spaces/A/messages')
    expect(filters[0]).toBe(`createTime > "${a}" AND createTime < "${b}"`)
    expect(filters[1]).toBe(`createTime > "${a}" AND createTime < "${b}" AND thread.name = spaces/A/threads/T1`)
  })
})

describe('GET /replies/:id/older', () => {
  async function gchat(over: Record<string, unknown> = {}) {
    const ctx = setup()
    const token = await personalToken(ctx.repo)
    const auth = { authorization: `Bearer ${token}` }
    const asked: unknown[] = []
    ctx.deps.google = {
      olderChat: async (...args: unknown[]) => {
        asked.push(args)
        return { messages: [{ author: 'Mark', text: 'eerder', at: '2026-11-22T09:00:00.000Z' }], more: false }
      },
    } as unknown as GoogleService
    const reply = { channel: 'gchat', externalId: 'spaces/A', title: 'Keesing-team', who: 'Mark', target: { space: 'spaces/A' }, messages: [{ author: 'Mark', text: 'Staat ID66 al live?', at: BEFORE }], draft: 'Nog niet.', reason: 'Mark vraagt iets.', ...over }
    const made = await call(ctx.deps, 'POST', '/replies', { replies: [reply] }, auth)
    if (made.status !== 200) throw new Error(JSON.stringify(made.body))
    const [saved] = await ctx.repo.listReplies(UID)
    return { ...ctx, auth, asked, saved }
  }

  it('alleen vanuit de app; geeft de berichten door en slaat niets op', async () => {
    const { deps, auth, asked, saved, repo } = await gchat({ target: { space: 'spaces/A', thread: 'spaces/A/threads/T1' } })
    const path = `/replies/${saved.id}/older`
    // Het token van Claude mag geen gesprekken teruglezen.
    expect((await call(deps, 'GET', path, undefined, auth, { before: BEFORE })).status).toBe(403)
    const res = await call(deps, 'GET', path, undefined, undefined, { before: BEFORE })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ messages: [{ author: 'Mark', text: 'eerder', at: '2026-11-22T09:00:00.000Z' }], more: false })
    expect(asked).toEqual([[UID, { space: 'spaces/A', thread: 'spaces/A/threads/T1' }, BEFORE]])
    expect((await repo.getReply(UID, saved.id))!.messages).toHaveLength(1)
  })

  it('alleen bij Google Chat, en alleen bij een bestaande kaart', async () => {
    const { deps, auth, asked, repo } = await gchat()
    await call(deps, 'POST', '/replies', { replies: [{ channel: 'teams', externalId: 'teams:1', title: 'CRO', who: 'Rick', target: { url: 'https://teams.microsoft.com/l/chat/1' }, messages: [{ author: 'Rick', text: 'Wanneer?', at: BEFORE }], draft: 'Donderdag.', reason: 'Rick vraagt iets.' }] }, auth)
    const teams = (await repo.listReplies(UID)).find((r) => r.channel === 'teams')!
    expect((await call(deps, 'GET', `/replies/${teams.id}/older`, undefined, undefined, { before: BEFORE })).status).toBe(400)
    expect((await call(deps, 'GET', '/replies/bestaat-niet/older', undefined, undefined, { before: BEFORE })).status).toBe(404)
    expect(asked).toEqual([])
  })

  it('zonder Google-koppeling op de server: nette fout', async () => {
    const { deps, saved } = await gchat()
    deps.google = undefined
    expect((await call(deps, 'GET', `/replies/${saved.id}/older`, undefined, undefined, { before: BEFORE })).status).toBeGreaterThanOrEqual(500)
  })
})
