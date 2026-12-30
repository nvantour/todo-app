import { describe, expect, it } from 'vitest'
import { withChatMentions } from '../src/chatMentions'

const members = [
  { name: 'users/11', displayName: 'Alexandros Kakakis' },
  { name: 'users/12', displayName: 'Lotte Reijmer' },
  { name: 'users/13' },
]
const run = (text: string) => {
  const asked: string[] = []
  return { asked, out: withChatMentions({ listMembers: async (s) => (asked.push(s), members) }, 'spaces/A', text) }
}

describe('@Naam wordt een echte tag in Google Chat', () => {
  it('leden van het gesprek, met volledige naam of voornaam, en @all', async () => {
    expect(await run('Top @Alexandros Kakakis, @Lotte kun jij kijken?').out).toBe('Top <users/11>, <users/12> kun jij kijken?')
    expect(await run('@all morgen vrij').out).toBe('<users/all> morgen vrij')
  })
  it('zonder @naam (of met een mailadres) worden de leden niet opgevraagd', async () => {
    const r = run('Mail nino@all.nl, dank!')
    expect(await r.out).toBe('Mail nino@all.nl, dank!')
    expect(r.asked).toEqual([])
  })
  it('niet in het gesprek: fout, dus er gaat niets weg', async () => {
    await expect(run('@Piet Puk kijk').out).rejects.toThrow('@Piet Puk')
  })
})
