import { describe, expect, it } from 'vitest'
import { createQueue } from './queue'

/** Taken die pas klaar zijn als de test dat zegt; `begun` is de volgorde waarin ze starten. */
function setup(max: number, maxLow: number) {
  const q = createQueue(max, maxLow), begun: string[] = [], end: Record<string, () => void> = {}
  const add = (name: string, o = {}) => q.run(() => { begun.push(name); return new Promise<void>((r) => { end[name] = r }) }, o)
  return { q, begun, end, add }
}
const tick = () => new Promise((r) => setTimeout(r))

describe('rij voor Gmail-verzoeken', () => {
  it('houdt plek vrij voor een klik terwijl achtergrondwerk loopt', () => {
    const { begun, add } = setup(4, 2)
    for (const n of ['a', 'b', 'c']) void add(n, { low: true })
    void add('klik')
    expect(begun).toEqual(['a', 'b', 'klik'])
  })

  it('laat gewoon werk voorgaan op wachtend achtergrondwerk', async () => {
    const { begun, end, add } = setup(1, 1)
    void add('eerste'); void add('laag', { low: true }); void add('klik')
    end.eerste(); await tick()
    expect(begun).toEqual(['eerste', 'klik'])
    end.klik(); await tick()
    expect(begun).toEqual(['eerste', 'klik', 'laag'])
  })

  it('geeft wachtend werk alsnog voorrang', () => {
    const { q, begun, add } = setup(3, 1)
    void add('a', { low: true }); void add('b', { low: true }); void add('c', { low: true, tag: 'c' })
    q.promote('c')
    expect(begun).toEqual(['a', 'c'])
  })

  it('zet een geopende mail vooraan', async () => {
    const { begun, end, add } = setup(1, 1)
    void add('a'); void add('b'); void add('mail', { first: true })
    end.a(); await tick()
    expect(begun).toEqual(['a', 'mail'])
  })

  it('gaat door na een fout', async () => {
    const q = createQueue(1, 1)
    await expect(q.run(() => Promise.reject(new Error('stuk')))).rejects.toThrow('stuk')
    await expect(q.run(() => Promise.resolve(1))).resolves.toBe(1)
  })
})
