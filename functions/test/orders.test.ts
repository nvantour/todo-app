import { beforeEach, describe, expect, it } from 'vitest'
import type { Reply } from '../../src/model/types'
import { normalizeReply } from '../../src/data/replies'
import { GoogleService, sameName } from '../src/google'
import { GOOGLE_SCOPES } from '../src/googleAuth'
import { NOW, UID, call, personalToken, setup } from './helpers'

const SPACE = 'spaces/dmB'
const order = { text: 'Vraag Collega B hoe dit kan', at: '2026-11-18T09:00:00Z' }
const side = { to: 'Collega B', space: SPACE, text: 'Weet jij hoe dit kan?' }

async function card(over: Partial<Reply> = {}) {
  const ctx = setup()
  const sent: { url: string; body: unknown }[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url)
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if (u.includes('oauth2')) return ok({ access_token: 'a', expires_in: 3600 })
    if (init?.method === 'POST') {
      sent.push({ url: u, body: JSON.parse(String(init.body)) })
      return ok({ name: 'x' })
    }
    if (u.includes('/members')) return ok({ memberships: [{ member: { name: 'users/me', displayName: 'Nino' } }, { member: { name: 'users/2', displayName: 'Collega B' } }] })
    return ok({ spaces: [{ name: SPACE, spaceType: 'DIRECT_MESSAGE' }] })
  }) as typeof fetch
  await ctx.repo.saveGoogle({ uid: UID, email: 'nino@example.com', googleId: 'me', refreshToken: 'r', scopes: [...GOOGLE_SCOPES], connectedAt: NOW.toISOString() })
  ctx.deps.google = new GoogleService({ repo: ctx.repo, config: () => ({ clientId: 'c', clientSecret: 's' }), fetch: fetchImpl, now: () => NOW })
  await ctx.repo.saveReply(UID, normalizeReply('r1', { channel: 'gchat', title: 'DM A', draft: 'Eigen tekst', draftEdited: true, target: { space: 'spaces/dmA' }, order, ...over }))
  const auth = { authorization: `Bearer ${await personalToken(ctx.repo)}` }
  const now = async () => (await ctx.repo.getReply(UID, 'r1'))!
  return { ...ctx, sent, auth, now }
}

describe('opdracht aan Claude', () => {
  let c: Awaited<ReturnType<typeof card>>
  beforeEach(async () => {
    c = await card()
  })

  it('staat in de wachtrij tot Claude antwoordt, zonder de tekst van het gesprek', async () => {
    expect((await call(c.deps, 'GET', '/orders', undefined, c.auth)).body).toEqual({ orders: [{ id: 'r1', title: 'DM A', at: order.at }] })
    await c.service.answerOrder(UID, 'r1', { side })
    expect((await call(c.deps, 'GET', '/orders', undefined, c.auth)).body).toEqual({ orders: [] })
    expect(await c.now()).toMatchObject({ draft: 'Eigen tekst', draftEdited: true, side: { ...side, status: 'proposed' }, orderOpen: false })
    expect(c.sent).toEqual([])
  })

  it('een herschreven antwoord vervangt de tekst; zonder opdracht kan Claude niets aanpassen', async () => {
    await c.service.answerOrder(UID, 'r1', { draft: 'Korter' })
    expect(await c.now()).toMatchObject({ draft: 'Korter', draftEdited: false })
    await expect(c.service.answerOrder(UID, 'r1', { draft: 'Nog iets' })).rejects.toMatchObject({ status: 409 })
    expect((await c.now()).draft).toBe('Korter')
  })

  it('een afgehandelde kaart staat niet meer in de wachtrij', async () => {
    await c.repo.saveReply(UID, { ...(await c.now()), status: 'dismissed' })
    expect(await c.service.listOrders(UID)).toEqual([])
  })

  it('versturen kan alleen de app, naar precies de getoonde persoon', async () => {
    await c.service.answerOrder(UID, 'r1', { side })
    const body = { text: 'Aangepast door Nino', space: SPACE }
    expect((await call(c.deps, 'POST', '/replies/r1/side', body, c.auth)).status).toBe(403)
    expect((await call(c.deps, 'POST', '/replies/r1/side', { ...body, space: 'spaces/anders' })).status).toBe(409)
    expect(c.sent).toEqual([])
    expect((await call(c.deps, 'POST', '/replies/r1/side', body)).status).toBe(200)
    expect(c.sent).toHaveLength(1)
    expect(c.sent[0].url).toContain(`${SPACE}/messages`)
    expect(c.sent[0].body).toEqual({ text: 'Aangepast door Nino' })
  })

  it('hoort de space bij iemand anders, dan gaat er niets weg', async () => {
    await c.service.answerOrder(UID, 'r1', { side: { ...side, to: 'Collega C' } })
    expect((await call(c.deps, 'POST', '/replies/r1/side', { text: 'x', space: SPACE })).status).toBe(409)
    expect(c.sent).toEqual([])
  })

  it('antwoord in Google Chat: @Naam gaat als echte tag weg, een onbekende naam houdt alles tegen', async () => {
    expect((await call(c.deps, 'POST', '/replies/r1/send', { text: 'Dank @Collega B!' })).status).toBe(200)
    expect(c.sent.map((x) => x.body)).toEqual([{ text: 'Dank <users/2>!' }])
    const res = await call(c.deps, 'POST', '/replies/r1/send', { text: '@Piet Puk kijk' })
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.body)).toContain('@Piet Puk')
    expect(c.sent).toHaveLength(1)
  })

  it('een verstuurd bericht gaat niet nog een keer', async () => {
    await c.repo.saveReply(UID, { ...(await c.now()), order: null, side: { ...side, status: 'sent' } })
    expect((await call(c.deps, 'POST', '/replies/r1/side', { text: 'x', space: SPACE })).status).toBe(409)
    expect(c.sent).toEqual([])
  })

  it('vergelijkt namen op hele woorden', () => {
    expect(sameName('Yuran', 'Yuran van den Bosch')).toBe(true)
    expect(sameName('Jan', 'Janneke Bos')).toBe(false)
    expect(sameName('', 'Yuran')).toBe(false)
  })
})
