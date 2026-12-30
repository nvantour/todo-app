import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Reply } from '../model/types'
import { normalizeReply } from './replies'

const h = vi.hoisted(() => ({ calls: [] as string[], replies: [] as Reply[], actionOk: true, sideOk: true }))

vi.mock('./store', () => ({
  store: { getSnapshot: () => ({ replies: h.replies }), updateReply: (id: string, p: object) => h.calls.push(`update:${id}:${JSON.stringify(p)}`) },
}))
vi.mock('./sendReply', () => ({
  approveReply: async (r: Reply, text: string, extra: { compose?: { mode: string; to?: string } }) => {
    h.calls.push(`send:${r.id}:${text}:${extra.compose ? `${extra.compose.mode}>${extra.compose.to}` : '-'}`)
  },
  scheduleReply: async (r: Reply, text: string, at: Date) => {
    h.calls.push(`plan:${r.id}:${text}:${at.toISOString()}`)
  },
  archiveMail: async (r: Reply) => {
    h.calls.push(`archive:${r.id}`)
  },
  dismissReply: (r: Reply, note: string) => h.calls.push(`dismiss:${r.id}:${note}`),
  taskFromReply: (r: Reply) => h.calls.push(`task:${r.id}`),
  sendSide: async (r: Reply, text: string) => {
    h.calls.push(`side:${r.id}:${text}`)
    return h.sideOk
  },
  runAction: async (r: Reply, key: string) => {
    h.calls.push(`action:${r.id}:${key}`)
    return h.actionOk
  },
}))

const { isChecked, laterAt, liveCard, resetBatchForTests, runBatch, setLater, startBatch, toggleCheck, undoBatch, useReplyBatch } = await import('./replyBatch')
void useReplyBatch

const card = (id: string, over: Partial<Reply> = {}) => normalizeReply(id, { channel: 'mail', status: 'open', draft: 'Hoi!', title: id, target: { threadId: id }, ...over })

beforeEach(() => {
  resetBatchForTests()
  h.calls.length = 0
  h.actionOk = true
  h.sideOk = true
  h.replies = [card('m1'), card('m2'), card('c1', { channel: 'teams' }), card('t1'), card('gone', { status: 'sent' })]
})
afterEach(() => vi.useRealTimers())

describe('vinkjes', () => {
  it('bericht aan iemand anders gaat eerst; mislukt het, dan gaat het antwoord niet weg', async () => {
    liveCard.side('m1', 'Weet jij dit?')
    toggleCheck('m1', 'side')
    toggleCheck('m1', 'send')
    await runBatch(['m1'])
    expect(h.calls).toEqual(['side:m1:Weet jij dit?', 'send:m1:Hoi!:-'])
    h.calls.length = 0
    h.sideOk = false
    toggleCheck('m1', 'side')
    toggleCheck('m1', 'send')
    await runBatch(['m1'])
    expect(h.calls).toEqual(['side:m1:Weet jij dit?'])
  })

  it('versturen en "geen antwoord nodig" sluiten elkaar uit; op je lijst kan erbij', () => {
    toggleCheck('m1', 'send')
    toggleCheck('m1', 'task')
    toggleCheck('m1', 'dismiss')
    expect(isChecked('m1', 'send')).toBe(false)
    expect(isChecked('m1', 'dismiss')).toBe(true)
    expect(isChecked('m1', 'task')).toBe(true)
    toggleCheck('m1', 'dismiss')
    expect(isChecked('m1', 'dismiss')).toBe(false)
  })

  it('verwerkt per kaart: doorsturen met de opties van de kaart, chat zonder antwoord, alleen een taak, en slaat dichte kaarten over', async () => {
    liveCard.compose('m1', { mode: 'fwd', to: 'femke@x.nl', cc: '', bcc: '' })
    liveCard.draft('m1', 'Ter info')
    toggleCheck('m1', 'send')
    toggleCheck('m2', 'dismiss')
    toggleCheck('c1', 'dismiss')
    toggleCheck('t1', 'task')
    toggleCheck('gone', 'send')
    await runBatch(['m1', 'm2', 'c1', 't1', 'gone'])
    expect(h.calls).toContain('send:m1:Ter info:fwd>femke@x.nl')
    expect(h.calls).toContain('archive:m2')
    expect(h.calls).toContain('dismiss:m2:gearchiveerd zonder antwoord')
    expect(h.calls).toContain('dismiss:c1:geen antwoord nodig')
    expect(h.calls).toContain('task:t1')
    expect(h.calls).toContain('dismiss:t1:taak gemaakt')
    expect(h.calls.some((c) => c.includes(':gone'))).toBe(false)
  })

  it('ingepland: alleen de antwoorden wachten, de rest gebeurt meteen', async () => {
    toggleCheck('m1', 'send')
    toggleCheck('c1', 'send')
    toggleCheck('m2', 'dismiss')
    await runBatch(['m1', 'c1', 'm2'], new Date('2026-12-31T07:00:00Z'))
    expect(h.calls).toContain('plan:m1:Hoi!:2026-12-31T07:00:00.000Z')
    expect(h.calls).toContain('plan:c1:Hoi!:2026-12-31T07:00:00.000Z')
    expect(h.calls).toContain('archive:m2')
    expect(h.calls.some((c) => c.startsWith('send:'))).toBe(false)
  })

  it('6 seconden om terug te draaien: ongedaan maken doet niets en laat de vinkjes staan', async () => {
    vi.useFakeTimers()
    toggleCheck('m1', 'send')
    startBatch()
    undoBatch() // dubbelklik: de tweede klik valt op Ongedaan maken en telt niet
    vi.advanceTimersByTime(3000)
    undoBatch()
    vi.advanceTimersByTime(10_000)
    expect(h.calls).toEqual([])
    expect(isChecked('m1', 'send')).toBe(true)
    vi.advanceTimersByTime(1000)
    startBatch()
    await vi.advanceTimersByTimeAsync(6000)
    expect(h.calls).toContain('send:m1:Hoi!:-')
    expect(isChecked('m1', 'send')).toBe(false)
  })
})

