import { describe, expect, it } from 'vitest'
import type { Reply, ReplyMessage } from '../model/types'
import { canLoadOlder, mergeOlder, sampleOlder } from './chatOlder'

const m = (id: string | undefined, text: string, at: string | null = '2026-11-23T10:00:00.000Z'): ReplyMessage => ({ author: 'Mark', text, at, ...(id ? { id } : {}) })
const card = (over: Partial<Pick<Reply, 'channel' | 'target' | 'messages'>> = {}) => ({ channel: 'gchat' as const, target: { space: 'spaces/A' }, messages: [m('spaces/A/messages/1', 'hoi')], ...over })

describe('eerdere berichten laden', () => {
  it('kan alleen bij Google Chat, met een space en een tijd op het oudste bericht', () => {
    expect(canLoadOlder(card())).toBe(true)
    expect(canLoadOlder(card({ channel: 'teams' }))).toBe(false)
    expect(canLoadOlder(card({ target: {} }))).toBe(false)
    expect(canLoadOlder(card({ messages: [] }))).toBe(false)
    expect(canLoadOlder(card({ messages: [m('x', 'hoi', null)] }))).toBe(false)
  })

  it('zet de nieuwe berichten vooraan en laat dubbele weg', () => {
    const onCard = [m('c1', 'op de kaart')]
    const older = [m('o1', 'eerder geladen')]
    const merged = mergeOlder([m('n1', 'nieuw'), m('o1', 'dubbel'), m('c1', 'dubbel'), m(undefined, 'zonder id')], older, onCard)
    expect(merged.map((x) => x.text)).toEqual(['nieuw', 'zonder id', 'eerder geladen'])
  })

  it('testmodus: twee keer berichten, daarna het begin van het gesprek', () => {
    const reply = { who: 'Mark', title: 'Keesing-team', messages: [m('c1', 'hoi')] }
    const one = sampleOlder(reply, reply.messages[0].at!)
    expect(one.messages).toHaveLength(3)
    expect(one.more).toBe(true)
    expect(one.messages.at(-1)!.mine).toBe(true)
    expect(Date.parse(one.messages.at(-1)!.at!)).toBeLessThan(Date.parse(reply.messages[0].at!))
    const two = sampleOlder(reply, one.messages[0].at!)
    expect(two.more).toBe(false)
    expect(mergeOlder(two.messages, one.messages, reply.messages)).toHaveLength(6)
  })
})
