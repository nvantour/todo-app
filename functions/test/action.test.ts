import { describe, expect, it } from 'vitest'
import { actionKey } from '../../src/data/replies'
import { UID, call, personalToken, setup } from './helpers'

// Een nagemaakte Airtable: twee tabellen met een keuzeveld Status, een datum en een formule, en twee records.
const BASE = 'appAAAAAAAAAAAAAA'
const EXP = 'tblEXPERIMENTS000'
const IDEAS = 'tblIDEAS000000000'
const EXP_REC = 'recEXPERIMENT0001'
const IDEA_REC = 'recIDEA0000000001'

function fakeAirtable(over: { patchFails?: string } = {}) {
  const records: Record<string, Record<string, unknown>> = {
    [EXP_REC]: { Name: 'ID87 | Switch position', Status: 'Development', 'Go-live': '2027-01-12' },
    [IDEA_REC]: { Name: 'ID87 | Switch position', Status: 'In experiment flow' },
  }
  const tables = [
    { id: EXP, name: 'Experiments', fields: [{ id: 'f1', name: 'Status', type: 'singleSelect', options: { choices: [{ name: 'Development' }, { name: 'On hold' }] } }, { id: 'f2', name: 'Go-live', type: 'date' }, { id: 'f3', name: 'Days live', type: 'formula' }] },
    { id: IDEAS, name: 'Test ideas', fields: [{ id: 'f4', name: 'Status', type: 'singleSelect', options: { choices: [{ name: 'In experiment flow' }, { name: 'A/B test backlog' }] } }] },
  ]
  const writes: { record: string; fields: unknown }[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith(`/meta/bases/${BASE}/tables`)) return new Response(JSON.stringify({ tables }), { status: 200 })
    const rec = u.split('/').at(-1) as string
    if (!records[rec]) return new Response('{}', { status: 404 })
    if (init?.method === 'PATCH') {
      if (over.patchFails === rec) return new Response(JSON.stringify({ error: { type: 'INVALID_MULTIPLE_CHOICE_OPTIONS', message: 'Insufficient permissions to create new select option' } }), { status: 422 })
      const { fields } = JSON.parse(String(init.body)) as { fields: Record<string, unknown> }
      writes.push({ record: rec, fields })
      Object.assign(records[rec], fields)
    }
    return new Response(JSON.stringify({ id: rec, fields: records[rec] }), { status: 200 })
  }) as typeof fetch
  return { records, writes, fetchImpl }
}

const expStep = { baseId: BASE, tableId: EXP, recordId: EXP_REC, record: 'ID87', field: 'Status', from: 'Development', to: 'On hold' }
const ideaStep = { baseId: BASE, tableId: IDEAS, recordId: IDEA_REC, record: 'Idee ID87', field: 'Status', from: 'In experiment flow', to: 'A/B test backlog' }

const incoming = (steps: object[], over: Record<string, unknown> = {}) => ({
  channel: 'airtable',
  externalId: 'airtable:recEXPERIMENT0001:comDDDDDDDDDDDDDD',
  title: 'ID87 | Switch position',
  who: 'Yuran',
  target: { baseId: BASE, tableId: 'tblBBBBBBBBBBBBBB', recordId: 'recCCCCCCCCCCCCCC' },
  messages: [{ author: 'Yuran', text: 'Can you move it back to Test ideas?', at: '2026-12-18T09:00:00Z' }],
  draft: 'Done, moved it back.',
  action: { label: 'Terugzetten naar Test ideas', steps },
  ...over,
})

async function card(steps: object[] = [expStep, ideaStep], at: Parameters<typeof fakeAirtable>[0] = {}) {
  const ctx = setup()
  const auth = { authorization: `Bearer ${await personalToken(ctx.repo)}` }
  const air = fakeAirtable(at)
  ctx.deps.airtableToken = () => 'pat-test'
  ctx.deps.fetch = air.fetchImpl
  const saved = await call(ctx.deps, 'POST', '/replies', { replies: [incoming(steps)] }, auth)
  const [reply] = await ctx.repo.listReplies(UID)
  const key = reply?.action ? actionKey(reply.action) : ''
  const run = (k = key, a?: typeof auth) => call(ctx.deps, 'POST', `/replies/${reply.id}/action`, { key: k }, a)
  const now = async () => (await ctx.repo.getReply(UID, reply.id))?.action
  return { ...ctx, auth, air, saved, reply, key, run, now }
}

