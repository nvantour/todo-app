import { describe, expect, it } from 'vitest'
import { withAirtableMentions } from '../src/airtableMentions'
import { addMentions } from '../src/mentions'

const thread = [
  { id: 'usrSarp', name: 'Sarp İyicil' },
  { id: 'usrYentl', name: 'Yentl van Hees' },
  { id: 'usrLotteR', name: 'Lotte Reijmer' },
  { id: 'usrMaite', name: 'Maïté FREITAS' },
]
const base = [
  { id: 'usrYentl', name: 'yentl vanhees' },
  { id: 'usrLotteR', name: 'lotte reijmer' },
  { id: 'usrLotteC', name: 'lotte cornelissen' },
  { id: 'usrRuud', name: 'ruud van der veer' },
  { id: 'usrMax1', name: 'max meijer' },
  { id: 'usrMax2', name: 'max jansen' },
]
const tag = (t: string) => addMentions(t, [thread, base], (id) => `@[${id}]`)

describe('@Naam wordt een echte Airtable-tag', () => {
  it('volledige namen, met accenten, tussenvoegsels en tekst erachter', () => {
    expect(tag('Thanks @Sarp İyicil!\n\n@Yentl van Hees / @Maïté Freitas, could you check?')).toEqual({ text: 'Thanks @[usrSarp]!\n\n@[usrYentl] / @[usrMaite], could you check?', missing: [] })
    expect(tag('@Ruud van der Veer kun jij kijken?').text).toBe('@[usrRuud] kun jij kijken?')
    expect(tag("Zie @Sarp İyicil's screenshot").text).toBe("Zie @[usrSarp]'s screenshot")
  })
  it('alleen een voornaam als duidelijk is wie; de reacties gaan voor', () => {
    expect(tag('@ruud, pak jij deze op?').text).toBe('@[usrRuud], pak jij deze op?')
    expect(tag('@Lotte kun jij dit?').text).toBe('@[usrLotteR] kun jij dit?')
    expect(tag('@Lotte Cornelissen kun jij dit?').text).toBe('@[usrLotteC] kun jij dit?')
    expect(tag('@Max kun jij dit?').missing).toEqual(['@Max'])
  })
  it('nooit de verkeerde persoon: een onbekende achternaam wordt geen andere Lotte', () => {
    expect(tag('@Lotte Bakker kun jij dit?')).toEqual({ text: '@Lotte Bakker kun jij dit?', missing: ['@Lotte Bakker'] })
  })
  it('mailadressen en bestaande tags blijven staan', () => {
    const t = 'Mail info@sarp.nl of @[usrX]'
    expect(tag(t)).toEqual({ text: t, missing: [] })
  })
})

describe('namen ophalen', () => {
  const t = { baseId: 'appA', tableId: 'tblB', recordId: 'recC' }
  const run = (text: string, ok = true) => {
    const urls: string[] = []
    const f = (async (url: string) => {
      urls.push(url)
      if (!ok) return new Response('{}', { status: 403 })
      return new Response(JSON.stringify(url.includes('/meta/') ? { individualCollaborators: { baseCollaborators: [{ userId: 'usrRuud', email: 'ruud.van.der.veer@x.nl' }, { userId: 'usrInfo', email: 'info@x.nl' }], workspaceCollaborators: [] } } : { comments: [{ author: { id: 'usrSarp', name: 'Sarp İyicil' }, mentioned: { usrYentl: { id: 'usrYentl', type: 'user', displayName: 'Yentl van Hees' } } }] }))
    }) as typeof fetch
    return { urls, result: withAirtableMentions('pat', t, text, f) }
  }
  it('uit schrijvers, eerdere tags en de base', async () => {
    expect(await run('@Sarp @Yentl van Hees @Ruud van der Veer').result).toBe('@[usrSarp] @[usrYentl] @[usrRuud]')
  })
  it('zonder @ wordt er niets opgevraagd', async () => {
    const r = run('Klopt')
    expect(await r.result).toBe('Klopt')
    expect(r.urls).toEqual([])
  })
  it('niet te vinden of geen toegang: fout, dus er wordt niets geplaatst', async () => {
    await expect(run('@info kijk').result).rejects.toThrow('@info')
    await expect(run('@Sarp kijk', false).result).rejects.toThrow('Niet verstuurd')
  })
})
