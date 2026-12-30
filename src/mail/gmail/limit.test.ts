import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoAnswer, within } from './limit'
import { createQueue } from './queue'

const never = () => new Promise<never>(() => {})

describe('tijdslimiet op verzoeken', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('geeft het antwoord door als dat op tijd is', async () => {
    await expect(within(1000, async () => 'ok')).resolves.toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('geeft een gewone fout ongewijzigd door', async () => {
    await expect(within(1000, async () => { throw new Error('stuk') })).rejects.toThrow('stuk')
  })

  it('stopt met wachten en breekt het verzoek af', async () => {
    let signal: AbortSignal | undefined
    const p = expect(within(1000, (s) => { signal = s; return never() })).rejects.toBeInstanceOf(NoAnswer)
    await vi.advanceTimersByTimeAsync(1000)
    await p
    expect(signal?.aborted).toBe(true)
  })

  it('maakt de plek in de rij weer vrij', async () => {
    const q = createQueue(1, 1)
    const hangs = expect(q.run(() => within(1000, never))).rejects.toBeInstanceOf(NoAnswer)
    const after = q.run(async () => 'verder')
    await vi.advanceTimersByTimeAsync(1000)
    await hangs
    await expect(after).resolves.toBe('verder')
  })
})