describe('antwoorden: actie in Airtable', () => {
  it('Claude kan een actie alleen voorstellen; uitvoeren kan alleen de app', async () => {
    const c = await card()
    expect(c.reply.action).toMatchObject({ status: 'proposed', label: 'Terugzetten naar Test ideas' })
    const res = await c.run(c.key, c.auth)
    expect(res.status).toBe(403)
    expect(c.air.writes).toEqual([])
    expect((await c.now())?.status).toBe('proposed')
  })

  it('controleert eerst, schrijft dan stap voor stap en leest het na', async () => {
    const c = await card()
    const res = await c.run()
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ done: true, stepsDone: 2 })
    expect(c.air.writes).toEqual([
      { record: EXP_REC, fields: { Status: 'On hold' } },
      { record: IDEA_REC, fields: { Status: 'A/B test backlog' } },
    ])
    expect(await c.now()).toMatchObject({ status: 'done', stepsDone: 2, error: null })
    // nog een keer: al gedaan, er wordt niets meer geschreven
    expect((await c.run()).body).toEqual({ done: true, stepsDone: 2 })
    expect(c.air.writes).toHaveLength(2)
  })

  it('de waarde is intussen veranderd: er wordt niets gewijzigd, ook de andere stap niet', async () => {
    const c = await card()
    c.air.records[IDEA_REC].Status = 'A/B test backlog'
    c.air.records[EXP_REC].Status = 'Live'
    const res = await c.run()
    expect(res.body).toMatchObject({ done: false, stepsDone: 0 })
    expect(JSON.stringify(res.body)).toContain('staat nu op \\"Live\\", niet op \\"Development\\"')
    expect(c.air.writes).toEqual([])
    expect(await c.now()).toMatchObject({ status: 'failed' })
  })

  it('een stap die al goed staat telt als gedaan en wordt niet opnieuw geschreven', async () => {
    const c = await card()
    c.air.records[EXP_REC].Status = 'On hold'
    expect((await c.run()).body).toEqual({ done: true, stepsDone: 2 })
    expect(c.air.writes).toEqual([{ record: IDEA_REC, fields: { Status: 'A/B test backlog' } }])
  })

  it('weigert vooraf: onbekende keuze, onbekend veld, formule, geen datum, onbekend record', async () => {
    const bad = [
      [{ ...expStep, to: 'Test ideas' }, 'is geen keuze van het veld'],
      [{ ...expStep, field: 'Staat' }, 'bestaat niet in Experiments'],
      [{ ...expStep, field: 'Days live', from: '', to: '3' }, 'kan hier niet gewijzigd worden'],
      [{ ...expStep, field: 'Go-live', from: '2027-01-12', to: '12 jan' }, 'is geen datum'],
      [{ ...expStep, recordId: 'recBESTAATNIET001' }, 'niet gevonden'],
    ] as const
    for (const [step, why] of bad) {
      // de goede stap staat vooraan: ook die mag dan niet geschreven worden
      const c = await card([ideaStep, step])
      const res = await c.run()
      expect(JSON.stringify(res.body), why).toContain(why)
      expect(res.body).toMatchObject({ done: false, stepsDone: 0 })
      expect(c.air.writes, why).toEqual([])
    }
  })

  it('een datum wijzigen kan', async () => {
    const c = await card([{ ...expStep, field: 'Go-live', from: '2027-01-12', to: '2027-01-19' }])
    expect((await c.run()).body).toEqual({ done: true, stepsDone: 1 })
    expect(c.air.records[EXP_REC]['Go-live']).toBe('2027-01-19')
  })

  it('Airtable weigert de tweede stap: stopt, en zegt dat de eerste wel is uitgevoerd', async () => {
    const c = await card([expStep, ideaStep], { patchFails: IDEA_REC })
    const res = await c.run()
    expect(res.body).toMatchObject({ done: false, stepsDone: 1 })
    expect(JSON.stringify(res.body)).toContain('De eerste stap is wel uitgevoerd')
    expect(await c.now()).toMatchObject({ status: 'failed', stepsDone: 1 })
    // opnieuw proberen mag: de eerste stap staat al goed en wordt niet nog eens geschreven
    c.air.writes.length = 0
    await c.run()
    expect(c.air.writes).toEqual([])
  })

  it('voert alleen uit wat Nino aanvinkte: is de actie intussen vervangen, dan gebeurt er niets', async () => {
    const c = await card([expStep])
    await call(c.deps, 'POST', '/replies', { replies: [incoming([ideaStep])] }, c.auth)
    const res = await c.run()
    expect(res.status).toBe(409)
    expect(c.air.writes).toEqual([])
    expect((await c.now())?.status).toBe('proposed')
  })

  it('in de base van Mantel wordt nooit iets voorgesteld of gewijzigd', async () => {
    const c = await card([{ ...expStep, baseId: 'appNPjTIzRiMUhZ0M' }])
    expect(c.saved.status).toBe(400)
    expect(await c.repo.listReplies(UID)).toEqual([])
  })

  it('een veld leegmaken en meer dan vier stappen worden niet aangenomen', async () => {
    expect((await card([{ ...expStep, to: '' }])).saved.status).toBe(400)
    expect((await card([expStep, expStep, expStep, expStep, expStep])).saved.status).toBe(400)
  })
})

describe('antwoorden: opdracht aan Claude', () => {
  it('Claude ziet de open opdracht, en zijn voorstel beantwoordt hem; uitvoeren kan pas daarna', async () => {
    const c = await card([expStep])
    await c.repo.saveReply(UID, { ...c.reply, order: { text: 'Zet alleen het idee terug', at: '2026-12-20T10:00:00Z' } })
    expect((await c.run()).status).toBe(400)
    expect(c.air.writes).toEqual([])
    const list = await call(c.deps, 'GET', '/replies', undefined, c.auth)
    expect(JSON.stringify(list.body)).toContain('Zet alleen het idee terug')

    await call(c.deps, 'POST', '/replies', { replies: [incoming([ideaStep])] }, c.auth)
    const after = await c.repo.getReply(UID, c.reply.id)
    expect(after?.order?.answeredAt).toBeTruthy()
    expect(after?.action).toMatchObject({ status: 'proposed', steps: [ideaStep] })
  })

  it('kan Claude er geen actie van maken, dan staat de uitleg op de kaart en vervalt het oude voorstel', async () => {
    const c = await card([expStep])
    await c.repo.saveReply(UID, { ...c.reply, order: { text: 'Maak een nieuw testidee aan', at: '2026-12-20T10:00:00Z' } })
    const { action: _a, ...noAction } = incoming([])
    void _a
    await call(c.deps, 'POST', '/replies', { replies: [{ ...noAction, orderNote: 'Een record aanmaken kan hier niet. Doe dit in Claude zelf.' }] }, c.auth)
    const after = await c.repo.getReply(UID, c.reply.id)
    expect(after?.order).toMatchObject({ note: 'Een record aanmaken kan hier niet. Doe dit in Claude zelf.' })
    expect(after?.action ?? null).toBeNull()
  })
})
