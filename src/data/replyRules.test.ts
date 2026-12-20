import { describe, expect, it } from 'vitest'
import type { Reply, ReplyLogEntry, ReplyRule } from '../model/types'
import { activeRules, buildReplyRule, logEntry, normalizeReplyRule, proposals, quietOn, recentLessons, setQuiet, weekScores } from './replyRules'
import { mergeReply } from './replies'

const STAMP = '2026-12-20T10:00:00.000Z'
const rule = (over: Partial<ReplyRule>): ReplyRule => ({ id: 'x', kind: 'rule', status: 'active', text: 't', source: 'nino', createdAt: STAMP, updatedAt: STAMP, ...over })

describe('regels', () => {
  it('splitst voorstellen, regels en lessen van deze week', () => {
    const rules = [
      rule({ id: 'a' }),
      rule({ id: 'b', status: 'proposed', source: 'claude' }),
      rule({ id: 'c', status: 'rejected' }),
      rule({ id: 'd', kind: 'lesson', createdAt: '2026-12-18T10:00:00.000Z' }),
      rule({ id: 'e', kind: 'lesson', createdAt: '2026-12-01T10:00:00.000Z' }),
      rule({ id: 'f', kind: 'lesson', status: 'rejected', createdAt: '2026-12-19T10:00:00.000Z' }),
    ]
    expect(activeRules(rules).map((r) => r.id)).toEqual(['a'])
    expect(proposals(rules).map((r) => r.id)).toEqual(['b'])
    expect(recentLessons(rules, Date.parse(STAMP)).map((r) => r.id)).toEqual(['d'])
  })

  it('bouwt een regel zonder lege velden', () => {
    const r = buildReplyRule({ text: '  Kort bij Marloes ', who: ' ' }, 'id1', STAMP)
    expect(r).toEqual({ id: 'id1', kind: 'rule', status: 'active', text: 'Kort bij Marloes', source: 'nino', createdAt: STAMP, updatedAt: STAMP })
  })

  it('stil archiveren: aan geldt vanaf het moment van aanzetten, uit houdt dat moment', () => {
    const on = setQuiet(undefined, 'newsletter', true, STAMP)
    expect(on).toMatchObject({ id: 'quiet-newsletter', kind: 'quiet', status: 'active', quiet: 'newsletter', updatedAt: STAMP })
    expect(quietOn([on], 'newsletter')).toBe(true)
    expect(quietOn([on], 'delivery')).toBe(false)
    const off = setQuiet(on, 'newsletter', false, '2026-12-21T10:00:00.000Z')
    expect(off.status).toBe('rejected')
    const again = setQuiet(off, 'newsletter', true, '2026-12-22T10:00:00.000Z')
    expect(again.updatedAt).toBe('2026-12-22T10:00:00.000Z')
  })

  it('leest een onvolledig document veilig in', () => {
    expect(normalizeReplyRule('q', { kind: 'quiet', quiet: 'app', status: 'active', text: 'x' })).toMatchObject({ id: 'q', kind: 'quiet', quiet: 'app', status: 'active', source: 'nino' })
    expect(normalizeReplyRule('z', { kind: 'raar', status: 'raar' })).toMatchObject({ kind: 'rule', status: 'active', text: '' })
  })
})

const reply = (over: Partial<Reply> = {}): Reply => ({
  id: 'r1',
  channel: 'mail',
  title: 'Planning',
  who: 'Lotte',
  projectId: null,
  url: null,
  target: {},
  externalId: 'gmail:1',
  messages: [],
  draft: 'Hoi Lotte, quick reminder: lukt vrijdag?',
  draftEdited: false,
  reason: '',
  status: 'open',
  error: null,
  approvedAt: null,
  sentAt: null,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
})

describe('meting', () => {
  it('ongewijzigd als de tekst gelijk is aan het concept van Claude (op spaties na)', () => {
    const r = reply({ claudeDraft: 'Hoi Lotte, lukt vrijdag?' })
    expect(logEntry(r, 'Hoi Lotte,  lukt vrijdag? ', 'l1', STAMP)).toMatchObject({ hadDraft: true, edited: false, who: 'Lotte', channel: 'mail' })
    expect(logEntry(r, 'Hoi Lotte, lukt vrijdag om 10?', 'l2', STAMP).edited).toBe(true)
  })

  it('zonder concept van Claude telt de kaart niet mee', () => {
    expect(logEntry(reply({ draftEdited: true }), 'Zelf geschreven', 'l3', STAMP)).toMatchObject({ hadDraft: false, edited: true })
  })

  it('rekent per week uit welk deel ongewijzigd ging, de huidige week laatst', () => {
    const entry = (at: string, edited: boolean, hadDraft = true): ReplyLogEntry => ({ id: at, replyId: 'r', channel: 'mail', who: '', at, hadDraft, edited, sent: '' })
    const now = new Date(2026, 11, 20, 12) // zondag 20 dec
    const log = [
      entry(new Date(2026, 11, 14, 9).toISOString(), false), // maandag deze week
      entry(new Date(2026, 11, 16, 9).toISOString(), true),
      entry(new Date(2026, 11, 17, 9).toISOString(), false),
      entry(new Date(2026, 11, 18, 9).toISOString(), false, false), // geen concept: telt niet
      entry(new Date(2026, 11, 10, 9).toISOString(), true), // vorige week
    ]
    const weeks = weekScores(log, now, 3)
    expect(weeks.map((w) => w.label)).toEqual(['30 nov', '7 dec', '14 dec'])
    expect(weeks.map((w) => [w.total, w.unchanged, w.pct])).toEqual([
      [0, 0, null],
      [1, 0, 0],
      [3, 2, 67],
    ])
  })
})

describe('concept van Claude bewaren', () => {
  const input = { channel: 'mail' as const, externalId: 'gmail:1', title: 'Planning', who: 'Lotte', target: {}, messages: [{ author: 'Lotte', text: 'Lukt vrijdag?', at: '2026-12-19T09:00:00.000Z' }], draft: 'Ja, vrijdag lukt.' }
  const id = () => 'n1'

  it('bij een nieuwe kaart en bij een nieuw concept, niet als Nino al aanpaste', () => {
    const created = mergeReply(undefined, input, STAMP, id).reply
    expect(created.claudeDraft).toBe('Ja, vrijdag lukt.')
    const scan = mergeReply(undefined, { ...input, draft: '' }, STAMP, id).reply
    expect(scan.claudeDraft).toBeUndefined()
    const filled = mergeReply(scan, input, STAMP, id).reply
    expect(filled.claudeDraft).toBe('Ja, vrijdag lukt.')
    const edited = { ...filled, draft: 'Vrijdag lukt, om 10?', draftEdited: true }
    const kept = mergeReply(edited, { ...input, draft: 'Iets anders' }, STAMP, id).reply
    expect(kept.draft).toBe('Vrijdag lukt, om 10?')
    expect(kept.claudeDraft).toBe('Ja, vrijdag lukt.')
  })
})
