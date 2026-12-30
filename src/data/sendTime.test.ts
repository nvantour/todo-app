import { describe, expect, it } from 'vitest'
import { localInput, sendChoices, sendMoment } from './sendTime'

// Woensdag 30 december 2026, 21:35 lokale tijd.
const wed = new Date(2026, 11, 30, 21, 35)
const local = (d: Date | null | undefined) => (d ? localInput(d) : d)

describe('verstuurmoment', () => {
  it('nu, morgen en maandag om 8:00', () => {
    expect(sendMoment('nu', '', wed)).toBeNull()
    expect(local(sendMoment('morgen', '', wed))).toBe('2026-12-31T08:00')
    expect(local(sendMoment('maandag', '', wed))).toBe('2027-01-04T08:00')
    expect(local(sendMoment('maandag', '', new Date(2027, 0, 4, 7, 0)))).toBe('2027-01-11T08:00')
  })
  it('eigen tijdstip moet geldig en in de toekomst zijn', () => {
    expect(local(sendMoment('anders', '2027-01-02T10:15', wed))).toBe('2027-01-02T10:15')
    expect(sendMoment('anders', '2026-12-30T10:00', wed)).toBeUndefined()
    expect(sendMoment('anders', '', wed)).toBeUndefined()
  })
  it('op zondag geen aparte keuze voor maandag', () => {
    expect(sendChoices(new Date(2027, 0, 3, 12)).map((c) => c.key)).toEqual(['nu', 'morgen', 'anders'])
  })
})
