import { describe, expect, it } from 'vitest'
import { UID, call, personalToken, setup } from './helpers'

const url = 'claude://code/continue?session=local_1'

describe('inlogbalk', () => {
  it('zet de balk aan met een link en weer uit', async () => {
    const { deps, repo } = setup()
    const headers = { authorization: `Bearer ${await personalToken(repo)}` }
    expect((await call(deps, 'POST', '/api/logins', { id: 'teams-cc', status: 'needed', url }, headers)).status).toBe(200)
    expect(repo.logins.get(UID)).toMatchObject([{ id: 'teams-cc', label: 'Teams Customer Collective', status: 'needed', url }])
    await call(deps, 'POST', '/api/logins', { id: 'teams-cc', status: 'ok' }, headers)
    expect(repo.logins.get(UID)).toMatchObject([{ id: 'teams-cc', status: 'ok', url: '' }])
  })
  it('weigert een onbekende inlog, een vreemde link en een aanroep zonder sleutel', async () => {
    const { deps, repo } = setup()
    for (const id of ['iets-anders', 'constructor']) expect((await call(deps, 'POST', '/api/logins', { id, status: 'needed' })).status).toBe(400)
    expect((await call(deps, 'POST', '/api/logins', { id: 'teams-cc', status: 'needed', url: 'https://nep.nl' })).status).toBe(400)
    expect((await call(deps, 'POST', '/api/logins', { id: 'teams-cc', status: 'needed' }, {})).status).toBe(401)
    expect(repo.logins.get(UID) ?? []).toEqual([])
  })
})
