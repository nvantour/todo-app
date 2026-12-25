import { beforeEach, describe, expect, it } from 'vitest'
import type { Thread } from './gmail/api'
import { clearThreads, drop, dropDraft, peek, put, ticket } from './threadStore'

const ME = 'nino@test.nl'
const thread = (id: string, draftId?: string) => ({ id, draft: draftId ? { id: draftId } : null }) as Thread
const keep = (id: string, draftId?: string) => put(ME, id, thread(id, draftId), ticket(ME, id))

beforeEach(clearThreads)

describe('onthouden threads', () => {
  it('geeft een bewaarde thread terug, per account', () => {
    keep('a')
    expect(peek(ME, 'a')?.thread.id).toBe('a')
    expect(peek('ander@test.nl', 'a')).toBeUndefined()
  })

  it('bewaart niets dat tijdens het ophalen gewijzigd is', () => {
    const t = ticket(ME, 'a')
    drop(ME, 'a')
    expect(put(ME, 'a', thread('a'), t)).toBe(false)
    expect(peek(ME, 'a')).toBeUndefined()
  })

  it('gooit alleen de thread van een verwijderd concept weg, en lopende ophalingen', () => {
    keep('a', 'd1'); keep('b')
    const t = ticket(ME, 'a')
    dropDraft('d1')
    expect(peek(ME, 'a')).toBeUndefined()
    expect(peek(ME, 'b')).toBeDefined()
    expect(put(ME, 'a', thread('a', 'd1'), t)).toBe(false)
  })

  it('bewaart er hooguit zestig; de oudste gaat eruit', () => {
    for (let i = 0; i < 61; i++) keep(`t${i}`)
    expect(peek(ME, 't0')).toBeUndefined()
    expect(peek(ME, 't60')).toBeDefined()
  })
})
