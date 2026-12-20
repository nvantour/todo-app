import { describe, expect, it } from 'vitest'
import { setQuiet } from '../../src/data/replyRules'
import { UID, setup } from './helpers'

describe('regels en stijl voor Claude', () => {
  it('lessen gelden meteen, voorstellen wachten op Nino; dezelfde tekst komt er niet twee keer in', async () => {
    const { service, repo } = setup()
    const r = await service.saveReplyLessons(UID, [
      { kind: 'lesson', text: 'Bij Marloes kort en zonder aanhef.', who: 'Marloes', basis: 'Je haalde "Hoi Marloes," weg' },
      { kind: 'proposal', text: 'Bij Lotte geen "quick reminder".', who: 'Lotte', basis: '2x geschrapt' },
      { kind: 'lesson', text: 'bij marloes kort en zonder aanhef' },
    ])
    expect(r).toEqual({ created: 2, skipped: 1 })
    const all = await repo.listReplyRules(UID)
    expect(all.find((x) => x.who === 'Marloes')).toMatchObject({ kind: 'lesson', status: 'active', source: 'claude' })
    expect(all.find((x) => x.who === 'Lotte')).toMatchObject({ kind: 'rule', status: 'proposed', source: 'claude' })

    await repo.saveReplyRule(UID, setQuiet(undefined, 'delivery', true, '2026-11-01T00:00:00Z'))
    const view = await service.replyRulesOverview(UID)
    expect(view.lessons.map((x) => x.who)).toEqual(['Marloes'])
    expect(view.proposed.map((x) => x.who)).toEqual(['Lotte'])
    expect(view.rules).toEqual([])
    expect(view.quiet).toEqual({ newsletter: false, delivery: true, app: false })

    // een afgewezen voorstel komt niet terug
    const lotte = all.find((x) => x.who === 'Lotte')!
    await repo.saveReplyRule(UID, { ...lotte, status: 'rejected' })
    expect((await service.saveReplyLessons(UID, [{ kind: 'proposal', text: 'Bij Lotte geen "quick reminder".' }])).skipped).toBe(1)
    expect((await service.replyRulesOverview(UID)).rejected.map((x) => x.who)).toEqual(['Lotte'])
  })

  it('logboek: alleen de laatste dagen, en met editedOnly alleen aangepaste concepten', async () => {
    const { service, repo } = setup({ now: new Date('2026-12-20T12:00:00Z') })
    const e = (id: string, at: string, edited: boolean, hadDraft = true) => ({ id, replyId: id, channel: 'mail' as const, who: 'Lotte', at, hadDraft, edited, sent: 'x' })
    repo.replyLog.set(UID, [e('a', '2026-12-19T10:00:00Z', true), e('b', '2026-12-18T10:00:00Z', false), e('c', '2026-12-01T10:00:00Z', true), e('d', '2026-12-19T11:00:00Z', true, false)])
    expect((await service.listReplyLog(UID, 7)).map((x) => x.id)).toEqual(['d', 'a', 'b'])
    expect((await service.listReplyLog(UID, 7, true)).map((x) => x.id)).toEqual(['a'])
  })
})