describe('herinner me', () => {
  it('altijd 9:00 op een werkdag', () => {
    const fri = new Date('2026-12-18T15:00:00')
    expect(laterAt('morgen', fri).toString()).toBe(new Date('2026-12-21T09:00:00').toString())
    expect(laterAt('twee', fri).toString()).toBe(new Date('2026-12-22T09:00:00').toString())
    expect(laterAt('maandag', new Date('2026-12-21T10:00:00')).toString()).toBe(new Date('2026-12-28T09:00:00').toString())
    expect(laterAt('week', new Date('2026-12-19T10:00:00')).toString()).toBe(new Date('2026-12-28T09:00:00').toString())
  })

  it('sluit versturen en geen-antwoord uit; zet de kaart weg met een moment', async () => {
    toggleCheck('m1', 'send')
    setLater('m1', 'morgen')
    expect(isChecked('m1', 'send')).toBe(false)
    expect(isChecked('m1', 'later')).toBe(true)
    await runBatch(['m1'])
    expect(h.calls.find((c) => c.startsWith('update:m1:'))).toMatch(/snoozeUntil/)
    expect(h.calls.some((c) => c.startsWith('send:m1') || c.startsWith('dismiss:m1'))).toBe(false)
  })
})

describe('actie in Airtable', () => {
  const air = () => card('a1', { channel: 'airtable', target: { baseId: 'appA', tableId: 'tblA', recordId: 'recA' } })

  it('gaat eerst; daarna pas versturen, met de vingerafdruk van wat was aangevinkt', async () => {
    h.replies = [air()]
    toggleCheck('a1', 'action', 'KEY-1')
    toggleCheck('a1', 'send')
    await runBatch(['a1'])
    expect(h.calls).toEqual(['action:a1:KEY-1', 'send:a1:Hoi!:-'])
  })

  it('mislukt de actie, dan wordt er niets verstuurd of afgehandeld', async () => {
    h.replies = [air(), card('m1')]
    h.actionOk = false
    toggleCheck('a1', 'action', 'KEY-1')
    toggleCheck('a1', 'send')
    toggleCheck('m1', 'send')
    await runBatch(['a1', 'm1'])
    expect(h.calls.filter((c) => c.startsWith('send:'))).toEqual(['send:m1:Hoi!:-'])
    expect(h.calls).toContain('action:a1:KEY-1')
  })

  it('zonder vingerafdruk gaat het vinkje niet aan; uitzetten ruimt hem op', () => {
    toggleCheck('a1', 'action')
    expect(isChecked('a1', 'action')).toBe(false)
    toggleCheck('a1', 'action', 'KEY-1')
    expect(isChecked('a1', 'action')).toBe(true)
    toggleCheck('a1', 'action')
    expect(isChecked('a1', 'action')).toBe(false)
  })

  it('kan samen met "geen antwoord nodig": eerst de actie, dan de kaart weg', async () => {
    h.replies = [air()]
    toggleCheck('a1', 'action', 'KEY-1')
    toggleCheck('a1', 'dismiss')
    await runBatch(['a1'])
    expect(h.calls).toEqual(['action:a1:KEY-1', 'dismiss:a1:geen antwoord nodig'])
  })
})
